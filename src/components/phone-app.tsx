'use client';

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Download } from 'lucide-react';

type InstallPromptEvent = Event & { prompt(): Promise<unknown> };
const appDisplayMode = '(display-mode: standalone)';

function watchDisplayMode(change: () => void) {
  const media = window.matchMedia(appDisplayMode);
  media.addEventListener('change', change);
  return () => media.removeEventListener('change', change);
}

function appIsOpen() {
  const ios = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia(appDisplayMode).matches || ios.standalone === true;
}

const PhoneAppContext = createContext<{ install?: () => Promise<void>; installed: boolean }>({ installed: false });

export function PhoneAppProvider({ children }: { children: ReactNode }) {
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const standalone = useSyncExternalStore(watchDisplayMode, appIsOpen, () => false);

  useEffect(() => {
    const rememberPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPromptEvent);
    };
    const markInstalled = () => {
      setPrompt(null);
      setInstalled(true);
    };
    window.addEventListener('beforeinstallprompt', rememberPrompt);
    window.addEventListener('appinstalled', markInstalled);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', rememberPrompt);
      window.removeEventListener('appinstalled', markInstalled);
    };
  }, []);

  async function install() {
    if (!prompt) return;
    setPrompt(null);
    try {
      await prompt.prompt();
    } catch {
      // The browser's menu is still available for installation.
    }
  }

  return <PhoneAppContext.Provider value={{ install: prompt ? install : undefined, installed: installed || standalone }}>
    {children}
  </PhoneAppContext.Provider>;
}

export function InstallAppButton() {
  const { install, installed } = useContext(PhoneAppContext);
  if (installed) return <p className="notice success w-fit" role="status">Brindavan Resto is already installed.</p>;
  if (!install) return null;
  return <button type="button" className="button" onClick={install}><Download size={18} /> Install app</button>;
}
