import React from 'react';
import { hashscanBase } from '../topic-api';
import '../network-health.css';

const NA = 'unavailable';

function fmtDuration(ms) {
  if (ms === null || ms === undefined) return NA;
  if (ms < 1000) return `${ms} ms`;
  const sec = Math.round(ms / 1000);
  if (sec < 120) return `${sec}s`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

function fmtAge(sec) {
  if (sec === null || sec === undefined) return NA;
  if (sec < 120) return `${sec}s`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

function shortHash(hash) {
  return hash ? `${hash.slice(0, 14)}…` : NA;
}

function topicLink(topicId, label) {
  if (!topicId) return <span className="nhMuted">{label}: {NA}</span>;
  return (
    <a href={`${hashscanBase()}/topic/${topicId}`} target="_blank" rel="noreferrer">
      {label} {topicId}
    </a>
  );
}

function statusClass(status) {
  return `nhBadge nh-${String(status || 'unknown').toLowerCase().replace(/_/g, '-')}`;
}

export default function NetworkHealth({ telemetry, topics, loading, error, onRetry, lifecycleConfig }) {
  if (error && !telemetry) {
    return (
      <section className="panel nhPanel">
        <header className="panelHeader"><h2>Network health</h2></header>
        <div className="errorBanner">
          Could not read the registry: {error}
          <button type="button" onClick={onRetry}>Retry</button>
        </div>
      </section>
    );
  }

  if (!telemetry) {
    return (
      <section className="panel nhPanel">
        <header className="panelHeader"><h2>Network health</h2></header>
        <p className="nhMuted">{loading ? 'Reading the registry from the Mirror Node…' : 'No data yet.'}</p>
      </section>
    );
  }

  const { counts, agents, pipelines, totals, queueDepth, unavailable } = telemetry;
  const noRegistry = counts.total === 0;

  return (
    <section className="panel nhPanel">
      <header className="panelHeader">
        <h2>Network health</h2>
        <span className="pill">derived from HCS only</span>
      </header>

      {error ? <div className="errorBanner">Last refresh failed: {error} (showing previous data) <button type="button" onClick={onRetry}>Retry</button></div> : null}

      {!lifecycleConfig.enforcePayer ? (
        <div className="nhNotice">
          Payer verification is off in this dashboard (set VITE_REGISTRY_ADMIN_ACCOUNTS). Agent states below do not authenticate who claimed or revoked an agent,
          so they can differ from what the plumber schedules.
        </div>
      ) : null}

      <div className="nhGrid">
        <div className="nhStat"><span>Active agents</span><strong>{noRegistry ? NA : counts.active}</strong></div>
        <div className="nhStat"><span>Stale</span><strong>{noRegistry ? NA : counts.stale}</strong></div>
        <div className="nhStat"><span>Revoked</span><strong>{noRegistry ? NA : counts.revoked}</strong></div>
        <div className="nhStat"><span>Pending claim / heartbeat</span><strong>{noRegistry ? NA : counts.pending}</strong></div>
        <div className="nhStat"><span>Queue depth</span><strong>{queueDepth}</strong></div>
        <div className="nhStat"><span>Running</span><strong>{totals.running}</strong></div>
        <div className="nhStat"><span>Completed</span><strong>{totals.completed}</strong></div>
        <div className="nhStat"><span>Failed</span><strong>{totals.failed}</strong></div>
        <div className="nhStat"><span>Stalled</span><strong>{totals.stalled}</strong></div>
        <div className="nhStat"><span>Avg duration</span><strong>{fmtDuration(totals.avgDurationMs)}</strong></div>
      </div>

      <div className="nhLinks">
        {topicLink(topics.registryTopic, 'Registry')}
        {topicLink(topics.taskTopic, 'Task')}
        {topicLink(topics.attTopic, 'Attestation')}
        {topicLink(topics.reportTopic, 'Report')}
      </div>

      <h3>Agents (effective lifecycle state)</h3>
      {agents.length === 0 ? (
        <p className="nhMuted">No lifecycle events found on the registry topic. Run <code>npm run lifecycle:bootstrap</code> or onboard an agent.</p>
      ) : (
        <div className="nhTableWrap">
          <table className="nhTable">
            <thead>
              <tr><th>Agent</th><th>State</th><th>Last heartbeat</th><th>Pending work</th><th>Rejected events</th><th>Why</th></tr>
            </thead>
            <tbody>
              {agents.map((a) => (
                <tr key={a.agentId}>
                  <td>{a.agentId}<div className="nhMuted">{a.walletId || NA}</div></td>
                  <td><span className={statusClass(a.status)}>{a.status}</span></td>
                  <td>{a.heartbeatAgeSec === null ? 'none' : `${fmtAge(a.heartbeatAgeSec)} ago (#${a.lastHeartbeatSequence})`}</td>
                  <td>{a.pendingWorkAgeSec === null ? 'none' : fmtAge(a.pendingWorkAgeSec)}</td>
                  <td>{a.rejectedEvents}</td>
                  <td>{a.reasons.join('; ') || 'ok'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h3>Pipelines</h3>
      {pipelines.length === 0 ? (
        <p className="nhMuted">No pipeline blueprints in the window yet.</p>
      ) : (
        <div className="nhTableWrap">
          <table className="nhTable">
            <thead>
              <tr>
                <th>Pipeline</th><th>Status</th><th>Stage</th><th>Attestations</th><th>Duration</th><th>Report</th>
                <th>Evidence</th><th>Settlement</th><th>HCS refs</th>
              </tr>
            </thead>
            <tbody>
              {pipelines.slice(0, 15).map((p) => (
                <tr key={p.pipelineId}>
                  <td title={p.pipelineId}>{p.pipelineId.slice(0, 18)}…</td>
                  <td><span className={statusClass(p.status)}>{p.status}</span></td>
                  <td>{p.currentStage === null ? 'done' : `stage ${p.currentStage}${p.missingAgents.length ? ` (waiting: ${p.missingAgents.join(', ')})` : ''}`}</td>
                  <td>{p.attestationCount}/{p.expectedAttestations}</td>
                  <td>{fmtDuration(p.durationMs)}{p.durationFinal ? '' : p.status === 'COMPLETED' ? '' : ' (running)'}</td>
                  <td>{p.reportPublished ? `${p.riskLabel || ''} ${p.riskScore ?? ''}`.trim() : 'not published'}</td>
                  <td>{p.evidence ? <span title={p.evidence.bundleHash}>{p.evidence.status} {shortHash(p.evidence.bundleHash)}</span> : 'none'}</td>
                  <td>
                    <span className={statusClass(p.settlement)}>{p.settlement}</span>
                    {p.settlementTxHashes.slice(0, 2).map((tx) => (
                      <div key={tx}><a href={`${hashscanBase()}/transaction/${tx}`} target="_blank" rel="noreferrer">{shortHash(tx)}</a></div>
                    ))}
                  </td>
                  <td className="nhRefs">
                    {p.sequences.trigger !== null ? <div>trigger #{p.sequences.trigger}</div> : null}
                    <div>blueprint #{p.sequences.blueprint}</div>
                    {p.sequences.report !== null ? <div>report #{p.sequences.report}</div> : null}
                    {p.sequences.evidence !== null ? <div>evidence #{p.sequences.evidence}</div> : null}
                    {p.sequences.settlement !== null ? <div>settlement #{p.sequences.settlement}</div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {unavailable.length > 0 ? (
        <p className="nhMuted">Unavailable right now: {unavailable.join('; ')}.</p>
      ) : null}
    </section>
  );
}
