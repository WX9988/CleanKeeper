import { execFile } from 'child_process';
import { promisify } from 'util';
import { ProcessMatch, ProtectedApp } from '../types';

const execFileAsync = promisify(execFile);

interface RawProcess {
  pid: number;
  ppid: number;
  name: string;
  executablePath?: string;
}

function normalizeProcName(name: string): string {
  return name.trim().toLowerCase().replace(/\.exe$/i, '');
}

async function listAllProcesses(): Promise<RawProcess[]> {
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath | ConvertTo-Json -Compress',
        ],
        { maxBuffer: 10 * 1024 * 1024, windowsHide: true }
      );
      if (!stdout.trim()) return [];
      const parsed = JSON.parse(stdout);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      return list
        .filter((p) => p && typeof p.ProcessId === 'number')
        .map((p) => ({
          pid: p.ProcessId,
          ppid: typeof p.ParentProcessId === 'number' ? p.ParentProcessId : 0,
          name: String(p.Name || ''),
          executablePath:
            typeof p.ExecutablePath === 'string' && p.ExecutablePath.trim()
              ? p.ExecutablePath.trim()
              : undefined,
        }));
    } catch {
      return [];
    }
  }

  try {
    const { stdout } = await execFileAsync('ps', ['-axo', 'pid=,ppid=,comm='], {
      maxBuffer: 10 * 1024 * 1024,
    });
    const rows: RawProcess[] = [];
    for (const line of stdout.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const match = trimmed.match(/^(\d+)\s+(\d+)\s+(.+)$/);
      if (!match) continue;
      const pid = Number(match[1]);
      const ppid = Number(match[2]);
      const commPath = match[3].trim();
      const baseName = commPath.split('/').pop() || commPath;
      rows.push({ pid, ppid, name: baseName, executablePath: commPath });
    }
    return rows;
  } catch {
    return [];
  }
}

function buildProtectedSelfPids(allProcs: RawProcess[]): Set<number> {
  const byPid = new Map<number, RawProcess>();
  const childrenByParent = new Map<number, number[]>();
  for (const p of allProcs) {
    byPid.set(p.pid, p);
    const list = childrenByParent.get(p.ppid);
    if (list) list.push(p.pid);
    else childrenByParent.set(p.ppid, [p.pid]);
  }

  const protectedSet = new Set<number>([process.pid]);

  let curr = byPid.get(process.pid);
  let hops = 0;
  while (curr && curr.ppid > 0 && hops < 16) {
    protectedSet.add(curr.ppid);
    curr = byPid.get(curr.ppid);
    hops++;
  }

  const queue: number[] = [process.pid];
  while (queue.length > 0) {
    const pid = queue.shift()!;
    for (const kid of childrenByParent.get(pid) || []) {
      if (!protectedSet.has(kid)) {
        protectedSet.add(kid);
        queue.push(kid);
      }
    }
  }

  return protectedSet;
}

export function matchProtectedProcessesFromList(
  apps: ProtectedApp[],
  allProcs: RawProcess[],
  selfProtectedPids: Set<number>,
  platform: NodeJS.Platform = process.platform
): ProcessMatch[] {
  const enabledApps = apps.filter(
    (a) =>
      a.region !== 'domestic' &&
      a.enabled &&
      (a.processNames.length > 0 || Boolean(a.executablePath?.trim()))
  );
  if (enabledApps.length === 0) return [];

  const childrenByParent = new Map<number, RawProcess[]>();
  for (const proc of allProcs) {
    const arr = childrenByParent.get(proc.ppid);
    if (arr) arr.push(proc);
    else childrenByParent.set(proc.ppid, [proc]);
  }

  const matches: ProcessMatch[] = [];
  const seenPids = new Set<number>();

  for (const app of enabledApps) {
    const targetNames = new Set(app.processNames.map(normalizeProcName).filter(Boolean));
    const appBundlePrefix =
      platform === 'darwin' && app.executablePath?.trim().toLowerCase().endsWith('.app')
        ? `${app.executablePath.trim().replace(/\/+$/, '').toLowerCase()}/`
        : '';

    for (const proc of allProcs) {
      if (selfProtectedPids.has(proc.pid)) continue;
      const norm = normalizeProcName(proc.name);
      const procPathLower = (proc.executablePath || '').toLowerCase();
      if (norm === 'cleankeeper' || procPathLower.includes('/cleankeeper.app/')) continue;

      const matchedByBundle = Boolean(appBundlePrefix && procPathLower.startsWith(appBundlePrefix));
      const matchedByName = norm !== 'electron' && targetNames.has(norm);
      if (!matchedByBundle && !matchedByName) continue;

      if (!seenPids.has(proc.pid)) {
        seenPids.add(proc.pid);
        matches.push({
          pid: proc.pid,
          ppid: proc.ppid,
          name: proc.name,
          appId: app.id,
          appName: app.name,
          isChild: false,
          executablePath: proc.executablePath,
        });
      }

      if (app.includeProcessTree) {
        const queue: number[] = [proc.pid];
        while (queue.length > 0) {
          const currentPid = queue.shift()!;
          const kids = childrenByParent.get(currentPid) || [];
          for (const kid of kids) {
            if (selfProtectedPids.has(kid.pid) || seenPids.has(kid.pid)) continue;
            seenPids.add(kid.pid);
            matches.push({
              pid: kid.pid,
              ppid: kid.ppid,
              name: kid.name,
              appId: app.id,
              appName: app.name,
              isChild: true,
              executablePath: kid.executablePath,
            });
            queue.push(kid.pid);
          }
        }
      }
    }
  }

  return matches;
}

export async function findProtectedProcesses(apps: ProtectedApp[]): Promise<ProcessMatch[]> {
  const allProcs = await listAllProcesses();
  const selfProtectedPids = buildProtectedSelfPids(allProcs);
  return matchProtectedProcessesFromList(apps, allProcs, selfProtectedPids, process.platform);
}

export async function terminateProcessMatches(
  matches: ProcessMatch[]
): Promise<{ killed: number; failed: number }> {
  if (matches.length === 0) return { killed: 0, failed: 0 };

  let killed = 0;
  let failed = 0;

  const ordered = [...matches].sort((a, b) => Number(b.isChild) - Number(a.isChild));
  for (const target of ordered) {
    if (target.pid === process.pid) continue;
    try {
      if (process.platform === 'win32') {
        await execFileAsync('taskkill.exe', ['/PID', String(target.pid), '/F'], {
          windowsHide: true,
        });
      } else {
        process.kill(target.pid, 'SIGKILL');
      }
      killed++;
    } catch {
      failed++;
    }
  }
  return { killed, failed };
}
