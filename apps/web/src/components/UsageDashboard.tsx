'use client';

import { useEffect, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import {
  UsageRecordItem,
  UsageSummaryResponse,
  apiClient,
  formatBytes,
} from '@/lib/api-client';

interface UsageDashboardProps {
  token: string;
}

export function UsageDashboard({ token }: UsageDashboardProps) {
  const [summary, setSummary] = useState<UsageSummaryResponse | null>(null);
  const [records, setRecords] = useState<UsageRecordItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [sum, rec] = await Promise.all([
          apiClient.getUsageSummary(token),
          apiClient.listUsageRecords(token, { page: 1, limit: 25 }),
        ]);
        if (active) {
          setSummary(sum);
          setRecords(rec.data);
          setError(null);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Failed to load usage analytics.',
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <section className="space-y-6 rounded-xl border border-slate-800 bg-slate-900/70 p-6">
      <div className="flex items-center gap-2.5 border-b border-slate-800 pb-4">
        <BarChart3 className="h-5 w-5 text-indigo-400" />
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Enterprise Usage & Metering Ledger
          </h2>
          <p className="text-xs text-slate-400">
            Idempotent consumption measurements across uploads, FFmpeg, faster-whisper, and translation providers.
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

      {loading ? (
        <p className="text-xs text-slate-400">Loading usage analytics...</p>
      ) : (
        summary && (
          <>
            <p className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-[11px] text-slate-400">
              {summary.pricingPolicy}
            </p>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {Object.entries(summary.totalsByResource).map(([key, val]) => (
                <div
                  key={key}
                  className="rounded-lg border border-slate-800 bg-slate-950 p-4"
                >
                  <p className="text-[11px] font-medium text-slate-400">{key}</p>
                  <p className="mt-1 font-mono text-lg font-semibold text-foreground">
                    {val.unit === 'BYTES'
                      ? formatBytes(val.quantity)
                      : `${Number(val.quantity).toFixed(2)} ${val.unit}`}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {val.events} metered event(s)
                  </p>
                </div>
              ))}
              {Object.keys(summary.totalsByResource).length === 0 && (
                <p className="text-xs text-slate-400">
                  No metered usage events recorded yet. Upload a video or run transcription/translation.
                </p>
              )}
            </div>

            {records.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 bg-slate-900 text-slate-400">
                    <tr>
                      <th className="px-3 py-2.5">Timestamp</th>
                      <th className="px-3 py-2.5">Resource</th>
                      <th className="px-3 py-2.5">Operation</th>
                      <th className="px-3 py-2.5">Quantity</th>
                      <th className="px-3 py-2.5">Provider / Model</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800 bg-slate-950/60">
                    {records.map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2 text-slate-400">
                          {new Date(r.createdAt).toLocaleString()}
                        </td>
                        <td className="px-3 py-2 font-mono text-foreground">
                          {r.resourceType}
                        </td>
                        <td className="px-3 py-2 text-slate-300">
                          {r.operationType}
                        </td>
                        <td className="px-3 py-2 font-mono text-indigo-300">
                          {r.quantity} {r.unit}
                        </td>
                        <td className="px-3 py-2 text-slate-400">
                          {r.provider ? `${r.provider} / ${r.model ?? '—'}` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )
      )}
    </section>
  );
}
