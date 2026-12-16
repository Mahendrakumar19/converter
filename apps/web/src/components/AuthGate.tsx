'use client';

import { useState } from 'react';
import { Globe2, KeyRound, Lock, UserPlus } from 'lucide-react';
import { ApiClientError, AuthResponse, apiClient } from '@/lib/api-client';

interface AuthGateProps {
  onAuthenticated: (auth: AuthResponse) => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'reset' | 'invite'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [inviteToken, setInviteToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        const response = await apiClient.login({ email, password });
        onAuthenticated(response);
      } else if (mode === 'register') {
        const response = await apiClient.register({
          email,
          password,
          fullName,
          organizationName,
        });
        onAuthenticated(response);
      } else if (mode === 'reset') {
        if (resetToken.trim()) {
          await apiClient.resetPassword({
            token: resetToken.trim(),
            newPassword,
          });
          setInfoMsg('Password reset complete. You can now sign in with your new password.');
          setMode('login');
          setResetToken('');
          setNewPassword('');
        } else {
          const res = await apiClient.forgotPassword(email);
          setInfoMsg(
            res.resetToken
              ? `${res.message} Dev reset token: ${res.resetToken}`
              : res.message,
          );
          if (res.resetToken) {
            setResetToken(res.resetToken);
          }
        }
      } else if (mode === 'invite') {
        const accepted = await apiClient.acceptInvitation({
          token: inviteToken.trim(),
          fullName: fullName.trim() || undefined,
          password: password || undefined,
        });
        setInfoMsg(
          `Invitation accepted for ${accepted.organizationName} (${accepted.roleName}). Please sign in.`,
        );
        setMode('login');
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to reach authentication service.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Globe2 className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white">
              Enterprise Video Localization
            </h1>
            <p className="text-xs text-slate-400">
              Multi-Tenant Localization, Review & Compliance Studio
            </p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-4 gap-1 rounded-lg bg-slate-950 p-1">
          {(
            [
              { id: 'login', label: 'Sign In' },
              { id: 'register', label: 'Create Org' },
              { id: 'invite', label: 'Invite' },
              { id: 'reset', label: 'Reset' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setMode(tab.id);
                setError(null);
                setInfoMsg(null);
              }}
              className={`rounded-md py-1.5 text-xs font-medium transition ${
                mode === tab.id
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mode === 'register' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Jane Doe"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Organization Name
                </label>
                <input
                  type="text"
                  required
                  value={organizationName}
                  onChange={(e) => setOrganizationName(e.target.value)}
                  placeholder="Acme Media Studios"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </>
          )}

          {mode === 'invite' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Invitation Token
                </label>
                <input
                  type="text"
                  required
                  value={inviteToken}
                  onChange={(e) => setInviteToken(e.target.value)}
                  placeholder="Paste organization invitation token..."
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Full Name (new users)
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Jane Reviewer"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Password (create or confirm existing account)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </>
          )}

          {mode === 'reset' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Account Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="user@enterprise.local"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Reset Token (leave blank to request one)
                </label>
                <input
                  type="text"
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  placeholder="Paste reset token once issued"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
              {resetToken.trim() && (
                <div>
                  <label className="block text-xs font-medium text-slate-300">
                    New Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 characters"
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              )}
            </>
          )}

          {(mode === 'login' || mode === 'register') && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Work Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@enterprise-demo.local"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </>
          )}

          {infoMsg && (
            <div className="rounded-lg border border-emerald-800 bg-emerald-950/60 px-3 py-2 text-xs text-emerald-200 break-all">
              {infoMsg}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-800 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
          >
            {mode === 'invite' ? (
              <UserPlus className="h-4 w-4" />
            ) : mode === 'reset' ? (
              <KeyRound className="h-4 w-4" />
            ) : (
              <Lock className="h-4 w-4" />
            )}
            {loading
              ? 'Authenticating...'
              : mode === 'login'
                ? 'Sign In to Workspace'
                : mode === 'register'
                  ? 'Create Organization & Sign In'
                  : mode === 'invite'
                    ? 'Accept Invitation'
                    : resetToken.trim()
                      ? 'Apply New Password'
                      : 'Request Reset Token'}
          </button>
        </form>
      </div>
    </div>
  );
}
