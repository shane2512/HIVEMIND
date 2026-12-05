import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChatCircleDots,
  Check,
  Coins,
  Drop,
  Eye,
  FileText,
  Gauge,
  Robot,
  TreeStructure,
  Wallet
} from '@phosphor-icons/react';
import { hashscanBase } from '../topic-api';
import { prefersReducedMotion } from '../landing/motion';

const NODE_W = 172;
const NODE_H = 96;
const COL_GAP = 68;
const ROW_GAP = 24;
const PAD_X = 24;
const PAD_Y = 32;
const MIN_SCALE = 0.62;

const ROLE = {
  LiquidityReport: { label: 'Liquidity', Icon: Drop },
  WalletHistory: { label: 'Wallet', Icon: Wallet },
  SentimentScore: { label: 'Sentiment', Icon: ChatCircleDots },
  RiskScore: { label: 'Risk', Icon: Gauge },
  HCSPublication: { label: 'Report', Icon: FileText }
};

function shortHash(value) {
  const text = String(value || '');
  return text.length > 22 ? `${text.slice(0, 14)}…${text.slice(-6)}` : text || '-';
}

function consensusToDate(ts) {
  const seconds = Number(String(ts || '').split('.')[0]);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : null;
}

// Which agents are working now: the first stage group that still has unattested agents, once the plumber is done.
function deriveStates(pipeline) {
  const states = new Map();
  states.set('watcher-01', pipeline.stageStates['watcher-01'] || 'PENDING');
  states.set('plumber-01', pipeline.stageStates['plumber-01'] || 'PENDING');

  const ordered = pipeline.stages.slice().sort((a, b) => Number(a.stageIndex || 0) - Number(b.stageIndex || 0));
  for (const stage of ordered) states.set(stage.agentId, pipeline.stageStates[stage.agentId] || 'PENDING');

  if (pipeline.status !== 'ACTIVE') return states;
  if (states.get('watcher-01') !== 'DONE') return states.set('watcher-01', 'ACTIVE');
  if (states.get('plumber-01') !== 'DONE') return states.set('plumber-01', 'ACTIVE');

  const groups = new Map();
  for (const stage of ordered) {
    const idx = Number(stage.stageIndex || 0);
    if (!groups.has(idx)) groups.set(idx, []);
    groups.get(idx).push(stage.agentId);
  }
  for (const idx of [...groups.keys()].sort((a, b) => a - b)) {
    const pending = groups.get(idx).filter((id) => states.get(id) !== 'DONE');
    if (pending.length) {
      pending.forEach((id) => states.set(id, 'ACTIVE'));
      break;
    }
  }
  return states;
}

function settlementState(pipeline, telemetryPipeline) {
  const status = telemetryPipeline ? telemetryPipeline.settlement : null;
  if (status === 'SETTLED') return 'PAID';
  if (status === 'REFUNDED') return 'REFUNDED';
  if ((status === 'FUNDED' || status === 'PARTIAL_PAYMENT') && pipeline.status === 'COMPLETED') return 'ACTIVE';
  return 'PENDING';
}

function buildLayout(pipeline, telemetryPipeline) {
  const states = deriveStates(pipeline);
  const groups = new Map();
  for (const stage of pipeline.stages) {
    const idx = Number(stage.stageIndex || 0);
    if (!groups.has(idx)) groups.set(idx, []);
    groups.get(idx).push(stage);
  }
  const stageIndexes = [...groups.keys()].sort((a, b) => a - b);

  const columns = [];
  columns.push([{ id: 'watcher-01', kind: 'watcher', label: 'Watcher', detail: pipeline.taskId || '-', Icon: Eye, state: states.get('watcher-01') }]);
  columns.push([{ id: 'plumber-01', kind: 'plumber', label: 'Plumber', detail: pipeline.plannerMode || 'unknown', Icon: TreeStructure, state: states.get('plumber-01') }]);
  for (const idx of stageIndexes) {
    columns.push(
      groups.get(idx).map((stage) => {
        const role = ROLE[stage.outputType] || { label: stage.outputType || 'Agent', Icon: Robot };
        return {
          id: stage.agentId,
          kind: 'agent',
          label: role.label,
          detail: stage.agentId,
          Icon: role.Icon,
          fee: stage.fee,
          wallet: stage.walletId,
          outputType: stage.outputType,
          stageIndex: Number(stage.stageIndex || 0),
          state: states.get(stage.agentId) || 'PENDING'
        };
      })
    );
  }
  columns.push([{ id: 'settlement', kind: 'settlement', label: 'Settlement', detail: 'PIPE escrow', Icon: Coins, state: settlementState(pipeline, telemetryPipeline) }]);

  const rows = Math.max(...columns.map((c) => c.length));
  const height = PAD_Y * 2 + rows * NODE_H + (rows - 1) * ROW_GAP;
  const width = PAD_X * 2 + columns.length * NODE_W + (columns.length - 1) * COL_GAP;

  const nodes = [];
  columns.forEach((col, ci) => {
    const colHeight = col.length * NODE_H + (col.length - 1) * ROW_GAP;
    const top = (height - colHeight) / 2;
    col.forEach((node, ri) => {
      nodes.push({ ...node, x: PAD_X + ci * (NODE_W + COL_GAP), y: top + ri * (NODE_H + ROW_GAP) });
    });
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const links = [];
  links.push(['watcher-01', 'plumber-01']);
  const firstGroup = groups.get(stageIndexes[0]) || [];
  firstGroup.forEach((stage) => links.push(['plumber-01', stage.agentId]));

  const consumed = new Set();
  stageIndexes.forEach((idx, position) => {
    for (const stage of groups.get(idx)) {
      const deps = Array.isArray(stage.dependsOn) ? stage.dependsOn.map(Number) : [];
      if (deps.length) {
        deps.forEach((dep) => (groups.get(dep) || []).forEach((src) => { links.push([src.agentId, stage.agentId]); consumed.add(src.agentId); }));
      } else if (position > 0) {
        (groups.get(stageIndexes[position - 1]) || []).forEach((src) => { links.push([src.agentId, stage.agentId]); consumed.add(src.agentId); });
      }
    }
  });
  for (const stage of pipeline.stages) {
    if (!consumed.has(stage.agentId)) links.push([stage.agentId, 'settlement']);
  }

  const edges = links
    .filter(([from, to]) => byId.has(from) && byId.has(to))
    .map(([from, to], i) => {
      const a = byId.get(from);
      const b = byId.get(to);
      const sx = a.x + NODE_W;
      const sy = a.y + NODE_H / 2;
      const tx = b.x;
      const ty = b.y + NODE_H / 2;
      const dx = (tx - sx) * 0.5;
      // active: data is moving into a working node. done: both ends finished. ready: the source finished, the target waits.
      const finished = (s) => s === 'DONE' || s === 'PAID' || s === 'REFUNDED';
      let tone = 'idle';
      if (b.state === 'ACTIVE') tone = 'active';
      else if (finished(a.state) && finished(b.state)) tone = 'done';
      else if (finished(a.state)) tone = 'ready';
      return { id: `pg-e-${i}`, from, to, tone, d: `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}` };
    });

  return { nodes, edges, width, height };
}

function StateLabel({ node }) {
  if (node.kind === 'settlement') {
    if (node.state === 'PAID') return <><Check size={14} weight="bold" /> Paid</>;
    if (node.state === 'REFUNDED') return <>Refunded</>;
    if (node.state === 'ACTIVE') return <>Releasing</>;
    return <>Waiting</>;
  }
  if (node.state === 'DONE') return <><Check size={14} weight="bold" /> {node.kind === 'agent' ? 'Attested' : 'Done'}</>;
  if (node.state === 'ACTIVE') return <>Working</>;
  return <>Waiting</>;
}

function Detail({ node, pipeline, telemetryPipeline, attestation }) {
  if (!node) return null;
  const rows = [];

  if (node.kind === 'watcher') {
    rows.push(['Task', node.detail]);
    if (telemetryPipeline && telemetryPipeline.sequences.trigger !== null) rows.push(['Trigger message', `#${telemetryPipeline.sequences.trigger}`]);
  } else if (node.kind === 'plumber') {
    rows.push(['Planner', node.detail]);
    if (telemetryPipeline) rows.push(['Blueprint message', `#${telemetryPipeline.sequences.blueprint}`]);
    rows.push(['Stages planned', String(pipeline.stages.length)]);
  } else if (node.kind === 'agent') {
    rows.push(['Agent', node.detail]);
    rows.push(['Output', node.outputType || '-']);
    rows.push(['Wallet', node.wallet || '-']);
    rows.push(['Fee', node.fee ? `${node.fee} PIPE` : '-']);
    if (attestation) {
      rows.push(['Attested hash', shortHash(attestation.hash)]);
      rows.push(['Message', `#${attestation.seq}`]);
      const when = consensusToDate(attestation.ts);
      if (when) rows.push(['Consensus time', when.toLocaleTimeString()]);
    } else {
      rows.push(['Attestation', 'not published yet']);
    }
  } else if (node.kind === 'settlement') {
    rows.push(['Status', telemetryPipeline ? telemetryPipeline.settlement : 'not started']);
    if (telemetryPipeline && telemetryPipeline.evidence) {
      rows.push(['Evidence', telemetryPipeline.evidence.status]);
      rows.push(['Bundle hash', shortHash(telemetryPipeline.evidence.bundleHash)]);
    }
    if (telemetryPipeline && telemetryPipeline.sequences.settlement !== null) rows.push(['Record', `#${telemetryPipeline.sequences.settlement}`]);
  }

  const txs = node.kind === 'settlement' && telemetryPipeline ? telemetryPipeline.settlementTxHashes || [] : [];

  return (
    <div className="pgDetail">
      <h3>{node.label}</h3>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {txs.length ? (
        <ul className="pgTxs">
          {txs.slice(0, 8).map((tx) => (
            <li key={tx}>
              <a href={`${hashscanBase()}/transaction/${tx}`} target="_blank" rel="noreferrer">
                {shortHash(tx)} <ArrowUpRight size={14} weight="regular" />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export default function PipelineGraph({ pipeline, telemetryPipeline, attestationByAgent }) {
  const hostRef = useRef(null);
  const [scale, setScale] = useState(1);
  const [selectedId, setSelectedId] = useState(null);
  const reduce = useMemo(() => prefersReducedMotion(), []);

  const layout = useMemo(() => (pipeline ? buildLayout(pipeline, telemetryPipeline) : null), [pipeline, telemetryPipeline]);

  // Fit the diagram to its container. Below MIN_SCALE it scrolls sideways instead of shrinking past readability.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !layout) return undefined;
    const fit = () => setScale(Math.max(MIN_SCALE, Math.min(1, host.clientWidth / layout.width)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    return () => ro.disconnect();
  }, [layout]);

  // Select the node that is working now, else the last finished one, whenever the pipeline changes.
  const pipelineId = pipeline ? pipeline.pipelineId : null;
  useEffect(() => {
    setSelectedId(null);
  }, [pipelineId]);

  if (!pipeline || !layout) {
    return (
      <section className="panel pgPanel">
        <header className="panelHeader">
          <h2>Pipeline graph</h2>
          <span className="pill">No pipeline yet</span>
        </header>
        <div className="flowEmpty">No PIPELINE_BLUEPRINT messages found on the task topic.</div>
      </section>
    );
  }

  const agents = layout.nodes.filter((n) => n.kind === 'agent');
  const attested = agents.filter((n) => n.state === 'DONE').length;
  const defaultNode =
    layout.nodes.find((n) => n.state === 'ACTIVE') ||
    [...layout.nodes].reverse().find((n) => n.state === 'DONE' || n.state === 'PAID' || n.state === 'REFUNDED') ||
    layout.nodes[0];
  const selected = layout.nodes.find((n) => n.id === selectedId) || defaultNode;
  const progress = agents.length ? attested / agents.length : 0;

  return (
    <section className="panel pgPanel">
      <header className="panelHeader pgHead">
        <h2>Pipeline graph</h2>
        <div className="pgProgress" role="img" aria-label={`${attested} of ${agents.length} agents attested`}>
          <span className="pgProgressText">{attested} of {agents.length} agents attested</span>
          <span className="pgProgressTrack"><span className="pgProgressFill" style={{ transform: `scaleX(${progress})` }} /></span>
        </div>
      </header>

      <div className="pgBody">
        <div className="pgCanvas" ref={hostRef}>
          <div className="pgScroller" style={{ height: layout.height * scale, width: layout.width * scale }}>
            <div className="pgStage" style={{ width: layout.width, height: layout.height, transform: `scale(${scale})` }}>
              <svg className="pgEdges" width={layout.width} height={layout.height} aria-hidden="true">
                {layout.edges.map((edge) => (
                  <path key={edge.id} id={edge.id} className={`pgEdge is-${edge.tone}`} d={edge.d} fill="none" />
                ))}
                {!reduce
                  ? layout.edges
                      .filter((edge) => edge.tone === 'active')
                      .map((edge) => (
                        <circle key={`${edge.id}-dot`} r="4.5" className="pgPacket">
                          <animateMotion dur="2.2s" repeatCount="indefinite" calcMode="spline" keySplines="0.4 0 0.2 1" keyTimes="0;1">
                            <mpath href={`#${edge.id}`} />
                          </animateMotion>
                        </circle>
                      ))
                  : null}
              </svg>

              {layout.nodes.map((node) => {
                const Icon = node.Icon;
                return (
                  <button
                    key={node.id}
                    type="button"
                    className={`pgNode state-${node.state}${node.id === selected.id ? ' is-selected' : ''}`}
                    style={{ left: node.x, top: node.y, width: NODE_W, height: NODE_H }}
                    aria-pressed={node.id === selected.id}
                    aria-label={`${node.label}, ${node.detail}`}
                    onClick={() => setSelectedId(node.id)}
                  >
                    <span className="pgNodeTop">
                      <Icon size={20} weight="regular" />
                      <strong>{node.label}</strong>
                    </span>
                    <span className="pgNodeId">{node.detail}</span>
                    <span className="pgNodeState"><StateLabel node={node} /></span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <Detail
          node={selected}
          pipeline={pipeline}
          telemetryPipeline={telemetryPipeline}
          attestation={selected && selected.kind === 'agent' ? attestationByAgent[selected.id] : null}
        />
      </div>
    </section>
  );
}
