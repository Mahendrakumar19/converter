'use client';

import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { apiClient } from '@/lib/api-client';

interface AiKeysState {
  elevenlabsConfigured: boolean;
  sarvamConfigured: boolean;
  openaiConfigured: boolean;
  geminiConfigured: boolean;
  hfConfigured: boolean;
  azureConfigured: boolean;
  azureSpeechRegion: string;
  indicf5ApiUrl: string;
  reviewedDubbingProvider: string;
}

export function AiKeysPanel({
  token,
  expandedByDefault = false,
}: {
  token: string;
  expandedByDefault?: boolean;
}) {
  const [open, setOpen] = useState(expandedByDefault);
  const [status, setStatus] = useState<AiKeysState | null>(null);
  const [elevenlabsApiKey, setElevenlabsApiKey] = useState('');
  const [sarvamApiKey, setSarvamApiKey] = useState('');
  const [openaiApiKey, setOpenaiApiKey] = useState('');
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [hfToken, setHfToken] = useState('');
  const [azureSpeechKey, setAzureSpeechKey] = useState('');
  const [azureSpeechRegion, setAzureSpeechRegion] = useState('');
  const [indicf5ApiUrl, setIndicf5ApiUrl] = useState('');
  const [provider, setProvider] = useState('auto');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!token) return;
    apiClient
      .getAiKeys(token)
      .then((res) => {
        setStatus(res);
        setAzureSpeechRegion(res.azureSpeechRegion || '');
        setIndicf5ApiUrl(res.indicf5ApiUrl || '');
        setProvider(res.reviewedDubbingProvider || 'auto');
      })
      .catch(() => {});
  }, [token]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage('');
    try {
      const updated = await apiClient.updateAiKeys(token, {
        ...(elevenlabsApiKey.trim() ? { elevenlabsApiKey: elevenlabsApiKey.trim() } : {}),
        ...(sarvamApiKey.trim() ? { sarvamApiKey: sarvamApiKey.trim() } : {}),
        ...(openaiApiKey.trim() ? { openaiApiKey: openaiApiKey.trim() } : {}),
        ...(geminiApiKey.trim() ? { geminiApiKey: geminiApiKey.trim() } : {}),
        ...(hfToken.trim() ? { hfToken: hfToken.trim() } : {}),
        ...(azureSpeechKey.trim() ? { azureSpeechKey: azureSpeechKey.trim() } : {}),
        azureSpeechRegion: azureSpeechRegion.trim(),
        indicf5ApiUrl: indicf5ApiUrl.trim(),
        reviewedDubbingProvider: provider,
      });
      setStatus(updated);
      setElevenlabsApiKey('');
      setSarvamApiKey('');
      setOpenaiApiKey('');
      setGeminiApiKey('');
      setHfToken('');
      setAzureSpeechKey('');
      setMessage('Saved! New jobs will use these keys without redeploying.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Failed to save keys.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-200">
          <KeyRound className="h-4 w-4" />
          <span>AI Provider Keys (TTS, STT, Translation &amp; Dubbing)</span>
          {status && (
            <span className="text-xs text-slate-500">
              (ElevenLabs: {status.elevenlabsConfigured ? 'Set' : 'Not set'} · Sarvam: {status.sarvamConfigured ? 'Set' : 'Not set'} · OpenAI: {status.openaiConfigured ? 'Set' : 'Not set'} · Gemini: {status.geminiConfigured ? 'Set' : 'Not set'})
            </span>
          )}
        </div>
        {!expandedByDefault && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {open ? 'Hide' : 'Configure Keys'}
          </button>
        )}
      </div>

      {open && (
        <form onSubmit={handleSave} className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-slate-600 dark:text-slate-300">
            ElevenLabs API Key (TTS &amp; Voice Cloning)
            <input
              type="password"
              value={elevenlabsApiKey}
              onChange={(e) => setElevenlabsApiKey(e.target.value)}
              placeholder={status?.elevenlabsConfigured ? '•••••••• (set, enter to replace)' : 'sk_...'}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
          <label className="text-xs text-slate-600 dark:text-slate-300">
            Sarvam API Key (TTS, STT &amp; Translation)
            <input
              type="password"
              value={sarvamApiKey}
              onChange={(e) => setSarvamApiKey(e.target.value)}
              placeholder={status?.sarvamConfigured ? '•••••••• (set, enter to replace)' : 'Sarvam key'}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
          <label className="text-xs text-slate-600 dark:text-slate-300">
            OpenAI API Key (Whisper / Translation)
            <input
              type="password"
              value={openaiApiKey}
              onChange={(e) => setOpenaiApiKey(e.target.value)}
              placeholder={status?.openaiConfigured ? '•••••••• (set, enter to replace)' : 'sk-...'}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
          <label className="text-xs text-slate-600 dark:text-slate-300">
            Gemini API Key (Translation)
            <input
              type="password"
              value={geminiApiKey}
              onChange={(e) => setGeminiApiKey(e.target.value)}
              placeholder={status?.geminiConfigured ? '•••••••• (set, enter to replace)' : 'AIza...'}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
          <label className="text-xs text-slate-600 dark:text-slate-300">
            Hugging Face Token (HF_TOKEN for IndicF5)
            <input
              type="password"
              value={hfToken}
              onChange={(e) => setHfToken(e.target.value)}
              placeholder={status?.hfConfigured ? '•••••••• (set, enter to replace)' : 'hf_...'}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
          <label className="text-xs text-slate-600 dark:text-slate-300">
            IndicF5 API URL (Self-hosted TTS)
            <input
              type="text"
              value={indicf5ApiUrl}
              onChange={(e) => setIndicf5ApiUrl(e.target.value)}
              placeholder="http://127.0.0.1:8005/synthesize"
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
          <label className="text-xs text-slate-600 dark:text-slate-300">
            Azure Speech Key (Optional TTS/STT)
            <input
              type="password"
              value={azureSpeechKey}
              onChange={(e) => setAzureSpeechKey(e.target.value)}
              placeholder={status?.azureConfigured ? '•••••••• (set, enter to replace)' : 'Azure Speech key'}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
          <label className="text-xs text-slate-600 dark:text-slate-300">
            Azure Speech Region (Optional)
            <input
              type="text"
              value={azureSpeechRegion}
              onChange={(e) => setAzureSpeechRegion(e.target.value)}
              placeholder="centralindia"
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
          <label className="text-xs text-slate-600 dark:text-slate-300 sm:col-span-2">
            Dubbing Provider Mode
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="auto">Auto (ElevenLabs → Sarvam → IndicF5)</option>
              <option value="elevenlabs">ElevenLabs only</option>
              <option value="sarvam">Sarvam only</option>
              <option value="indicf5">IndicF5 only</option>
            </select>
          </label>
          <div className="flex items-center gap-3 sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
            >
              {saving ? 'Saving...' : 'Save Keys'}
            </button>
            {message && <span className="text-xs text-slate-600 dark:text-slate-300">{message}</span>}
          </div>
        </form>
      )}
    </div>
  );
}
