'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity, KeyRound, ShieldAlert, Trash2 } from 'lucide-react';
import {
  ObservabilitySummaryResponse,
  OrganizationProfileResponse,
  SsoConfigResponse,
  apiClient,
} from '@/lib/api-client';

interface SecurityRetentionPanelProps {
  token: string;
  emailVerified: boolean;
  canManageOrg: boolean;
  canManageRetention: boolean;
  canManageSso: boolean;
  canReadMetrics: boolean;
  onEmailVerified?: () => void;
}

export function SecurityRetentionPanel({
  token,
  emailVerified,
  canManageOrg,
  canManageRetention,
  canManageSso,
  canReadMetrics,
  onEmailVerified,
}: SecurityRetentionPanelProps) {
  const [orgProfile, setOrgProfile] =
    useState<OrganizationProfileResponse | null>(null);
  const [orgName, setOrgName] = useState('');
  const [retentionDays, setRetentionDays] = useState(365);
  const [eligibleExpiredCount, setEligibleExpiredCount] = useState(0);
  const [ssoConfig, setSsoConfig] = useState<SsoConfigResponse | null>(null);
  const [ssoProvider, setSsoProvider] = useState('NONE');
  const [ssoEnabled, setSsoEnabled] = useState(false);
  const [ssoDomain, setSsoDomain] = useState('');
  const [ssoIssuer, setSsoIssuer] = useState('');
  const [ssoClientId, setSsoClientId] = useState('');
  const [ssoMetadataUrl, setSsoMetadataUrl] = useState('');
  const [obsSummary, setObsSummary] =
    useState<ObservabilitySummaryResponse | null>(null);

  const [verifyTokenInput, setVerifyTokenInput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [org, ret, sso] = await Promise.all([
        apiClient.getOrganizationCurrent(token),
        apiClient.getOrganizationRetention(token),
        apiClient.getSsoConfig(token),
      ]);
      setOrgProfile(org);
      setOrgName(org.name);
      setRetentionDays(ret.retentionDays);
      setEligibleExpiredCount(ret.eligibleExpiredMediaCount);
      setSsoConfig(sso);
      setSsoProvider(sso.config.provider);
      setSsoEnabled(sso.config.enabled);
      setSsoDomain(sso.config.domain);
      setSsoIssuer(sso.config.issuer);
      setSsoClientId(sso.config.clientId);
      setSsoMetadataUrl(sso.config.metadataUrl);

      if (canReadMetrics) {
        const metrics = await apiClient
          .getObservabilitySummary(token)
          .catch(() => null);
        setObsSummary(metrics);
      }
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to load security & retention settings.',
      );
    }
  }, [token, canReadMetrics]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleSaveOrgName(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiClient.updateOrganizationCurrent(token, { name: orgName.trim() });
      setNotice('Organization profile updated.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed updating org profile.');
    }
  }

  async function handleSaveRetention(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.updateOrganizationRetention(
        token,
        retentionDays,
      );
      setEligibleExpiredCount(res.eligibleExpiredMediaCount);
      setNotice(`Retention window saved (${res.retentionDays} days).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed saving retention.');
    }
  }

  async function handlePurgeExpired() {
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.purgeExpiredMedia(token);
      setNotice(`Retention purge deleted ${res.purgedMediaCount} expired asset(s).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Purge failed.');
    }
  }

  async function handleSaveSso(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const updated = await apiClient.updateSsoConfig(token, {
        provider: ssoProvider,
        enabled: ssoEnabled,
        domain: ssoDomain || undefined,
        issuer: ssoIssuer || undefined,
        clientId: ssoClientId || undefined,
        metadataUrl: ssoMetadataUrl || undefined,
      });
      setSsoConfig(updated);
      setNotice('SSO readiness configuration saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed saving SSO config.');
    }
  }

  async function handleRequestVerify() {
    setError(null);
    try {
      const res = await apiClient.requestEmailVerification(token);
      setNotice(
        res.verificationToken
          ? `Verification token issued (dev mode): ${res.verificationToken}`
          : 'Verification token generated.',
      );
      if (res.verificationToken) {
        setVerifyTokenInput(res.verificationToken);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    }
  }

  async function handleConfirmVerify() {
    if (!verifyTokenInput.trim()) return;
    setError(null);
    try {
      await apiClient.verifyEmail(verifyTokenInput.trim());
      setNotice('Email address verified!');
      setVerifyTokenInput('');
      onEmailVerified?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    }
  }

  return (
    <div className="space-y-6">
      {notice && (
        <div className="rounded-lg border border-emerald-800 bg-emerald-950/60 px-4 py-2 text-xs text-emerald-200 break-all">
          {notice}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-800 bg-rose-950/60 px-4 py-2 text-xs text-rose-200"
        >
          {error}
        </div>
      )}

      {!emailVerified && (
        <section className="rounded-xl border border-amber-800/70 bg-amber-950/20 p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold text-amber-200">
                Email Verification Pending
              </h3>
              <p className="text-slate-300">
                Verify your account email to satisfy enterprise compliance policies.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleRequestVerify()}
              className="rounded-lg bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-500"
            >
              Generate Verification Token
            </button>
          </div>
          {verifyTokenInput && (
            <div className="mt-3 flex gap-2">
              <input
                type="text"
                value={verifyTokenInput}
                onChange={(e) => setVerifyTokenInput(e.target.value)}
                className="flex-1 rounded border border-slate-700 bg-slate-900 px-3 py-1 font-mono text-foreground"
              />
              <button
                type="button"
                onClick={() => void handleConfirmVerify()}
                className="rounded bg-emerald-600 px-3 py-1 font-medium text-white"
              >
                Verify Email Now
              </button>
            </div>
          )}
        </section>
      )}

      {orgProfile && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
          <h3 className="text-sm font-semibold text-foreground">
            Organization Profile & Data Retention Policy
          </h3>
          <div className="mt-4 grid gap-6 md:grid-cols-2">
            <form onSubmit={(e) => void handleSaveOrgName(e)} className="space-y-3">
              <label className="block text-xs text-slate-400">
                Organization Display Name (Slug: {orgProfile.slug})
              </label>
              <input
                type="text"
                disabled={!canManageOrg}
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-foreground disabled:opacity-60"
              />
              {canManageOrg && (
                <button
                  type="submit"
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  Update Profile
                </button>
              )}
            </form>

            <form onSubmit={(e) => void handleSaveRetention(e)} className="space-y-3">
              <label className="block text-xs text-slate-400">
                Media Retention Policy (Days: 7–3650)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={7}
                  max={3650}
                  disabled={!canManageRetention}
                  value={retentionDays}
                  onChange={(e) =>
                    setRetentionDays(parseInt(e.target.value, 10) || 365)
                  }
                  className="w-32 rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-foreground disabled:opacity-60"
                />
                {canManageRetention && (
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-500"
                  >
                    Save Policy
                  </button>
                )}
              </div>
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Eligible expired media: {eligibleExpiredCount}</span>
                {canManageRetention && (
                  <button
                    type="button"
                    onClick={() => void handlePurgeExpired()}
                    className="inline-flex items-center gap-1 rounded border border-rose-800 bg-rose-950/40 px-2.5 py-1 text-rose-300 hover:bg-rose-900/50"
                  >
                    <Trash2 className="h-3 w-3" />
                    Purge Expired
                  </button>
                )}
              </div>
            </form>
          </div>
        </section>
      )}

      {ssoConfig && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-indigo-400" />
              <h3 className="text-sm font-semibold text-foreground">
                Enterprise SSO / SAML / OIDC Readiness
              </h3>
            </div>
            <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[10px] text-amber-300">
              {ssoConfig.status}
            </span>
          </div>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-400">
            <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
            {ssoConfig.notice}
          </p>

          <form
            onSubmit={(e) => void handleSaveSso(e)}
            className="mt-4 grid gap-3 md:grid-cols-2"
          >
            <select
              value={ssoProvider}
              disabled={!canManageSso}
              onChange={(e) => setSsoProvider(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-foreground"
            >
              <option value="NONE">NONE (Local Auth Only)</option>
              <option value="OIDC">OpenID Connect (OIDC)</option>
              <option value="SAML">SAML 2.0</option>
              <option value="GOOGLE_WORKSPACE">Google Workspace</option>
              <option value="MICROSOFT_ENTRA">Microsoft Entra ID</option>
            </select>
            <input
              type="text"
              placeholder="Corporate Email Domain (e.g. company.com)"
              disabled={!canManageSso}
              value={ssoDomain}
              onChange={(e) => setSsoDomain(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-foreground"
            />
            <input
              type="url"
              placeholder="HTTPS OIDC Issuer URL"
              disabled={!canManageSso}
              value={ssoIssuer}
              onChange={(e) => setSsoIssuer(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-foreground"
            />
            <input
              type="text"
              placeholder="Client ID"
              disabled={!canManageSso}
              value={ssoClientId}
              onChange={(e) => setSsoClientId(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-foreground"
            />
            <input
              type="url"
              placeholder="HTTPS SAML Metadata XML URL"
              disabled={!canManageSso}
              value={ssoMetadataUrl}
              onChange={(e) => setSsoMetadataUrl(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-foreground md:col-span-2"
            />
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                disabled={!canManageSso}
                checked={ssoEnabled}
                onChange={(e) => setSsoEnabled(e.target.checked)}
              />
              Mark IdP Configuration Ready
            </label>
            {canManageSso && (
              <div>
                <button
                  type="submit"
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  Save SSO Configuration
                </button>
              </div>
            )}
          </form>
        </section>
      )}

      {obsSummary && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-foreground">
              Infrastructure & BullMQ Queue Observability
            </h3>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {Object.entries(obsSummary.dependencies).map(([dep, state]) => (
              <div
                key={dep}
                className="flex items-center justify-between rounded border border-slate-800 bg-slate-950 px-3 py-2 text-xs"
              >
                <span className="uppercase text-slate-400">{dep}</span>
                <span
                  className={`font-mono ${
                    state === 'ok' ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {state.toUpperCase()}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
