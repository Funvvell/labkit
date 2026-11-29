import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argument = (name) => {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${name}`);
  return value;
};
const psQuote = (value) => `'${String(value).replace(/'/g, "''")}'`;
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const exe = resolve(argument('--exe') ?? join(root, 'apps/desktop/src-tauri/target/release/labkit.exe'));
const output = resolve(argument('--output') ?? join(root, 'LabKit-portable-win-x64.zip'));
const exeName = argument('--exe-name') ?? 'LabKit.exe';
const force = process.argv.includes('--force');
const portableEntries = ['README.md', 'LICENSE', 'NOTICE.md'];

function validateExeName(name) {
  const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
  if (
    !name || name === '.' || name === '..' || name.trim() !== name || name.endsWith('.') ||
    /[<>:"/\\|?*]/.test(name) || [...name].some((character) => character.charCodeAt(0) < 32) || reserved.test(name) || extname(name).toLowerCase() !== '.exe'
  ) {
    throw new Error(`Invalid executable file name: ${name}`);
  }
}

function samePath(left, right) {
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function powershell(script) {
  const result = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024
  });
  if (result.status !== 0) {
    throw new Error(`PowerShell failed (${result.status ?? result.error}): ${(result.stderr || result.stdout || '').trim()}`);
  }
  return result.stdout.trim();
}

function validatePortableZip(zipPath, expectedExeName, expectedHash) {
  const listing = powershell(`
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead(${psQuote(zipPath)})
try { @($zip.Entries | ForEach-Object FullName) | ConvertTo-Json -Compress } finally { $zip.Dispose() }
`);
  const listed = JSON.parse(listing || '[]');
  const entries = (Array.isArray(listed) ? listed : [listed]).map((entry) => String(entry));
  const normalized = entries.map((entry) => entry.replace(/^\.\//, ''));
  const expected = [expectedExeName, ...portableEntries].sort();
  if (JSON.stringify([...normalized].sort()) !== JSON.stringify(expected)) {
    throw new Error(`Unexpected ZIP entries: ${normalized.join(', ')}`);
  }
  if (entries.some((entry) => entry.includes('\\') || entry.startsWith('/') || /^[A-Za-z]:/.test(entry) || entry.split('/').includes('..'))) {
    throw new Error('Unsafe ZIP entry');
  }

  const extractRoot = mkdtempSync(join(tmpdir(), 'labkit-portable-verify-'));
  try {
    powershell(`
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory(${psQuote(zipPath)}, ${psQuote(extractRoot)})
`);
    const extractedExe = join(extractRoot, expectedExeName);
    if (sha256(extractedExe) !== expectedHash) throw new Error('Portable ZIP executable hash mismatch');
  } finally {
    rmSync(extractRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

function replaceOutput(tempOutput) {
  try {
    renameSync(tempOutput, output);
    return;
  } catch (error) {
    if (process.platform !== 'win32' || !existsSync(output)) throw error;
  }

  const backup = `${output}.bak-${process.pid}-${randomBytes(4).toString('hex')}`;
  let backupCreated = false;
  try {
    renameSync(output, backup);
    backupCreated = true;
    renameSync(tempOutput, output);
  } catch (error) {
    if (backupCreated && !existsSync(output)) {
      try {
        renameSync(backup, output);
      } catch (rollbackError) {
        throw new Error(`Output replacement failed and rollback failed; previous package retained at ${backup}: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`);
      }
    }
    throw error;
  }
  try {
    rmSync(backup, { force: true });
  } catch (error) {
    console.warn(`Portable package backup cleanup deferred: ${backup} (${error instanceof Error ? error.message : String(error)})`);
  }
}

validateExeName(exeName);
if (!existsSync(exe) || !statSync(exe).isFile()) throw new Error(`Release executable not found: ${exe}`);
if (samePath(exe, output)) throw new Error('Output must not be the input executable');
if (existsSync(output) && !statSync(output).isFile()) throw new Error(`Output is not a file: ${output}`);
if (existsSync(output) && !force) throw new Error(`Output already exists: ${output}`);

const stage = mkdtempSync(join(tmpdir(), 'labkit-portable-'));
const tempOutput = `${output}.tmp-${process.pid}-${randomBytes(4).toString('hex')}.zip`;
try {
  const stagedExe = resolve(stage, exeName);
  if (dirname(stagedExe) !== resolve(stage)) throw new Error('Executable name escapes the portable staging directory');
  const exeHash = sha256(exe);
  cpSync(exe, stagedExe);
  if (sha256(stagedExe) !== exeHash) throw new Error('Staged executable hash mismatch');
  for (const file of portableEntries) cpSync(join(root, file), join(stage, file));

  rmSync(tempOutput, { force: true });
  const files = [stagedExe, ...portableEntries.map((file) => join(stage, file))];
  powershell(`
$files = @(${files.map(psQuote).join(', ')})
Compress-Archive -LiteralPath $files -DestinationPath ${psQuote(tempOutput)} -Force
`);
  validatePortableZip(tempOutput, exeName, exeHash);
  replaceOutput(tempOutput);
  console.log(output);
} finally {
  rmSync(tempOutput, { force: true });
  rmSync(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
