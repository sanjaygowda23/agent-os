'use client';

import { useEffect, useRef, type CSSProperties } from 'react';

import { cn } from '@/lib/utils';

/**
 * A run, drawn as the stack of steps it is.
 *
 * Shared by the landing page (a sample run the visitor finishes) and the run
 * page in the console (the real run, built from its `run_events`). Each step
 * is a thin plate of dark glass; the styling lives in globals.css under
 * "The run, as an object".
 *
 * Plates render server-side already in place and land by CSS, so the picture
 * is complete before hydration. Script adds three things, eased once a frame
 * and only while something is moving, each written as an inline transform on
 * the element that moves (see the note in the loop for why):
 *
 *  - the pointer tilts the stage a few degrees;
 *  - a highlight on each plate follows the pointer, as if a lamp hung over
 *    the stack;
 *  - with `unfold`, scrolling past tips the stack toward the viewer and turns
 *    it, on its way to the loop listing the landing page shows next.
 */

export type PlateKind = 'run' | 'model' | 'agent' | 'tool' | 'gate' | 'done' | 'failed';

export interface Plate {
  id: string;
  kind: PlateKind;
  label: string;
  note?: string;
  /** Two sub-agents running in parallel share a level, half each. */
  half?: 'l' | 'r';
  /** 'held' hovers and glows (waiting on a person); 'denied' slides away. */
  state?: 'placed' | 'held' | 'denied';
}

/* Marker colours on dark glass. Literal values: the stack is always dark. */
const DOT: Record<PlateKind, string> = {
  run: 'bg-[hsl(80_12%_80%)]',
  model: 'bg-[hsl(80_12%_80%)]',
  agent: 'bg-[hsl(202_80%_66%)]',
  tool: 'bg-[hsl(202_80%_66%)]',
  gate: 'bg-[hsl(150_9%_6%)]',
  done: 'bg-[hsl(150_52%_56%)]',
  failed: 'bg-[hsl(6_82%_64%)]',
};

export function RunStackScene({
  plates,
  label,
  className,
  unfold = false,
  replayKey,
}: {
  plates: Plate[];
  /** What the picture shows, for a screen reader. */
  label: string;
  /** Sets the scene's height; the stack sits on its lower part. */
  className?: string;
  /** Fan the stack out as the page scrolls past it. */
  unfold?: boolean;
  /** Change it to rebuild the stack from nothing. */
  replayKey?: number | string;
}) {
  const sceneRef = useRef<HTMLDivElement>(null);

  /*
   * Plates present on the first render build up in order; plates that arrive
   * later (a live run) land at once. Remembered per replay.
   */
  const initial = useRef<{ key: unknown; ids: Set<string> } | null>(null);
  if (!initial.current || initial.current.key !== replayKey) {
    initial.current = { key: replayKey, ids: new Set(plates.map((plate) => plate.id)) };
  }

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const target = { rx: 0, rz: 0, lx: 30, ly: 20, open: 0 };
    const now = { ...target };
    let frame = 0;

    /*
     * The stage's scale comes from the stylesheet's breakpoints. Read once
     * and on resize, never per frame: reading computed style inside the loop
     * would force a style pass every frame.
     */
    let scale = '1';
    const readScale = () => {
      scale = getComputedStyle(scene).getPropertyValue('--s').trim() || '1';
    };
    readScale();

    /*
     * Movement is written as transforms directly onto the elements that move:
     * one on the stage, one on each plate's highlight. An earlier version set
     * custom properties on the scene root instead, which every plate's
     * transform and background read from, so each frame restyled and
     * repainted the whole stack: measured at 4x CPU slowdown, 93% of frames
     * dropped while the pointer moved. Direct transforms stay on the
     * compositor; the same test drops under 1%.
     */
    const tick = () => {
      let moving = false;
      for (const key of Object.keys(target) as (keyof typeof target)[]) {
        const rate = key === 'open' ? 0.14 : 0.09;
        now[key] += (target[key] - now[key]) * rate;
        if (Math.abs(target[key] - now[key]) > (key === 'open' ? 0.001 : 0.02)) moving = true;
      }

      const stage = scene.querySelector<HTMLElement>('.run-stage');
      if (stage) {
        // Scrolling tips the stack toward the viewer and turns it a little.
        const rx = 58 + now.rx - now.open * 22;
        const rz = -38 + now.rz + now.open * 14;
        stage.style.transform = `scale(${scale}) rotateX(${rx.toFixed(3)}deg) rotateZ(${rz.toFixed(3)}deg)`;
      }

      // The highlight layer is twice the plate's size and centred on it, so
      // shifting it by half the pointer's offset puts its centre under the lamp.
      const glint = `translate3d(${((now.lx - 50) / 2).toFixed(2)}%, ${((now.ly - 50) / 2).toFixed(2)}%, 0)`;
      scene.querySelectorAll<HTMLElement>('.slab-glint').forEach((el) => {
        el.style.transform = glint;
      });

      frame = moving ? requestAnimationFrame(tick) : 0;
    };
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };

    const onPointer = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      target.rz = (event.clientX / window.innerWidth - 0.5) * 16;
      target.rx = (event.clientY / window.innerHeight - 0.5) * -7;
      // The lamp sits opposite the pointer's side of the screen, so moving
      // right swings the highlight across the glass toward you.
      const rect = scene.getBoundingClientRect();
      target.lx = Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100));
      target.ly = Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100));
      wake();
    };
    // Measured from the top of the page rather than from the scene, so the
    // fan starts with the first scroll and has finished by the time half the
    // stack has left the screen: the visitor sees it happen.
    const onScroll = () => {
      const rect = scene.getBoundingClientRect();
      target.open = Math.min(1, Math.max(0, window.scrollY / (rect.height * 0.75)));
      wake();
    };

    const onResize = () => {
      readScale();
      wake();
    };

    window.addEventListener('pointermove', onPointer, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    if (unfold) {
      window.addEventListener('scroll', onScroll, { passive: true });
      onScroll();
    }
    wake();
    return () => {
      window.removeEventListener('pointermove', onPointer);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
    // replayKey: a replay remounts the stage, so the loop must write to the new one.
  }, [unfold, replayKey]);

  /* Parallel halves share a level; a denied plate leaves the stack. */
  let level = 0;
  let order = 0;
  const placed = plates.map((plate, index) => {
    const mine = level;
    const sharesLevel = plate.half === 'l' && plates[index + 1]?.half === 'r';
    if (!sharesLevel && plate.state !== 'denied') level += 1;
    const isInitial = initial.current!.ids.has(plate.id);
    return { plate, level: mine, order: isInitial ? order++ : 0 };
  });

  const held = plates.some((plate) => plate.state === 'held');

  return (
    <div
      ref={sceneRef}
      className={cn('run-scene relative', unfold && 'run-scene-unfold', className)}
      role="img"
      aria-label={label}
    >
      <div key={replayKey} className="run-stage">
        <div className="slab" data-kind="base" style={vars({ '--lvl': -1 })}>
          <div className="slab-top" />
          <div className="slab-front" />
          <div className="slab-side" />
        </div>

        {/* Up to the top plate. A held gate hovers a step above its place. */}
        <div
          className="run-thread"
          style={vars({ '--levels': Math.max(0, level - (held ? 0.15 : 0.9)) })}
          aria-hidden
        />

        {placed.map(({ plate, level: lvl, order: i }) => (
          <div
            key={plate.id}
            className="slab"
            data-kind={plate.kind}
            data-half={plate.half}
            data-state={plate.state ?? 'placed'}
            style={vars({ '--lvl': lvl, '--i': i })}
          >
            {/*
              The label sits on the plate's front edge, the strip of each
              layer that stays in view when the one above hovers over it.
            */}
            <div className="slab-top flex items-end gap-2 overflow-hidden px-3 pb-2">
              <span className="slab-glint" aria-hidden />
              <span className={`relative size-1.5 shrink-0 ${DOT[plate.kind]}`} aria-hidden />
              <span className="truncate font-mono text-[11px] font-medium leading-none">
                {plate.label}
              </span>
              {plate.note ? (
                <span className="ml-auto shrink-0 text-[10px] leading-none opacity-60">
                  {plate.note}
                </span>
              ) : null}
            </div>
            <div className="slab-front" />
            <div className="slab-side" />
          </div>
        ))}
      </div>
    </div>
  );
}

function vars(values: Record<string, string | number>) {
  return values as CSSProperties;
}
