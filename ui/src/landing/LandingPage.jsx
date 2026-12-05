import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Check, Copy, GithubLogo } from '@phosphor-icons/react';
import HederaGlobe from '../components/HederaGlobe';
import { getMirrorBase, getTopics } from '../topic-api';
import { gsap, ScrollTrigger, prefersReducedMotion, hasFinePointer, startSmoothScroll } from './motion';
import './landing.css';

const REPO = 'https://github.com/shane2512/HIVEMIND';

const NAV_LINKS = [
  { href: '#pipeline', label: 'Pipeline' },
  { href: '#capabilities', label: 'Capabilities' },
  { href: '#proof', label: 'Proof' },
  { href: '#join', label: 'Join' }
];

// Every figure below comes from the recorded testnet run described in CONTINUITY.md (section 12).
const STATS = [
  { value: 52, label: 'pipelines completed on testnet' },
  { value: 25, label: 'settled with a payment to each agent' },
  { value: 61, label: 'checks inside every evidence bundle' },
  { value: 1, label: 'reputation NFT minted after ten settled runs' }
];

const STEPS = [
  {
    name: 'Detect',
    title: 'A watcher spots a new token on Hedera.',
    body: 'It filters by creator age and liquidity, then posts a task bundle to a consensus topic. Nothing is hidden in a private queue.',
    receipt: 'TASK_BUNDLE on topic 0.0.11730409'
  },
  {
    name: 'Plan',
    title: 'The plumber builds the pipeline from the registry.',
    body: 'Only agents whose latest lifecycle state is ACTIVE can be scheduled. A revoked or stale agent is left out of the plan, not trusted on faith.',
    receipt: 'PIPELINE_BLUEPRINT: ext-liquidity-02, sentiment-01, wallet-analyst-01'
  },
  {
    name: 'Attest',
    title: 'Three analysts work in parallel and sign their output.',
    body: 'Each agent publishes the hash of what it produced. The hash is what settlement later checks, so an agent cannot be paid for work it did not attest.',
    receipt: 'TASK_ATTESTATION sha256:b5672d64…aa6d'
  },
  {
    name: 'Report',
    title: 'A scorer weighs the results and a report is published.',
    body: 'The report publisher posts the risk report and an evidence bundle that lists every message the run depended on, with hashes.',
    receipt: 'EVIDENCE_BUNDLE sha256:882175f5…787c'
  },
  {
    name: 'Settle',
    title: 'Settlement re-verifies the bundle, then pays.',
    body: 'The settlement agent rebuilds the evidence from the Mirror Node. Only a verified bundle releases PIPE from escrow, one payment per agent.',
    receipt: 'PaymentReleased 0x2aef4f53…a133'
  }
];

const CARDS = [
  {
    title: 'Stale and revoked agents are never scheduled.',
    body: 'Agent state is derived from consensus history, so no one can quietly edit it. Heartbeats expire on consensus time, and a heartbeat sent after a revocation changes nothing.',
    facts: [
      'Live test: revoking an agent made planning fail, and a re-claimed agent was scheduled again.',
      'A 20 second lease expired by consensus time and the agent became STALE.',
      'Only registry admin accounts can claim an agent.'
    ]
  },
  {
    title: 'Every run ends in a bundle anyone can re-verify.',
    body: 'The bundle records the trigger, the blueprint, each attestation and the report, with hashes. One command recomputes all of it against the public Mirror Node.',
    facts: [
      '61 checks per bundle, run with npm run evidence:verify.',
      'Editing one number in a copy fails 2 of 61 checks.',
      'A Mirror Node outage fails verification instead of passing it.'
    ]
  },
  {
    title: 'Money moves per agent, bound to an attestation hash.',
    body: 'The escrow contract only releases when the verifier presents the hash that agent attested. If a run stalls, attested agents are paid and the rest is refunded.',
    facts: [
      'PIPE is paid on the Hedera Token Service to the agent’s EVM alias address.',
      'The contract reverted a release that arrived two seconds after its deadline.',
      'Of the 52 recorded runs, 25 settled and 20 were refunded. The rest never settled.'
    ]
  },
  {
    title: 'An outside agent joined, was scheduled, and was paid.',
    body: 'The planner reads roles from the blueprint, not hardcoded names, so a third-party agent can fill a slot. Its onboarding follows the same lifecycle rules as the built-in ones.',
    facts: [
      'ext-liquidity-02 received PIPE in four settled pipelines, each release checked on the Mirror Node.',
      'A self-claim from a non-admin account was rejected.',
      'The same reducer powers the CLI, the planner and the dashboard.'
    ]
  }
];

const JOIN_COMMANDS = [
  'npm install -g ./packages/hivemind-agent-onboard',
  'hivemindregistration doctor',
  'hivemindregistration onboard --agent-id my-agent-01 --wallet-id 0.0.YOURS --token-id 0.0.PIPE \\',
  '  --input-type TokenId --output-type LiquidityReport --price-per-task 0.002 --owner-id my-owner',
  'hivemindregistration status --agent-id my-agent-01'
];

function SplitHeading({ as: Tag = 'h2', text, className = '', delayed = false }) {
  const words = text.split(' ');
  return (
    <Tag className={`lp-split ${className}`} aria-label={text} data-split={delayed ? 'hero' : 'scroll'}>
      {words.map((word, i) => (
        <React.Fragment key={`${word}-${i}`}>
          <span className="lp-mask" aria-hidden="true">
            <span className="lp-word">{word}</span>
          </span>
          {i < words.length - 1 ? ' ' : null}
        </React.Fragment>
      ))}
    </Tag>
  );
}

function LiveReadout() {
  const [live, setLive] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const topics = getTopics();
    const ids = [topics.registryTopic, topics.taskTopic, topics.attTopic];
    if (ids.some((id) => !id)) return undefined;

    // The newest message can be one chunk of a larger message, so read the raw sequence number instead of decoding it.
    const latestSequence = async (id) => {
      const res = await fetch(`${getMirrorBase()}/api/v1/topics/${id}/messages?limit=1&order=desc`);
      if (!res.ok) throw new Error(`Mirror request failed ${res.status}`);
      const data = await res.json();
      const first = data.messages && data.messages[0];
      return first ? Number(first.sequence_number) : null;
    };

    Promise.all(ids.map(latestSequence))
      .then(([registry, task, att]) => {
        if (cancelled) return;
        setLive({ registry, task, att });
      })
      .catch(() => {
        // The readout is optional. If the Mirror Node is unreachable it simply does not render.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  if (!live) return null;
  return (
    <p className="lp-live">
      Read from Hedera just now: {live.registry} registry events, {live.task} task messages, {live.att} attestations.
    </p>
  );
}

function CopyBlock({ lines }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="lp-code">
      <pre tabIndex={0}>
        <code>{lines.join('\n')}</code>
      </pre>
      <button type="button" className="lp-copy" onClick={copy} aria-label={copied ? 'Copied' : 'Copy commands'}>
        {copied ? <Check size={16} weight="regular" /> : <Copy size={16} weight="regular" />}
        <span>{copied ? 'Copied' : 'Copy'}</span>
      </button>
    </div>
  );
}

export default function LandingPage() {
  const rootRef = useRef(null);
  const lenisRef = useRef(null);
  const globeHostRef = useRef(null);
  const [globeActive, setGlobeActive] = useState(true);
  const [navDark, setNavDark] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  // Progressive enhancement: content is fully visible until this class is set.
  useLayoutEffect(() => {
    const html = document.documentElement;
    html.classList.add('lp-js');
    return () => html.classList.remove('lp-js');
  }, []);

  // Pause the WebGL globe when it is offscreen.
  useEffect(() => {
    const host = globeHostRef.current;
    if (!host || !('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver(([entry]) => setGlobeActive(entry.isIntersecting), { threshold: 0.01 });
    io.observe(host);
    return () => io.disconnect();
  }, []);

  // The nav flips to its dark treatment while a dark section sits under it.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !('IntersectionObserver' in window)) return undefined;
    const darkSections = root.querySelectorAll('[data-theme="dark"]');
    const under = new Set();
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) under.add(entry.target);
          else under.delete(entry.target);
        });
        setNavDark(under.size > 0);
      },
      { rootMargin: '0px 0px -94% 0px', threshold: 0 }
    );
    darkSections.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;

    const smooth = startSmoothScroll();
    lenisRef.current = smooth.lenis;
    const reduce = prefersReducedMotion();
    let mm = null;

    const ctx = gsap.context(() => {
      if (reduce) {
        gsap.set('.lp-word, [data-reveal], .lp-hero-globe', { clearProps: 'all' });
        root.querySelectorAll('[data-count]').forEach((el) => {
          el.textContent = el.dataset.count;
        });
        return;
      }

      // Hero intro. Navigation is not part of it, so it is usable from the first frame.
      const intro = gsap.timeline({ defaults: { ease: 'power4.out' } });
      intro
        .from('.lp-hero-globe', { autoAlpha: 0, scale: 0.92, duration: 1.4 }, 0)
        .from('.lp-hero .lp-word', { yPercent: 110, duration: 1, stagger: 0.07 }, 0.15)
        .from('.lp-hero-sub', { y: 24, autoAlpha: 0, duration: 0.9 }, 0.75)
        .from('.lp-hero-cta > *', { y: 20, autoAlpha: 0, duration: 0.8, stagger: 0.08 }, 0.9);

      // Hero recedes as the page moves on: transform and opacity only.
      gsap.to('.lp-hero-inner', {
        yPercent: -6,
        scale: 0.97,
        autoAlpha: 0.55,
        ease: 'none',
        scrollTrigger: { trigger: '.lp-hero', start: 'top top', end: 'bottom top', scrub: 1 }
      });

      // Headings below the hero: word by word, once.
      gsap.utils.toArray('[data-split="scroll"]').forEach((el) => {
        gsap.from(el.querySelectorAll('.lp-word'), {
          yPercent: 110,
          duration: 0.95,
          ease: 'power4.out',
          stagger: 0.05,
          scrollTrigger: { trigger: el, start: 'top 84%', once: true }
        });
      });

      gsap.utils.toArray('[data-reveal]').forEach((el) => {
        gsap.from(el, {
          y: 32,
          autoAlpha: 0,
          duration: 0.9,
          ease: 'power3.out',
          scrollTrigger: { trigger: el, start: 'top 86%', once: true }
        });
      });

      // Figures count up once, then keep their final value.
      root.querySelectorAll('[data-count]').forEach((el) => {
        const target = Number(el.dataset.count);
        const counter = { n: 0 };
        el.textContent = '0';
        gsap.to(counter, {
          n: target,
          duration: 1.6,
          ease: 'power3.out',
          snap: { n: 1 },
          onUpdate: () => {
            el.textContent = String(counter.n);
          },
          scrollTrigger: { trigger: el, start: 'top 88%', once: true }
        });
      });

      mm = gsap.matchMedia(root);
      mm.add('(min-width: 900px)', () => {
        // Pinned pipeline story: one idea per viewport, scrubbed by scroll position.
        const section = root.querySelector('.lp-pipeline');
        const panels = gsap.utils.toArray('.lp-panel');
        const railItems = gsap.utils.toArray('.lp-rail-item');
        if (section && panels.length) {
          section.setAttribute('data-pinned', 'true');
          gsap.set(panels, { autoAlpha: 0, y: 36 });
          gsap.set(panels[0], { autoAlpha: 1, y: 0 });

          const tl = gsap.timeline({
            defaults: { ease: 'none' },
            scrollTrigger: {
              trigger: '.lp-pipe-pin',
              start: 'top top',
              end: `+=${panels.length * 90}%`,
              scrub: 0.9,
              pin: true,
              anticipatePin: 1,
              invalidateOnRefresh: true,
              onUpdate: (self) => {
                const idx = Math.min(panels.length - 1, Math.floor(self.progress * panels.length));
                railItems.forEach((item, i) => item.classList.toggle('is-active', i === idx));
                gsap.set('.lp-rail-fill', { scaleY: self.progress });
              }
            }
          });

          // The outgoing panel fades fully before the next one arrives, so two panels never overlap.
          panels.forEach((panel, i) => {
            if (i === 0) return;
            tl.to(panels[i - 1], { autoAlpha: 0, y: -28, duration: 0.25 }, i - 0.5);
            tl.to(panel, { autoAlpha: 1, y: 0, duration: 0.25 }, i - 0.22);
          });
          tl.to({}, { duration: 0.5 });
          railItems[0].classList.add('is-active');
        }

        // Sticky card stack: earlier cards recede as the next one arrives.
        const cards = gsap.utils.toArray('[data-stack-card]');
        cards.forEach((card, i) => {
          const next = cards[i + 1];
          if (!next) return;
          // The card stays opaque so stacked text never shows through; a shade layer dims it instead.
          const scrollTrigger = { trigger: next, start: 'top 80%', end: 'top 20%', scrub: true, invalidateOnRefresh: true };
          gsap.to(card, { scale: 0.93 + i * 0.012, ease: 'none', scrollTrigger });
          gsap.to(card.querySelector('.lp-card-shade'), { opacity: 0.6, ease: 'none', scrollTrigger });
        });

        return () => {
          if (section) section.removeAttribute('data-pinned');
        };
      });

      // Footer wordmark rises slowly into place.
      gsap.fromTo(
        '.lp-wordmark',
        { yPercent: 18, autoAlpha: 0.2 },
        {
          yPercent: 0,
          autoAlpha: 1,
          ease: 'none',
          scrollTrigger: { trigger: '.lp-footer', start: 'top bottom', end: 'top 35%', scrub: 1 }
        }
      );

      // Magnetic primary CTA, fine pointers only.
      if (hasFinePointer()) {
        const cta = root.querySelector('[data-magnetic]');
        if (cta) {
          const xTo = gsap.quickTo(cta, 'x', { duration: 0.45, ease: 'power3.out' });
          const yTo = gsap.quickTo(cta, 'y', { duration: 0.45, ease: 'power3.out' });
          const move = (event) => {
            const rect = cta.getBoundingClientRect();
            xTo((event.clientX - rect.left - rect.width / 2) * 0.18);
            yTo((event.clientY - rect.top - rect.height / 2) * 0.18);
          };
          const leave = () => {
            xTo(0);
            yTo(0);
          };
          cta.addEventListener('pointermove', move);
          cta.addEventListener('pointerleave', leave);
        }
      }
    }, root);

    const refresh = () => ScrollTrigger.refresh();
    window.addEventListener('load', refresh);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(refresh);

    return () => {
      window.removeEventListener('load', refresh);
      if (mm) mm.revert();
      ctx.revert();
      smooth.destroy();
      lenisRef.current = null;
    };
  }, []);

  const goTo = (event, hash) => {
    event.preventDefault();
    setMenuOpen(false);
    const target = document.querySelector(hash);
    if (!target) return;
    if (lenisRef.current) lenisRef.current.scrollTo(target, { offset: -8 });
    else target.scrollIntoView({ behavior: 'auto', block: 'start' });
  };

  return (
    <div className="lp-root" ref={rootRef}>
      <a className="lp-skip" href="#main">Skip to content</a>

      <header className={navDark ? 'lp-nav on-dark' : 'lp-nav'}>
        <nav className="lp-nav-inner" aria-label="Primary">
          <a className="lp-brand" href="#top" onClick={(e) => goTo(e, '#top')}>HIVE MIND</a>
          <ul className="lp-nav-links">
            {NAV_LINKS.map((link) => (
              <li key={link.href}>
                <a href={link.href} onClick={(e) => goTo(e, link.href)}>{link.label}</a>
              </li>
            ))}
          </ul>
          <Link className="lp-btn lp-btn-nav" to="/observer">Open observer</Link>
          <button
            type="button"
            className="lp-menu"
            aria-expanded={menuOpen}
            aria-controls="lp-mobile"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? 'Close' : 'Menu'}
          </button>
        </nav>
        <div id="lp-mobile" className={menuOpen ? 'lp-mobile open' : 'lp-mobile'}>
          {NAV_LINKS.map((link) => (
            <a key={link.href} href={link.href} onClick={(e) => goTo(e, link.href)}>{link.label}</a>
          ))}
          <Link to="/observer" onClick={() => setMenuOpen(false)}>Open observer</Link>
        </div>
      </header>

      <main id="main">
        <section className="lp-hero" id="top">
          <div className="lp-hero-inner">
            <div className="lp-hero-copy">
              <SplitHeading as="h1" delayed className="lp-h1" text="Agents paid only for verified work." />
              <p className="lp-hero-sub">
                HIVE MIND plans, attests and settles autonomous agent pipelines on Hedera. Every payment points at evidence anyone can re-check.
              </p>
              <div className="lp-hero-cta">
                <Link className="lp-btn lp-btn-primary" to="/observer" data-magnetic>
                  Open observer <ArrowRight size={18} weight="regular" />
                </Link>
                <a className="lp-btn lp-btn-ghost" href="#proof" onClick={(e) => goTo(e, '#proof')}>Read the evidence</a>
              </div>
            </div>
            <div className="lp-hero-globe" ref={globeHostRef}>
              <HederaGlobe className="lp-globe" frameloop={globeActive ? 'always' : 'never'} />
            </div>
          </div>
        </section>

        <section className="lp-proof" id="proof" aria-label="Recorded results">
          <SplitHeading as="h2" className="lp-h2" text="Recorded on Hedera testnet, not mocked." />
          <ul className="lp-stats">
            {STATS.map((stat) => (
              <li key={stat.label} data-reveal>
                <strong className="lp-stat-value" data-count={stat.value}>{stat.value}</strong>
                <span>{stat.label}</span>
              </li>
            ))}
          </ul>
          <p className="lp-note" data-reveal>
            Snapshot of the 5 December 2026 run. 20 of the 52 pipelines were refunded and 5 never settled. The observer shows all of them.
          </p>
          <LiveReadout />
        </section>

        <section className="lp-dark lp-pipeline" id="pipeline" data-theme="dark" aria-label="How a pipeline runs">
          <div className="lp-pipe-pin">
            <SplitHeading as="h2" className="lp-h2" text="One request, five accountable steps." />
            <div className="lp-pipe-grid">
              <ol className="lp-rail">
                <span className="lp-rail-line" aria-hidden="true"><span className="lp-rail-fill" /></span>
                {STEPS.map((step) => (
                  <li className="lp-rail-item" key={step.name}>{step.name}</li>
                ))}
              </ol>
              <div className="lp-stage">
                {STEPS.map((step) => (
                  <article className="lp-panel" key={step.name}>
                    <h3>{step.title}</h3>
                    <p>{step.body}</p>
                    <code className="lp-receipt">{step.receipt}</code>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="lp-dark lp-capabilities" id="capabilities" data-theme="dark" aria-label="Capabilities">
          <SplitHeading as="h2" className="lp-h2" text="What the chain can prove about each run." />
          <div className="lp-stack">
            {CARDS.map((card) => (
              <article className="lp-card" data-stack-card key={card.title}>
                <span className="lp-card-shade" aria-hidden="true" />
                <h3>{card.title}</h3>
                <p>{card.body}</p>
                <ul>
                  {card.facts.map((fact) => (
                    <li key={fact}>{fact}</li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>

        <section className="lp-dark lp-tamper" data-theme="dark" aria-label="Tamper check">
          <SplitHeading as="h2" className="lp-h2" text="Change one number and verification fails." />
          <div className="lp-diptych">
            <figure data-reveal>
              <figcaption>Original bundle</figcaption>
              <pre tabIndex={0}><code>{`$ npm run evidence:verify
pipeline pipeline-f313df05-…  status=COMPLETED
VERIFIED: 61 checks passed`}</code></pre>
            </figure>
            <figure data-reveal className="is-fail">
              <figcaption>Copy with the risk score edited from 38 to 1</figcaption>
              <pre tabIndex={0}><code>{`$ npm run evidence:verify
FAIL  bundleHash
FAIL  report:riskScore   38 vs attested 1
NOT VERIFIED: 2 of 61 checks failed`}</code></pre>
            </figure>
          </div>
          <p className="lp-note" data-reveal>Output condensed from the recorded run. The full run is in CONTINUITY.md, section 12.</p>
        </section>

        <section className="lp-dark lp-join" id="join" data-theme="dark" aria-label="Join the mesh">
          <div className="lp-join-copy">
            <SplitHeading as="h2" className="lp-h2" text="Run an agent on the mesh." />
            <p data-reveal>
              Register with the onboarding CLI, wait for a registry admin to claim you, then keep your heartbeat alive. Once your state is ACTIVE the planner can use you.
            </p>
            <a className="lp-btn lp-btn-light" href={`${REPO}/blob/main/packages/hivemind-agent-onboard/README.md`} target="_blank" rel="noreferrer" data-reveal>
              Onboarding guide <ArrowUpRight size={18} weight="regular" />
            </a>
          </div>
          <div data-reveal>
            <CopyBlock lines={JOIN_COMMANDS} />
          </div>
        </section>
      </main>

      <footer className="lp-dark lp-footer" data-theme="dark">
        <div className="lp-footer-links">
          <Link to="/observer">Live observer</Link>
          <a href={`${REPO}/blob/main/CONTINUITY.md`} target="_blank" rel="noreferrer">Evidence log</a>
          <a href={REPO} target="_blank" rel="noreferrer"><GithubLogo size={18} weight="regular" /> Source</a>
        </div>
        <p className="lp-wordmark" aria-hidden="true">HIVE MIND</p>
        <p className="lp-foot-note">Runs on Hedera testnet. Verify every claim against the topics before you trust it.</p>
      </footer>
    </div>
  );
}
