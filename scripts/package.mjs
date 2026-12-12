import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';

const FILES = [
  'manifest.json', 'worker.js', 'background.js', 'cloud-permissions.js', 'vault.js', 'auth.js', 'cloud.js',
  'local-files.js', 'content.js', 'ui.css', 'content.css', 'options.html', 'options.css', 'options.js',
  'policy.html', 'policy.js', 'PRIVACY.md', 'TERMS.md', 'LICENSE'
];

const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
const version = manifest.version;
const outDir = path.resolve('release');
const zipPath = path.join(outDir, `amazon-receipts-v${version}.zip`);

for (const f of FILES.filter(f => f.endsWith('.js'))) {
  execFileSync('node', ['--check', f], { stdio: 'inherit' });
}

await mkdir(outDir, { recursive: true });
await rm(zipPath, { force: true });

execFileSync('zip', [zipPath, ...FILES], { stdio: 'inherit' });
console.log(`Packaged ${path.relative(process.cwd(), zipPath)}`);
