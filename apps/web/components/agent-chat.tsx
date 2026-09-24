'use client';

/**
 * Streaming chat against one agent (roadmap Section 3, Phase 1: "Chat
 * interface and conversation history", "Streaming responses", "Run
 * cancellation").
 *
 * The full execution timeline and tool inspector are Section 12 UI that
 * Step 9 builds; what is here is the live view the runtime needs to be
 * demonstrable — deltas as they arrive, tool activity, tokens and cost.
 */
import type { Agent, RunEventData, RuntimeStreamEvent } from '@agent-os/types';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';

import { ApprovalQueue } from '@/components/approval-queue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { agentKeys, useCancelRun, useConversation } from '@/lib/agents';
import { startRunStream } from '@/lib/run-stream';
import { useWorkspaceStore } from '@/stores/workspace-store';

interface ActivityLine {
  kind: 'planning' | 'tool_call' | 'tool_result' | 'delegation' | 'approval';
  text: string;
  ok?: boolean;
}

export function AgentChat({ agent }: { agent: Agent }) {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const queryClient = useQueryClient();
  const cancelRun = useCancelRun();

  const [conversationId, setConversationId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [streamed, setStreamed] = useState('');
  const [activity, setActivity] = useState<ActivityLine[]>([]);
  const [usage, setUsage] = useState<RunEventData['usage'] | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const { data: conversation } = useConversation(conversationId);

  const handleEvent = useCallback((event: RuntimeStreamEvent) => {
    switch (event.type) {
      case 'planning': {
        const data = event.data as RunEventData['planning'];
        setActivity((lines) => [
          ...lines,
          { kind: 'planning', text: `Step ${data.iteration}: ${data.message}` },
        ]);
        break;
      }
      case 'message_delta': {
        const data = event.data as RunEventData['message_delta'];
        setStreamed((text) => text + data.delta);
        break;
      }
      case 'tool_call': {
        const data = event.data as RunEventData['tool_call'];
        setActivity((lines) => [
          ...lines,
          { kind: 'tool_call', text: `Calling ${data.name}(${JSON.stringify(data.arguments)})` },
        ]);
        break;
      }
      case 'tool_result': {
        const data = event.data as RunEventData['tool_result'];
        setActivity((lines) => [
          ...lines,
          {
            kind: 'tool_result',
            ok: data.ok,
            text: data.ok
              ? `${data.name} returned in ${data.durationMs}ms`
              : `${data.name} failed: ${data.error}`,
          },
        ]);
        break;
      }
      case 'delegation_started': {
        const data = event.data as RunEventData['delegation_started'];
        const names = data.tasks.map((entry) => entry.agent).join(', ');
        setActivity((lines) => [
          ...lines,
          {
            kind: 'delegation',
            text:
              data.tasks.length > 1
                ? `Delegating to ${names} in parallel`
                : `Delegating to ${names}`,
          },
        ]);
        break;
      }
      case 'delegation_completed': {
        const data = event.data as RunEventData['delegation_completed'];
        for (const entry of data.results) {
          setActivity((lines) => [
            ...lines,
            {
              kind: 'delegation',
              ok: entry.ok,
              text: entry.ok
                ? `${entry.agent} reported back after ${entry.iterations} step${
                    entry.iterations === 1 ? '' : 's'
                  }`
                : `${entry.agent} failed: ${entry.error ?? 'unknown error'}`,
            },
          ]);
        }
        break;
      }
      case 'approval_requested': {
        const data = event.data as RunEventData['approval_requested'];
        setActivity((lines) => [
          ...lines,
          { kind: 'approval', text: `Waiting for approval to use ${data.name}` },
        ]);
        break;
      }
      case 'approval_resolved': {
        const data = event.data as RunEventData['approval_resolved'];
        setActivity((lines) => [
          ...lines,
          {
            kind: 'approval',
            ok: data.approved,
            text: data.approved ? 'Approved — continuing' : 'Denied',
          },
        ]);
        break;
      }
      case 'usage':
        setUsage(event.data as RunEventData['usage']);
        break;
      case 'run_failed':
        setError((event.data as RunEventData['run_failed']).error);
        break;
      case 'run_cancelled':
        setError('Run cancelled.');
        break;
      default:
        break;
    }
  }, []);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!workspaceId || !input.trim() || running) return;

    const message = input.trim();
    setInput('');
    setStreamed('');
    setActivity([]);
    setUsage(null);
    setError(null);
    setRunning(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await startRunStream({
        workspaceId,
        agentId: agent.id,
        conversationId: conversationId ?? undefined,
        message,
        signal: controller.signal,
        onAccepted: (info) => {
          setRunId(info.runId);
          setConversationId(info.conversationId);
        },
        onEvent: handleEvent,
      });
    } catch (streamError) {
      setError((streamError as Error).message);
    } finally {
      setRunning(false);
      abortRef.current = null;

      // Reload the persisted conversation, so what is shown matches what the
      // API actually stored.
      void queryClient.invalidateQueries({
        queryKey: agentKeys.conversation(workspaceId, conversationId ?? ''),
      });
      void queryClient.invalidateQueries({ queryKey: agentKeys.runs(workspaceId, agent.id) });
    }
  };

  const stop = () => {
    if (runId) cancelRun.mutate(runId);
    abortRef.current?.abort();
  };

  const stored = conversation?.messages ?? [];

  return (
    <div className="flex h-[calc(100vh-14rem)] flex-col gap-4">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto rounded-lg border p-4">
        {stored.length === 0 && !streamed && !running ? (
          <p className="text-sm text-muted-foreground">
            Send a message to start a run. Each run is recorded on the Runs tab.
          </p>
        ) : null}

        {stored
          .filter((message) => message.role === 'user' || message.role === 'assistant')
          .map((message) => (
            <div key={message.id} className="space-y-1">
              <p className="text-xs font-medium uppercase text-muted-foreground">
                {message.role}
              </p>
              <p className="whitespace-pre-wrap text-sm">{message.content}</p>
            </div>
          ))}

        {activity.length > 0 ? (
          <div className="space-y-1 rounded-md bg-muted/50 p-3">
            {activity.map((line, index) => (
              <p
                key={index}
                className={
                  line.ok === false
                    ? 'text-xs text-destructive'
                    : line.kind === 'delegation'
                      ? 'text-xs font-medium text-blue-700 dark:text-blue-300'
                      : 'text-xs text-muted-foreground'
                }
              >
                {line.text}
              </p>
            ))}
          </div>
        ) : null}

        {streamed ? (
          <div className="space-y-1">
            <p className="text-xs font-medium uppercase text-muted-foreground">assistant</p>
            <p className="whitespace-pre-wrap text-sm">{streamed}</p>
          </div>
        ) : null}

        {/* A paused run is decided here, without leaving the conversation. */}
        <ApprovalQueue compact />

        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </div>

      {usage ? (
        <p className="text-xs text-muted-foreground">
          {usage.totalTokens.toLocaleString()} tokens · est. $
          {usage.estimatedCostUsd.toFixed(6)}
        </p>
      ) : null}

      <form onSubmit={send} className="flex gap-2">
        <Input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={running ? 'Running…' : 'Send a message'}
          disabled={running}
        />
        {running ? (
          <Button type="button" variant="destructive" onClick={stop}>
            Stop
          </Button>
        ) : (
          <Button type="submit" disabled={!input.trim()}>
            Send
          </Button>
        )}
      </form>
    </div>
  );
}
