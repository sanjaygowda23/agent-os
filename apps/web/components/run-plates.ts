import type { RunEvent } from '@agent-os/types';

import type { Plate } from '@/components/run-stack-scene';
import { buildTimeline } from '@/components/run-timeline';

/**
 * A run's events, as plates for the 3D stack.
 *
 * Goes through `buildTimeline`, the same folding the timeline beside it uses,
 * so the picture and the list can never disagree about what happened: a tool
 * call and its result are one plate, an approval and its decision are one
 * plate.
 *
 * The stack shows the most recent `limit` steps. A long run would otherwise be
 * a tower too tall to see, and the latest steps are the ones being watched.
 */
export function platesFromEvents(events: RunEvent[], limit = 12): Plate[] {
  const plates: Plate[] = [];

  for (const entry of buildTimeline(events)) {
    switch (entry.kind) {
      case 'started':
        plates.push({
          id: entry.key,
          kind: 'run',
          label: 'run_started',
          note: entry.detail?.split(' · ')[0]?.split('/').pop(),
        });
        break;

      case 'planning':
        plates.push({ id: entry.key, kind: 'model', label: 'model call', note: entry.detail });
        break;

      case 'tool':
        plates.push({
          id: entry.key,
          kind: entry.ok === false ? 'failed' : 'tool',
          label: entry.title,
          note:
            entry.ok === undefined
              ? 'running'
              : entry.ok
                ? `${entry.durationMs ?? 0} ms`
                : 'failed',
        });
        break;

      case 'delegation': {
        // Only the start draws plates: one per sub-agent, side by side when
        // there are two, because they ran at the same time.
        const tasks = Array.isArray(entry.input) ? (entry.input as { agent: string }[]) : null;
        if (!tasks) break;
        if (tasks.length === 2) {
          plates.push({ id: `${entry.key}-l`, kind: 'agent', label: tasks[0]!.agent, half: 'l' });
          plates.push({ id: `${entry.key}-r`, kind: 'agent', label: tasks[1]!.agent, half: 'r' });
        } else {
          plates.push({
            id: entry.key,
            kind: 'agent',
            label: tasks.length === 1 ? tasks[0]!.agent : `${tasks.length} agents`,
            note: tasks.length > 1 ? 'in parallel' : undefined,
          });
        }
        break;
      }

      case 'approval': {
        const name = entry.title.replace('Waiting for approval: ', '');
        const waiting = entry.ok === undefined;
        plates.push({
          id: entry.key,
          kind: waiting || entry.ok ? 'gate' : 'failed',
          label: name,
          note: waiting ? 'waiting on you' : entry.detail,
          state: waiting ? 'held' : 'placed',
        });
        break;
      }

      case 'terminal':
        plates.push({
          id: entry.key,
          kind: entry.ok ? 'done' : 'failed',
          label: entry.ok ? 'run_completed' : entry.title === 'Cancelled' ? 'run_cancelled' : 'run_failed',
        });
        break;

      default:
        // Replies are the model's words, already shown in full below the stack.
        break;
    }
  }

  // Keep a parallel pair whole if the cut would split it.
  let start = Math.max(0, plates.length - limit);
  if (plates[start]?.half === 'r') start -= 1;
  return plates.slice(Math.max(0, start));
}

/**
 * The sample run the landing page finishes, as plates. Used on the empty
 * overview to show what a first run will look like before there is one.
 */
export const SAMPLE_PLATES: Plate[] = [
  { id: 'start', kind: 'run', label: 'run_started', note: 'supervisor' },
  { id: 'm1', kind: 'model', label: 'model call', note: 'plans' },
  { id: 'res', kind: 'agent', label: 'Researcher', half: 'l' },
  { id: 'ana', kind: 'agent', label: 'Analyst', half: 'r' },
  { id: 'web', kind: 'tool', label: 'web_search', note: '412 ms' },
  { id: 'know', kind: 'tool', label: 'knowledge_search', note: '188 ms' },
  { id: 'm2', kind: 'model', label: 'model call', note: 'reconciles' },
  { id: 'gate', kind: 'gate', label: 'create_artifact', note: 'waiting on you', state: 'held' },
];
