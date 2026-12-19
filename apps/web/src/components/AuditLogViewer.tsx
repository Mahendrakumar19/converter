'use client';

import { useCallback, useEffect, useState } from 'react';
import { FileClock, Search } from 'lucide-react';
import { AuditLogItem, apiClient } from '@/lib/api-client';

interface AuditLogViewerProps {
  token: string;
}

export function AuditLogViewer({ token }: AuditLogViewerProps) {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [actionFilter, setActionFilter] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.listAuditLogs(token, {
        page,
        limit: 25,
        action: actionFilter || undefined,
      });
      setLogs(res.data);
      setTotalPages(res.meta.totalPages);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load audit logs.',
      );
    } finally {
      setLoading(false);
    }
  }, [token, page, actionFilter]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  return (
    <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-2.5">
          <FileClock className="h-5 w-5 text-indigo-400" />
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Organization Audit Log Trail
            </h2>
            <p className="text-xs text-slate-400">
              Immutable tenant security and localization action history.
            </p>
          </div>
        </div>
        <div className="relative min-w-[220px]">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
          <input
            type="search"
            value={actionFilter}
            onChange={(e) => {
              setPage(1);
              setActionFilter(e.target.value);
            }}
            placeholder="Filter by action (e.g. TRANSLATION)..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-foreground"
          />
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
        <p className="text-xs text-slate-400">Loading audit events...</p>
      ) : logs.length === 0 ? (
        <p className="text-xs text-slate-400">No audit events match your filter.</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-900 text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">Timestamp</th>
                  <th className="px-3 py-2.5">Action</th>
                  <th className="px-3 py-2.5">Actor</th>
                  <th className="px-3 py-2.5">Resource</th>
                  <th className="px-3 py-2.5">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 bg-slate-950/60">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-3 py-2 text-slate-400">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 font-mono text-indigo-300">
                      {log.action}
                    </td>
                    <td className="px-3 py-2 text-slate-200">
                      {log.user?.email ?? 'system'}
                    </td>
                    <td className="px-3 py-2 text-slate-400">
                      {log.resourceType}
                      {log.resourceId ? ` (${log.resourceId.slice(0, 8)}...)` : ''}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-500">
                      {log.ipAddress ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-slate-700 bg-slate-800 px-3 py-1 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded border border-slate-700 bg-slate-800 px-3 py-1 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
