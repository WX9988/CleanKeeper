import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { app, nativeImage } from 'electron';
import { AppRegion, DetectedProxyClient, DiscoveredApp, ProtectedApp } from '../types';
import { inferAppRegion } from '../core/configStore';

const execFileAsync = promisify(execFile);

interface KnownAppSignature {
  id: string;
  name: string;
  category: 'ai' | 'dev' | 'social' | 'browser' | 'custom';
  region: AppRegion;
  processNames: string[];
  keywords: string[];
  winCandidatePaths?: () => string[];
  macAppNames?: string[];
}

const LOCAL_APP_DATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const PROGRAM_FILES = process.env.ProgramFiles || 'C:\\Program Files';
const PROGRAM_FILES_X86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

const KNOWN_APPS: KnownAppSignature[] = [
  {
    id: 'claude-desktop',
    name: 'Claude Desktop',
    category: 'ai',
    region: 'overseas',
    processNames: ['Claude', 'claude.exe'],
    keywords: ['claude'],
    winCandidatePaths: () => [
      path.join(LOCAL_APP_DATA, 'AnthropicClaude', 'claude.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'claude-desktop', 'Claude.exe'),
    ],
    macAppNames: ['Claude.app'],
  },
  {
    id: 'orca',
    name: 'Orca',
    category: 'ai',
    region: 'overseas',
    processNames: ['Orca', 'orca.exe'],
    keywords: ['orca'],
    winCandidatePaths: () => [
      path.join(LOCAL_APP_DATA, 'Programs', 'orca', 'Orca.exe'),
      path.join(LOCAL_APP_DATA, 'Orca', 'Orca.exe'),
    ],
    macAppNames: ['Orca.app'],
  },
  {
    id: 'cursor',
    name: 'Cursor',
    category: 'dev',
    region: 'overseas',
    processNames: ['Cursor', 'Cursor.exe'],
    keywords: ['cursor'],
    winCandidatePaths: () => [
      path.join(LOCAL_APP_DATA, 'Programs', 'cursor', 'Cursor.exe'),
    ],
    macAppNames: ['Cursor.app'],
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    category: 'ai',
    region: 'overseas',
    processNames: ['ChatGPT', 'ChatGPT.exe'],
    keywords: ['chatgpt'],
    winCandidatePaths: () => [
      path.join(LOCAL_APP_DATA, 'Programs', 'ChatGPT', 'ChatGPT.exe'),
    ],
    macAppNames: ['ChatGPT.app'],
  },
  {
    id: 'telegram',
    name: 'Telegram',
    category: 'social',
    region: 'overseas',
    processNames: ['Telegram', 'Telegram.exe'],
    keywords: ['telegram'],
    winCandidatePaths: () => [
      path.join(os.homedir(), 'AppData', 'Roaming', 'Telegram Desktop', 'Telegram.exe'),
      path.join(PROGRAM_FILES, 'Telegram Desktop', 'Telegram.exe'),
    ],
    macAppNames: ['Telegram.app'],
  },
  {
    id: 'discord',
    name: 'Discord',
    category: 'social',
    region: 'overseas',
    processNames: ['Discord', 'Discord.exe'],
    keywords: ['discord'],
    winCandidatePaths: () => [
      path.join(LOCAL_APP_DATA, 'Discord', 'Update.exe'),
    ],
    macAppNames: ['Discord.app'],
  },
  {
    id: 'chrome',
    name: 'Google Chrome',
    category: 'browser',
    region: 'overseas',
    processNames: ['chrome', 'chrome.exe', 'Google Chrome'],
    keywords: ['google chrome', 'chrome'],
    winCandidatePaths: () => [
      path.join(PROGRAM_FILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(PROGRAM_FILES_X86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(LOCAL_APP_DATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ],
    macAppNames: ['Google Chrome.app'],
  },
  {
    id: 'edge',
    name: 'Microsoft Edge',
    category: 'browser',
    region: 'overseas',
    processNames: ['msedge', 'msedge.exe', 'Microsoft Edge'],
    keywords: ['msedge', 'microsoft edge'],
    winCandidatePaths: () => [
      path.join(PROGRAM_FILES_X86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(PROGRAM_FILES, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ],
    macAppNames: ['Microsoft Edge.app'],
  },
  {
    id: 'vscode',
    name: 'VS Code',
    category: 'dev',
    region: 'overseas',
    processNames: ['Code', 'Code.exe'],
    keywords: ['visual studio code', 'vscode'],
    winCandidatePaths: () => [
      path.join(LOCAL_APP_DATA, 'Programs', 'Microsoft VS Code', 'Code.exe'),
      path.join(PROGRAM_FILES, 'Microsoft VS Code', 'Code.exe'),
    ],
    macAppNames: ['Visual Studio Code.app'],
  },
  {
    id: 'wechat',
    name: '微信',
    category: 'social',
    region: 'domestic',
    processNames: ['Weixin', 'WeChat', 'Weixin.exe', 'WeChat.exe'],
    keywords: ['weixin', 'wechat', '微信'],
    winCandidatePaths: () => [
      path.join(PROGRAM_FILES, 'Tencent', 'WeChat', 'WeChat.exe'),
      path.join(PROGRAM_FILES_X86, 'Tencent', 'WeChat', 'WeChat.exe'),
      path.join(PROGRAM_FILES, 'Tencent', 'Weixin', 'Weixin.exe'),
    ],
    macAppNames: ['WeChat.app'],
  },
  {
    id: 'feishu',
    name: '飞书',
    category: 'social',
    region: 'domestic',
    processNames: ['Feishu', 'Lark', 'Feishu.exe'],
    keywords: ['feishu', 'lark', '飞书'],
    winCandidatePaths: () => [
      path.join(LOCAL_APP_DATA, 'Programs', 'Feishu', 'Feishu.exe'),
    ],
    macAppNames: ['Lark.app', 'Feishu.app'],
  },
  {
    id: 'jianying',
    name: '剪映专业版',
    category: 'custom',
    region: 'domestic',
    processNames: ['JianyingPro', 'JianyingPro.exe'],
    keywords: ['jianying', '剪映'],
    winCandidatePaths: () => [
      path.join(LOCAL_APP_DATA, 'JianyingPro', 'Apps', 'JianyingPro.exe'),
    ],
    macAppNames: ['VideoFusion-macOS.app'],
  },
];

const iconCache = new Map<string, string | null>();
let genericWinExeIconPromise: Promise<string | null> | null = null;
let installedCatalogCache: { items: DiscoveredApp[]; expiresAt: number } | null = null;
let installedCatalogInFlight: Promise<DiscoveredApp[]> | null = null;

function loadImageAsDataUrl(imgPath?: string): string | undefined {
  if (!imgPath || !fs.existsSync(imgPath)) return undefined;
  try {
    const img = nativeImage.createFromPath(imgPath);
    if (img && !img.isEmpty()) {
      return img.resize({ width: 64, height: 64 }).toDataURL();
    }
  } catch {
  }
  return undefined;
}

function getGenericWinExeIcon(): Promise<string | null> {
  if (genericWinExeIconPromise) return genericWinExeIconPromise;
  if (process.platform !== 'win32') {
    genericWinExeIconPromise = Promise.resolve(null);
    return genericWinExeIconPromise;
  }
  genericWinExeIconPromise = (async () => {
    const tmpFile = path.join(os.tmpdir(), `ck-generic-icon-${process.pid}-${Date.now()}.exe`);
    try {
      fs.writeFileSync(tmpFile, Buffer.alloc(0));
      const img = await app.getFileIcon(tmpFile, { size: 'large' });
      return img && !img.isEmpty() ? img.toDataURL() : null;
    } catch {
      return null;
    } finally {
      try {
        fs.unlinkSync(tmpFile);
      } catch {
      }
    }
  })();
  return genericWinExeIconPromise;
}

function findBundledResourceIcon(filePath: string, deep = false): string | undefined {
  const dir = path.dirname(filePath);
  const directCandidates = [
    path.join(dir, 'resources', 'app.asar.unpacked', 'resources', 'icon.png'),
    path.join(dir, 'resources', 'app.asar.unpacked', 'icon.png'),
    path.join(dir, 'resources', 'icon.png'),
    path.join(dir, 'resources', 'app', 'icon.png'),
    path.join(dir, 'resources', 'icon.ico'),
    path.join(dir, 'icon.ico'),
    path.join(dir, 'logo.ico'),
    path.join(dir, 'app.ico'),
    path.join(dir, 'icon_product.ico'),
  ];
  for (const candidate of directCandidates) {
    const url = loadImageAsDataUrl(candidate);
    if (url) return url;
  }

  if (!deep) return undefined;

  const fallbackNames = [
    path.join(dir, 'uninstallerIcon.ico'),
    path.join(path.dirname(dir), 'icon.ico'),
    path.join(path.dirname(dir), 'logo.ico'),
    path.join(path.dirname(dir), 'uninstallerIcon.ico'),
  ];
  for (const candidate of fallbackNames) {
    const url = loadImageAsDataUrl(candidate);
    if (url) return url;
  }

  try {
    const entries = fs.readdirSync(dir);
    const ico = entries.find((f) => f.toLowerCase().endsWith('.ico'));
    if (ico) {
      const url = loadImageAsDataUrl(path.join(dir, ico));
      if (url) return url;
    }
  } catch {
  }
  return undefined;
}

export async function extractFileIconDataUrl(
  filePath?: string,
  explicitIconPath?: string
): Promise<string | undefined> {
  if (!filePath || !fs.existsSync(filePath)) {
    if (explicitIconPath) return loadImageAsDataUrl(explicitIconPath);
    return undefined;
  }

  const cacheKey = `${filePath.toLowerCase()}|${(explicitIconPath || '').toLowerCase()}`;
  if (iconCache.has(cacheKey)) {
    return iconCache.get(cacheKey) || undefined;
  }

  if (explicitIconPath && /\.(ico|png)$/i.test(explicitIconPath)) {
    const direct = loadImageAsDataUrl(explicitIconPath);
    if (direct) {
      iconCache.set(cacheKey, direct);
      return direct;
    }
  }

  const bundled = findBundledResourceIcon(filePath, false);
  if (bundled) {
    iconCache.set(cacheKey, bundled);
    return bundled;
  }

  const genericIcon = await getGenericWinExeIcon();
  try {
    const img = await app.getFileIcon(filePath, { size: 'large' });
    if (img && !img.isEmpty()) {
      const url = img.toDataURL();
      if (!genericIcon || url !== genericIcon) {
        iconCache.set(cacheKey, url);
        return url;
      }
    }
  } catch {
  }

  const deepFallback = findBundledResourceIcon(filePath, true);
  if (deepFallback) {
    iconCache.set(cacheKey, deepFallback);
    return deepFallback;
  }

  if (explicitIconPath && fs.existsSync(explicitIconPath) && explicitIconPath.toLowerCase().endsWith('.exe')) {
    try {
      const img = await app.getFileIcon(explicitIconPath, { size: 'large' });
      if (img && !img.isEmpty()) {
        const url = img.toDataURL();
        if (!genericIcon || url !== genericIcon) {
          iconCache.set(cacheKey, url);
          return url;
        }
      }
    } catch {
    }
  }

  iconCache.set(cacheKey, null);
  return undefined;
}

function cleanRegPath(raw: unknown): string {
  if (!raw) return '';
  let s = String(raw).trim();
  if (s.startsWith('"')) {
    const endQuote = s.indexOf('"', 1);
    if (endQuote > 1) s = s.slice(1, endQuote);
  }
  s = s.replace(/,-?\d+$/, '').trim();
  s = s.replace(/%([^%]+)%/g, (_m, envKey: string) => process.env[envKey] || _m);
  return s;
}

function resolveExeNearDir(baseDir: string, processNames?: string[]): string | undefined {
  if (!baseDir || !fs.existsSync(baseDir)) return undefined;
  const normBase = path.resolve(baseDir).toLowerCase().replace(/[\\\/]+$/, '');
  if (
    /^[a-z]:$/.test(normBase) ||
    normBase.endsWith('\\program files') ||
    normBase.endsWith('\\program files (x86)') ||
    normBase.endsWith('\\windows') ||
    normBase.endsWith('\\system32')
  ) {
    return undefined;
  }
  const targets = processNames
    ? processNames
        .map((n) => (n.toLowerCase().endsWith('.exe') ? n : `${n}.exe`))
        .map((n) => n.toLowerCase())
    : null;

  const isBadExe = (name: string) =>
    /(unins|uninstall|setup|update|updater|crashpad|helper|elevate|helper|redist)/i.test(name);

  const findInDir = (dir: string): string | undefined => {
    try {
      const files = fs.readdirSync(dir);
      if (targets) {
        for (const entry of files) {
          if (targets.includes(entry.toLowerCase())) {
            const full = path.join(dir, entry);
            if (fs.existsSync(full)) return full;
          }
        }
      } else {
        const exes = files.filter((f) => f.toLowerCase().endsWith('.exe') && !isBadExe(f));
        if (exes.length > 0) {
          return path.join(dir, exes[0]);
        }
      }
    } catch {
    }
    return undefined;
  };

  const direct = findInDir(baseDir);
  if (direct) return direct;

  try {
    const subdirs = fs
      .readdirSync(baseDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
      .reverse();
    for (const sub of subdirs.slice(0, 6)) {
      const hit = findInDir(path.join(baseDir, sub));
      if (hit) return hit;
    }
  } catch {
  }
  return undefined;
}

interface RunningProcEntry {
  name: string;
  processName: string;
  path: string;
  hasWindow: boolean;
}

interface RegistryAppEntry {
  displayName: string;
  displayIcon: string;
  installLocation: string;
}

interface StartMenuEntry {
  name: string;
  target: string;
  iconLoc: string;
}

async function runPowerShellUtf8(body: string): Promise<string> {
  const fullScript = `$ProgressPreference = 'SilentlyContinue'\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${body}`;
  const encoded = Buffer.from(fullScript, 'utf16le').toString('base64');
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { maxBuffer: 10 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }
  );
  return stdout.trim();
}

async function getRunningAppsWindows(): Promise<RunningProcEntry[]> {
  try {
    const stdout = await runPowerShellUtf8(
      `Get-Process | Where-Object { $_.Path } | Select-Object ProcessName,Path,Description,@{n='HasWin';e={[bool]$_.MainWindowTitle}} | Sort-Object ProcessName -Unique | ConvertTo-Json -Compress`
    );
    if (!stdout) return [];
    const parsed = JSON.parse(stdout);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const ignored = new Set([
      'explorer',
      'applicationframehost',
      'textinputhost',
      'systemsettings',
      'shellexperiencehost',
      'searchhost',
      'electron',
      'cleankeeper',
      'taskmgr',
      'cmd',
      'powershell',
      'windowsterminal',
      'nvidia overlay',
      'clash-verge',
      'clash-verge-service',
      'flclashhelperservice',
    ]);
    return list
      .filter((p) => p && p.ProcessName && !ignored.has(String(p.ProcessName).toLowerCase()))
      .map((p) => ({
        name: String(p.Description || p.ProcessName).trim(),
        processName: String(p.ProcessName).trim(),
        path: String(p.Path || '').trim(),
        hasWindow: Boolean(p.HasWin),
      }));
  } catch {
    return [];
  }
}

async function getRegistryAppsWindows(): Promise<RegistryAppEntry[]> {
  try {
    const stdout = await runPowerShellUtf8(`
$paths = @(
  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
Get-ItemProperty $paths -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -and ($_.DisplayIcon -or $_.InstallLocation) } |
  Select-Object DisplayName,DisplayIcon,InstallLocation |
  ConvertTo-Json -Compress
`);
    if (!stdout) return [];
    const parsed = JSON.parse(stdout);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .filter((item) => item && item.DisplayName)
      .map((item) => ({
        displayName: String(item.DisplayName).trim(),
        displayIcon: cleanRegPath(item.DisplayIcon),
        installLocation: cleanRegPath(item.InstallLocation),
      }));
  } catch {
    return [];
  }
}

async function getStartMenuAppsWindows(): Promise<StartMenuEntry[]> {
  try {
    const stdout = await runPowerShellUtf8(`
$wsh = New-Object -ComObject WScript.Shell
$dirs = @(
  (Join-Path $env:ProgramData 'Microsoft\\Windows\\Start Menu\\Programs'),
  (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs')
)
$res = Get-ChildItem $dirs -Filter *.lnk -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
  try {
    $sc = $wsh.CreateShortcut($_.FullName)
    if ($sc.TargetPath -and $sc.TargetPath.EndsWith('.exe', [StringComparison]::OrdinalIgnoreCase)) {
      [PSCustomObject]@{ name = $_.BaseName; target = $sc.TargetPath; iconLoc = $sc.IconLocation }
    }
  } catch {}
}
$res | ConvertTo-Json -Compress
`);
    if (!stdout) return [];
    const parsed = JSON.parse(stdout);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .filter((item) => item && item.name && item.target)
      .map((item) => ({
        name: String(item.name).trim(),
        target: String(item.target).trim(),
        iconLoc: cleanRegPath(item.iconLoc),
      }));
  } catch {
    return [];
  }
}

function findRegistryExeForKnown(sig: KnownAppSignature, regApps: RegistryAppEntry[]): string | undefined {
  const match = regApps.find((entry) => {
    const dn = entry.displayName.toLowerCase();
    if (dn.includes('webview2') || dn.includes('updater') || dn.includes('runtime')) return false;
    return sig.keywords.some((kw) => dn.includes(kw.toLowerCase()));
  });
  if (!match) return undefined;

  const iconLower = match.displayIcon.toLowerCase();
  if (
    match.displayIcon &&
    iconLower.endsWith('.exe') &&
    !iconLower.includes('unins') &&
    !iconLower.includes('update.exe') &&
    fs.existsSync(match.displayIcon)
  ) {
    return match.displayIcon;
  }

  if (match.installLocation) {
    const hit = resolveExeNearDir(match.installLocation, sig.processNames);
    if (hit) return hit;
  }

  if (match.displayIcon) {
    const parent = path.dirname(match.displayIcon);
    const hit = resolveExeNearDir(parent, sig.processNames);
    if (hit) return hit;
  }

  return undefined;
}

function isExcludedShortcut(name: string, targetPath: string): boolean {
  const n = name.toLowerCase();
  const base = path.basename(targetPath).toLowerCase();
  const t = targetPath.toLowerCase();
  if (
    /(uninstall|卸载|unins|setup|installer|readme|help|帮助|manual|license|cleankeeper|powershell|cmd\.exe|regedit|narrator|magnify|osk\.exe|mstsc|perfmon|eventvwr|compmgmt|dfrgui|cleanmgr|control\.exe|taskmgr|mmc\.exe|msiexec|rundll32|officeclicktorun|applesoftwareupdate|codec tweak|directvobsub|lav audio|lav video|lav splitter|install additional|webview2|physx)/i.test(
      `${n} ${base}`
    )
  ) {
    return true;
  }
  if (
    t.includes('\\windows\\system32\\') ||
    t.includes('\\windows\\syswow64\\') ||
    t.includes('\\windows\\installer\\')
  ) {
    return true;
  }
  return false;
}

function scanMacApplications(): Array<{ name: string; processName: string; path: string }> {
  const dirs = ['/Applications', path.join(os.homedir(), 'Applications')];
  const results: Array<{ name: string; processName: string; path: string }> = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      for (const entry of fs.readdirSync(dir)) {
        if (!entry.endsWith('.app')) continue;
        const appName = entry.replace(/\.app$/i, '');
        results.push({ name: appName, processName: appName, path: path.join(dir, entry) });
      }
    } catch {
    }
  }
  return results;
}

export async function scanLocalApps(configuredApps: ProtectedApp[] = []): Promise<DiscoveredApp[]> {
  const discovered = new Map<string, DiscoveredApp>();

  if (process.platform === 'win32') {
    const [running, regApps] = await Promise.all([
      getRunningAppsWindows(),
      getRegistryAppsWindows(),
    ]);

    for (const sig of KNOWN_APPS) {
      const candidatePath =
        sig.winCandidatePaths?.().find((p) => fs.existsSync(p)) ||
        findRegistryExeForKnown(sig, regApps);
      if (candidatePath) {
        discovered.set(sig.id, {
          id: sig.id,
          name: sig.name,
          category: sig.category,
          region: sig.region,
          processNames: sig.processNames,
          executablePath: candidatePath,
          isRunning: false,
          recommended:
            sig.region === 'overseas' && (sig.category === 'ai' || sig.category === 'dev'),
        });
      }
    }

    for (const proc of running) {
      const lowerProc = proc.processName.toLowerCase();
      const matchedKnown = KNOWN_APPS.find(
        (sig) =>
          sig.processNames.some((n) => n.toLowerCase().replace(/\.exe$/i, '') === lowerProc) ||
          (proc.hasWindow && sig.keywords.some((k) => lowerProc.includes(k)))
      );

      if (matchedKnown) {
        const existing = discovered.get(matchedKnown.id);
        const validProcPath = proc.path && fs.existsSync(proc.path) ? proc.path : undefined;
        discovered.set(matchedKnown.id, {
          id: matchedKnown.id,
          name: matchedKnown.name,
          category: matchedKnown.category,
          region: matchedKnown.region,
          processNames: matchedKnown.processNames,
          executablePath: validProcPath || existing?.executablePath,
          isRunning: true,
          recommended:
            matchedKnown.region === 'overseas' &&
            (matchedKnown.category === 'ai' || matchedKnown.category === 'dev'),
        });
      } else if (proc.hasWindow) {
        const id = `detected-${lowerProc}`;
        if (!discovered.has(id)) {
          const name = proc.name || proc.processName;
          const procNames = [proc.processName, `${proc.processName}.exe`];
          discovered.set(id, {
            id,
            name,
            category: 'custom',
            region: inferAppRegion(name, procNames, proc.path),
            processNames: procNames,
            executablePath: proc.path,
            isRunning: true,
            recommended: false,
          });
        }
      }
    }

    for (const cfgApp of configuredApps) {
      if (discovered.has(cfgApp.id)) continue;
      if (cfgApp.executablePath && fs.existsSync(cfgApp.executablePath)) {
        discovered.set(cfgApp.id, {
          id: cfgApp.id,
          name: cfgApp.name,
          category: cfgApp.category,
          region: cfgApp.region,
          processNames: cfgApp.processNames,
          executablePath: cfgApp.executablePath,
          isRunning: false,
          recommended: false,
        });
      }
    }
  } else if (process.platform === 'darwin') {
    const macApps = scanMacApplications();
    for (const item of macApps) {
      const lower = item.name.toLowerCase();
      const matchedKnown = KNOWN_APPS.find((sig) =>
        sig.macAppNames?.some((m) => m.replace(/\.app$/i, '').toLowerCase() === lower)
      );
      if (matchedKnown) {
        discovered.set(matchedKnown.id, {
          id: matchedKnown.id,
          name: matchedKnown.name,
          category: matchedKnown.category,
          region: matchedKnown.region,
          processNames: matchedKnown.processNames,
          executablePath: item.path,
          isRunning: false,
          recommended: matchedKnown.region === 'overseas',
        });
      }
    }
  }

  const list = Array.from(discovered.values());
  await Promise.all(
    list.map(async (item) => {
      item.iconDataUrl = await extractFileIconDataUrl(item.executablePath);
    })
  );

  return list.sort((a, b) => {
    if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
    if (a.isRunning !== b.isRunning) return a.isRunning ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export async function listInstalledApps(): Promise<DiscoveredApp[]> {
  if (installedCatalogCache && installedCatalogCache.expiresAt > Date.now()) {
    return installedCatalogCache.items;
  }
  if (installedCatalogInFlight) {
    return installedCatalogInFlight;
  }
  installedCatalogInFlight = buildInstalledAppsCatalog().finally(() => {
    installedCatalogInFlight = null;
  });
  return installedCatalogInFlight;
}

async function buildInstalledAppsCatalog(): Promise<DiscoveredApp[]> {

  const byExe = new Map<string, { app: DiscoveredApp; explicitIcon?: string }>();

  if (process.platform === 'win32') {
    const [startMenu, regApps, running] = await Promise.all([
      getStartMenuAppsWindows(),
      getRegistryAppsWindows(),
      getRunningAppsWindows(),
    ]);
    const runningSet = new Set(running.map((r) => r.path.toLowerCase()));

    const addCandidate = (name: string, exePath: string, explicitIcon?: string) => {
      if (!exePath || !exePath.toLowerCase().endsWith('.exe')) return;
      if (isExcludedShortcut(name, exePath)) return;
      if (!fs.existsSync(exePath)) return;
      const key = exePath.toLowerCase();
      const existing = byExe.get(key);
      if (existing) {
        if (!existing.explicitIcon && explicitIcon) existing.explicitIcon = explicitIcon;
        return;
      }

      const base = path.basename(exePath, '.exe');
      const matchedKnown = KNOWN_APPS.find(
        (sig) =>
          sig.processNames.some((p) => p.toLowerCase().replace(/\.exe$/i, '') === base.toLowerCase()) ||
          sig.keywords.some((kw) => name.toLowerCase().includes(kw.toLowerCase()))
      );
      const procNames = matchedKnown ? matchedKnown.processNames : [base, `${base}.exe`];
      const finalName = matchedKnown ? matchedKnown.name : name;
      const id = matchedKnown
        ? matchedKnown.id
        : `app-${base.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`;

      byExe.set(key, {
        explicitIcon: explicitIcon && fs.existsSync(explicitIcon) ? explicitIcon : undefined,
        app: {
          id,
          name: finalName,
          category: matchedKnown ? matchedKnown.category : 'custom',
          region: matchedKnown ? matchedKnown.region : inferAppRegion(finalName, procNames, exePath),
          processNames: procNames,
          executablePath: exePath,
          isRunning: runningSet.has(key),
          recommended: Boolean(matchedKnown && matchedKnown.region === 'overseas'),
        },
      });
    };

    for (const item of startMenu) {
      addCandidate(item.name, item.target, item.iconLoc);
    }
    for (const item of regApps) {
      const iconLower = item.displayIcon.toLowerCase();
      if (item.displayIcon && iconLower.endsWith('.exe')) {
        addCandidate(item.displayName, item.displayIcon);
      } else if (item.displayIcon && iconLower.endsWith('.ico')) {
        const exe =
          resolveExeNearDir(item.installLocation) ||
          resolveExeNearDir(path.dirname(item.displayIcon));
        if (exe) {
          addCandidate(item.displayName, exe, item.displayIcon);
        }
      }
    }
    for (const proc of running) {
      if (proc.hasWindow && proc.path) {
        addCandidate(proc.name || proc.processName, proc.path);
      }
    }
  } else if (process.platform === 'darwin') {
    for (const item of scanMacApplications()) {
      const key = item.path.toLowerCase();
      if (byExe.has(key)) continue;
      const procNames = [item.processName];
      byExe.set(key, {
        app: {
          id: `app-${item.processName.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`,
          name: item.name,
          category: 'custom',
          region: inferAppRegion(item.name, procNames, item.path),
          processNames: procNames,
          executablePath: item.path,
          isRunning: false,
          recommended: false,
        },
      });
    }
  }

  const dedupedByName = new Map<string, { app: DiscoveredApp; explicitIcon?: string }>();
  for (const entry of byExe.values()) {
    const nk = entry.app.name.toLowerCase();
    if (!dedupedByName.has(nk)) {
      dedupedByName.set(nk, entry);
    }
  }

  const entries = Array.from(dedupedByName.values()).sort((a, b) => {
    if (a.app.isRunning !== b.app.isRunning) return a.app.isRunning ? -1 : 1;
    if (a.app.recommended !== b.app.recommended) return a.app.recommended ? -1 : 1;
    return a.app.name.localeCompare(b.app.name, 'zh-CN');
  });

  await Promise.all(
    entries.slice(0, 32).map(async (entry) => {
      entry.app.iconDataUrl = await extractFileIconDataUrl(
        entry.app.executablePath,
        entry.explicitIcon
      );
    })
  );

  const items = entries.map((e) => e.app);
  installedCatalogCache = { items, expiresAt: Date.now() + 60_000 };
  return items;
}

interface KnownProxyClientSignature {
  id: string;
  name: string;
  exeNames: string[];
  keywords: string[];
  winCandidatePaths: () => string[];
  macAppNames: string[];
}

const KNOWN_PROXY_CLIENTS: KnownProxyClientSignature[] = [
  {
    id: 'clash-verge',
    name: 'Clash Verge',
    exeNames: ['clash-verge.exe', 'clash verge.exe'],
    keywords: ['clash verge', 'clash-verge'],
    winCandidatePaths: () => [
      path.join(PROGRAM_FILES, 'Clash Verge', 'clash-verge.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'Clash Verge', 'clash-verge.exe'),
      path.join(LOCAL_APP_DATA, 'Clash Verge', 'clash-verge.exe'),
    ],
    macAppNames: ['Clash Verge.app', 'Clash Verge Rev.app'],
  },
  {
    id: 'flclash',
    name: 'FlClash',
    exeNames: ['flclash.exe'],
    keywords: ['flclash'],
    winCandidatePaths: () => [
      path.join(PROGRAM_FILES, 'FlClash', 'FlClash.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'FlClash', 'FlClash.exe'),
      path.join(LOCAL_APP_DATA, 'FlClash', 'FlClash.exe'),
    ],
    macAppNames: ['FlClash.app'],
  },
  {
    id: 'mihomo-party',
    name: 'Mihomo Party',
    exeNames: ['mihomo party.exe', 'mihomo-party.exe'],
    keywords: ['mihomo party', 'mihomo-party'],
    winCandidatePaths: () => [
      path.join(PROGRAM_FILES, 'Mihomo Party', 'Mihomo Party.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'mihomo-party', 'Mihomo Party.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'Mihomo Party', 'Mihomo Party.exe'),
    ],
    macAppNames: ['Mihomo Party.app'],
  },
  {
    id: 'clash-party',
    name: 'Clash Party',
    exeNames: ['clash party.exe', 'clash-party.exe'],
    keywords: ['clash party', 'clash-party'],
    winCandidatePaths: () => [
      path.join(PROGRAM_FILES, 'Clash Party', 'Clash Party.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'clash-party', 'Clash Party.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'Clash Party', 'Clash Party.exe'),
    ],
    macAppNames: ['Clash Party.app'],
  },
  {
    id: 'v2rayn',
    name: 'v2rayN',
    exeNames: ['v2rayn.exe'],
    keywords: ['v2rayn'],
    winCandidatePaths: () => [
      path.join(PROGRAM_FILES, 'v2rayN', 'v2rayN.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'v2rayN', 'v2rayN.exe'),
      path.join(LOCAL_APP_DATA, 'v2rayN', 'v2rayN.exe'),
    ],
    macAppNames: ['v2rayN.app'],
  },
  {
    id: 'clash-for-windows',
    name: 'Clash for Windows',
    exeNames: ['clash for windows.exe'],
    keywords: ['clash for windows'],
    winCandidatePaths: () => [
      path.join(PROGRAM_FILES, 'Clash for Windows', 'Clash for Windows.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'Clash for Windows', 'Clash for Windows.exe'),
    ],
    macAppNames: ['Clash for Windows.app', 'ClashX.app', 'ClashX Pro.app'],
  },
  {
    id: 'clash-nyanpasu',
    name: 'Clash Nyanpasu',
    exeNames: ['clash-nyanpasu.exe', 'clash nyanpasu.exe'],
    keywords: ['clash nyanpasu', 'clash-nyanpasu', 'nyanpasu'],
    winCandidatePaths: () => [
      path.join(PROGRAM_FILES, 'Clash Nyanpasu', 'clash-nyanpasu.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'clash-nyanpasu', 'clash-nyanpasu.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'Clash Nyanpasu', 'clash-nyanpasu.exe'),
    ],
    macAppNames: ['Clash Nyanpasu.app'],
  },
  {
    id: 'hiddify',
    name: 'Hiddify',
    exeNames: ['hiddify.exe'],
    keywords: ['hiddify'],
    winCandidatePaths: () => [
      path.join(PROGRAM_FILES, 'Hiddify', 'Hiddify.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'Hiddify', 'Hiddify.exe'),
    ],
    macAppNames: ['Hiddify.app'],
  },
  {
    id: 'sing-box',
    name: 'Sing-box',
    exeNames: ['sing-box.exe', 'sfm.exe'],
    keywords: ['sing-box', 'singbox'],
    winCandidatePaths: () => [
      path.join(PROGRAM_FILES, 'sing-box', 'sing-box.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'sing-box', 'sing-box.exe'),
    ],
    macAppNames: ['SFM.app', 'sing-box.app'],
  },
  {
    id: 'nekoray',
    name: 'Nekoray',
    exeNames: ['nekoray.exe', 'nekobox.exe'],
    keywords: ['nekoray', 'nekobox'],
    winCandidatePaths: () => [
      path.join(PROGRAM_FILES, 'nekoray', 'nekoray.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'nekoray', 'nekoray.exe'),
      path.join(PROGRAM_FILES, 'nekobox', 'nekobox.exe'),
      path.join(LOCAL_APP_DATA, 'Programs', 'nekobox', 'nekobox.exe'),
    ],
    macAppNames: ['nekoray.app', 'nekobox.app'],
  },
  {
    id: 'surge',
    name: 'Surge',
    exeNames: [],
    keywords: ['surge'],
    winCandidatePaths: () => [],
    macAppNames: ['Surge.app'],
  },
  {
    id: 'shadowrocket',
    name: 'Shadowrocket',
    exeNames: [],
    keywords: ['shadowrocket'],
    winCandidatePaths: () => [],
    macAppNames: ['Shadowrocket.app'],
  },
];

export function isKnownProxyClientPath(filePath: string): boolean {
  const trimmed = (filePath || '').trim();
  if (!trimmed || !fs.existsSync(trimmed)) return false;

  const base = path.basename(trimmed).toLowerCase();
  const fullLower = trimmed.toLowerCase();

  if (process.platform === 'win32') {
    if (!base.endsWith('.exe')) return false;
    if (/(unins|uninstall|setup|updater|service|helper)/i.test(base)) return false;
    return KNOWN_PROXY_CLIENTS.some(
      (sig) =>
        sig.exeNames.includes(base) ||
        sig.keywords.some((kw) => base.includes(kw) || fullLower.includes(kw))
    );
  }

  if (process.platform === 'darwin') {
    if (!base.endsWith('.app')) return false;
    return KNOWN_PROXY_CLIENTS.some((sig) =>
      sig.macAppNames.some((m) => m.toLowerCase() === base)
    );
  }

  return KNOWN_PROXY_CLIENTS.some((sig) =>
    sig.keywords.some((kw) => base.includes(kw) || fullLower.includes(kw))
  );
}

export async function scanLocalProxyClients(): Promise<DetectedProxyClient[]> {
  const found = new Map<string, DetectedProxyClient>();

  if (process.platform === 'win32') {
    const [startMenu, regApps] = await Promise.all([
      getStartMenuAppsWindows(),
      getRegistryAppsWindows(),
    ]);

    for (const sig of KNOWN_PROXY_CLIENTS) {
      if (sig.exeNames.length === 0) continue;

      let matchedPath = sig.winCandidatePaths().find((p) => fs.existsSync(p));

      if (!matchedPath) {
        const sc = startMenu.find((item) => {
          const base = path.basename(item.target).toLowerCase();
          const nameLower = item.name.toLowerCase();
          if (/(unins|uninstall|setup|updater|service|helper)/i.test(base)) return false;
          return (
            sig.exeNames.includes(base) ||
            sig.keywords.some((kw) => nameLower.includes(kw) || base.includes(kw))
          );
        });
        if (sc && fs.existsSync(sc.target)) {
          matchedPath = sc.target;
        }
      }

      if (!matchedPath) {
        const reg = regApps.find((entry) => {
          const dn = entry.displayName.toLowerCase();
          return sig.keywords.some((kw) => dn.includes(kw));
        });
        if (reg) {
          const iconLower = reg.displayIcon.toLowerCase();
          if (
            reg.displayIcon &&
            iconLower.endsWith('.exe') &&
            !/(unins|uninstall|setup|updater|service|helper)/i.test(path.basename(iconLower)) &&
            fs.existsSync(reg.displayIcon)
          ) {
            matchedPath = reg.displayIcon;
          } else if (reg.installLocation) {
            matchedPath = resolveExeNearDir(reg.installLocation, sig.exeNames);
          } else if (reg.displayIcon) {
            matchedPath = resolveExeNearDir(path.dirname(reg.displayIcon), sig.exeNames);
          }
        }
      }

      if (matchedPath && isKnownProxyClientPath(matchedPath)) {
        found.set(sig.id, {
          id: sig.id,
          name: sig.name,
          executablePath: matchedPath,
        });
      }
    }
  } else if (process.platform === 'darwin') {
    const macApps = scanMacApplications();
    for (const sig of KNOWN_PROXY_CLIENTS) {
      const hit = macApps.find((item) =>
        sig.macAppNames.some((m) => m.toLowerCase() === path.basename(item.path).toLowerCase())
      );
      if (hit && isKnownProxyClientPath(hit.path)) {
        found.set(sig.id, {
          id: sig.id,
          name: sig.name,
          executablePath: hit.path,
        });
      }
    }
  }

  const list = Array.from(found.values());
  await Promise.all(
    list.map(async (item) => {
      item.iconDataUrl = await extractFileIconDataUrl(item.executablePath);
    })
  );
  return list;
}
