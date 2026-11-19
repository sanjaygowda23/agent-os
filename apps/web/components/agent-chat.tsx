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
import {
  MAX_UPLOAD_BYTES,
  type Agent,
  type RunEventData,
  type RuntimeStreamEvent,
} from '@agent-os/types';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowUp,
  Bot,
  MessageSquarePlus,
  Paperclip,
  Sparkles,
  Square,
  User,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { ApprovalQueue } from '@/components/approval-queue';
import { Markdown } from '@/components/markdown';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { agentKeys, useCancelRun, useConversation, useConversations } from '@/lib/agents';
import { startRunStream } from '@/lib/run-stream';
import { attachmentNote, formatBytes, useUploadAttachment, type Upload } from '@/lib/uploads';
import { cn, formatCost } from '@/lib/utils';
import { useWorkspaceStore } from '@/stores/workspace-store';

interface ActivityLine {
  kind: 'planning' | 'tool_call' | 'tool_result' | 'delegation' | 'approval';
  text: string;
  ok?: boolean;
}

export function AgentChat({
  agent,
  initialConversationId = null,
}: {
  agent: Agent;
  /** Open this thread instead of the agent's most recent one. */
  initialConversationId?: string | null;
}) {
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const queryClient = useQueryClient();
  const cancelRun = useCancelRun();
  const upload = useUploadAttachment();

  const [conversationId, setConversationId] = useState<string | null>(initialConversationId);
  /**
   * The message being sent, shown before the server has stored it.
   *
   * `conversation` only reloads once the run finishes, so without this the
   * transcript sat on the previous exchange for the whole run — you would
   * send a second question and still be looking at the first one.
   */
  const [pending, setPending] = useState<string | null>(null);
  /**
   * Set when the user deliberately starts a blank chat.
   *
   * Without it the effect below would immediately re-adopt the conversation
   * they just stepped away from, and "New chat" would appear to do nothing.
   */
  const [startedFresh, setStartedFresh] = useState(false);
  const [input, setInput] = useState('');
  const [streamed, setStreamed] = useState('');
  const [activity, setActivity] = useState<ActivityLine[]>([]);
  const [usage, setUsage] = useState<RunEventData['usage'] | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * Files already in storage, waiting to be named in the next message.
   *
   * They are uploaded on selection rather than on send, so a slow upload
   * happens while the question is still being typed — and so a failure is
   * visible before the run starts, not halfway through one.
   */
  const [attachments, setAttachments] = useState<Upload[]>([]);
  const [dragging, setDragging] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  /**
   * The live conversation id, for the cleanup in `send`.
   *
   * `conversationId` there is captured from the render that created the
   * handler, so on the first message it is still null when the run ends and
   * the wrong query gets invalidated.
   */
  const conversationRef = useRef<string | null>(initialConversationId);

  /**
   * Ids of the stored messages that existed when the pending one was sent.
   *
   * The API stores the user's message as the run starts, so any refetch
   * mid-run (the new conversation id arriving, a window refocus) brings it
   * back while `pending` still holds it, and the question showed twice. A
   * stored user message outside this set is the pending one, landed.
   */
  const sentAgainstRef = useRef<Set<string>>(new Set());

  const { data: conversation } = useConversation(conversationId);
  const { data: conversations } = useConversations(agent.id);

  /**
   * Pick up where this agent left off.
   *
   * The chat unmounts when you switch to Runs or Tools, taking
   * `conversationId` with it — so coming back showed an empty transcript and
   * the next message opened a *new* conversation, stranding the old one. The
   * history is on the server; adopt the most recent one for this agent.
   * The list is ordered by `updatedAt` descending.
   */
  useEffect(() => {
    if (startedFresh || conversationId || !conversations?.length) return;
    const latest = conversations[0]!.id;
    conversationRef.current = latest;
    setConversationId(latest);
  }, [conversations, conversationId, startedFresh]);

  /**
   * Begin a new thread with this agent.
   *
   * Nothing is created here. The run endpoint opens a conversation when it is
   * given no id, so a blank slate plus the next message is enough — and an
   * abandoned blank chat leaves no empty row behind.
   */
  /** Open one of this agent's earlier threads. */
  const openConversation = (id: string) => {
    if (running || id === conversationId) return;
    setStartedFresh(false);
    conversationRef.current = id;
    setConversationId(id);
    setPending(null);
    setStreamed('');
    setActivity([]);
    setUsage(null);
    setError(null);
    setRunId(null);
    setAttachments([]);
  };

  const newChat = () => {
    if (running) return;
    setStartedFresh(true);
    conversationRef.current = null;
    setConversationId(null);
    setPending(null);
    setStreamed('');
    setActivity([]);
    setUsage(null);
    setError(null);
    setRunId(null);
    setAttachments([]);
  };

  /**
   * Take files from the picker or a drop.
   *
   * Sequential rather than parallel: three at once would race for the same
   * name, and the API picks a free one per request. A local size check first,
   * so a 50 MB file is refused instantly instead of after the upload.
   */
  const addFiles = async (files: FileList | File[]) => {
    const chosen = Array.from(files);
    if (chosen.length === 0) return;

    setError(null);

    for (const file of chosen) {
      if (file.size > MAX_UPLOAD_BYTES) {
        setError(
          `${file.name} is ${formatBytes(file.size)}. Files must be under ${formatBytes(
            MAX_UPLOAD_BYTES,
          )}.`,
        );
        continue;
      }

      try {
        const result = await upload.mutateAsync(file);
        setAttachments((current) => [...current, result]);
      } catch (uploadError) {
        setError(`${file.name} could not be uploaded: ${(uploadError as Error).message}`);
      }
    }
  };

  /**
   * Remove an attachment from the next message.
   *
   * The file stays in storage. It is already in the workspace's file area and
   * the agent can be pointed at it later; deleting someone's upload because
   * they changed their mind about one message would be the surprising choice.
   */
  const removeAttachment = (path: string) =>
    setAttachments((current) => current.filter((entry) => entry.path !== path));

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
    const typed = input.trim();
    if (!workspaceId || running || (!typed && attachments.length === 0)) return;

    // The attachment paths ride along in the message itself. The agent
    // already has file tools pointed at this workspace, so telling it where
    // the file is turns an upload into something it can act on without a new
    // tool or a change to the run protocol.
    const note = attachmentNote(attachments);
    const message = [typed, note].filter(Boolean).join('\n\n');

    setInput('');
    setAttachments([]);
    sentAgainstRef.current = new Set((conversation?.messages ?? []).map((entry) => entry.id));
    setPending(message);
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
          conversationRef.current = info.conversationId;
          setConversationId(info.conversationId);
          // It has a thread now, so resuming it later is the right behaviour.
          setStartedFresh(false);
        },
        onEvent: handleEvent,
      });
    } catch (streamError) {
      setError((streamError as Error).message);
    } finally {
      setRunning(false);
      abortRef.current = null;

      // Reload the persisted conversation, so what is shown matches what the
      // API actually stored. The ref, not the closure: on a first message the
      // id only exists once the run has been accepted.
      await queryClient.invalidateQueries({
        queryKey: agentKeys.conversation(workspaceId, conversationRef.current ?? ''),
      });
      void queryClient.invalidateQueries({
        queryKey: agentKeys.conversations(workspaceId, agent.id),
      });
      void queryClient.invalidateQueries({ queryKey: agentKeys.runs(workspaceId, agent.id) });

      // Only now is the stored transcript authoritative, so the optimistic
      // copies can go without anything flickering out and back.
      //
      // Both of them: the streamed text was previously only reset at the
      // start of the *next* send, so once the conversation reloaded the
      // assistant reply rendered twice - once from the stored message and
      // once from the buffer still holding the same words.
      setPending(null);
      setStreamed('');
      setActivity([]);
    }
  };

  const stop = () => {
    if (runId) cancelRun.mutate(runId);
    abortRef.current?.abort();
  };

  const stored = conversation?.messages ?? [];
  // An assistant turn that only called tools has no text; shown, it was an
  // empty "Assistant" bubble above the real answer.
  const visible = stored.filter(
    (message) =>
      message.role === 'user' || (message.role === 'assistant' && message.content.trim() !== ''),
  );
  const pendingStored =
    pending !== null &&
    stored.some((message) => message.role === 'user' && !sentAgainstRef.current.has(message.id));
  const showPending = pending !== null && !pendingStored;
  const empty = visible.length === 0 && !showPending && !streamed && !running;

  // Only worth offering once there is something to leave behind.
  const canStartNew = Boolean(conversationId) && visible.length > 0;
  const threads = conversations ?? [];

  return (
    <div className="flex h-[calc(100vh-17rem)] min-h-[26rem] flex-col gap-3">
      {canStartNew || threads.length > 1 ? (
        <div className="flex items-center justify-between gap-3">
          {/*
            Which thread you are in was otherwise invisible, and there was no
            way back into an older one — the Conversations page could list
            them but only ever reopened the latest.
          */}
          {threads.length > 1 ? (
            <Select
              value={conversationId ?? ''}
              onChange={(event) => openConversation(event.target.value)}
              disabled={running}
              aria-label="Conversation"
              className="h-8 max-w-xs text-xs"
            >
              {!conversationId ? <option value="">New conversation</option> : null}
              {threads.map((thread) => (
                <option key={thread.id} value={thread.id}>
                  {thread.title}
                </option>
              ))}
            </Select>
          ) : (
            <p className="truncate text-xs text-muted-foreground">
              {conversation?.conversation?.title ? (
                <>
                  Continuing{' '}
                  <span className="text-foreground">{conversation.conversation.title}</span>
                </>
              ) : (
                'Continuing the most recent conversation.'
              )}
            </p>
          )}

          <Button variant="outline" size="sm" onClick={newChat} disabled={running || !canStartNew}>
            <MessageSquarePlus />
            New chat
          </Button>
        </div>
      ) : null}

      {/*
        Dropping onto the transcript, which is the large obvious target. The
        dragover handler must call preventDefault or the browser navigates to
        the file instead of letting the page have it.
      */}
      <div
        onDragOver={(event) => {
          if (running) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          // Fires for every child the pointer crosses; only the boundary of
          // the drop zone itself should clear the highlight.
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (!running) void addFiles(event.dataTransfer.files);
        }}
        className={cn(
          'min-h-0 flex-1 space-y-5 overflow-y-auto rounded-xl border bg-card p-5 shadow-subtle transition-colors',
          dragging ? 'border-primary bg-primary-subtle' : 'border-border',
        )}
      >
        {empty ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <span className="grid size-11 place-items-center rounded-xl border border-border bg-surface text-muted-foreground shadow-subtle">
              <Sparkles className="size-5" aria-hidden />
            </span>
            <p className="mt-4 text-sm font-medium">Start a run</p>
            <p className="mt-1 max-w-xs text-sm leading-relaxed text-muted-foreground">
              Send a message and watch the agent plan, call its tools and answer. Every run is
              recorded on the Runs tab.
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              Attach a file, or drop one here, and the agent can read it.
            </p>
          </div>
        ) : null}

        {visible.map((message) => (
          <Bubble key={message.id} role={message.role}>
            {message.content}
          </Bubble>
        ))}

        {/* Shown until the stored transcript catches up and includes it. */}
        {showPending ? <Bubble role="user">{pending}</Bubble> : null}

        {/* What the agent is doing right now, between the question and the
            answer. Indented under the reply it belongs to, so the transcript
            still reads as a conversation. */}
        {activity.length > 0 ? (
          <div className="ml-11 space-y-1.5 rounded-lg border border-border bg-surface px-3.5 py-3">
            {activity.map((line, index) => (
              <p
                key={index}
                className={cn(
                  'flex items-start gap-2 text-xs leading-relaxed',
                  line.ok === false
                    ? 'text-destructive'
                    : line.kind === 'delegation'
                      ? 'font-medium text-info'
                      : 'text-muted-foreground',
                )}
              >
                <span
                  className={cn(
                    'mt-1.5 size-1 shrink-0 rounded-full',
                    line.ok === false
                      ? 'bg-destructive'
                      : line.kind === 'delegation'
                        ? 'bg-info'
                        : 'bg-muted-foreground/50',
                  )}
                  aria-hidden
                />
                {line.text}
              </p>
            ))}
            {running ? (
              <p className="flex items-center gap-2 pt-0.5 text-xs font-medium text-primary">
                <span className="pulse-dot size-1 shrink-0 rounded-full bg-current" aria-hidden />
                Working…
              </p>
            ) : null}
          </div>
        ) : null}

        {streamed ? <Bubble role="assistant">{streamed}</Bubble> : null}

        {/* A paused run is decided here, without leaving the conversation. */}
        <ApprovalQueue compact />

        {error ? (
          <p
            role="alert"
            className="rounded-lg bg-destructive-subtle px-3 py-2 text-sm text-destructive"
          >
            {error}
          </p>
        ) : null}
      </div>

      <form onSubmit={send} className="space-y-2">
        {attachments.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {attachments.map((file) => (
              <li
                key={file.path}
                className="flex items-center gap-1.5 rounded-lg border border-border bg-surface py-1 pl-2.5 pr-1 text-xs"
              >
                <Paperclip className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                <span className="max-w-[14rem] truncate font-medium">{file.name}</span>
                <span className="tabular text-muted-foreground">{formatBytes(file.bytes)}</span>
                <button
                  type="button"
                  onClick={() => removeAttachment(file.path)}
                  disabled={running}
                  aria-label={`Remove ${file.name}`}
                  className="grid size-5 place-items-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                >
                  <X className="size-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="relative flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            multiple
            className="sr-only"
            onChange={(event) => {
              if (event.target.files) void addFiles(event.target.files);
              // Reset, or picking the same file twice in a row fires nothing.
              event.target.value = '';
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="icon-lg"
            onClick={() => fileRef.current?.click()}
            disabled={running || upload.isPending}
            aria-label="Attach a file"
            title="Attach a file"
          >
            <Paperclip />
          </Button>

          <div className="relative flex-1">
            <Input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={
                running
                  ? 'Running…'
                  : upload.isPending
                    ? 'Uploading…'
                    : attachments.length > 0
                      ? 'Ask something about the attached file'
                      : 'Send a message'
              }
              disabled={running}
              className="h-11 pr-28"
              aria-label="Message"
            />
            {usage ? (
              <span className="tabular pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground">
                {usage.totalTokens.toLocaleString()} tok · {formatCost(usage.estimatedCostUsd)}
              </span>
            ) : null}
          </div>

          {running ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={stop}
              className="text-destructive hover:border-destructive/40 hover:bg-destructive-subtle"
            >
              <Square className="fill-current" />
              <span className="sr-only sm:not-sr-only">Stop</span>
            </Button>
          ) : (
            <Button
              type="submit"
              size="lg"
              disabled={(!input.trim() && attachments.length === 0) || upload.isPending}
            >
              <ArrowUp />
              <span className="sr-only sm:not-sr-only">Send</span>
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

/**
 * One turn. The avatar column is what makes a long transcript scannable — you
 * find your own question by looking down the left edge, not by reading.
 */
function Bubble({ role, children }: { role: string; children: ReactNode }) {
  const isUser = role === 'user';

  return (
    <div className="flex gap-3">
      <span
        className={cn(
          'mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border text-[11px] font-semibold',
          isUser
            ? 'border-border bg-muted text-muted-foreground'
            : 'border-primary/20 bg-primary-subtle text-primary',
        )}
        aria-hidden
      >
        {isUser ? <User className="size-4" /> : <Bot className="size-4" />}
      </span>
      <div className="min-w-0 flex-1 pt-1">
        <p className="text-xs font-medium text-muted-foreground">
          {isUser ? 'You' : 'Assistant'}
        </p>
        {isUser ? (
          // The user's own text is not Markdown; render it exactly as typed.
          <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{children}</p>
        ) : (
          <Markdown content={String(children ?? '')} className="mt-1" />
        )}
      </div>
    </div>
  );
}
