'use client';

import { useCallback, useEffect, useState } from 'react';
import { Mail, Shield, Trash2, Users } from 'lucide-react';
import {
  InvitationItem,
  OrganizationMemberItem,
  OrganizationRoleItem,
  apiClient,
} from '@/lib/api-client';

interface TeamRbacPanelProps {
  token: string;
  currentUserId: string;
  canManageMembers: boolean;
}

export function TeamRbacPanel({
  token,
  currentUserId,
  canManageMembers,
}: TeamRbacPanelProps) {
  const [members, setMembers] = useState<OrganizationMemberItem[]>([]);
  const [roles, setRoles] = useState<OrganizationRoleItem[]>([]);
  const [invitations, setInvitations] = useState<InvitationItem[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoleId, setInviteRoleId] = useState('');
  const [devInviteToken, setDevInviteToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [mRes, rRes] = await Promise.all([
        apiClient.listOrganizationMembers(token),
        apiClient.listOrganizationRoles(token),
      ]);
      setMembers(mRes.data);
      setRoles(rRes.roles);
      setInviteRoleId((prev) => prev || rRes.roles[0]?.id || '');

      if (canManageMembers) {
        const invRes = await apiClient.listInvitations(token);
        setInvitations(invRes.data);
      }
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load team & roles.',
      );
    } finally {
      setLoading(false);
    }
  }, [token, canManageMembers]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleRoleChange(memberId: string, roleId: string) {
    setError(null);
    try {
      await apiClient.updateMemberRole(token, memberId, roleId);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Role update failed.');
    }
  }

  async function handleRemoveMember(memberId: string) {
    setError(null);
    try {
      await apiClient.removeMember(token, memberId);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove member.');
    }
  }

  async function handleSendInvite(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDevInviteToken(null);
    try {
      const res = await apiClient.createInvitation(token, {
        email: inviteEmail.trim(),
        roleId: inviteRoleId,
      });
      setInviteEmail('');
      if (res.inviteToken) {
        setDevInviteToken(res.inviteToken);
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invitation failed.');
    }
  }

  return (
    <section className="space-y-6 rounded-xl border border-slate-800 bg-slate-900/70 p-6">
      <div className="flex items-center gap-2.5 border-b border-slate-800 pb-4">
        <Users className="h-5 w-5 text-indigo-400" />
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Organization Team, Invitations & RBAC Roles
          </h2>
          <p className="text-xs text-slate-400">
            Manage members, role assignments, invitations, and DB-enforced permission grants.
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-800 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
        >
          {error}
        </div>
      )}

      {devInviteToken && (
        <div className="rounded-lg border border-emerald-800 bg-emerald-950/60 px-3 py-2 text-xs text-emerald-200 break-all">
          Invitation created! Share token with invitee (dev mode):{' '}
          <code className="font-mono font-semibold">{devInviteToken}</code>
        </div>
      )}

      {canManageMembers && (
        <form
          onSubmit={(e) => void handleSendInvite(e)}
          className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-800 bg-slate-950 p-4"
        >
          <div className="min-w-[220px] flex-1">
            <label className="block text-xs text-slate-400">Invite Email</label>
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="translator@company.com"
              className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-foreground"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400">Assigned Role</label>
            <select
              value={inviteRoleId}
              onChange={(e) => setInviteRoleId(e.target.value)}
              className="mt-1 rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-foreground"
            >
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
          >
            <Mail className="h-3.5 w-3.5" />
            Send Invitation
          </button>
        </form>
      )}

      {loading ? (
        <p className="text-xs text-slate-400">Loading organization members...</p>
      ) : (
        <div className="space-y-6">
          <div className="overflow-x-auto rounded-lg border border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-900 text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">Member</th>
                  <th className="px-3 py-2.5">Email Verified</th>
                  <th className="px-3 py-2.5">Role</th>
                  {canManageMembers && <th className="px-3 py-2.5">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 bg-slate-950/60">
                {members.map((m) => (
                  <tr key={m.id}>
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-foreground">{m.user.fullName}</p>
                      <p className="text-[11px] text-slate-400">{m.user.email}</p>
                    </td>
                    <td className="px-3 py-2.5 text-slate-300">
                      {m.user.emailVerifiedAt ? 'Verified' : 'Pending'}
                    </td>
                    <td className="px-3 py-2.5">
                      {canManageMembers ? (
                        <select
                          aria-label={`Role for ${m.user.email}`}
                          value={m.role.id}
                          onChange={(e) =>
                            void handleRoleChange(m.id, e.target.value)
                          }
                          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-foreground"
                        >
                          {roles.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="font-mono text-indigo-300">
                          {m.role.name}
                        </span>
                      )}
                    </td>
                    {canManageMembers && (
                      <td className="px-3 py-2.5">
                        {m.user.id !== currentUserId && (
                          <button
                            type="button"
                            onClick={() => void handleRemoveMember(m.id)}
                            className="text-rose-400 hover:text-rose-300"
                            aria-label={`Remove ${m.user.email}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {invitations.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-semibold text-slate-300">
                Invitations ({invitations.length})
              </h3>
              <div className="space-y-1.5 text-xs">
                {invitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex items-center justify-between rounded border border-slate-800 bg-slate-950 px-3 py-2"
                  >
                    <div>
                      <span className="text-foreground">{inv.email}</span> •{' '}
                      <span className="text-slate-400">{inv.role.name}</span> •{' '}
                      <span className="font-mono text-indigo-300">{inv.status}</span>
                    </div>
                    {inv.status === 'PENDING' && canManageMembers && (
                      <button
                        type="button"
                        onClick={() =>
                          void apiClient
                            .revokeInvitation(token, inv.id)
                            .then(() => loadData())
                        }
                        className="text-rose-400 hover:text-rose-300"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-300">
              <Shield className="h-4 w-4 text-indigo-400" />
              Enterprise RBAC Roles ({roles.length})
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {roles.map((role) => (
                <div
                  key={role.id}
                  className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground">{role.name}</span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {role.memberCount} member(s) • {role.permissionCodes.length}{' '}
                      perms
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {role.description ?? 'Custom role'}
                  </p>
                  <p className="mt-1.5 truncate font-mono text-[10px] text-indigo-300">
                    {role.permissionCodes.join(', ')}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
