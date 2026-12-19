'use client';

import { useState } from 'react';
import { KeyRound, Lock, UserPlus } from 'lucide-react';
import { StudioBrand } from './StudioBrand';
import { ThemeToggle } from './ThemeToggle';
import { ApiClientError, AuthResponse, apiClient } from '@/lib/api-client';

interface AuthGateProps {
  onAuthenticated: (auth: AuthResponse) => void;
}

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'reset' | 'invite'>(
    'login',
  );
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
          setInfoMsg(
            'Password reset complete. You can now sign in with your new password.',
          );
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
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <aside className="studio-hero relative isolate flex flex-col justify-between overflow-hidden border-b border-slate-800 px-5 py-6 sm:px-10 lg:border-b-0 lg:border-r lg:p-14">
        <div className="flex items-center justify-between gap-3">
          <StudioBrand />
          <ThemeToggle />
        </div>
        <div className="my-12 hidden max-w-lg lg:block">
          <p className="text-5xl font-semibold leading-tight tracking-tight text-foreground">
            Localize video.
            <br />
            Keep the voice.
          </p>
          <p className="mt-5 max-w-sm text-base leading-7 text-slate-300">
            Transcribe source audio, review translations, and render dubbed
            videos in one workspace.
          </p>
        </div>
        <div
          className="hidden h-24 items-center gap-1.5 text-indigo-300/50 lg:flex"
          aria-hidden="true"
        >
          {[
            10, 19, 31, 17, 38, 60, 46, 81, 64, 95, 73, 54, 82, 32, 54, 22, 35,
            13, 18, 8,
          ].map((height, index) => (
            <span
              key={index}
              className="w-1.5 rounded-full bg-current"
              style={{ height }}
            />
          ))}
        </div>
      </aside>
      <main className="flex items-center justify-center px-4 py-9 sm:px-8">
        <div className="w-full max-w-md">
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">
            {mode === 'login'
              ? 'Sign in to VoxScale'
              : mode === 'register'
                ? 'Create an organization'
                : mode === 'invite'
                  ? 'Accept an invitation'
                  : 'Reset your password'}
          </h1>

          <div className="mt-6 grid grid-cols-4 gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1">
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
                aria-pressed={mode === tab.id}
                onClick={() => {
                  setMode(tab.id);
                  setError(null);
                  setInfoMsg(null);
                }}
                className={`min-h-10 rounded-lg px-1 text-xs font-medium transition ${
                  mode === tab.id
                    ? 'bg-indigo-950 text-indigo-200'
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
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-foreground focus:border-indigo-500 focus:outline-none"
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
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-foreground focus:border-indigo-500 focus:outline-none"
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
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-foreground focus:border-indigo-500 focus:outline-none"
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
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-foreground focus:border-indigo-500 focus:outline-none"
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
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-foreground focus:border-indigo-500 focus:outline-none"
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
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-foreground focus:border-indigo-500 focus:outline-none"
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
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-foreground focus:border-indigo-500 focus:outline-none"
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
                      className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-foreground focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                )}
              </>
            )}

            {(mode === 'login' || mode === 'register') && (
              <>
                <div>
                  <label
                    htmlFor="auth-email"
                    className="block text-sm font-medium text-slate-300"
                  >
                    Work Email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@enterprise-demo.local"
                    className="studio-field mt-1.5"
                  />
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="block text-sm font-medium text-slate-300"
                  >
                    Password
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    autoComplete={
                      mode === 'login' ? 'current-password' : 'new-password'
                    }
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="studio-field mt-1.5"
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
              className="studio-button-primary w-full"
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
      </main>
    </div>
  );
}
