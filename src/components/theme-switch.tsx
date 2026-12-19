'use client';

import { useSyncExternalStore } from 'react';
import { Moon, Sun } from 'lucide-react';
import { themeStorageKey } from '@/lib/domain';

const themeChange = 'brindavan-theme-change';

function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function watchTheme(change: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== themeStorageKey && event.key !== null) return;
    document.documentElement.dataset.theme = event.newValue === 'dark' ? 'dark' : 'light';
    change();
  };
  window.addEventListener(themeChange, change);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(themeChange, change);
    window.removeEventListener('storage', onStorage);
  };
}

export function ThemeSwitch({ iconOnly = false }: { iconOnly?: boolean }) {
  const theme = useSyncExternalStore(watchTheme, currentTheme, () => 'light');
  const dark = theme === 'dark';
  const label = dark ? 'Switch to light theme' : 'Switch to dark theme';
  function toggle() {
    const next = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem(themeStorageKey, next); } catch {
      // The current page still updates if storage is unavailable.
    }
    window.dispatchEvent(new Event(themeChange));
  }
  return <button type="button" className="theme-switch" onClick={toggle} aria-label={label} title={label}>
    {dark ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
    {!iconOnly && <span>{dark ? 'Light' : 'Dark'}</span>}
  </button>;
}
