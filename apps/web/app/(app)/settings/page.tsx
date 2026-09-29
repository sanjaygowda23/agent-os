'use client';

/**
 * Workspace settings: who is in the workspace, and with what role.
 *
 * Admins and the owner can add people, change a role and remove someone; the
 * API enforces the same rule (`requireRole('admin')`), so the controls are
 * hidden for everyone else rather than shown and refused. The owner's row is
 * never editable - the API refuses to change or remove the owner, and a
 * control that can only fail is worse than none.
 */
import { roleAtLeast, type WorkspaceRole } from '@agent-os/types';
import { Settings as SettingsIcon, Trash2, UserPlus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ConfirmDelete } from '@/components/confirm-delete';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/input';
import { FieldError, Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState, ErrorState, ListSkeleton } from '@/components/ui/states';
import {
  useAddMember,
  useCurrentWorkspace,
  useDeleteWorkspace,
  useMembers,
  useRemoveMember,
  useUpdateMemberRole,
} from '@/lib/workspaces';
import { useWorkspaceStore } from '@/stores/workspace-store';

type AssignableRole = Exclude<WorkspaceRole, 'owner'>;

/** Ordered by power, with what each can do - the dropdown is where people decide. */
const ROLE_OPTIONS: { value: AssignableRole; label: string }[] = [
  { value: 'admin', label: 'Admin — manage members and integrations' },
  { value: 'member', label: 'Member — build and run agents' },
  { value: 'viewer', label: 'Viewer — read only' },
];

export default function SettingsPage() {
  const activeWorkspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const { data: workspace } = useCurrentWorkspace(activeWorkspaceId);
  const { data: members, isLoading, isError, error } = useMembers(activeWorkspaceId);

  const updateRole = useUpdateMemberRole(activeWorkspaceId);
  const remove = useRemoveMember(activeWorkspaceId);

  const canManage = workspace ? roleAtLeast(workspace.role, 'admin') : false;

  if (!activeWorkspaceId) {
    return (
      <div className="mx-auto max-w-3xl">
        <EmptyState
          icon={SettingsIcon}
          title="Select a workspace first"
          description="Settings apply to one workspace at a time."
        />
      </div>
    );
  }

  const mutationError = (updateRole.error ?? remove.error) as Error | null;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Workspace"
        title="Settings"
        description={workspace?.name ? `Configuration for ${workspace.name}.` : 'Configuration.'}
      />

      <Card>
        <CardHeader>
          <CardTitle>Members</CardTitle>
          <CardDescription>
            {canManage
              ? 'Who can access this workspace, and with what role.'
              : 'Who can access this workspace. Only admins and the owner can change members.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {isError ? (
            <ErrorState error={error} />
          ) : isLoading ? (
            <ListSkeleton rows={2} />
          ) : (
            members?.map((member) => {
              const editable = canManage && member.role !== 'owner';

              return (
                <div
                  key={member.id}
                  className="flex flex-wrap items-center gap-3.5 rounded-xl border border-border bg-surface px-4 py-3"
                >
                  <span
                    className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-subtle text-sm font-semibold text-primary"
                    aria-hidden
                  >
                    {(member.user.name || member.user.email).charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {member.user.name || member.user.email}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{member.user.email}</p>
                  </div>

                  {editable ? (
                    <div className="flex items-center gap-1.5">
                      <Select
                        aria-label={`Role for ${member.user.email}`}
                        value={member.role}
                        disabled={updateRole.isPending}
                        onChange={(event) =>
                          updateRole.mutate({
                            memberId: member.id,
                            role: event.target.value as AssignableRole,
                          })
                        }
                        className="h-8 w-28 text-xs capitalize"
                      >
                        {ROLE_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.value}
                          </option>
                        ))}
                      </Select>
                      <ConfirmDelete
                        label="Remove"
                        confirmLabel="Remove"
                        question={`Remove ${member.user.name || member.user.email}?`}
                        pending={remove.isPending && remove.variables === member.id}
                        onConfirm={() => remove.mutate(member.id)}
                      />
                    </div>
                  ) : (
                    <Badge
                      tone={member.role === 'owner' ? 'brand' : 'neutral'}
                      className="capitalize"
                    >
                      {member.role}
                    </Badge>
                  )}
                </div>
              );
            })
          )}

          {mutationError ? <FieldError>{mutationError.message}</FieldError> : null}
        </CardContent>
      </Card>

      {canManage ? <AddMemberCard workspaceId={activeWorkspaceId} /> : null}

      {workspace?.role === 'owner' ? (
        <DeleteWorkspaceCard workspaceId={activeWorkspaceId} name={workspace.name} />
      ) : null}
    </div>
  );
}

/**
 * Deleting a workspace, behind its name.
 *
 * Every other delete in the app asks once, in place. This one takes every
 * agent, conversation, run, file and integration with it, and two workspaces
 * can look alike in the switcher - so it asks for the name, typed, which is
 * the one confirmation that proves the right workspace is the one open.
 * Owner only, as the API is.
 */
function DeleteWorkspaceCard({ workspaceId, name }: { workspaceId: string; name: string }) {
  const router = useRouter();
  const remove = useDeleteWorkspace(workspaceId);
  const [typed, setTyped] = useState('');
  const matches = typed.trim() === name;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Delete this workspace</CardTitle>
        <CardDescription>
          Removes {name} with all of its agents, conversations, runs, tasks, files and integrations,
          for every member. This cannot be undone.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!matches) return;
            // mutateAsync, not mutate's onSuccess: the delete removes this
            // workspace's cached data, which unmounts this card, and React
            // Query drops per-call callbacks of an unmounted component - the
            // redirect would never run. The promise resolves regardless.
            remove
              .mutateAsync()
              .then(() => router.push('/workspaces'))
              .catch(() => undefined); // shown from remove.error below
          }}
          className="space-y-3"
        >
          <div className="space-y-2">
            <Label htmlFor="delete-workspace-name">
              Type <span className="font-mono text-foreground">{name}</span> to confirm
            </Label>
            <Input
              id="delete-workspace-name"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          {remove.isError ? <FieldError>{(remove.error as Error).message}</FieldError> : null}

          <Button
            type="submit"
            variant="destructive"
            disabled={!matches}
            loading={remove.isPending}
          >
            <Trash2 />
            Delete workspace
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function AddMemberCard({ workspaceId }: { workspaceId: string }) {
  const add = useAddMember(workspaceId);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AssignableRole>('member');

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    add.mutate({ email: email.trim(), role }, { onSuccess: () => setEmail('') });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add a member</CardTitle>
        <CardDescription>
          They need an agent-os account first. Once they have signed up, add them here by the email
          they used.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="space-y-2">
              <Label htmlFor="member-email">Email</Label>
              <Input
                id="member-email"
                type="email"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (add.isError) add.reset();
                }}
                placeholder="teammate@example.com"
                autoComplete="off"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="member-role">Role</Label>
              <Select
                id="member-role"
                value={role}
                onChange={(event) => setRole(event.target.value as AssignableRole)}
              >
                {ROLE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {add.isError ? <FieldError>{(add.error as Error).message}</FieldError> : null}

          <Button type="submit" loading={add.isPending} disabled={!email.trim()}>
            <UserPlus />
            Add member
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
