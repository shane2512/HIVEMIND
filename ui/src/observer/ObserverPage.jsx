import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import ObserverDashboard from '../ObserverDashboard';
import '../landing/landing.css';
import './observer.css';

const BACKGROUND = '#0d0f12';

export default function ObserverPage() {
  const [menuOpen, setMenuOpen] = useState(false);

  // The observer is dark all the way down, including the overscroll area behind the page.
  useEffect(() => {
    const previous = document.body.style.background;
    document.body.style.background = BACKGROUND;
    return () => {
      document.body.style.background = previous;
    };
  }, []);

  return (
    <div className="obs lp-root">
      <a className="lp-skip" href="#observer-content">Skip to content</a>

      <header className="lp-nav on-dark">
        <nav className="lp-nav-inner" aria-label="Primary">
          <Link className="lp-brand" to="/">HIVE MIND</Link>
          <ul className="lp-nav-links">
            <li><Link to="/">Overview</Link></li>
            <li><a href="#observer-content">Dashboard</a></li>
            <li>
              <a href="https://github.com/shane2512/HIVEMIND/blob/main/CONTINUITY.md" target="_blank" rel="noreferrer">Evidence log</a>
            </li>
          </ul>
          <Link className="lp-btn lp-btn-nav" to="/">Back to overview</Link>
          <button
            type="button"
            className="lp-menu"
            aria-expanded={menuOpen}
            aria-controls="obs-mobile"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? 'Close' : 'Menu'}
          </button>
        </nav>
        <div id="obs-mobile" className={menuOpen ? 'lp-mobile open' : 'lp-mobile'}>
          <Link to="/" onClick={() => setMenuOpen(false)}>Overview</Link>
          <a href="#observer-content" onClick={() => setMenuOpen(false)}>Dashboard</a>
        </div>
      </header>

      <ObserverDashboard />
    </div>
  );
}
