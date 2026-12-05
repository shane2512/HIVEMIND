import React, { useMemo } from 'react';

const LEGEND = [
  { key: 'settled', label: 'Settled and paid' },
  { key: 'refunded', label: 'Refunded' },
  { key: 'open', label: 'Funded or in progress' },
  { key: 'failed', label: 'Failed or stalled' }
];

function classify(pipeline) {
  if (pipeline.status === 'FAILED' || pipeline.status === 'STALLED') return 'failed';
  if (pipeline.settlement === 'SETTLED') return 'settled';
  if (pipeline.settlement === 'REFUNDED') return 'refunded';
  return 'open';
}

// One tick per pipeline, oldest on the left. Derived only from the telemetry the dashboard already computes from HCS.
export default function RunStrip({ pipelines, selectedId, onSelect }) {
  const runs = useMemo(() => {
    if (!Array.isArray(pipelines)) return [];
    return pipelines
      .slice()
      .sort((a, b) => Number((a.sequences && a.sequences.blueprint) || 0) - Number((b.sequences && b.sequences.blueprint) || 0))
      .slice(-48);
  }, [pipelines]);

  if (runs.length === 0) return null;

  return (
    <section className="runStrip" aria-label="Recent pipeline outcomes">
      <div className="runStripHead">
        <h2>Recent runs</h2>
        <ul className="runLegend">
          {LEGEND.map((item) => (
            <li key={item.key} className={`rs-${item.key}`}>{item.label}</li>
          ))}
        </ul>
      </div>
      <ol className="runTicks">
        {runs.map((run) => {
          const kind = classify(run);
          return (
            <li key={run.pipelineId}>
              <button
                type="button"
                className={`runTick rs-${kind}${run.pipelineId === selectedId ? ' is-selected' : ''}`}
                onClick={() => onSelect(run.pipelineId)}
                aria-label={`${run.pipelineId}: ${run.status}, settlement ${run.settlement}`}
                title={`${run.pipelineId}\n${run.status} / ${run.settlement}`}
              />
            </li>
          );
        })}
      </ol>
    </section>
  );
}
