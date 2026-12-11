import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';

const FILES = ['manifest.json', 'background.js', 'cloud.js', 'content.js', 'content.css', 'options.html', 'options.js', 'LICENSE'];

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
