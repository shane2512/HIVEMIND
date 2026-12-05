import React, { useEffect, useMemo, useState } from 'react';
import { evidenceRefsFrom, settlementFrom, verifyRun } from '../evidence-client';
import { hashscanBase } from '../topic-api';

const payloadOf = (m) => (m && m.message && m.message.payload) || {};

function consensusDate(ts) {
  const secs = Number(String(ts || '').split('.')[0]);
  return Number.isFinite(secs) && secs > 0 ? new Date(secs * 1000) : null;
}

function short(hash) {
  const h = String(hash || '');
  return h.length > 24 ? `${h.slice(0, 15)}…${h.slice(-6)}` : h || '-';
}

function download(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Verifies the newest finished run (or the one selected in the dashboard) from Hedera alone, in the viewer's browser.
export default function LatestRunVerify({ attMsgs, topics, selectedPipelineId, onShowPipeline }) {
  const refs = useMemo(() => evidenceRefsFrom(attMsgs), [attMsgs]);
  const latestRef = refs[0] || null;
  // Follow the run selected in the dashboard when it has evidence; otherwise show the newest finished run.
  const selectedRef = refs.find((m) => payloadOf(m).pipelineId === selectedPipelineId) || null;
  const target = selectedRef || latestRef;
  const targetKey = target ? `${payloadOf(target).pipelineId}#${target.sequenceNumber}` : null;

  const [state, setState] = useState({ phase: 'idle' });
  const [attempt, setAttempt] = useState(0);
  // Closed by default so the page stays short. A failed or errored verification opens itself, so a problem is never hidden.
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (state.phase === 'error' || (state.phase === 'done' && !state.result.ok)) setOpen(true);
  }, [state]);

  useEffect(() => {
    if (!target) return undefined;
    let cancelled = false;
    setState({ phase: 'verifying', pipelineId: payloadOf(target).pipelineId });
    verifyRun(target, topics)
      .then((result) => { if (!cancelled) setState({ phase: 'done', result }); })
      .catch((err) => { if (!cancelled) setState({ phase: 'error', pipelineId: payloadOf(target).pipelineId, message: err.message || String(err) }); });
    return () => { cancelled = true; };
    // Re-verify only when the run changes or the viewer asks again, not on every poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, attempt, topics]);

  if (!attMsgs.length) return null;

  if (!target) {
    return (
      <section className="lrv panel" aria-label="Latest verified run">
        <div className="lrvHead">
          <div>
            <p className="lrvEyebrow">Latest run</p>
            <h2>No finished run in the latest attestation messages</h2>
          </div>
        </div>
        <p className="lrvNote">A run appears here once the report publisher posts its evidence reference to topic {topics.attTopic}.</p>
      </section>
    );
  }

  const ref = payloadOf(target);
  const when = consensusDate(target.consensusTimestamp);
  const settlement = settlementFrom(ref.pipelineId, attMsgs);
  const isLatest = latestRef && payloadOf(latestRef).pipelineId === ref.pipelineId;
  const base = hashscanBase();
  const result = state.phase === 'done' ? state.result : null;
  const failed = result ? result.checks.filter((c) => !c.ok) : [];
  const passed = result ? result.checks.length - failed.length : 0;

  let verdict;
  if (state.phase === 'verifying') verdict = { kind: 'busy', text: 'Verifying against Hedera…' };
  else if (state.phase === 'error') verdict = { kind: 'bad', text: 'Could not verify' };
  else if (result && result.ok) verdict = { kind: 'good', text: `Verified. ${passed} of ${result.checks.length} checks passed` };
  else if (result) verdict = { kind: 'bad', text: `Not verified. ${failed.length} of ${result.checks.length} checks failed` };
  else verdict = { kind: 'busy', text: 'Waiting' };

  return (
    <details
      className="lrv panel"
      aria-label="Latest verified run"
      aria-busy={state.phase === 'verifying'}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="lrvHead">
        <div className="lrvTitle">
          <p className="lrvEyebrow">{isLatest ? 'Latest run' : 'Selected run'}{when ? `, finished ${when.toLocaleString()}` : ''}</p>
          <h2>{ref.pipelineId}</h2>
        </div>
        <div className="lrvRight">
          <p className={`lrvVerdict lrv-${verdict.kind}`} role="status" aria-live="polite">{verdict.text}</p>
          <span className="lrvToggle">{open ? 'Hide evidence' : 'Show evidence'}</span>
        </div>
      </summary>

      <div className="lrvBody">
      <p className="lrvNote">
        Your browser rebuilt this run from public Hedera Mirror Node data and re-checked every message hash. Nothing comes from the machine that ran the agents, so this works after they stop.
      </p>

      <dl className="lrvFacts">
        <div><dt>Risk</dt><dd>{ref.riskScore ?? '-'} {ref.riskLabel ? `(${ref.riskLabel})` : ''}</dd></div>
        <div><dt>Attestations</dt><dd>{(ref.attestations || []).length}</dd></div>
        <div>
          <dt>Settlement</dt>
          <dd>{settlement ? `${settlement.status}, ${settlement.releases.length} payment${settlement.releases.length === 1 ? '' : 's'}` : 'no record in the latest messages'}</dd>
        </div>
        <div><dt>Published bundle hash</dt><dd title={ref.bundleHash}>{short(ref.bundleHash)}</dd></div>
        <div>
          <dt>Rebuilt in your browser</dt>
          <dd title={result ? result.rebuiltHash : ''}>{result ? `${short(result.rebuiltHash)} ${result.hashMatches ? '(same)' : '(different)'}` : '-'}</dd>
        </div>
        <div>
          <dt>Evidence reference</dt>
          <dd><a href={`${base}/topic/${topics.attTopic}`} target="_blank" rel="noreferrer">topic {topics.attTopic}, message {target.sequenceNumber}</a></dd>
        </div>
      </dl>

      {state.phase === 'error' ? <p className="lrvError">{state.message} Use Verify again to retry.</p> : null}

      {settlement && settlement.releases.length ? (
        <details className="lrvMore">
          <summary>Payments on HashScan ({settlement.releases.length})</summary>
          <ul className="lrvList">
            {settlement.releases.map((r) => (
              <li key={r.txHash}>
                <span>{r.agentId}{r.amount ? `, ${r.amount} PIPE` : ''}</span>
                <a href={`${base}/transaction/${r.txHash}`} target="_blank" rel="noreferrer">{short(r.txHash)}</a>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {result ? (
        <details className="lrvMore" open={!result.ok}>
          <summary>All checks ({result.checks.length})</summary>
          <ul className="lrvChecks">
            {result.checks.map((c, i) => (
              <li key={`${c.name}-${i}`} className={c.ok ? 'ok' : 'fail'}>
                <span className="lrvMark" aria-hidden="true">{c.ok ? 'PASS' : 'FAIL'}</span>
                <span className="lrvName">{c.name}</span>
                <span className="lrvDetail">{c.detail}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="lrvActions">
        <button type="button" className="obsBtn obsBtn-solid" onClick={() => setAttempt((n) => n + 1)} disabled={state.phase === 'verifying'}>
          Verify again
        </button>
        <button
          type="button"
          className="obsBtn obsBtn-ghost"
          disabled={!result}
          onClick={() => result && download(`evidence-${ref.pipelineId}.json`, result.bundle)}
        >
          Download evidence.json
        </button>
        <button type="button" className="obsBtn obsBtn-ghost" onClick={() => onShowPipeline(ref.pipelineId)}>
          Show this run
        </button>
        {!isLatest ? (
          <button type="button" className="obsBtn obsBtn-ghost" onClick={() => onShowPipeline(payloadOf(latestRef).pipelineId)}>
            Back to latest
          </button>
        ) : null}
      </div>
      </div>
    </details>
  );
}
