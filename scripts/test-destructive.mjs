import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const guard = join(tmpdir(), 'labkit-tests');
mkdirSync(guard, { recursive: true });
const vault = mkdtempSync(join(guard, 'vault-'));
const canonicalVault = realpathSync(vault);
const canonicalGuard = realpathSync(guard);
if (!canonicalVault.startsWith(`${canonicalGuard}\\`) && !canonicalVault.startsWith(`${canonicalGuard}/`)) {
  throw new Error('Refusing to run destructive tests outside the guarded temp directory');
}
try {
  const result = spawnSync('cargo', [
    'test',
    '--manifest-path',
    join(root, 'apps/desktop/src-tauri/Cargo.toml'),
    '--workspace',
    'destructive_guarded_vault',
    '--',
    '--nocapture'
  ], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, LABKIT_TEST_VAULT: canonicalVault, TEMP: guard, TMP: guard }
  });
  if (result.status !== 0) process.exitCode = result.status ?? 1;
} finally {
  rmSync(vault, { recursive: true, force: true });
}
