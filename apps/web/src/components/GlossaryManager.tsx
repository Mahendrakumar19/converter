'use client';

import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Download, Plus, Search, Trash2, Upload } from 'lucide-react';
import { GlossaryEntryItem, ProjectItem, apiClient } from '@/lib/api-client';

interface GlossaryManagerProps {
  token: string;
  projects: ProjectItem[];
  canManage: boolean;
}

export function GlossaryManager({
  token,
  projects,
  canManage,
}: GlossaryManagerProps) {
  const [entries, setEntries] = useState<GlossaryEntryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [sourceTerm, setSourceTerm] = useState('');
  const [preferredTerm, setPreferredTerm] = useState('');
  const [sourceLanguage, setSourceLanguage] = useState('en');
  const [targetLanguage, setTargetLanguage] = useState('hi');
  const [projectId, setProjectId] = useState('');
  const [category, setCategory] = useState('');
  const [context, setContext] = useState('');
  const [doNotTranslate, setDoNotTranslate] = useState(false);

  const [csvText, setCsvText] = useState('');
  const [showCsvImport, setShowCsvImport] = useState(false);

  const loadEntries = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.listGlossary(token, {
        q: search || undefined,
      });
      setEntries(res.data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load glossary.');
    } finally {
      setLoading(false);
    }
  }, [token, search]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiClient.createGlossaryEntry(token, {
        sourceTerm: sourceTerm.trim(),
        preferredTerm: preferredTerm.trim(),
        sourceLanguage,
        targetLanguage,
        projectId: projectId || undefined,
        category: category.trim() || undefined,
        context: context.trim() || undefined,
        doNotTranslate,
      });
      setSourceTerm('');
      setPreferredTerm('');
      setCategory('');
      setContext('');
      setDoNotTranslate(false);
      setNotice('Glossary term added.');
      await loadEntries();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to create glossary entry.',
      );
    }
  }

  async function handleDelete(id: string) {
    setError(null);
    try {
      await apiClient.deleteGlossaryEntry(token, id);
      await loadEntries();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete term.');
    }
  }

  async function handleImportCsv() {
    if (!csvText.trim()) return;
    setError(null);
    try {
      const res = await apiClient.importGlossaryCsv(token, {
        csvContent: csvText,
        projectId: projectId || undefined,
      });
      setNotice(
        `CSV import complete: ${res.created} added, ${res.skipped} skipped.`,
      );
      setCsvText('');
      setShowCsvImport(false);
      await loadEntries();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV import failed.');
    }
  }

  async function handleExportCsv() {
    try {
      const csv = await apiClient.exportGlossaryCsv(token);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'glossary.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export CSV.');
    }
  }

  return (
    <section className="space-y-6 rounded-xl border border-slate-800 bg-slate-900/70 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-2.5">
          <BookOpen className="h-5 w-5 text-indigo-400" />
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Organization & Project Terminology Glossary
            </h2>
            <p className="text-xs text-slate-400">
              Consistent terminology injected dynamically into AI Engine translation prompts.
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          {canManage && (
            <button
              type="button"
              onClick={() => setShowCsvImport((s) => !s)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-700 bg-indigo-950/60 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-900/60"
            >
              <Upload className="h-3.5 w-3.5" />
              Import CSV
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-800 bg-emerald-950/60 px-3 py-2 text-xs text-emerald-200">
          {notice}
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

      {showCsvImport && canManage && (
        <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-4">
          <p className="text-xs text-slate-300">
            CSV format: <code className="text-indigo-300">sourceTerm,preferredTerm,sourceLanguage,targetLanguage,doNotTranslate</code>
          </p>
          <textarea
            rows={4}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={'Cloud Computing,क्लाउड कंप्यूटिंग,en,hi,false\nFastAPI,FastAPI,en,hi,true'}
            className="w-full rounded border border-slate-700 bg-slate-900 p-2.5 font-mono text-xs text-foreground"
          />
          <button
            type="button"
            onClick={() => void handleImportCsv()}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
          >
            Run CSV Import
          </button>
        </div>
      )}

      {canManage && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="grid gap-3 rounded-lg border border-slate-800 bg-slate-950 p-4 md:grid-cols-6"
        >
          <input
            type="text"
            required
            placeholder="Source term (e.g. Cloud Computing)"
            value={sourceTerm}
            onChange={(e) => setSourceTerm(e.target.value)}
            className="rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-foreground md:col-span-2"
          />
          <input
            type="text"
            required
            placeholder="Preferred term (e.g. क्लाउड कंप्यूटिंग)"
            value={preferredTerm}
            onChange={(e) => setPreferredTerm(e.target.value)}
            className="rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-foreground md:col-span-2"
          />
          <select
            value={sourceLanguage}
            onChange={(e) => setSourceLanguage(e.target.value)}
            aria-label="Source language"
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-foreground"
          >
            <option value="en">EN</option>
            <option value="hi">HI</option>
          </select>
          <select
            value={targetLanguage}
            onChange={(e) => setTargetLanguage(e.target.value)}
            aria-label="Target language"
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-foreground"
          >
            <option value="hi">HI</option>
            <option value="es">ES</option>
            <option value="fr">FR</option>
            <option value="de">DE</option>
            <option value="en">EN</option>
          </select>
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            aria-label="Scope"
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-foreground md:col-span-2"
          >
            <option value="">Organization-wide</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                Project Override: {p.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Context / Usage note"
            value={context}
            onChange={(e) => setContext(e.target.value)}
            className="rounded border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-foreground md:col-span-2"
          />
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={doNotTranslate}
              onChange={(e) => setDoNotTranslate(e.target.checked)}
            />
            Do not translate
          </label>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Term
          </button>
        </form>
      )}

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search terminology..."
          className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-foreground"
        />
      </div>

      {loading ? (
        <p className="text-xs text-slate-400">Loading glossary entries...</p>
      ) : entries.length === 0 ? (
        <p className="text-xs text-slate-400">No glossary entries defined yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-900 text-slate-400">
              <tr>
                <th className="px-3 py-2.5">Source Term</th>
                <th className="px-3 py-2.5">Preferred Term</th>
                <th className="px-3 py-2.5">Pair</th>
                <th className="px-3 py-2.5">Scope</th>
                <th className="px-3 py-2.5">Rule</th>
                {canManage && <th className="px-3 py-2.5">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800 bg-slate-950/60">
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td className="px-3 py-2.5 font-medium text-foreground">
                    {entry.sourceTerm}
                  </td>
                  <td className="px-3 py-2.5 text-indigo-200">
                    {entry.preferredTerm}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-slate-400">
                    {entry.sourceLanguage} → {entry.targetLanguage}
                  </td>
                  <td className="px-3 py-2.5 text-slate-300">
                    {entry.project ? entry.project.name : 'Organization'}
                  </td>
                  <td className="px-3 py-2.5">
                    {entry.doNotTranslate ? (
                      <span className="rounded bg-amber-950/70 px-2 py-0.5 text-[11px] text-amber-200">
                        DO NOT TRANSLATE
                      </span>
                    ) : (
                      <span className="text-slate-400">
                        {entry.context ?? 'Preferred'}
                      </span>
                    )}
                  </td>
                  {canManage && (
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => void handleDelete(entry.id)}
                        className="text-rose-400 hover:text-rose-300"
                        aria-label={`Delete ${entry.sourceTerm}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
