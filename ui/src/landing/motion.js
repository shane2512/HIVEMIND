import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

export { gsap, ScrollTrigger };

export function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function hasFinePointer() {
  return typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches;
}

// The one smooth-scroll engine for the page. Lenis drives its frame from the GSAP ticker so ScrollTrigger stays in sync.
// Returns a teardown function. Under reduced motion nothing is created and native scrolling is used.
export function startSmoothScroll() {
  if (prefersReducedMotion()) {
    return { lenis: null, destroy() {} };
  }

  const lenis = new Lenis({ lerp: 0.09, smoothWheel: true, wheelMultiplier: 0.9 });
  const onScroll = () => ScrollTrigger.update();
  const tick = (time) => lenis.raf(time * 1000);

  lenis.on('scroll', onScroll);
  gsap.ticker.add(tick);
  gsap.ticker.lagSmoothing(0);

  return {
    lenis,
    destroy() {
      gsap.ticker.remove(tick);
      lenis.off('scroll', onScroll);
      lenis.destroy();
    }
  };
}
