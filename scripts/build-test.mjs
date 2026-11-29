import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const desktop = join(root, 'apps/desktop');
const srcTauri = join(desktop, 'src-tauri');
const cargoManifest = join(srcTauri, 'Cargo.toml');
const tauriConfigPath = join(srcTauri, 'tauri.conf.json');
const capabilitiesDir = join(srcTauri, 'capabilities');
const windowsManifestPath = join(srcTauri, 'windows-manifest.xml');
const targetRoot = join(root, 'target');
const lockPath = join(targetRoot, 'test-build.lock');
const argument = (name) => {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${name}`);
  return value;
};
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const hashValue = (value) => createHash('sha256').update(value).digest('hex');
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const now = () => new Date().toISOString();
const psQuote = (value) => `'${String(value).replace(/'/g, "''")}'`;
const byName = (left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
const buildId = argument('--build-id') ?? `${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}-${randomBytes(2).toString('hex')}`;
if (!/^[0-9A-Za-z-]+$/.test(buildId)) throw new Error(`Invalid build id: ${buildId}`);

const rootPackage = json(join(root, 'package.json'));
const desktopPackage = json(join(desktop, 'package.json'));
const tauriConfig = json(tauriConfigPath);
const cargoToml = readFileSync(cargoManifest, 'utf8');
const cargoVersion = /\[workspace\.package\][\s\S]*?version\s*=\s*"([^"]+)"/.exec(cargoToml)?.[1];
const versions = [rootPackage.version, desktopPackage.version, tauriConfig.version, cargoVersion];
if (versions.some((version) => version !== versions[0])) throw new Error(`Base version mismatch: ${versions.join(', ')}`);
const baseVersion = versions[0];
const testVersion = `${baseVersion}-test.${buildId}`;
const targetTest = join(srcTauri, 'target/test');
const work = join(targetRoot, 'test-work', buildId);
const deliveryRoot = join(targetRoot, 'test-delivery');
const delivery = join(deliveryRoot, buildId);
const latestPath = join(deliveryRoot, 'latest.json');
const latestTextPath = join(deliveryRoot, 'LATEST.txt');
const stableArtifacts = {
  zip: join(root, 'LabKit-portable-win-x64.zip'),
  exe: join(srcTauri, 'target/release/labkit.exe'),
  nsis: join(srcTauri, `target/release/bundle/nsis/LabKit_${baseVersion}_x64-setup.exe`),
  frontendIndex: join(desktop, 'dist/index.html')
};
const hashIfExists = (path) => existsSync(path) ? sha256(path) : null;
const snapshotStable = () => Object.fromEntries(Object.entries(stableArtifacts).map(([key, path]) => [key, hashIfExists(path)]));
const stableFingerprint = (snapshot) => hashValue(JSON.stringify({ paths: stableArtifacts, hashes: snapshot }));

function sourceFingerprint() {
  const hash = createHash('sha256');
  const excluded = new Set(['.git', 'node_modules', 'target', 'dist', 'dist-test', 'gen', 'test-results', 'playwright-report', 'coverage', '.vite']);
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort(byName)) {
      if (excluded.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) {
        hash.update(relative(root, path).replace(/\\/g, '/'));
        hash.update('\0');
        hash.update(readFileSync(path));
        hash.update('\0');
      }
    }
  };
  visit(root);
  return hash.digest('hex');
}

function atomicWriteFile(path, content) {
  const temporary = join(dirname(path), `.${basename(path)}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`);
  try {
    writeFileSync(temporary, content, { flag: 'wx' });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function powershellJson(script, label) {
  const result = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024
  });
  if (result.status !== 0) {
    throw new Error(`${label} failed (${result.status ?? result.error}): ${(result.stderr || result.stdout || '').trim()}`);
  }
  const output = result.stdout.trim();
  return output ? JSON.parse(output) : null;
}

function readLatest() {
  if (!existsSync(latestPath)) return null;
  try { return json(latestPath); } catch { return null; }
}

mkdirSync(targetRoot, { recursive: true });
let lockFd;
try {
  lockFd = openSync(lockPath, 'wx');
} catch (error) {
  if (error?.code === 'EEXIST') throw new Error(`Another test build is running: ${lockPath}`);
  throw error;
}

try {
  writeFileSync(lockFd, `${process.pid}\t${buildId}\t${now()}\n`);
  if (existsSync(work) || existsSync(delivery)) throw new Error(`Build id already exists: ${buildId}`);
  mkdirSync(work, { recursive: true });
  rmSync(join(desktop, 'dist-test'), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

  const stableBefore = snapshotStable();
  const stableBeforeFingerprint = stableFingerprint(stableBefore);
  const testConfig = {
    version: testVersion,
    productName: 'LabKit Test',
    identifier: 'com.funvvell.labkit.test',
    build: { frontendDist: '../dist-test' },
    app: {
      windows: [{
        label: 'main',
        title: 'LabKit Test',
        width: 1440,
        height: 900,
        minWidth: 980,
        minHeight: 700,
        decorations: false,
        transparent: false,
        resizable: true,
        fullscreen: false,
        center: true
      }]
    }
  };
  const capabilityFiles = existsSync(capabilitiesDir)
    ? readdirSync(capabilitiesDir, { withFileTypes: true }).sort(byName)
      .filter((entry) => entry.isFile())
      .map((entry) => ({ name: entry.name, sha256: sha256(join(capabilitiesDir, entry.name)) }))
    : [];
  const nsisIdentityFingerprint = hashValue(JSON.stringify({
    testConfig,
    windowsManifest: {
      path: windowsManifestPath,
      sha256: hashIfExists(windowsManifestPath)
    },
    capabilities: {
      configured: tauriConfig.app?.security?.capabilities ?? [],
      files: capabilityFiles
    },
    bundle: tauriConfig.bundle
  }));
  const buildEnv = {
    ...process.env,
    CARGO_TARGET_DIR: targetTest,
    VITE_OUT_DIR: 'dist-test',
    VITE_LABKIT_VERSION: testVersion,
    VITE_LABKIT_BUILD_ID: buildId,
    LABKIT_CONFIG_NAME: 'LabKit Test'
  };
  const gates = [];
  const artifacts = [];
  let fingerprint;
  let delivered = false;
  let manifestInstall = { status: 'skipped', reason: 'not evaluated', fingerprint: nsisIdentityFingerprint };

  function run(label, command, args, options = {}) {
    const started = Date.now();
    const result = spawnSync(command, args, {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      timeout: 900000,
      windowsHide: true,
      ...options
    });
    const gate = {
      label,
      command: [command, ...args].join(' '),
      exitCode: result.status,
      durationMs: Date.now() - started,
      passed: result.status === 0
    };
    gates.push(gate);
    if (!gate.passed) {
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
      throw new Error(`${label} failed (${result.status ?? result.error})\n${output.slice(-6000)}`);
    }
    return result;
  }

  function runPnpm(label, args, options = {}) {
    const corepackEntry = join(dirname(process.execPath), 'node_modules/corepack/dist/corepack.js');
    return run(label, process.execPath, [corepackEntry, 'pnpm', ...args], options);
  }

  function addArtifact(kind, path, name) {
    const destination = join(work, name);
    cpSync(path, destination);
    const artifact = { kind, name, path: destination, bytes: statSync(destination).size, sha256: sha256(destination) };
    artifacts.push(artifact);
    return artifact;
  }

  function writeManifest(status, error, manifestDir = work, artifactDir = manifestDir) {
    mkdirSync(manifestDir, { recursive: true });
    const stableAfter = snapshotStable();
    const manifest = {
      schema: 1,
      status,
      baseVersion,
      testVersion,
      buildId,
      builtAt: now(),
      sourceFingerprint: fingerprint ?? null,
      gates,
      artifacts: artifacts.map((artifact) => ({ ...artifact, path: join(artifactDir, artifact.name) })),
      stablePaths: stableArtifacts,
      stableBefore,
      stableAfter,
      stableBeforeFingerprint,
      stableAfterFingerprint: stableFingerprint(stableAfter),
      nsisIdentityFingerprint,
      nsisInstall: manifestInstall,
      error: error ? String(error) : null
    };
    atomicWriteFile(join(manifestDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    const sums = artifacts.map((artifact) => `${artifact.sha256}  ${artifact.name}`).join('\n');
    atomicWriteFile(join(manifestDir, 'SHA256SUMS.txt'), `${sums}\n`);
    return manifest;
  }

  function validateZip(zipPath, expectedExeName) {
    const listing = powershellJson(`
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead(${psQuote(zipPath)})
try { @($zip.Entries | ForEach-Object FullName) | ConvertTo-Json -Compress } finally { $zip.Dispose() }
`, 'ZIP listing');
    const listed = Array.isArray(listing) ? listing : [listing];
    const entries = listed.map((entry) => String(entry));
    const normalized = entries.map((entry) => entry.replace(/^\.\//, ''));
    const expected = [expectedExeName, 'README.md', 'LICENSE', 'NOTICE.md'].sort();
    if (JSON.stringify([...normalized].sort()) !== JSON.stringify(expected)) throw new Error(`Unexpected ZIP entries: ${normalized.join(', ')}`);
    if (entries.some((entry) => entry.includes('\\') || entry.startsWith('/') || /^[A-Za-z]:/.test(entry) || entry.split('/').includes('..'))) throw new Error('Unsafe ZIP entry');
    const extract = mkdtempSync(join(tmpdir(), 'labkit-test-zip-'));
    try {
      powershellJson(`
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory(${psQuote(zipPath)}, ${psQuote(extract)})
`, 'ZIP extraction');
      return join(extract, expectedExeName);
    } catch (error) {
      rmSync(extract, { recursive: true, force: true });
      throw error;
    }
  }

  function nsisProductInfo(path) {
    return powershellJson(`
$file = Get-Item -LiteralPath ${psQuote(path)}
[pscustomobject]@{
  ProductName = $file.VersionInfo.ProductName
  ProductVersion = $file.VersionInfo.ProductVersion
  FileDescription = $file.VersionInfo.FileDescription
} | ConvertTo-Json -Compress
`, 'NSIS version check');
  }

  function cleanupTestIdentity() {
    const registryKey = 'HKCU:\\Software\\funvvell\\LabKit Test';
    const uninstallKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\LabKit Test';
    return powershellJson(`
$ErrorActionPreference = 'Stop'
$errors = @()
$registryPath = ${psQuote(registryKey)}
$registryExisted = Test-Path -LiteralPath $registryPath
$registryRemoved = $false
if ($registryExisted) {
  try { Remove-Item -LiteralPath $registryPath -Recurse -Force; $registryRemoved = $true }
  catch { $errors += "registry cleanup: $($_.Exception.Message)" }
}
$shortcutName = ${psQuote('LabKit Test.lnk')}
$testFolder = ${psQuote('LabKit Test')}
$programs = [Environment]::GetFolderPath('Programs')
$shortcutPaths = @(
  (Join-Path ([Environment]::GetFolderPath('Desktop')) $shortcutName),
  (Join-Path $programs $shortcutName),
  (Join-Path (Join-Path $programs $testFolder) $shortcutName)
)
$removedShortcuts = @()
foreach ($shortcutPath in $shortcutPaths) {
  if (Test-Path -LiteralPath $shortcutPath) {
    try { Remove-Item -LiteralPath $shortcutPath -Force; $removedShortcuts += $shortcutPath }
    catch { $errors += "shortcut cleanup: $($_.Exception.Message)" }
  }
}
$remainingShortcuts = @($shortcutPaths | Where-Object { Test-Path -LiteralPath $_ })
$uninstallRegistryPath = ${psQuote(uninstallKey)}
$remainingUninstallRegistry = @()
if (Test-Path -LiteralPath $uninstallRegistryPath) { $remainingUninstallRegistry += $uninstallRegistryPath }
[pscustomobject]@{
  registry = [pscustomobject]@{
    path = $registryPath
    existed = $registryExisted
    removed = $registryRemoved
    exists = (Test-Path -LiteralPath $registryPath)
  }
  shortcuts = [pscustomobject]@{
    paths = @($shortcutPaths)
    removed = @($removedShortcuts)
    remaining = $remainingShortcuts
  }
  uninstallRegistry = [pscustomobject]@{
    path = $uninstallRegistryPath
    remaining = $remainingUninstallRegistry
  }
  errors = @($errors)
} | ConvertTo-Json -Compress -Depth 5
`, 'NSIS test identity cleanup');
  }

  function exerciseNsisInstall(setupPath) {
    const installRoot = mkdtempSync(join(tmpdir(), `labkit-nsis-test-${buildId}-`));
    const smokeProfile = join(installRoot, 'smoke-profile');
    const browserDirectory = join(smokeProfile, 'WebView2');
    let installFailure;
    manifestInstall = {
      status: 'running',
      fingerprint: nsisIdentityFingerprint,
      reason: 'first build or NSIS identity changed',
      installRoot,
      browserDirectory
    };
    try {
      try {
        run('NSIS isolated install', 'powershell', ['-NoProfile', '-NonInteractive', '-Command', `
$process = Start-Process -FilePath ${psQuote(setupPath)} -ArgumentList @('/S', '/NS', ('/D=' + ${psQuote(installRoot)})) -Wait -PassThru
if ($null -eq $process.ExitCode -or $process.ExitCode -ne 0) { exit 1 }
`]);
        const installedExe = join(installRoot, 'labkit.exe');
        if (!existsSync(installedExe)) throw new Error('Installed test executable not found');
        run('installed desktop smoke', process.execPath, [
          join(root, 'scripts/desktop-smoke.mjs'), '--exe', installedExe, '--width', '980', '--window-controls', '--close',
          '--profile', smokeProfile, '--expect-version', testVersion, '--expect-build-id', buildId
        ]);
      } catch (error) {
        installFailure = error instanceof Error ? error : new Error(String(error));
      }

      const uninstaller = join(installRoot, 'uninstall.exe');
      if (existsSync(uninstaller)) {
        try {
          run('NSIS isolated uninstall', 'powershell', ['-NoProfile', '-NonInteractive', '-Command', `
$process = Start-Process -FilePath ${psQuote(uninstaller)} -ArgumentList @('/S') -Wait -PassThru
if ($null -eq $process.ExitCode -or $process.ExitCode -ne 0) { exit 1 }
`]);
        } catch (error) {
          installFailure ??= error instanceof Error ? error : new Error(String(error));
        }
      } else {
        installFailure ??= new Error('Installed test uninstaller not found');
      }

      let identityCleanup;
      try {
        identityCleanup = cleanupTestIdentity();
      } catch (error) {
        identityCleanup = { errors: [error instanceof Error ? error.message : String(error)] };
        installFailure ??= error instanceof Error ? error : new Error(String(error));
      }
      const cleanup = {
        installDirectory: { path: installRoot, clean: !existsSync(installRoot) },
        browserDirectory: { path: browserDirectory, clean: !existsSync(browserDirectory) },
        profileDirectory: { path: smokeProfile, clean: !existsSync(smokeProfile) },
        registry: identityCleanup.registry ?? { clean: false },
        shortcuts: identityCleanup.shortcuts ?? { remaining: ['cleanup not evaluated'] },
        uninstallRegistry: identityCleanup.uninstallRegistry ?? { remaining: ['cleanup not evaluated'] },
        errors: identityCleanup.errors ?? []
      };
      manifestInstall.cleanup = cleanup;
      const cleanupFailures = [];
      if (!cleanup.installDirectory.clean) cleanupFailures.push('install directory remains');
      if (!cleanup.browserDirectory.clean) cleanupFailures.push('WebView2 profile remains');
      if (!cleanup.profileDirectory.clean) cleanupFailures.push('smoke profile remains');
      if (cleanup.registry.exists) cleanupFailures.push('test registry key remains');
      if (cleanup.shortcuts.remaining?.length) cleanupFailures.push('test shortcuts remain');
      if (cleanup.uninstallRegistry.remaining?.length) cleanupFailures.push('test uninstall registry key remains');
      if (cleanup.errors.length) cleanupFailures.push(...cleanup.errors);
      if (cleanupFailures.length > 0) installFailure ??= new Error(`NSIS cleanup incomplete: ${cleanupFailures.join(', ')}`);
    } finally {
      try {
        rmSync(installRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
      } catch (error) {
        installFailure ??= new Error(`NSIS install cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (installFailure) {
      manifestInstall.status = 'failed';
      manifestInstall.error = installFailure.message;
      throw installFailure;
    }
    manifestInstall.status = 'passed';
  }

  function pruneDeliveries() {
    const legalPassed = [];
    for (const entry of readdirSync(deliveryRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[0-9A-Za-z-]+$/.test(entry.name)) continue;
      try {
        const manifest = json(join(deliveryRoot, entry.name, 'manifest.json'));
        const builtAt = Date.parse(manifest.builtAt);
        if (
          manifest.schema !== 1 || manifest.status !== 'passed' || manifest.buildId !== entry.name ||
          typeof manifest.testVersion !== 'string' || typeof manifest.sourceFingerprint !== 'string' ||
          !Array.isArray(manifest.gates) || !Array.isArray(manifest.artifacts) || !Number.isFinite(builtAt) ||
          !manifest.artifacts.every((artifact) => typeof artifact.name === 'string' && basename(artifact.name) === artifact.name && existsSync(join(deliveryRoot, entry.name, artifact.name)))
        ) continue;
        legalPassed.push({ name: entry.name, builtAt });
      } catch {
        // Invalid or partial manifests are never retention candidates.
      }
    }
    legalPassed.sort((left, right) => right.builtAt - left.builtAt);
    for (const old of legalPassed.slice(5)) {
      if (old.name === buildId) continue;
      rmSync(join(deliveryRoot, old.name), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }

  try {
    fingerprint = sourceFingerprint();
    runPnpm('lint', ['lint']);
    runPnpm('typecheck', ['typecheck']);
    runPnpm('unit tests', ['test']);
    runPnpm('web E2E', ['test:e2e']);
    runPnpm('web build', ['build'], { env: buildEnv });
    run('rust fmt', 'cargo', ['fmt', '--manifest-path', cargoManifest, '--', '--check'], { env: buildEnv });
    run('rust tests', 'cargo', ['test', '--manifest-path', cargoManifest, '--workspace'], { env: buildEnv });
    run('rust clippy', 'cargo', ['clippy', '--manifest-path', cargoManifest, '--workspace', '--all-targets', '--all-features', '--', '-D warnings'], { env: buildEnv });
    runPnpm('tauri test build', [
      '--filter', '@labkit/desktop', 'tauri', 'build', '--bundles', 'nsis',
      '--config', JSON.stringify(testConfig), '--ignore-version-mismatches'
    ], { env: buildEnv });

    const builtExe = join(targetTest, 'release/labkit.exe');
    const setupName = `${testConfig.productName}_${testVersion}_x64-setup.exe`;
    const setupPath = join(targetTest, 'release/bundle/nsis', setupName);
    if (!existsSync(builtExe) || !existsSync(setupPath)) throw new Error(`Test build outputs are missing: ${builtExe}, ${setupPath}`);
    const product = nsisProductInfo(setupPath);
    if (product.ProductName !== testConfig.productName || !String(product.ProductVersion).includes(testVersion)) {
      throw new Error(`Unexpected NSIS identity: ${JSON.stringify(product)}`);
    }
    const exeArtifact = addArtifact('exe', builtExe, 'LabKit-Test.exe');
    const setupArtifact = addArtifact('nsis', setupPath, `LabKit-Test_${testVersion}_x64-setup.exe`);
    const zipPath = join(work, `LabKit-Test-portable-${buildId}.zip`);
    run('portable zip', process.execPath, [join(root, 'scripts/package-portable.mjs'), '--exe', builtExe, '--output', zipPath, '--exe-name', 'LabKit-Test.exe']);
    const zipArtifact = { kind: 'zip', name: `LabKit-Test-portable-${buildId}.zip`, path: zipPath, bytes: statSync(zipPath).size, sha256: sha256(zipPath) };
    artifacts.push(zipArtifact);

    const smokeArguments = ['--width', '1440', '--window-controls', '--close', '--expect-version', testVersion, '--expect-build-id', buildId];
    run('desktop smoke 1440', process.execPath, [join(root, 'scripts/desktop-smoke.mjs'), '--exe', builtExe, ...smokeArguments]);
    run('desktop smoke 980', process.execPath, [join(root, 'scripts/desktop-smoke.mjs'), '--exe', builtExe, '--width', '980', '--window-controls', '--close', '--expect-version', testVersion, '--expect-build-id', buildId]);
    let extractedExe;
    try {
      extractedExe = validateZip(zipPath, 'LabKit-Test.exe');
      if (sha256(extractedExe) !== exeArtifact.sha256) throw new Error('ZIP executable hash mismatch');
      run('extracted desktop smoke', process.execPath, [join(root, 'scripts/desktop-smoke.mjs'), '--exe', extractedExe, '--width', '980', '--window-controls', '--close', '--expect-version', testVersion, '--expect-build-id', buildId]);
    } finally {
      if (extractedExe) rmSync(dirname(extractedExe), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }

    const previous = readLatest();
    if (!previous || previous.nsisIdentityFingerprint !== nsisIdentityFingerprint) {
      exerciseNsisInstall(setupArtifact.path);
    } else {
      manifestInstall = { status: 'skipped', fingerprint: nsisIdentityFingerprint, reason: 'NSIS identity unchanged' };
    }

    const stableAfter = snapshotStable();
    if (stableFingerprint(stableAfter) !== stableBeforeFingerprint) throw new Error('Stable artifacts changed during test build');

    mkdirSync(deliveryRoot, { recursive: true });
    writeManifest('passed', null, work, delivery);
    renameSync(work, delivery);
    delivered = true;
    pruneDeliveries();
    atomicWriteFile(latestPath, `${JSON.stringify({
      buildId,
      testVersion,
      path: delivery,
      manifest: join(delivery, 'manifest.json'),
      sourceFingerprint: fingerprint,
      nsisIdentityFingerprint
    }, null, 2)}\n`);
    atomicWriteFile(latestTextPath, `${delivery}\n${testVersion}\n`);

    console.log(`Test build passed: ${testVersion}`);
    console.log(`Source fingerprint: ${fingerprint}`);
    for (const artifact of artifacts) console.log(`${artifact.kind}: ${pathToFileURL(join(delivery, artifact.name)).href}`);
    console.log(`manifest: ${pathToFileURL(join(delivery, 'manifest.json')).href}`);
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    const manifestDir = delivered || existsSync(delivery) ? delivery : work;
    try { writeManifest('failed', failure, manifestDir, manifestDir); } catch (manifestError) { console.error(manifestError); }
    console.error(failure.message);
    process.exitCode = 1;
  }
} finally {
  try { closeSync(lockFd); } catch { /* The descriptor may already be closed. */ }
  try { rmSync(lockPath, { force: true }); } catch (error) {
    console.error(`Could not remove test build lock: ${lockPath} (${error instanceof Error ? error.message : String(error)})`);
    process.exitCode = 1;
  }
}
