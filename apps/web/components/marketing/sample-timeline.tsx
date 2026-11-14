'use client';

import type { RunEvent } from '@agent-os/types';
import { useEffect, useState } from 'react';

import { RunTimeline } from '@/components/run-timeline';

/**
 * The console's own timeline component, on the landing page, fed the sample
 * run from the hero as `run_events`.
 *
 * Not a screenshot and not a mock-up: it is the same component the run page
 * renders, so every row opens the same tool inspector with the exact input and
 * output. Built in the browser because the events carry Date objects.
 */
const BASE = Date.UTC(2026, 10, 14, 20, 29, 55);

const RAW: [number, string, Record<string, unknown>][] = [
  [0, 'run_started', { agentId: 'sample', model: 'openai/gpt-oss-120b', iteration: 0 }],
  [200, 'planning', { iteration: 1, message: 'Calling the model' }],
  [
    1100,
    'delegation_started',
    {
      iteration: 1,
      depth: 0,
      tasks: [
        { agent: 'Researcher', task: 'Find what changed in agent frameworks this quarter.' },
        { agent: 'Analyst', task: 'Compare them against the notes in the knowledge base.' },
      ],
    },
  ],
  [
    1600,
    'tool_call',
    {
      iteration: 1,
      toolCallId: 'c1',
      name: 'web_search',
      arguments: { query: 'agent framework releases Q3 2026', maxResults: 5 },
    },
  ],
  [
    2012,
    'tool_result',
    {
      iteration: 1,
      toolCallId: 'c1',
      name: 'web_search',
      ok: true,
      durationMs: 412,
      result: { results: 5, top: 'Release notes: tool calling and streaming changes' },
    },
  ],
  [
    2100,
    'tool_call',
    {
      iteration: 1,
      toolCallId: 'c2',
      name: 'knowledge_search',
      arguments: { query: 'framework evaluation notes', topK: 4 },
    },
  ],
  [
    2288,
    'tool_result',
    {
      iteration: 1,
      toolCallId: 'c2',
      name: 'knowledge_search',
      ok: true,
      durationMs: 188,
      result: { chunks: 4, sources: ['evaluation-notes.md', 'q2-review.pdf'] },
    },
  ],
  [
    4900,
    'delegation_completed',
    {
      iteration: 1,
      depth: 0,
      results: [
        { agent: 'Researcher', ok: true, iterations: 3 },
        { agent: 'Analyst', ok: true, iterations: 2 },
      ],
    },
  ],
  [5100, 'planning', { iteration: 2, message: 'Calling the model' }],
  [
    8200,
    'tool_call',
    {
      iteration: 2,
      toolCallId: 'c3',
      name: 'create_artifact',
      arguments: { kind: 'pdf', name: 'market-summary.pdf', title: 'Agent frameworks, Q3' },
    },
  ],
  [8210, 'approval_requested', { iteration: 2, toolCallId: 'c3', name: 'create_artifact' }],
  [
    21400,
    'approval_resolved',
    { iteration: 2, toolCallId: 'c3', approved: true, status: 'approved' },
  ],
  [
    23300,
    'tool_result',
    {
      iteration: 2,
      toolCallId: 'c3',
      name: 'create_artifact',
      ok: true,
      durationMs: 1900,
      result: { artifactId: 'art_7f2c', bytes: 48211 },
    },
  ],
  [
    26800,
    'run_completed',
    {
      output: 'The summary is attached as market-summary.pdf.',
      iterations: 3,
      usage: {
        promptTokens: 25236,
        completionTokens: 2870,
        totalTokens: 28106,
        estimatedCostUsd: 0.0036716,
      },
    },
  ],
];

const EVENTS = RAW.map(
  ([offset, type, data], index) =>
    ({
      id: `e${index}`,
      workspaceId: 'sample',
      runId: 'sample',
      seq: index,
      type,
      data,
      createdAt: new Date(BASE + offset),
    }) as unknown as RunEvent,
);

/**
 * Rendered after mount only. The timeline prints times in the reader's own
 * locale and time zone, which the server cannot know; rendering it there gave
 * "1:59:55 am" on one side and "01:59:55" on the other, and React discarded
 * the whole page's server HTML over the mismatch. The placeholder holds the
 * same height so nothing below it jumps when the rows arrive.
 */
export function SampleTimeline() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (!mounted) return <div className="h-[34rem]" aria-hidden />;
  return <RunTimeline events={EVENTS} />;
}
