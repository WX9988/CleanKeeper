import dns from 'dns';
import net from 'net';
import os from 'os';
import {
  CustomIpLookupResult,
  DetectedProxyState,
  GuardPolicy,
  HealthVerdict,
  IpInspectionReport,
  ProxyMode,
} from '../types';

export function classifyDetectedProxyState(params: {
  defaultIp: string | null;
  isBlockedRegion: boolean;
  chinaIp: string | null;
  directIp: string | null;
}): DetectedProxyState {
  if (!params.defaultIp || params.isBlockedRegion) {
    return 'no_proxy';
  }
  if (
    (params.chinaIp && params.chinaIp !== params.defaultIp) ||
    (params.directIp && params.directIp !== params.defaultIp)
  ) {
    return 'rule';
  }
  return 'global';
}

const CHINA_ISP_IPV6_RE = /^(2408|2409|240e|2400:da00|2402:4e00|240c):/i;

function ipv6Prefix64(ip: string): string {
  return ip.toLowerCase().split(':').slice(0, 4).join(':');
}

async function queryOutboundIpv6(): Promise<string | null> {
  const endpoints = ['https://v6.ident.me', 'https://api6.ipify.org'];
  for (const url of endpoints) {
    try {
      const res = await fetchWithTimeout(url, 3200);
      if (!res.ok) continue;
      const text = (await res.text()).trim();
      if (text.includes(':') && /^[0-9a-fA-F:]+$/.test(text)) {
        return text;
      }
    } catch {
    }
  }
  return null;
}

function classifyIpv6Leak(
  localPublicIpv6: string[],
  outboundIpv6: string | null,
  exitCountryCode: string | null,
  blockedCountries: string[]
): { ipv6Status: 'isolated' | 'proxied' | 'leaked'; hasPublicIpv6Leak: boolean } {
  if (localPublicIpv6.length === 0 && !outboundIpv6) {
    return { ipv6Status: 'isolated', hasPublicIpv6Leak: false };
  }
  if (!outboundIpv6) {
    return {
      ipv6Status: localPublicIpv6.length > 0 ? 'proxied' : 'isolated',
      hasPublicIpv6Leak: false,
    };
  }
  const blockedSet = new Set(blockedCountries.map((c) => c.toUpperCase()));
  const exitIsOverseas = Boolean(exitCountryCode && !blockedSet.has(exitCountryCode.toUpperCase()));
  const localPrefixes = new Set(localPublicIpv6.map(ipv6Prefix64));
  const matchesLocalPrefix = localPrefixes.has(ipv6Prefix64(outboundIpv6));
  const looksChinaIsp = CHINA_ISP_IPV6_RE.test(outboundIpv6);

  if (matchesLocalPrefix || (exitIsOverseas && looksChinaIsp)) {
    return { ipv6Status: 'leaked', hasPublicIpv6Leak: true };
  }
  return {
    ipv6Status: localPublicIpv6.length > 0 ? 'proxied' : 'isolated',
    hasPublicIpv6Leak: false,
  };
}

const TUN_IFACE_NAME_RE =
  /(tun|utun|wintun|clash|mihomo|meta|sing|flclash|hiddify|nekobox|nekoray|v2ray|xray|surge|shadowrocket|wireguard|wg\d|tailscale|warp|tap|openvpn|tun2socks)/i;

export function isTunInterface(
  name: string,
  list: os.NetworkInterfaceInfo[],
  platform: NodeJS.Platform = process.platform
): boolean {
  const nonInternal = list.filter((item) => !item.internal);
  if (nonInternal.length === 0) return false;
  const hasFakeIpRange = nonInternal.some(
    (item) =>
      item.family === 'IPv4' &&
      (item.address.startsWith('198.18.') || item.address.startsWith('198.19.'))
  );
  if (hasFakeIpRange) return true;
  if (platform === 'darwin' && /^utun\d+$/i.test(name)) {
    return nonInternal.some(
      (item) => item.family === 'IPv4' && !item.address.startsWith('169.254.')
    );
  }
  return TUN_IFACE_NAME_RE.test(name);
}

function inspectHostNetworkSecurity() {
  const ifaces = os.networkInterfaces();
  const publicIpv6Addresses: string[] = [];
  let tunActive = false;
  let activeInterfaceCount = 0;

  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    let hasActiveAddr = false;
    if (isTunInterface(name, list)) {
      tunActive = true;
    }
    for (const item of list) {
      if (item.internal) continue;
      hasActiveAddr = true;
      if (item.family === 'IPv6') {
        const addr = item.address.toLowerCase();
        const isGlobalUnicast = /^[23][0-9a-f]{3}:/.test(addr);
        if (isGlobalUnicast && !publicIpv6Addresses.includes(item.address)) {
          publicIpv6Addresses.push(item.address);
        }
      }
    }
    if (hasActiveAddr) activeInterfaceCount += 1;
  }

  const proxyEnvKeys = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'];
  const proxyEnvVars = proxyEnvKeys.filter((k) => Boolean(process.env[k]?.trim()));

  return {
    publicIpv6Addresses,
    hasPublicIpv6Leak: publicIpv6Addresses.length > 0,
    tunActive,
    activeInterfaceCount,
    proxyEnvVars,
  };
}

const DOMESTIC_DNS_SERVERS = new Set([
  '114.114.114.114',
  '114.114.115.115',
  '223.5.5.5',
  '223.6.6.6',
  '119.29.29.29',
  '182.254.116.116',
  '180.76.76.76',
  '1.2.4.8',
  '210.2.4.8',
]);

function identifyDnsProvider(servers: string[]): string {
  const first = (servers[0] || '').trim();
  if (!first) return '系统默认';
  if (first.startsWith('8.8.')) return 'Google';
  if (first === '1.1.1.1' || first === '1.0.0.1') return 'Cloudflare';
  if (first === '9.9.9.9') return 'Quad9';
  if (first === '223.5.5.5' || first === '223.6.6.6') return 'AliDNS';
  if (first === '119.29.29.29') return 'DNSPod';
  if (first.startsWith('114.114.')) return '114DNS';
  if (first.startsWith('127.') || first === '::1') return '本地代理 DNS';
  if (first.startsWith('192.168.') || first.startsWith('10.') || first.startsWith('172.')) {
    return '局域网 / TUN DNS';
  }
  return first;
}

function formatUtcOffset(offsetSec: number | null): string {
  if (offsetSec === null || !Number.isFinite(offsetSec)) return '';
  const sign = offsetSec >= 0 ? '+' : '-';
  const absHours = Math.abs(offsetSec) / 3600;
  const label = Number.isInteger(absHours) ? String(absHours) : absHours.toFixed(1);
  return `UTC${sign}${label}`;
}

export function runtimeFetch(url: string, init?: RequestInit): Promise<Response> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const electronMod = require('electron') as {
      app?: { isReady?: () => boolean };
      net?: { fetch?: typeof fetch };
    };
    if (electronMod?.net?.fetch && electronMod?.app?.isReady?.()) {
      return electronMod.net.fetch(url, { cache: 'no-store', ...init });
    }
  } catch {
  }
  return fetch(url, { cache: 'no-store', ...init });
}

export async function resolveSystemProxyRoute(
  targetUrl = 'https://www.cloudflare.com'
): Promise<string> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const electronMod = require('electron') as {
      app?: { isReady?: () => boolean };
      session?: { defaultSession?: { resolveProxy?: (u: string) => Promise<string> } };
    };
    if (electronMod?.app?.isReady?.() && electronMod?.session?.defaultSession?.resolveProxy) {
      const resolved = await electronMod.session.defaultSession.resolveProxy(targetUrl);
      return String(resolved || 'DIRECT').trim() || 'DIRECT';
    }
  } catch {
  }
  return 'DIRECT';
}

export function extractProxyHostPort(proxyRoute: string): string {
  const m = String(proxyRoute || '').match(/\b(?:PROXY|HTTPS|SOCKS|SOCKS4|SOCKS5)\s+([^\s;]+)/i);
  return m ? m[1].trim() : '';
}

export function hasActiveTunInterface(): boolean {
  const ifaces = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifaces)) {
    if (!list) continue;
    if (isTunInterface(name, list)) {
      return true;
    }
  }
  return false;
}

async function fetchWithTimeout(url: string, timeoutMs = 5000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await runtimeFetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'CleanKeeper/1.0.0',
        Accept: 'application/json, text/plain, */*',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

export function checkProxyPortAlive(proxyAddress: string, timeoutMs = 1500): Promise<boolean | null> {
  const trimmed = proxyAddress.trim();
  if (!trimmed) return Promise.resolve(null);

  const cleaned = trimmed.replace(/^https?:\/\//i, '').replace(/^socks5?:\/\//i, '');
  const [host, portStr] = cleaned.split(':');
  const port = Number(portStr);
  if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

export interface PrimaryIpInfo {
  ip: string | null;
  countryCode: string | null;
  countryName: string | null;
  regionName: string | null;
  city: string | null;
  asn: string | null;
  org: string | null;
  timezone: string | null;
  offsetSec: number | null;
  ipType: 'residential' | 'datacenter' | 'business' | 'unknown';
  isDatacenter: boolean;
  isProxy: boolean;
  isVpn: boolean;
  isTor: boolean;
  isCrawler: boolean;
  isAbuser: boolean;
}

interface CachedIpSources {
  fromIpApi: PrimaryIpInfo | null;
  fromIpWhoIs: PrimaryIpInfo | null;
  expiresAt: number;
}

const ipInfoCache = new Map<string, CachedIpSources>();

function doesTimezoneMatchLocal(
  meta: PrimaryIpInfo | null,
  localTzId: string,
  localOffsetSec: number
): boolean {
  if (!meta) return false;
  return (
    (Boolean(meta.timezone) && meta.timezone === localTzId) ||
    (meta.offsetSec !== null && meta.offsetSec === localOffsetSec)
  );
}

export function mergeIpSources(
  fromIpApi: PrimaryIpInfo | null,
  fromIpWhoIs: PrimaryIpInfo | null,
  localTzId: string,
  localOffsetSec: number
): PrimaryIpInfo | null {
  if (!fromIpApi && !fromIpWhoIs) return null;
  if (!fromIpApi) return fromIpWhoIs;
  if (!fromIpWhoIs) return fromIpApi;

  if (fromIpApi.ip && fromIpWhoIs.ip && fromIpApi.ip !== fromIpWhoIs.ip) {
    return fromIpApi;
  }

  const apiMatchesLocal = doesTimezoneMatchLocal(fromIpApi, localTzId, localOffsetSec);
  const whoisMatchesLocal = doesTimezoneMatchLocal(fromIpWhoIs, localTzId, localOffsetSec);
  const preferWhoisGeo = whoisMatchesLocal && !apiMatchesLocal;

  const isDatacenter = Boolean(fromIpApi.isDatacenter || fromIpWhoIs.isDatacenter);
  const ipType: PrimaryIpInfo['ipType'] = isDatacenter
    ? 'datacenter'
    : fromIpApi.ipType !== 'unknown'
    ? fromIpApi.ipType
    : fromIpWhoIs.ipType;

  return {
    ...fromIpApi,
    ip: fromIpApi.ip || fromIpWhoIs.ip,
    countryCode: fromIpApi.countryCode || fromIpWhoIs.countryCode || null,
    countryName: fromIpApi.countryName || fromIpWhoIs.countryName || null,
    regionName: preferWhoisGeo
      ? fromIpWhoIs.regionName || fromIpApi.regionName || null
      : fromIpApi.regionName || fromIpWhoIs.regionName || null,
    city: preferWhoisGeo
      ? fromIpWhoIs.city || fromIpApi.city || null
      : fromIpApi.city || fromIpWhoIs.city || null,
    asn: fromIpApi.asn || fromIpWhoIs.asn || null,
    org: fromIpApi.org || fromIpWhoIs.org || null,
    timezone: preferWhoisGeo
      ? fromIpWhoIs.timezone || fromIpApi.timezone || null
      : fromIpApi.timezone || fromIpWhoIs.timezone || null,
    offsetSec: preferWhoisGeo
      ? fromIpWhoIs.offsetSec ?? fromIpApi.offsetSec ?? null
      : fromIpApi.offsetSec ?? fromIpWhoIs.offsetSec ?? null,
    ipType,
    isDatacenter,
    isProxy: Boolean(fromIpApi.isProxy || fromIpWhoIs.isProxy),
    isVpn: Boolean(fromIpApi.isVpn || fromIpWhoIs.isVpn),
    isTor: Boolean(fromIpApi.isTor || fromIpWhoIs.isTor),
    isCrawler: Boolean(fromIpApi.isCrawler || fromIpWhoIs.isCrawler),
    isAbuser: Boolean(fromIpApi.isAbuser || fromIpWhoIs.isAbuser),
  };
}

function createEmptyIpInfo(ip: string | null): PrimaryIpInfo {
  return {
    ip,
    countryCode: null,
    countryName: null,
    regionName: null,
    city: null,
    asn: null,
    org: null,
    timezone: null,
    offsetSec: null,
    ipType: 'unknown',
    isDatacenter: false,
    isProxy: false,
    isVpn: false,
    isTor: false,
    isCrawler: false,
    isAbuser: false,
  };
}

async function queryIpApiCom(targetIp?: string): Promise<PrimaryIpInfo | null> {
  try {
    const endpoint = targetIp
      ? `http://ip-api.com/json/${encodeURIComponent(targetIp)}?fields=status,country,countryCode,regionName,city,timezone,offset,isp,org,as,proxy,hosting,query`
      : 'http://ip-api.com/json/?fields=status,country,countryCode,regionName,city,timezone,offset,isp,org,as,proxy,hosting,query';
    const res = await fetchWithTimeout(endpoint, 5000);
    if (!res.ok) return null;
    const d = (await res.json()) as Record<string, any>;
    if (!d || d.status !== 'success' || !d.query) return null;
    const asMatch = String(d.as || '').match(/^(AS\d+)/i);
    const isDatacenter = Boolean(d.hosting);
    return {
      ip: String(d.query),
      countryCode: d.countryCode ? String(d.countryCode).toUpperCase() : null,
      countryName: d.country ? String(d.country) : null,
      regionName: d.regionName ? String(d.regionName) : null,
      city: d.city ? String(d.city) : null,
      asn: asMatch ? asMatch[1].toUpperCase() : null,
      org: String(d.isp || d.org || '').trim() || null,
      timezone: d.timezone ? String(d.timezone) : null,
      offsetSec: typeof d.offset === 'number' ? d.offset : null,
      ipType: isDatacenter ? 'datacenter' : 'residential',
      isDatacenter,
      isProxy: Boolean(d.proxy),
      isVpn: false,
      isTor: false,
      isCrawler: false,
      isAbuser: false,
    };
  } catch {
    return null;
  }
}

async function queryIpWhoIs(targetIp?: string): Promise<PrimaryIpInfo | null> {
  try {
    const endpoint = targetIp
      ? `https://ipwho.is/${encodeURIComponent(targetIp)}`
      : 'https://ipwho.is/';
    const res = await fetchWithTimeout(endpoint, 5000);
    if (!res.ok) return null;
    const d = (await res.json()) as Record<string, any>;
    if (!d || d.success === false || !d.ip) return null;
    const orgStr = String(d.connection?.isp || d.connection?.org || '').trim();
    const looksHosting = /(cloud|amazon|aws|google|digitalocean|linode|vultr|hetzner|ovh|alibaba|tencent|datacenter|hosting|server|cnserver)/i.test(
      orgStr
    );
    return {
      ip: String(d.ip),
      countryCode: d.country_code ? String(d.country_code).toUpperCase() : null,
      countryName: d.country ? String(d.country) : null,
      regionName: d.region ? String(d.region) : null,
      city: d.city ? String(d.city) : null,
      asn: d.connection?.asn ? `AS${d.connection.asn}` : null,
      org: orgStr || null,
      timezone: d.timezone?.id ? String(d.timezone.id) : null,
      offsetSec: typeof d.timezone?.offset === 'number' ? d.timezone.offset : null,
      ipType: looksHosting ? 'datacenter' : 'residential',
      isDatacenter: looksHosting,
      isProxy: false,
      isVpn: false,
      isTor: false,
      isCrawler: false,
      isAbuser: false,
    };
  } catch {
    return null;
  }
}

async function queryChinaSplitExit(): Promise<{ ip: string | null; location: string | null }> {
  try {
    const res = await fetchWithTimeout('https://myip.ipip.net/json', 3500);
    if (res.ok) {
      const d = (await res.json()) as Record<string, any>;
      if (d?.data?.ip) {
        const loc = Array.isArray(d.data.location)
          ? d.data.location.filter(Boolean).join(' ')
          : null;
        return { ip: String(d.data.ip), location: loc };
      }
    }
  } catch {
  }
  return { ip: null, location: null };
}

async function queryRegularPrimaryIpInfo(
  localTzId: string,
  localOffsetSec: number
): Promise<PrimaryIpInfo | null> {
  const [fromIpApiCom, fromIpWhoIs] = await Promise.all([queryIpApiCom(), queryIpWhoIs()]);
  const merged = mergeIpSources(fromIpApiCom, fromIpWhoIs, localTzId, localOffsetSec);
  if (!merged) return null;

  if (fromIpApiCom?.ip && fromIpWhoIs?.ip && fromIpApiCom.ip === fromIpWhoIs.ip) {
    ipInfoCache.set(fromIpApiCom.ip, {
      fromIpApi: fromIpApiCom,
      fromIpWhoIs,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
  }
  return merged;
}

async function queryIpInfoByIp(
  ip: string,
  localTzId: string,
  localOffsetSec: number,
  forceRefresh = false
): Promise<PrimaryIpInfo> {
  const normalizedIp = ip.trim();
  if (!normalizedIp) return createEmptyIpInfo(null);

  if (!forceRefresh) {
    const cached = ipInfoCache.get(normalizedIp);
    if (cached && cached.expiresAt > Date.now()) {
      return (
        mergeIpSources(cached.fromIpApi, cached.fromIpWhoIs, localTzId, localOffsetSec) ||
        createEmptyIpInfo(normalizedIp)
      );
    }
  }

  const [fromIpApiCom, fromIpWhoIs] = await Promise.all([
    queryIpApiCom(normalizedIp),
    queryIpWhoIs(normalizedIp),
  ]);
  const merged = mergeIpSources(fromIpApiCom, fromIpWhoIs, localTzId, localOffsetSec);
  if (!merged) {
    return createEmptyIpInfo(normalizedIp);
  }

  ipInfoCache.set(normalizedIp, {
    fromIpApi: fromIpApiCom,
    fromIpWhoIs,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });
  return merged;
}

interface CloudflareTraceInfo {
  ip: string | null;
  loc: string | null;
  colo: string | null;
  warp: string | null;
  http: string | null;
  tls: string | null;
}

interface AuxProbeCache {
  cfIp: string;
  regularPrimary: PrimaryIpInfo | null;
  cnExit: { ip: string | null; location: string | null };
  dnsExit: { ip: string | null; geo: string | null };
  outboundIpv6: string | null;
  expiresAt: number;
}

let auxProbeCache: AuxProbeCache | null = null;

export async function queryCloudflareTrace(): Promise<CloudflareTraceInfo> {
  const endpoints = [
    { url: 'https://www.cloudflare.com/cdn-cgi/trace', timeoutMs: 6000 },
    { url: 'https://1.1.1.1/cdn-cgi/trace', timeoutMs: 5000 },
  ];
  for (const { url, timeoutMs } of endpoints) {
    try {
      const res = await fetchWithTimeout(url, timeoutMs);
      if (!res.ok) continue;
      const text = await res.text();
      const map: Record<string, string> = {};
      for (const line of text.split('\n')) {
        const idx = line.indexOf('=');
        if (idx > 0) {
          map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
        }
      }
      if (map.ip) {
        return {
          ip: map.ip,
          loc: map.loc ? map.loc.toUpperCase() : null,
          colo: map.colo || null,
          warp: map.warp || null,
          http: map.http || null,
          tls: map.tls || null,
        };
      }
    } catch {
    }
  }
  try {
    const res = await fetchWithTimeout('https://api.ipify.org?format=json', 4000);
    if (res.ok) {
      const d = (await res.json()) as { ip?: string };
      if (d?.ip && typeof d.ip === 'string') {
        return { ip: d.ip.trim(), loc: null, colo: null, warp: null, http: null, tls: null };
      }
    }
  } catch {
  }
  return { ip: null, loc: null, colo: null, warp: null, http: null, tls: null };
}

async function queryDnsExit(): Promise<{ ip: string | null; geo: string | null }> {
  try {
    const rand = Math.random().toString(36).slice(2, 10);
    const res = await fetchWithTimeout(`http://${rand}.edns.ip-api.com/json`, 3500);
    if (res.ok) {
      const d = (await res.json()) as Record<string, any>;
      if (d?.dns?.ip) {
        return {
          ip: String(d.dns.ip),
          geo: d.dns.geo ? String(d.dns.geo) : null,
        };
      }
    }
  } catch {
  }
  try {
    const res = await fetchWithTimeout('http://edns.ip-api.com/json', 3500);
    if (res.ok) {
      const d = (await res.json()) as Record<string, any>;
      if (d?.dns?.ip) {
        return {
          ip: String(d.dns.ip),
          geo: d.dns.geo ? String(d.dns.geo) : null,
        };
      }
    }
  } catch {
  }
  return { ip: null, geo: null };
}

export async function lookupCustomIp(ipRaw: string): Promise<CustomIpLookupResult> {
  const ip = ipRaw.trim();
  if (!ip || !/^[0-9a-fA-F.:]+$/.test(ip)) {
    return {
      ip,
      countryCode: null,
      countryName: null,
      regionName: null,
      city: null,
      asn: null,
      org: null,
      timezone: null,
      ipType: 'unknown',
      isDatacenter: false,
      isProxy: false,
      purityScore: 0,
      error: '请输入有效的 IPv4 或 IPv6 地址',
    };
  }
  try {
    const res = await fetchWithTimeout(
      `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,message,country,countryCode,regionName,city,timezone,isp,org,as,proxy,hosting,query`,
      5000
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = (await res.json()) as Record<string, any>;
    if (d.status !== 'success') {
      return {
        ip,
        countryCode: null,
        countryName: null,
        regionName: null,
        city: null,
        asn: null,
        org: null,
        timezone: null,
        ipType: 'unknown',
        isDatacenter: false,
        isProxy: false,
        purityScore: 0,
        error: d.message || '查询失败',
      };
    }
    const asMatch = String(d.as || '').match(/^(AS\d+)/i);
    const isDatacenter = Boolean(d.hosting);
    const isProxy = Boolean(d.proxy);
    let score = 100;
    if (['CN', 'HK', 'MO', 'RU', 'KP', 'IR'].includes(String(d.countryCode || '').toUpperCase())) {
      score -= 45;
    }
    if (isDatacenter) score -= 22;
    if (isProxy) score -= 15;
    score = Math.max(0, Math.min(100, score));
    return {
      ip: String(d.query || ip),
      countryCode: d.countryCode ? String(d.countryCode).toUpperCase() : null,
      countryName: d.country ? String(d.country) : null,
      regionName: d.regionName ? String(d.regionName) : null,
      city: d.city ? String(d.city) : null,
      asn: asMatch ? asMatch[1].toUpperCase() : null,
      org: String(d.isp || d.org || '').trim() || null,
      timezone: d.timezone ? String(d.timezone) : null,
      ipType: isDatacenter ? 'datacenter' : 'residential',
      isDatacenter,
      isProxy,
      purityScore: score,
    };
  } catch {
    return {
      ip,
      countryCode: null,
      countryName: null,
      regionName: null,
      city: null,
      asn: null,
      org: null,
      timezone: null,
      ipType: 'unknown',
      isDatacenter: false,
      isProxy: false,
      purityScore: 0,
      error: '查询超时，请稍后重试',
    };
  }
}

async function detectFakeIpDnsHijack(): Promise<boolean> {
  const probeHost = async (host: string): Promise<boolean> => {
    try {
      const res = await Promise.race([
        dns.promises.lookup(host, { family: 4 }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
      ]);
      const addr = res && typeof res === 'object' ? String(res.address || '').trim() : '';
      return addr.startsWith('198.18.') || addr.startsWith('198.19.');
    } catch {
      return false;
    }
  };
  if (await probeHost('cloudflare.com')) return true;
  return probeHost('example.com');
}

export function classifyDnsLeak(params: {
  dnsServers: string[];
  tunActive: boolean;
  dnsExit: { ip: string | null; geo: string | null };
  fakeIpActive: boolean;
}): {
  dnsLeakWarning: boolean;
  dnsProvider: string;
  usingLocalProxyDns: boolean;
} {
  const { dnsServers, tunActive, dnsExit, fakeIpActive } = params;
  const rawProvider = identifyDnsProvider(dnsServers);
  const usingLocalProxyDns = dnsServers.some((s) => {
    const v = s.trim();
    return v === '127.0.0.1' || v === '::1' || v.startsWith('198.18.') || v.startsWith('198.19.');
  });
  const hasRawDomesticOsDns = dnsServers.some((s) => DOMESTIC_DNS_SERVERS.has(s.trim()));
  const dnsGeoStr = (dnsExit.geo || '').trim();
  const dnsGeoLooksChina = Boolean(
    dnsGeoStr && /(\bchina\b|\bhong kong\b|\bmacau\b|中国|香港|澳门)/i.test(dnsGeoStr)
  );
  const dnsExitConfirmedOverseas = Boolean(dnsGeoStr && !dnsGeoLooksChina);

  if (dnsGeoLooksChina) {
    return {
      dnsLeakWarning: true,
      dnsProvider: hasRawDomesticOsDns ? rawProvider : '国内 DNS 出口',
      usingLocalProxyDns,
    };
  }

  if (tunActive && (fakeIpActive || dnsExitConfirmedOverseas || usingLocalProxyDns)) {
    const provider = hasRawDomesticOsDns
      ? fakeIpActive
        ? 'TUN Fake-IP 接管'
        : 'TUN DNS 接管'
      : fakeIpActive && rawProvider === '系统默认'
      ? 'TUN Fake-IP 接管'
      : rawProvider;
    return {
      dnsLeakWarning: false,
      dnsProvider: provider,
      usingLocalProxyDns: usingLocalProxyDns || fakeIpActive,
    };
  }

  if (hasRawDomesticOsDns) {
    return {
      dnsLeakWarning: true,
      dnsProvider: rawProvider,
      usingLocalProxyDns,
    };
  }

  return {
    dnsLeakWarning: false,
    dnsProvider: rawProvider,
    usingLocalProxyDns,
  };
}

export async function runIpInspection(
  policy: GuardPolicy,
  forceRefresh = false
): Promise<IpInspectionReport> {
  const checkedAt = new Date().toISOString();
  const proxyMode: ProxyMode = policy.proxyMode || 'rule';
  const dnsServers = dns.getServers();
  const hostSec = inspectHostNetworkSecurity();

  const localTzId = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Unknown';
  const localOffsetSec = -new Date().getTimezoneOffset() * 60;
  const localOffsetLabel = formatUtcOffset(localOffsetSec);
  const localTimezone = localOffsetLabel ? `${localTzId} (${localOffsetLabel})` : localTzId;

  const systemProxyRoute = await resolveSystemProxyRoute();
  const effectiveProxyTarget =
    policy.proxyAddress.trim() || extractProxyHostPort(systemProxyRoute);

  const [cf, proxyAlive, fakeIpActive] = await Promise.all([
    queryCloudflareTrace(),
    effectiveProxyTarget ? checkProxyPortAlive(effectiveProxyTarget) : Promise.resolve(null),
    hostSec.tunActive ? detectFakeIpDnsHijack() : Promise.resolve(false),
  ]);

  const canReuseAux =
    !forceRefresh &&
    Boolean(cf.ip) &&
    Boolean(auxProbeCache && auxProbeCache.cfIp === cf.ip && auxProbeCache.expiresAt > Date.now());

  let regularPrimary: PrimaryIpInfo | null;
  let cnExit: { ip: string | null; location: string | null };
  let dnsExit: { ip: string | null; geo: string | null };
  let outboundIpv6: string | null;

  if (canReuseAux && auxProbeCache) {
    regularPrimary = auxProbeCache.regularPrimary;
    cnExit = auxProbeCache.cnExit;
    dnsExit = auxProbeCache.dnsExit;
    outboundIpv6 = auxProbeCache.outboundIpv6;
  } else {
    [regularPrimary, cnExit, dnsExit, outboundIpv6] = await Promise.all([
      queryRegularPrimaryIpInfo(localTzId, localOffsetSec),
      queryChinaSplitExit(),
      queryDnsExit(),
      queryOutboundIpv6(),
    ]);
    if (cf.ip) {
      auxProbeCache = {
        cfIp: cf.ip,
        regularPrimary,
        cnExit,
        dnsExit,
        outboundIpv6,
        expiresAt: Date.now() + 5 * 60 * 1000,
      };
    }
  }

  const dnsEval = classifyDnsLeak({
    dnsServers,
    tunActive: hostSec.tunActive,
    dnsExit,
    fakeIpActive,
  });
  const dnsLeakWarning = dnsEval.dnsLeakWarning;
  const dnsProvider = dnsEval.dnsProvider;

  const directIp = regularPrimary?.ip || null;
  const exitConsistent = Boolean(regularPrimary?.ip && cf.ip ? regularPrimary.ip === cf.ip : true);

  let effectiveMeta: PrimaryIpInfo;
  if (cf.ip) {
    effectiveMeta =
      regularPrimary?.ip === cf.ip && ipInfoCache.has(cf.ip)
        ? regularPrimary
        : await queryIpInfoByIp(cf.ip, localTzId, localOffsetSec, forceRefresh);
  } else {
    effectiveMeta = regularPrimary || createEmptyIpInfo(null);
  }
  const defaultIp = cf.ip || regularPrimary?.ip || null;
  const countryCode = effectiveMeta.countryCode || cf.loc || regularPrimary?.countryCode || null;

  const ipOffsetLabel = formatUtcOffset(effectiveMeta.offsetSec);
  const ipTimezone = effectiveMeta.timezone
    ? ipOffsetLabel
      ? `${effectiveMeta.timezone} (${ipOffsetLabel})`
      : effectiveMeta.timezone
    : null;

  const timezoneMatch = effectiveMeta.timezone
    ? effectiveMeta.timezone === localTzId ||
      (effectiveMeta.offsetSec !== null && effectiveMeta.offsetSec === localOffsetSec)
    : true;

  let score = 100;
  const reasons: string[] = [];

  if (!defaultIp) {
    const proxyPresent = Boolean(
      hostSec.tunActive || proxyAlive === true || systemProxyRoute !== 'DIRECT'
    );
    return {
      checkedAt,
      proxyMode,
      detectedProxyState: proxyPresent ? 'unknown' : 'no_proxy',
      defaultIp: null,
      directIp,
      cloudflareIp: cf.ip,
      cloudflareLoc: cf.loc,
      cloudflareColo: cf.colo,
      cloudflareWarp: cf.warp,
      cloudflareHttp: cf.http,
      cloudflareTls: cf.tls,
      chinaIp: cnExit.ip,
      chinaLocation: cnExit.location,
      exitConsistent: false,
      countryCode: null,
      countryName: null,
      regionName: null,
      city: null,
      asn: null,
      org: null,
      ipTimezone: null,
      localTimezone,
      timezoneMatch: false,
      ipType: 'unknown',
      isDatacenter: false,
      isProxy: false,
      isVpn: false,
      isTor: false,
      isCrawler: false,
      isAbuser: false,
      isBlockedRegion: true,
      dnsServers,
      dnsProvider,
      dnsExitIp: dnsExit.ip,
      dnsExitGeo: dnsExit.geo,
      dnsLeakWarning,
      publicIpv6Addresses: hostSec.publicIpv6Addresses,
      outboundIpv6,
      ipv6Status: hostSec.publicIpv6Addresses.length > 0 ? 'proxied' : 'isolated',
      hasPublicIpv6Leak: false,
      tunActive: hostSec.tunActive,
      activeInterfaceCount: hostSec.activeInterfaceCount,
      proxyEnvVars: hostSec.proxyEnvVars,
      proxyAlive,
      purityScore: 0,
      verdict: 'danger',
      reasons: [proxyPresent ? '海外代理线路暂时超时，请稍候或重试' : '无法获取公网出口 IP'],
      error: 'Unable to resolve exit IP',
    };
  }

  const blockedSet = new Set(policy.blockedCountries.map((c) => c.toUpperCase()));
  const isBlockedRegion = Boolean(countryCode && blockedSet.has(countryCode.toUpperCase()));
  const detectedProxyState = classifyDetectedProxyState({
    defaultIp,
    isBlockedRegion,
    chinaIp: cnExit.ip,
    directIp,
  });

  const ipv6Eval = classifyIpv6Leak(
    hostSec.publicIpv6Addresses,
    outboundIpv6,
    countryCode,
    policy.blockedCountries
  );

  if (isBlockedRegion) {
    score -= 45;
    reasons.push(`受限地区 (${countryCode})`);
  }
  if (!hostSec.tunActive) {
    score -= 45;
    reasons.push(
      proxyAlive === true || systemProxyRoute !== 'DIRECT'
        ? '仅系统代理未开虚拟网卡 (TUN) · UDP/命令行可能泄露'
        : '未开启虚拟网卡 (TUN) 模式'
    );
  }
  if (ipv6Eval.hasPublicIpv6Leak) {
    score -= 15;
    reasons.push('真实 IPv6 旁路泄露');
  }
  if (effectiveMeta.isDatacenter) {
    score -= 22;
    reasons.push('机房 IP');
  }
  if (effectiveMeta.isProxy || effectiveMeta.isVpn) {
    score -= 15;
    reasons.push('代理 / VPN 标记');
  }
  if (effectiveMeta.isTor) {
    score -= 40;
    reasons.push('Tor 出口');
  }
  if (effectiveMeta.isCrawler) {
    score -= 15;
    reasons.push('爬虫特征');
  }
  if (effectiveMeta.isAbuser) {
    score -= 30;
    reasons.push('历史滥用记录');
  }
  const enforceConsistentExit = Boolean(policy.requireConsistentExit);
  if (enforceConsistentExit && !exitConsistent) {
    score -= 15;
    reasons.push('双出口不一致');
  }
  if (dnsLeakWarning) {
    score -= 10;
    reasons.push('国内公共 DNS');
  }
  if (proxyAlive === false) {
    score -= 30;
    reasons.push(`代理端口不可达 (${policy.proxyAddress})`);
  }

  score = Math.max(0, Math.min(100, score));

  let verdict: HealthVerdict = 'clean';
  if (isBlockedRegion || !hostSec.tunActive || proxyAlive === false || score < 55) {
    verdict = 'danger';
  } else if (score < 80 || (enforceConsistentExit && !exitConsistent) || dnsLeakWarning) {
    verdict = 'caution';
  }

  if (reasons.length === 0) {
    reasons.push(
      !exitConsistent && directIp && cf.ip
        ? '海外出口纯净（规则分流）'
        : '出口纯净'
    );
  }

  return {
    checkedAt,
    proxyMode,
    detectedProxyState,
    defaultIp,
    directIp,
    cloudflareIp: cf.ip,
    cloudflareLoc: cf.loc,
    cloudflareColo: cf.colo,
    cloudflareWarp: cf.warp,
    cloudflareHttp: cf.http,
    cloudflareTls: cf.tls,
    chinaIp: cnExit.ip || directIp || defaultIp,
    chinaLocation: cnExit.location,
    exitConsistent,
    countryCode,
    countryName: effectiveMeta.countryName,
    regionName: effectiveMeta.regionName,
    city: effectiveMeta.city,
    asn: effectiveMeta.asn,
    org: effectiveMeta.org,
    ipTimezone,
    localTimezone,
    timezoneMatch,
    ipType: effectiveMeta.ipType,
    isDatacenter: effectiveMeta.isDatacenter,
    isProxy: effectiveMeta.isProxy,
    isVpn: effectiveMeta.isVpn,
    isTor: effectiveMeta.isTor,
    isCrawler: effectiveMeta.isCrawler,
    isAbuser: effectiveMeta.isAbuser,
    isBlockedRegion,
    dnsServers,
    dnsProvider,
    dnsExitIp: dnsExit.ip,
    dnsExitGeo: dnsExit.geo,
    dnsLeakWarning,
    publicIpv6Addresses: hostSec.publicIpv6Addresses,
    outboundIpv6,
    ipv6Status: ipv6Eval.ipv6Status,
    hasPublicIpv6Leak: ipv6Eval.hasPublicIpv6Leak,
    tunActive: hostSec.tunActive,
    activeInterfaceCount: hostSec.activeInterfaceCount,
    proxyEnvVars: hostSec.proxyEnvVars,
    proxyAlive,
    purityScore: score,
    verdict,
    reasons,
  };
}
