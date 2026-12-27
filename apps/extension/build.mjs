// Builds the Chrome MV3 extension into apps/extension/dist.
//   node apps/extension/build.mjs
//   QWIKAPPLY_API_ORIGIN=https://api.example.com node apps/extension/build.mjs   (adds the origin to host_permissions)
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

// Chrome loads the popup from this folder each time, but keeps running the old background script until the extension is
// reloaded. Both carry this id, so the popup can tell. The same code always gets the same id.
const realLogins = String(process.env.QWIKAPPLY_REAL_LOGINS === 'true');
const hash = createHash('sha256').update(realLogins);
for (const f of (await readdir(join(root, 'src'), { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort()) hash.update(await readFile(f));
hash.update(await readFile(join(root, 'manifest.json')));
// Code shared with the app is bundled too.
for (const f of ['../../packages/shared/src/eligibility.ts', '../api/src/modules/matching/rules-match.ts', '../api/src/common/sponsorship.ts', '../api/src/modules/matching/places.ts', '../api/src/modules/resumes/tech-terms.ts', '../api/src/modules/linkedin-connections/company-names.ts']) hash.update(await readFile(join(root, f)));

await build({
  entryPoints: {
    background: join(root, 'src/background/index.ts'),
    content: join(root, 'src/content/index.ts'),
    easyapply: join(root, 'src/content/easy-apply-main.ts'),
    linkedin: join(root, 'src/content/linkedin-main.ts'),
    instahyre: join(root, 'src/content/instahyre-main.ts'),
    naukri: join(root, 'src/content/naukri-main.ts'),
    foundit: join(root, 'src/content/foundit-main.ts'),
    govform: join(root, 'src/content/gov-form-main.ts'),
    popup: join(root, 'src/popup/popup.ts'),
    vault: join(root, 'src/vault/page.ts'),
  },
  outdir: dist,
  bundle: true,
  format: 'iife',
  target: 'chrome110',
  sourcemap: false,
  // Only made-up logins on test pages until an outside security test has passed. Then: QWIKAPPLY_REAL_LOGINS=true
  define: { __QWIKAPPLY_REAL_LOGINS__: realLogins, __QWIKAPPLY_BUILD__: JSON.stringify(hash.digest('hex').slice(0, 12)) },
  logLevel: 'info',
});

const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
const extra = process.env.QWIKAPPLY_API_ORIGIN;
if (extra) {
  const origin = new URL(extra).origin + '/*';
  if (!manifest.host_permissions.includes(origin)) manifest.host_permissions.push(origin);
}
await writeFile(join(dist, 'manifest.json'), JSON.stringify(manifest, null, 2));
await cp(join(root, 'src/popup/popup.html'), join(dist, 'popup.html'));
await cp(join(root, 'src/vault/vault.html'), join(dist, 'vault.html'));
console.log('Built extension at', dist);
