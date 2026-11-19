/**
 * Conversation history for a run. Pure function, so no database is needed.
 */
import { describe, expect, it } from 'vitest';

import { historyFromNewest } from '../src/services/run-request.js';

type Row = Parameters<typeof historyFromNewest>[0][number];

function msg(role: Row['role'], content: string, extra: Partial<Row> = {}): Row {
  return { role, content, toolCalls: null, toolCallId: null, toolName: null, ...extra };
}

describe('historyFromNewest', () => {
  it('returns history oldest first', () => {
    const newestFirst = [msg('assistant', 'second'), msg('user', 'first')];

    expect(historyFromNewest(newestFirst, 'next question').map((m) => m.content)).toEqual([
      'first',
      'second',
    ]);
  });

  it('drops the run input stored as the newest user message', () => {
    const newestFirst = [msg('user', 'what now?'), msg('assistant', 'hi'), msg('user', 'hello')];

    expect(historyFromNewest(newestFirst, 'what now?').map((m) => m.content)).toEqual([
      'hello',
      'hi',
    ]);
  });

  it('keeps an older user message that happens to match the input', () => {
    const newestFirst = [msg('assistant', 'answer'), msg('user', 'again')];

    expect(historyFromNewest(newestFirst, 'again')).toHaveLength(2);
  });

  it('drops tool results cut off from the call that requested them', () => {
    // The limit cut between the assistant's tool call and its results.
    const newestFirst = [
      msg('assistant', 'done'),
      msg('tool', 'result b', { toolCallId: 'b', toolName: 'web_search' }),
      msg('tool', 'result a', { toolCallId: 'a', toolName: 'web_search' }),
    ];

    const history = historyFromNewest(newestFirst, 'new');

    expect(history.map((m) => m.role)).toEqual(['assistant']);
  });

  it('keeps a complete tool exchange', () => {
    const call = [{ id: 'a', name: 'web_search', arguments: { query: 'x' } }];
    const newestFirst = [
      msg('assistant', 'answer'),
      msg('tool', 'result', { toolCallId: 'a', toolName: 'web_search' }),
      msg('assistant', '', { toolCalls: call as Row['toolCalls'] }),
      msg('user', 'search x'),
    ];

    const history = historyFromNewest(newestFirst, 'new');

    expect(history.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    expect(history[1]!.tool_calls).toEqual(call);
    expect(history[2]!.tool_call_id).toBe('a');
  });

  it('handles an empty conversation', () => {
    expect(historyFromNewest([], 'hi')).toEqual([]);
  });
});
