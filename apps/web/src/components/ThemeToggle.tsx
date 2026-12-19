'use client';

import { Moon, Sun } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { THEME_STORAGE_KEY, type Theme } from '@/lib/theme';

const THEME_CHANGE_EVENT = 'voxscale-theme-change';

function readTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

function subscribe(onChange: () => void) {
  function syncStorage(event: StorageEvent) {
    if (event.key !== THEME_STORAGE_KEY) return;
    document.documentElement.dataset.theme =
      event.newValue === 'light' ? 'light' : 'dark';
    onChange();
  }
  window.addEventListener(THEME_CHANGE_EVENT, onChange);
  window.addEventListener('storage', syncStorage);
  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, onChange);
    window.removeEventListener('storage', syncStorage);
  };
}

export function ThemeToggle() {
  const theme = useSyncExternalStore(
    subscribe,
    readTheme,
    () => 'dark' as const,
  );
  const next = theme === 'light' ? 'dark' : 'light';
  const label =
    next === 'light' ? 'Switch to light theme' : 'Switch to dark theme';
  const Icon = next === 'light' ? Sun : Moon;

  function toggleTheme() {
    document.documentElement.dataset.theme = next;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Keep the theme usable when browser storage is unavailable.
    }
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
  }

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={toggleTheme}
      className="studio-button shrink-0"
    >
      <Icon size={16} aria-hidden="true" />
      <span className="hidden sm:inline">
        {next === 'light' ? 'Light mode' : 'Dark mode'}
      </span>
    </button>
  );
}
