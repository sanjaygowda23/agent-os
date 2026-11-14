'use client';

import { Check, RotateCcw, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { RunStackScene, type Plate, type PlateKind } from '@/components/run-stack-scene';
import { Button } from '@/components/ui/button';
import { useRolling } from '@/lib/use-rolling';

import { PRICE_IN, PRICE_OUT } from './run-data';

/**
 * The hero: one run, drawn as the stack of steps it is, stopped where the
 * product stops it.
 *
 * The run builds itself up to `create_artifact`, a write tool, and then
 * waits, exactly as a gated call does in the console. The visitor's Approve
 * or Deny is what finishes it. Nothing here is a recording: the token counts
 * are fixed sample figures, and the cost line is computed from them with the
 * same rule the runtime uses, accumulate at full precision and round once.
 *
 * The cost and token figures roll up as the plates land, so "priced per
 * step" happens in front of the visitor instead of being claimed at them.
 */

interface Step {
  id: string;
  kind: PlateKind;
  label: string;
  note: string;
  half?: 'l' | 'r';
  tin?: number;
  tout?: number;
}

const BEFORE: Step[] = [
  { id: 'start', kind: 'run', label: 'run_started', note: 'supervisor' },
  { id: 'm1', kind: 'model', label: 'model call', note: 'plans', tin: 1840, tout: 212 },
  { id: 'res', kind: 'agent', label: 'Researcher', note: '', half: 'l', tin: 3120, tout: 488 },
  { id: 'ana', kind: 'agent', label: 'Analyst', note: '', half: 'r', tin: 2960, tout: 401 },
  { id: 'web', kind: 'tool', label: 'web_search', note: 'read · 412 ms' },
  { id: 'know', kind: 'tool', label: 'knowledge_search', note: 'read · 188 ms' },
  { id: 'm2', kind: 'model', label: 'model call', note: 'reconciles', tin: 9804, tout: 1206 },
];

const GATE: Step = { id: 'gate', kind: 'gate', label: 'create_artifact', note: 'write' };

const AFTER_APPROVE: Step[] = [
  { id: 'm3', kind: 'model', label: 'model call', note: 'answers', tin: 7512, tout: 563 },
  { id: 'done', kind: 'done', label: 'run_completed', note: 'with the PDF' },
];

const AFTER_DENY: Step[] = [
  { id: 'm3', kind: 'model', label: 'model call', note: 'answers', tin: 7388, tout: 498 },
  { id: 'done', kind: 'done', label: 'run_completed', note: 'no file written' },
];

type Decision = 'waiting' | 'approved' | 'denied';

/** Matches the CSS: the first plate lands 250ms in, one every 120ms after. */
const LAND_START = 250;
const LAND_EVERY = 120;

export function RunStack() {
  const [decision, setDecision] = useState<Decision>('waiting');
  /** Bumped by "Run it again": a new key rebuilds the stack from nothing. */
  const [take, setTake] = useState(0);
  /** How many of the steps have landed, so the ticker counts only those. */
  const [landed, setLanded] = useState(0);

  const steps = useMemo(() => {
    if (decision === 'approved') return [...BEFORE, GATE, ...AFTER_APPROVE];
    if (decision === 'denied') return [...BEFORE, GATE, ...AFTER_DENY];
    return [...BEFORE, GATE];
  }, [decision]);

  /* Follow the build: one more step counted each time a plate lands. */
  useEffect(() => {
    if (landed >= steps.length) return;
    const first = landed === 0 && decision === 'waiting';
    const timer = window.setTimeout(
      () => setLanded((n) => n + 1),
      first ? LAND_START + 400 : LAND_EVERY,
    );
    return () => window.clearTimeout(timer);
  }, [landed, steps.length, decision]);

  const totals = useMemo(() => {
    let tin = 0;
    let tout = 0;
    for (const step of steps.slice(0, landed)) {
      tin += step.tin ?? 0;
      tout += step.tout ?? 0;
    }
    return { tokens: tin + tout, cost: tin * PRICE_IN + tout * PRICE_OUT };
  }, [steps, landed]);

  const tokens = useRolling(totals.tokens, 500);
  const cost = useRolling(totals.cost, 500);

  const plates: Plate[] = steps.map((step) => ({
    id: step.id,
    kind: step.kind,
    label: step.label,
    note: step.note,
    half: step.half,
    state:
      step.kind === 'gate'
        ? decision === 'waiting'
          ? 'held'
          : decision === 'denied'
            ? 'denied'
            : 'placed'
        : 'placed',
  }));

  const replay = () => {
    setDecision('waiting');
    setLanded(0);
    setTake((n) => n + 1);
  };

  return (
    <div className="relative">
      <RunStackScene
        plates={plates}
        replayKey={take}
        unfold
        label="A run drawn as a stack of steps. It is paused at create_artifact, a write tool, waiting for approval."
        className="h-[26rem] sm:h-[32rem] xl:h-[36rem]"
      />

      {/* The approval card, in the shape the console renders it. */}
      <div
        data-ui
        className="relative mx-auto mt-2 w-full max-w-[26rem] rounded-lg bg-card p-4 text-card-foreground"
      >
        <div className="flex items-baseline justify-between gap-4">
          <p className="text-sm font-medium">
            {decision === 'waiting' ? (
              <>
                <code className="font-mono">create_artifact</code> is waiting for you
              </>
            ) : decision === 'approved' ? (
              <>Approved. The run finished with the PDF.</>
            ) : (
              <>Denied. The model answered without writing a file.</>
            )}
          </p>
          <span
            className={`shrink-0 text-xs font-medium ${
              decision === 'waiting' ? 'text-signal' : 'text-success'
            }`}
          >
            {decision === 'waiting' ? 'Paused' : 'Completed'}
          </span>
        </div>

        <pre className="mt-3 overflow-x-auto rounded bg-background px-3 py-2.5 font-mono text-xs leading-relaxed text-muted-foreground">
          {`{ "kind": "pdf", "name": "market-summary.pdf" }`}
        </pre>

        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="tabular text-xs text-muted-foreground">
            {Math.round(tokens).toLocaleString('en-US')} tokens · est. ${cost.toFixed(6)}
          </p>
          {/* Announced once per decision, not on every frame of the roll. */}
          <p className="sr-only" aria-live="polite">
            {decision === 'waiting'
              ? ''
              : `${totals.tokens.toLocaleString('en-US')} tokens, estimated $${totals.cost.toFixed(6)}`}
          </p>

          {decision === 'waiting' ? (
            <div className="flex shrink-0 gap-2">
              <Button size="sm" variant="ghost" onClick={() => setDecision('denied')}>
                <X />
                Deny
              </Button>
              <Button size="sm" variant="signal" onClick={() => setDecision('approved')}>
                <Check />
                Approve
              </Button>
            </div>
          ) : (
            <Button size="sm" variant="ghost" onClick={replay} className="shrink-0">
              <RotateCcw />
              Run it again
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
