import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argument = (name) => {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${name}`);
  return value;
};
const has = (name) => process.argv.includes(name);
const psQuote = (value) => `'${String(value).replace(/'/g, "''")}'`;
const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
const normalizePath = (value) => String(value ?? '').replace(/\//g, '\\').toLowerCase();
function createDocxFixture(destination) {
  const source = mkdtempSync(join(tmpdir(), 'labkit-docx-'));
  const word = join(source, 'word');
  const rels = join(source, '_rels');
  mkdirSync(word, { recursive: true });
  mkdirSync(rels, { recursive: true });
  const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
  write(join(source, '[Content_Types].xml'), '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  write(join(rels, '.rels'), '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  write(join(word, 'document.xml'), '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>LabKit native preview smoke</w:t></w:r></w:p><w:sectPr/></w:body></w:document>');
  const result = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `Compress-Archive -Path ${psQuote(join(source, '*'))} -DestinationPath ${psQuote(destination)} -Force`], { encoding: 'utf8', windowsHide: true });
  rmSync(source, { recursive: true, force: true });
  if (result.status !== 0) throw new Error(`Could not create DOCX fixture: ${(result.stderr || result.stdout || '').trim()}`);
}
const exe = resolve(argument('--exe') ?? join(root, 'apps/desktop/src-tauri/target/release/labkit.exe'));
if (!existsSync(exe) || !statSync(exe).isFile()) throw new Error(`Release executable not found: ${exe}`);
const width = Number(argument('--width') ?? 1440);
if (!Number.isInteger(width) || width <= 0) throw new Error(`Invalid viewport width: ${width}`);
const expectedVersion = argument('--expect-version');
const expectedBuildId = argument('--expect-build-id');
const requestedPort = argument('--port');
if (requestedPort !== undefined && (!/^\d+$/.test(requestedPort) || Number(requestedPort) < 1 || Number(requestedPort) > 65535)) {
  throw new Error(`Invalid debugging port: ${requestedPort}`);
}

async function availablePort(requested) {
  const port = requested === undefined ? 0 : Number(requested);
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer();
    server.unref();
    server.once('error', (error) => rejectPort(new Error(`Debugging port ${port} is unavailable: ${error.message}`)));
    server.listen({ host: '127.0.0.1', port }, () => {
      const address = server.address();
      server.close((error) => {
        if (error) rejectPort(error);
        else resolvePort(address.port);
      });
    });
  });
}

const port = await availablePort(requestedPort);
const requestedProfile = argument('--profile');
const profile = requestedProfile === undefined ? mkdtempSync(join(tmpdir(), 'labkit-desktop-smoke-')) : resolve(requestedProfile);
mkdirSync(profile, { recursive: true });
const appData = join(profile, 'AppData');
const localAppData = join(profile, 'LocalAppData');
const webViewData = join(profile, 'WebView2');
mkdirSync(appData, { recursive: true });
mkdirSync(localAppData, { recursive: true });

const require = createRequire(join(root, 'apps/desktop/package.json'));
const { chromium } = require('@playwright/test');

function powershell(script) {
  const result = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024
  });
  if (result.status !== 0) {
    throw new Error(`PowerShell process inspection failed (${result.status ?? result.error}): ${(result.stderr || result.stdout || '').trim()}`);
  }
  return result.stdout.trim();
}

function windowsProcess(pid) {
  const output = powershell(`
$process = Get-CimInstance Win32_Process -Filter ${psQuote(`ProcessId = ${pid}`)} -ErrorAction SilentlyContinue | Select-Object -First 1
if ($process) {
  [pscustomobject]@{
    ProcessId = $process.ProcessId
    CreationDate = $process.CreationDate
    ExecutablePath = $process.ExecutablePath
    CommandLine = $process.CommandLine
  } | ConvertTo-Json -Compress
}
`);
  return output ? JSON.parse(output) : null;
}

function sameProcessIdentity(current, initial) {
  if (!current || !initial) return false;
  if (String(current.CreationDate ?? '') !== String(initial.CreationDate ?? '')) return false;
  if (!current.ExecutablePath || !initial.ExecutablePath) return false;
  return normalizePath(current.ExecutablePath) === normalizePath(initial.ExecutablePath);
}

function cdpOwners() {
  const output = powershell(`
$listenerIds = @(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
$processes = @(Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, ExecutablePath, CommandLine)
$rows = foreach ($listenerId in $listenerIds) {
  $listener = @($processes | Where-Object ProcessId -eq $listenerId | Select-Object -First 1)[0]
  $inTree = $false
  $cursor = [int]$listenerId
  $seen = @{}
  while ($cursor -gt 0 -and -not $seen.ContainsKey($cursor)) {
    $seen[$cursor] = $true
    if ($cursor -eq ${child.pid}) { $inTree = $true; break }
    $parent = @($processes | Where-Object ProcessId -eq $cursor | Select-Object -First 1)[0]
    if ($null -eq $parent) { break }
    $cursor = [int]$parent.ParentProcessId
  }
  [pscustomobject]@{ listenerPid = [int]$listenerId; inTree = $inTree; process = $listener }
}
ConvertTo-Json -InputObject @($rows) -Compress -Depth 4
`);
  const parsed = JSON.parse(output || '[]');
  return Array.isArray(parsed) ? parsed : [parsed];
}

function verifyCdpOwnership() {
  const owners = cdpOwners();
  if (owners.length === 0) throw new Error(`No CDP listener found on port ${port}`);
  const expectedExe = normalizePath(exe);
  const invalid = owners.filter((owner) => {
    const commandLine = String(owner.process?.CommandLine ?? '');
    const executablePath = normalizePath(owner.process?.ExecutablePath);
    return !owner.inTree && !commandLine.toLowerCase().includes(expectedExe) && executablePath !== expectedExe && !/labkit/i.test(commandLine);
  });
  if (invalid.length > 0) {
    throw new Error(`CDP listener does not belong to this LabKit launch: ${invalid.map((owner) => owner.listenerPid).join(', ')}`);
  }
  return owners.map((owner) => owner.listenerPid);
}

async function waitForChildExit(timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      exited,
      new Promise((resolveTimeout) => { timer = setTimeout(() => resolveTimeout(null), timeoutMs); })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

let child;
let childIdentity;
let childExit;
let spawnError;
let exited;
const runtimeErrors = [];
const observedPages = new WeakSet();
let browser;
let failure;
let closedNaturally = false;
let projectCount = 0;

try {
  child = spawn(exe, [], {
    cwd: dirname(exe),
    env: {
      ...process.env,
      APPDATA: appData,
      LOCALAPPDATA: localAppData,
      WEBVIEW2_USER_DATA_FOLDER: webViewData,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`
    },
    detached: true,
    windowsHide: true,
    stdio: 'ignore'
  });
  child.once('error', (error) => { spawnError = error; });
  exited = new Promise((resolveExit) => {
    child.once('exit', (code, signal) => {
      childExit = { code, signal };
      resolveExit(childExit);
    });
  });

  const identityDeadline = Date.now() + 5000;
  while (Date.now() < identityDeadline && child.pid && !childIdentity && !spawnError && !childExit) {
    childIdentity = windowsProcess(child.pid);
    if (!childIdentity) await delay(100);
  }
  if (spawnError) throw spawnError;
  if (childExit) throw new Error(`LabKit exited before startup: ${JSON.stringify(childExit)}`);
  if (!childIdentity) throw new Error(`Could not identify child process ${child.pid}`);
  if (childIdentity.ExecutablePath && normalizePath(childIdentity.ExecutablePath) !== normalizePath(exe)) {
    throw new Error(`Child executable identity mismatch: ${childIdentity.ExecutablePath}`);
  }

  let pages = [];
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    if (childExit) throw new Error(`LabKit exited before CDP was ready: ${JSON.stringify(childExit)}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        const targets = await response.json();
        if (Array.isArray(targets) && targets.some((target) => target.type === 'page')) {
          verifyCdpOwnership();
          pages = targets.filter((target) => target.type === 'page');
          break;
        }
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('CDP listener does not belong')) throw error;
      pages = [];
    }
    await delay(250);
  }
  if (pages.length === 0) throw new Error(`WebView2 CDP endpoint did not become ready on port ${port}`);
  verifyCdpOwnership();
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context = browser.contexts()[0];
  if (!context) throw new Error('CDP browser context was not available');
  const observePage = (page) => {
    if (observedPages.has(page)) return;
    observedPages.add(page);
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const location = message.location();
      runtimeErrors.push(`console.error: ${message.text()}${location.url ? ` (${location.url}:${location.lineNumber})` : ''}`);
    });
    page.on('pageerror', (error) => runtimeErrors.push(`pageerror: ${error instanceof Error ? error.message : String(error)}`));
  };
  context.on('page', observePage);
  for (const page of context.pages()) observePage(page);
  const page = context.pages()[0] ?? await context.newPage();
  observePage(page);
  await page.waitForFunction(() => document.title.startsWith('LabKit') && Boolean(document.querySelector('#root')?.childElementCount), null, { timeout: 60000 });
  await page.setViewportSize({ width, height: 900 });

  if (await page.getByText('欢迎使用 LabKit', { exact: true }).count()) {
    await page.locator('#vault-parent').fill(join(profile, 'vaults'));
    await page.locator('#vault-name').fill('Smoke Vault');
    await page.getByRole('button', { name: '创建资料库' }).click();
  }
  await page.locator('.prow').first().waitFor({ timeout: 60000 });
  projectCount = await page.locator('.prow').count();
  if (projectCount < 3) throw new Error(`Expected three sample projects, got ${projectCount}`);
  await page.keyboard.press('Control+k');
  await page.locator('.palette').waitFor({ timeout: 10000 });
  await page.keyboard.press('Escape');
  await page.locator('.prow').first().click({ button: 'right' });
  await page.getByRole('menu').waitFor({ timeout: 10000 });
  await page.keyboard.press('Escape');
  const sidebarWidth = await page.locator('.sidebar').evaluate((element) => element.getBoundingClientRect().width);
  if (width <= 980 && sidebarWidth !== 60) throw new Error(`Expected 60px sidebar at ${width}px, got ${sidebarWidth}`);

  if (has('--portfolio')) {
    await page.locator('.prow').first().click();
    await page.locator('.sect-h').filter({ hasText: '里程碑' }).waitFor({ timeout: 10000 });
    if (!await page.locator('.ms-row').count()) {
      const milestoneDate = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
      await page.getByRole('button', { name: '添加里程碑' }).click();
      await page.getByLabel('里程碑标题').fill('Smoke 里程碑');
      await page.getByLabel('里程碑日期').fill(milestoneDate);
      await page.getByRole('button', { name: '添加', exact: true }).click();
      await page.locator('.ms-row').first().waitFor({ timeout: 10000 });
    }
    await page.getByRole('link', { name: '课题总览' }).click();
    await page.getByRole('button', { name: '看板' }).click();
    await page.locator('.board-col').first().waitFor({ timeout: 10000 });
    const columns = await page.locator('.board-col').count();
    if (columns !== 4) throw new Error(`Expected 4 board columns, got ${columns}`);
    const cards = await page.locator('.board-card').count();
    if (cards < 3) throw new Error(`Expected sample project cards on the board, got ${cards}`);
    await page.getByRole('button', { name: '路线图' }).click();
    await page.locator('.roadmap-row').first().waitFor({ timeout: 10000 });
    const roadmapRows = await page.locator('.roadmap-row').count();
    if (roadmapRows < 3) throw new Error(`Expected roadmap rows, got ${roadmapRows}`);
    if (!await page.locator('.roadmap-bar').count()) throw new Error('Roadmap rendered no project spans');
    if (!await page.locator('.roadmap-ms').count()) throw new Error('Roadmap rendered no milestone markers after adding one');
    await page.getByRole('button', { name: '列表' }).click();
    await page.locator('.prow').first().click();
    await page.getByRole('button', { name: '结题' }).click();
    const closeOut = page.getByRole('dialog', { name: '结题复盘' });
    await closeOut.waitFor({ timeout: 10000 });
    const checks = await closeOut.locator('.closeout-item').count();
    if (checks !== 4) throw new Error(`Expected 4 close-out checks, got ${checks}`);
    await page.getByRole('button', { name: '取消' }).click();
    await page.getByRole('link', { name: '课题总览' }).click();
    await page.locator('.prow').first().waitFor({ timeout: 10000 });
  }

  if (has('--context-menu')) {
    await page.locator('.page-title').first().click({ button: 'right' });
    if (await page.getByRole('menu').count()) throw new Error('Blank area unexpectedly opened a custom context menu');
    await page.locator('.prow').first().click({ button: 'right' });
    await page.getByRole('menu').waitFor({ timeout: 10000 });
    if (!await page.getByRole('menuitem', { name: /打开/ }).count()) throw new Error('Project context menu is missing its open action');
    await page.keyboard.press('Escape');
  }

  if (has('--stages')) {
    await page.locator('.prow').first().click();
    const stageSection = page.locator('.sect-h').filter({ hasText: '阶段' }).first();
    await stageSection.waitFor({ timeout: 10000 });
    await stageSection.getByRole('button', { name: '新建阶段' }).click();
    const dialog = page.getByRole('dialog', { name: /新建阶段/ });
    await dialog.waitFor({ timeout: 10000 });
    await dialog.getByPlaceholder('例如：基线建模、随访、统计分析').fill(`Smoke 阶段 ${Date.now() % 100000}`);
    await dialog.getByRole('button', { name: '创建阶段' }).click();
    await page.locator('.detail-title-row').filter({ hasText: '阶段' }).waitFor({ timeout: 15000 });
    const parentLink = page.locator('.detail-trail a').first();
    if (await parentLink.count()) await parentLink.click();
    else await page.getByRole('link', { name: '课题总览' }).click();
    await page.locator('.stage-row').first().waitFor({ timeout: 15000 });
    const stageRows = await page.locator('.stage-row').count();
    if (stageRows < 1) throw new Error('Stage tree rendered no rows after creating a stage');
  }

  if (has('--preview')) {
    const smokeVault = join(profile, 'vaults', 'Smoke Vault');
    if (existsSync(smokeVault)) createDocxFixture(join(smokeVault, 'native-smoke.docx'));
    await page.locator('.sidebar a[href="#/files"]').click();
    await page.locator('.file-tree').waitFor({ timeout: 10000 });
    if (existsSync(join(smokeVault, 'native-smoke.docx'))) {
      await page.getByRole('button', { name: '扫描索引' }).click();
      const officeRow = page.locator('.tree-row').filter({ hasText: 'native-smoke.docx' }).first();
      await officeRow.waitFor({ timeout: 30000 });
      await officeRow.click();
      await page.locator('.preview-docx').waitFor({ timeout: 30000 });
      await page.getByText('LabKit native preview smoke', { exact: false }).waitFor({ timeout: 20000 });
      const nativePreview = await page.evaluate(async () => {
        try {
          const session = await window.__TAURI_INTERNALS__.invoke('native_preview_open', { rootId: 'self', path: 'native-smoke.docx', bounds: { x: 160, y: 160, width: 640, height: 420 } });
          await new Promise((done) => setTimeout(done, 500));
          await window.__TAURI_INTERNALS__.invoke('native_preview_close');
          return { ok: true, session };
        } catch (error) {
          return { ok: false, error: error && typeof error === 'object' ? JSON.stringify(error) : String(error) };
        }
      });
      if (!nativePreview.ok || !nativePreview.session?.hwnd) throw new Error(`Windows native preview failed: ${nativePreview.error ?? 'no hwnd'}`);
      await page.keyboard.press('Space');
      await page.locator('.preview-overlay-panel').waitFor({ timeout: 10000 });
      await page.keyboard.press('Escape');
      await page.locator('.preview-overlay-panel').waitFor({ state: 'detached', timeout: 10000 });
    }
    await page.waitForFunction(() => !document.querySelector('.file-tree')?.textContent?.includes('正在读取本地数据'), null, { timeout: 15000 });
  }

  if (expectedVersion !== undefined || expectedBuildId !== undefined) {
    const sidebarText = (await page.locator('.sb-version').textContent())?.replace(/\s+/g, ' ').trim() ?? '';
    const suffix = ' · 本地模式';
    if (!sidebarText.endsWith(suffix)) throw new Error(`Unexpected Sidebar version display: ${sidebarText}`);
    const displayVersion = sidebarText.slice(0, -suffix.length);
    if (!displayVersion) throw new Error('Sidebar version display is empty');
    await page.locator('.sidebar a[href="#/settings/general"]').click();
    await page.getByRole('button', { name: '关于', exact: true }).click();
    await page.waitForFunction(() => window.location.hash === '#/settings/about');
    const aboutText = (await page.locator('.settings .set-group-h').first().textContent())?.replace(/\s+/g, ' ').trim() ?? '';
    if (aboutText !== `LabKit ${displayVersion}`) throw new Error(`Unexpected About version display: ${aboutText}`);
    const parts = displayVersion.split(' · ');
    if (expectedVersion !== undefined && parts[0] !== expectedVersion) {
      throw new Error(`Expected version ${expectedVersion}, got ${parts[0]}`);
    }
    if (expectedBuildId !== undefined && (parts.length !== 2 || parts[1] !== expectedBuildId)) {
      throw new Error(`Expected build id ${expectedBuildId}, got ${displayVersion}`);
    }
    if (expectedVersion !== undefined && expectedBuildId !== undefined && displayVersion !== `${expectedVersion} · ${expectedBuildId}`) {
      throw new Error(`Expected exact display ${expectedVersion} · ${expectedBuildId}, got ${displayVersion}`);
    }
  }

  if (has('--window-controls')) {
    const nativeState = async () => page.evaluate(async () => ({
      minimized: await window.__TAURI_INTERNALS__.invoke('plugin:window|is_minimized', { label: 'main' }),
      maximized: await window.__TAURI_INTERNALS__.invoke('plugin:window|is_maximized', { label: 'main' })
    }));
    const waitState = async (expected) => {
      const stateDeadline = Date.now() + 5000;
      while (Date.now() < stateDeadline) {
        const state = await nativeState();
        if ((expected === 'minimized' && state.minimized) || (expected === 'maximized' && state.maximized) || (expected === 'normal' && !state.minimized && !state.maximized)) return;
        await delay(100);
      }
      throw new Error(`Window did not become ${expected}`);
    };
    await page.locator('.wincontrols .winbtn').nth(1).click();
    await waitState('maximized');
    await page.locator('.wincontrols .winbtn').nth(1).click();
    await waitState('normal');
    await page.locator('.wincontrols .winbtn').nth(0).click();
    await waitState('minimized');
    await page.evaluate(async () => {
      await window.__TAURI_INTERNALS__.invoke('plugin:window|unminimize', { label: 'main' });
    });
    await waitState('normal');
  }

  if (has('--close')) {
    await page.locator('.wincontrols .winbtn').nth(2).click();
    const result = await waitForChildExit(10000);
    if (!result) throw new Error('Window did not close naturally within 10 seconds');
    closedNaturally = true;
    if (result.code !== 0) throw new Error(`LabKit close exited with code ${result.code}, signal ${result.signal}`);
    console.log(`LabKit window closed naturally with exit code ${result.code}`);
  }
} catch (error) {
  failure = error instanceof Error ? error : new Error(String(error));
} finally {
  let cleanupFailure;
  try {
    await browser?.close();
  } catch (error) {
    cleanupFailure = error instanceof Error ? error : new Error(String(error));
  }
  browser = undefined;

  if (!closedNaturally && child?.pid && !childExit) {
    let current;
    try {
      current = await windowsProcess(child.pid);
    } catch (error) {
      cleanupFailure = new Error(`Child identity recheck failed for ${child.pid}; refusing taskkill: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (current && sameProcessIdentity(current, childIdentity)) {
      const killed = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      if (killed.status !== 0) {
        cleanupFailure = new Error(`taskkill failed for child ${child.pid}: ${killed.error?.message ?? killed.status}`);
      } else if (!await waitForChildExit(10000)) {
        cleanupFailure = new Error(`Child process tree ${child.pid} did not exit after taskkill`);
      }
    } else if (current) {
      cleanupFailure = new Error(`Child PID ${child.pid} changed identity; refusing taskkill`);
    }
  }

  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  } catch (error) {
    cleanupFailure = new Error(`Smoke profile cleanup failed: ${profile} (${error instanceof Error ? error.message : String(error)})`);
  }
  if (cleanupFailure) {
    if (failure) failure.message += `\n${cleanupFailure.message}`;
    else failure = cleanupFailure;
  }
}

if (runtimeErrors.length > 0) {
  const error = new Error(`Desktop smoke captured runtime errors:\n${runtimeErrors.join('\n')}`);
  if (failure) failure.message += `\n${error.message}`;
  else failure = error;
}
if (failure) throw failure;
console.log(`LabKit desktop smoke passed: ${projectCount} projects, ${width}px viewport, CDP port ${port}`);
