import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const corpus = mkdtempSync(join(tmpdir(), 'labkit-bench-10k-'));
try {
  for (let i = 0; i < 10000; i += 1) {
    const dir = join(corpus, `group-${Math.floor(i / 100)}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `sample-${String(i).padStart(5, '0')}.csv`), `id,value\n${i},${i * 0.25}\n`);
  }
  const result = spawnSync('cargo', [
    'test',
    '--manifest-path',
    join(root, 'apps/desktop/src-tauri/Cargo.toml'),
    '-p',
    'labkit-desktop',
    '--release',
    'bench_10k',
    '--',
    '--ignored',
    '--nocapture'
  ], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, LABKIT_BENCH_ROOT: corpus }
  });
  if (result.status !== 0) process.exitCode = result.status ?? 1;
} finally {
  rmSync(corpus, { recursive: true, force: true });
}
