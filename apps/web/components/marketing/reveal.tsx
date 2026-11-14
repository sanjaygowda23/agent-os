'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Turns on the entrance of every `[data-reveal]` element as it scrolls in.
 *
 * One observer for the whole public shell rather than a wrapper component per
 * element: the pages stay server components, and the markup stays ordinary
 * HTML with one attribute. Each element is revealed once and then unobserved,
 * so a long page ends up observing nothing.
 */
export function Reveal() {
  const pathname = usePathname();

  useEffect(() => {
    const pending = document.querySelectorAll<HTMLElement>('[data-reveal]:not(.is-in)');
    if (!('IntersectionObserver' in window)) {
      pending.forEach((el) => el.classList.add('is-in'));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add('is-in');
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.05 },
    );
    pending.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [pathname]);

  return null;
}

/**
 * Glides to a section when a link points at it on the page already open
 * ("/#ledger" while on "/"), instead of jumping.
 *
 * Done per click rather than with `scroll-behavior: smooth` on <html>: the
 * global rule also animates the router's jump to the top on every page
 * change, which reads as the page sliding away. Respects reduced motion, and
 * leaves the hash in the address bar so the link can still be shared.
 */
export function SmoothAnchors() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey) return;
      const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href*="#"]');
      if (!link) return;
      const url = new URL(link.href, window.location.href);
      if (url.pathname !== window.location.pathname || !url.hash) return;
      const target = document.getElementById(decodeURIComponent(url.hash.slice(1)));
      if (!target) return;

      event.preventDefault();
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      history.replaceState(null, '', url.hash);
    };
    // Capture phase: next/link handles the click in React's own listener and
    // jumps to the hash itself, unless the click is already marked handled.
    // Listening first, and marking it, is what lets the glide happen at all.
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  return null;
}

/**
 * The loop reader's scroll link: inks the line of the loop the reader has
 * scrolled to. Looks its target up by id so the listing itself can stay
 * server-rendered.
 */
export function LoopScroll({ targetId, lines }: { targetId: string; lines: number }) {
  useEffect(() => {
    const root = document.getElementById(targetId);
    if (!root) return;
    const rows = root.querySelectorAll<HTMLElement>('.loop-line');
    let frame = 0;

    const update = () => {
      frame = 0;
      const rect = root.getBoundingClientRect();
      const start = window.innerHeight * 0.8;
      const end = window.innerHeight * 0.25;
      const progress = (start - rect.top) / (start - end + rect.height * 0.4);
      const active = Math.min(lines - 1, Math.max(0, Math.floor(progress * lines)));
      rows.forEach((row, index) => {
        row.dataset.on = String(index === active);
      });
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [targetId, lines]);

  return null;
}
