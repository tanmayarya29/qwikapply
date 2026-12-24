'use client';
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Section } from './optional-sections';

/** Registers the service worker in production builds only. */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, []);
  return null;
}

interface InstallEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function InstallSection() {
  const [evt, setEvt] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); setEvt(e as InstallEvent); };
    const onInstalled = () => { setInstalled(true); setEvt(null); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);
  if (!evt && !installed) return null;
  return (
    <Section title="Install app" description="Add QwikApply to your home screen or desktop.">
      <Card className="flex items-center justify-between gap-3 p-4">
        <p className="text-sm">{installed ? 'QwikApply is installed.' : 'Open QwikApply like any other app, in its own window.'}</p>
        {evt && (
          <Button
            onClick={async () => { await evt.prompt(); await evt.userChoice.catch(() => null); setEvt(null); }}
          >
            <Download className="size-4" aria-hidden />Install
          </Button>
        )}
      </Card>
    </Section>
  );
}
