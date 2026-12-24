// Builds the Chrome MV3 extension into apps/extension/dist.
//   node apps/extension/build.mjs
//   QWIKAPPLY_API_ORIGIN=https://api.example.com node apps/extension/build.mjs   (adds the origin to host_permissions)
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

await build({
  entryPoints: {
    background: join(root, 'src/background/index.ts'),
    content: join(root, 'src/content/index.ts'),
    easyapply: join(root, 'src/content/easy-apply-main.ts'),
    govform: join(root, 'src/content/gov-form-main.ts'),
    popup: join(root, 'src/popup/popup.ts'),
  },
  outdir: dist,
  bundle: true,
  format: 'iife',
  target: 'chrome110',
  sourcemap: false,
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
console.log('Built extension at', dist);
