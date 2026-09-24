'use client';

/**
 * Pending approvals (roadmap Section 7; Section 3 Phase 7).
 *
 * A run is *paused* behind each of these, so the arguments are shown in full:
 * approving without seeing exactly what the tool was asked to do would make
 * the gate ceremonial. The card is deliberately the loudest thing on any page
 * it appears on — it is the one place the product asks the human to act.
 */
import { Check, ShieldQuestion, X } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useDecideApproval, usePendingApprovals } from '@/lib/operations';
import { toast } from '@/stores/toast-store';

export function ApprovalQueue({ compact = false }: { compact?: boolean }) {
  const { data: approvals, isLoading } = usePendingApprovals();
  const decide = useDecideApproval();
  const [reasons, setReasons] = useState<Record<string, string>>({});

  if (isLoading || !approvals || approvals.length === 0) {
    if (compact) return null;
    return (
      <div className="flex items-center gap-2.5 rounded-xl border border-dashed border-border bg-surface/60 px-4 py-8 text-sm text-muted-foreground">
        <Check className="size-4 text-success" aria-hidden />
        Nothing is waiting for approval.
      </div>
    );
  }

  const body = (
    <div className="space-y-3">
      {approvals.map((approval) => (
        <div
          key={approval.id}
          className="animate-scale-in overflow-hidden rounded-xl border border-warning/30 bg-warning-subtle shadow-elevated"
        >
          <div className="flex items-start gap-3 px-4 pt-4">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-warning/30 bg-card text-warning">
              <ShieldQuestion className="size-[18px]" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">
                <code className="font-mono">{approval.toolName}</code> is waiting for approval
              </p>
              <p className="tabular mt-0.5 text-xs text-warning">
                The run is paused. Expires {new Date(approval.expiresAt).toLocaleTimeString()}.
              </p>
            </div>
          </div>

          <div className="px-4 pt-3">
            <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
              Arguments
            </p>
            <pre className="mt-1.5 max-h-40 overflow-auto rounded-lg border border-border bg-card p-3 font-mono text-xs leading-relaxed">
              {JSON.stringify(approval.arguments, null, 2)}
            </pre>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-warning/20 bg-card/50 px-4 py-3">
            <Input
              placeholder="Reason (optional)"
              value={reasons[approval.id] ?? ''}
              onChange={(event) =>
                setReasons((current) => ({ ...current, [approval.id]: event.target.value }))
              }
              className="h-9 min-w-[10rem] flex-1"
              aria-label={`Reason for deciding ${approval.toolName}`}
            />
            <Button
              size="sm"
              loading={decide.isPending}
              onClick={() =>
                decide.mutate(
                  {
                    id: approval.id,
                    approved: true,
                    reason: reasons[approval.id] || undefined,
                  },
                  {
                    onSuccess: () =>
                      toast.success(
                        'Approved',
                        `${approval.toolName} is running. The run resumes.`,
                      ),
                  },
                )
              }
            >
              <Check />
              Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={decide.isPending}
              className="text-destructive hover:border-destructive/40 hover:bg-destructive-subtle"
              onClick={() =>
                decide.mutate(
                  {
                    id: approval.id,
                    approved: false,
                    reason: reasons[approval.id] || undefined,
                  },
                  {
                    onSuccess: () =>
                      toast.info(
                        'Denied',
                        `${approval.toolName} was refused. The agent is told and carries on.`,
                      ),
                  },
                )
              }
            >
              <X />
              Deny
            </Button>
          </div>
        </div>
      ))}

      {decide.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {(decide.error as Error).message}
        </p>
      ) : null}
    </div>
  );

  if (compact) return body;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Awaiting approval</CardTitle>
        <CardDescription>A run is paused until each of these is decided.</CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}
