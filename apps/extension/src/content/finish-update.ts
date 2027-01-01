import { banner } from './banner';
import { send, sleep, worksAlone } from './next-job';

const BY_ICON = 'QwikApply was updated. Click the QwikApply icon at the top of Chrome, press "Finish update", then reload this page.';

/**
 * After a rebuild Chrome puts our new scripts on the page but keeps the old background script until the extension is
 * reloaded, and the two do not understand each other. True when the page's script is the newer one and said so.
 */
export async function updateWaiting(build: string, reload = () => location.reload()): Promise<boolean> {
  const running = await send<{ build?: string }>({ type: 'state' });
  if (running?.build === build) return false;
  const finish = async () => {
    banner('Updating…');
    // A background script from before this message existed answers with nothing. One that restarts may not answer at all.
    const done = await Promise.race([
      send<{ reloading: boolean } | undefined>({ type: 'finishUpdate' }).catch(() => undefined),
      sleep(5000).then(() => ({ reloading: true })),
    ]);
    if (!done?.reloading) return banner(BY_ICON);
    await sleep(2000);
    reload();
  };
  // In the tab that works by itself nobody is there to press it, and every run would stand still.
  if (await worksAlone().catch(() => false)) {
    void send({ type: 'finishUpdate' }).catch(() => undefined);
    return true;
  }
  banner('QwikApply was updated and needs a restart before it can fill forms here.', { label: 'Finish update', run: () => void finish() });
  return true;
}
