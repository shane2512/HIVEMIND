import React, { useEffect, useRef } from 'react';
import { gsap, prefersReducedMotion } from '../landing/motion';

// Numbers ease from their previous value to the new one when a poll changes them. Non-numeric values ("unavailable",
// the planner name) are written as they are. The text is written by the effect, never by React, so the two do not fight.
function CountValue({ value }) {
  const ref = useRef(null);
  const previous = useRef(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;

    const text = String(value);
    const target = Number(text);
    if (text.trim() === '' || !Number.isFinite(target) || String(target) !== text.trim()) {
      el.dataset.kind = 'text';
      el.textContent = text;
      previous.current = 0;
      return undefined;
    }
    delete el.dataset.kind;

    if (prefersReducedMotion()) {
      el.textContent = text;
      previous.current = target;
      return undefined;
    }

    const state = { n: previous.current };
    const tween = gsap.to(state, {
      n: target,
      duration: 0.9,
      ease: 'power3.out',
      onUpdate: () => {
        el.textContent = String(Math.round(state.n));
      }
    });
    previous.current = target;
    return () => tween.kill();
  }, [value]);

  return <strong className="statValue" ref={ref} />;
}

export default function StatsBar({ data }) {
  const items = [
    { label: 'Agents active', value: data.agentCount },
    { label: 'Pipelines running', value: data.activePipelines },
    { label: 'Pipelines completed', value: data.completedPipelines },
    { label: 'Pipelines settled', value: data.pipeSettled },
    { label: 'Reports published', value: data.reportCount },
    { label: 'Planner', value: data.plannerMode }
  ];

  return (
    <section className="statsBar" aria-label="Network totals">
      {items.map((item) => (
        <div key={item.label} className="statCard">
          <CountValue value={item.value} />
          <span className="statLabel">{item.label}</span>
        </div>
      ))}
    </section>
  );
}
