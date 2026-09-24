'use client';

/**
 * Pending approvals (roadmap Section 7; Section 3 Phase 7).
 *
 * A run is *paused* behind each of these, so the arguments are shown in full:
 * approving without seeing exactly what the tool was asked to do would make
 * the gate ceremonial.
 */
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useDecideApproval, usePendingApprovals } from '@/lib/operations';

export function ApprovalQueue({ compact = false }: { compact?: boolean }) {
  const { data: approvals, isLoading } = usePendingApprovals();
  const decide = useDecideApproval();
  const [reasons, setReasons] = useState<Record<string, string>>({});

  if (isLoading || !approvals || approvals.length === 0) {
    if (compact) return null;
    return <p className="text-sm text-muted-foreground">Nothing is waiting for approval.</p>;
  }

  const body = (
    <div className="space-y-3">
      {approvals.map((approval) => (
        <div
          key={approval.id}
          className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-900 dark:bg-amber-950/40"
        >
          <p className="text-sm font-medium">
            <code>{approval.toolName}</code> is waiting for approval
          </p>

          <pre className="mt-2 max-h-40 overflow-auto rounded bg-background/70 p-2 text-xs">
            {JSON.stringify(approval.arguments, null, 2)}
          </pre>

          <p className="mt-1 text-xs text-muted-foreground">
            Expires {new Date(approval.expiresAt).toLocaleTimeString()}
          </p>

          <div className="mt-3 flex items-center gap-2">
            <Input
              placeholder="Reason (optional)"
              value={reasons[approval.id] ?? ''}
              onChange={(event) =>
                setReasons((current) => ({ ...current, [approval.id]: event.target.value }))
              }
              className="h-8"
            />
            <Button
              size="sm"
              disabled={decide.isPending}
              onClick={() =>
                decide.mutate({
                  id: approval.id,
                  approved: true,
                  reason: reasons[approval.id] || undefined,
                })
              }
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={decide.isPending}
              onClick={() =>
                decide.mutate({
                  id: approval.id,
                  approved: false,
                  reason: reasons[approval.id] || undefined,
                })
              }
            >
              Deny
            </Button>
          </div>
        </div>
      ))}

      {decide.isError ? (
        <p className="text-sm text-destructive">{(decide.error as Error).message}</p>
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
