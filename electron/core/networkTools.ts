import {
  ConnectivityRegionId,
  ConnectivitySiteResult,
  OfficialServiceStatus,
  PingTargetResult,
} from '../types';

interface SiteSpec {
  id: string;
  name: string;
  region: ConnectivityRegionId;
  url: string;
}

export const CONNECTIVITY_SITES: SiteSpec[] = [
  { id: 'cn-deepseek', name: 'DeepSeek', region: 'cn', url: 'https://www.deepseek.com/' },
  { id: 'cn-douyin', name: '抖音', region: 'cn', url: 'https://www.douyin.com/' },
  { id: 'cn-bili', name: '哔哩哔哩', region: 'cn', url: 'https://www.bilibili.com/' },
  { id: 'cn-jd', name: '京东', region: 'cn', url: 'https://www.jd.com/' },
  { id: 'cn-qq', name: '腾讯 QQ', region: 'cn', url: 'https://www.qq.com/' },
  { id: 'cn-wx', name: '微信', region: 'cn', url: 'https://weixin.qq.com/' },
  { id: 'cn-feishu', name: '飞书', region: 'cn', url: 'https://www.feishu.cn/' },
  { id: 'cn-xhs', name: '小红书', region: 'cn', url: 'https://www.xiaohongshu.com/' },
  { id: 'cn-baidu', name: '百度', region: 'cn', url: 'https://www.baidu.com/' },
  { id: 'cn-weibo', name: '新浪微博', region: 'cn', url: 'https://weibo.com/' },
  { id: 'cn-taobao', name: '淘宝', region: 'cn', url: 'https://www.taobao.com/' },
  { id: 'cn-mi', name: '小米', region: 'cn', url: 'https://www.mi.com/' },

  { id: 'jp-sony', name: 'Sony', region: 'jp', url: 'https://www.sony.jp/' },
  { id: 'jp-nintendo', name: '任天堂', region: 'jp', url: 'https://www.nintendo.co.jp/' },
  { id: 'jp-yahoo', name: 'Yahoo! JP', region: 'jp', url: 'https://www.yahoo.co.jp/' },
  { id: 'jp-line', name: 'LINE', region: 'jp', url: 'https://line.me/' },
  { id: 'jp-softbank', name: '软银', region: 'jp', url: 'https://www.softbank.jp/' },
  { id: 'jp-pixiv', name: 'Pixiv', region: 'jp', url: 'https://www.pixiv.net/' },
  { id: 'jp-rakuten', name: 'Rakuten', region: 'jp', url: 'https://www.rakuten.co.jp/' },
  { id: 'jp-crunchyroll', name: 'Crunchyroll', region: 'jp', url: 'https://www.crunchyroll.com/' },

  { id: 'us-apple', name: 'Apple', region: 'us', url: 'https://www.apple.com/' },
  { id: 'us-google', name: 'Google', region: 'us', url: 'https://www.google.com/generate_204' },
  { id: 'us-youtube', name: 'YouTube', region: 'us', url: 'https://www.youtube.com/' },
  { id: 'us-github', name: 'GitHub', region: 'us', url: 'https://github.com/' },
  { id: 'us-chatgpt', name: 'ChatGPT', region: 'us', url: 'https://chatgpt.com/' },
  { id: 'us-claude', name: 'Claude', region: 'us', url: 'https://claude.ai/' },
  { id: 'us-aistudio', name: 'AI Studio', region: 'us', url: 'https://aistudio.google.com/' },
  { id: 'us-grok', name: 'Grok', region: 'us', url: 'https://grok.com/' },
  { id: 'us-discord', name: 'Discord', region: 'us', url: 'https://discord.com/' },
  { id: 'us-x', name: 'X', region: 'us', url: 'https://x.com/' },
  { id: 'us-reddit', name: 'Reddit', region: 'us', url: 'https://www.reddit.com/' },
  { id: 'us-amazon', name: 'Amazon', region: 'us', url: 'https://www.amazon.com/' },
  { id: 'us-cloudflare', name: 'Cloudflare', region: 'us', url: 'https://www.cloudflare.com/' },
  { id: 'us-steam', name: 'Steam', region: 'us', url: 'https://store.steampowered.com/' },
  { id: 'us-netflix', name: 'Netflix', region: 'us', url: 'https://www.netflix.com/' },
  { id: 'us-twitch', name: 'Twitch', region: 'us', url: 'https://www.twitch.tv/' },

  { id: 'gl-tiktok', name: 'TikTok', region: 'global', url: 'https://www.tiktok.com/' },
  { id: 'gl-spotify', name: 'Spotify', region: 'global', url: 'https://open.spotify.com/' },
  { id: 'gl-npm', name: 'npm', region: 'global', url: 'https://registry.npmjs.org/' },
  { id: 'gl-jsdelivr', name: 'jsDelivr', region: 'global', url: 'https://cdn.jsdelivr.net/' },
  { id: 'gl-deepl', name: 'DeepL', region: 'global', url: 'https://www.deepl.com/' },
  { id: 'gl-bbc', name: 'BBC', region: 'global', url: 'https://www.bbc.com/' },
  { id: 'gl-wiki', name: 'Wikipedia', region: 'global', url: 'https://www.wikipedia.org/' },
  { id: 'gl-mistral', name: 'Mistral AI', region: 'global', url: 'https://mistral.ai/' },
];

async function probeSite(site: SiteSpec, timeoutMs = 4500): Promise<ConnectivitySiteResult> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(site.url, {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'User-Agent': 'CleanKeeper/1.0.0' },
    });
    const latencyMs = Date.now() - start;
    const level: ConnectivitySiteResult['level'] =
      latencyMs <= 120 ? 'good' : latencyMs <= 350 ? 'fair' : 'slow';
    return {
      ...site,
      ok: true,
      latencyMs,
      level,
    };
  } catch {
    return {
      ...site,
      ok: false,
      latencyMs: null,
      level: 'timeout',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runConnectivityTest(
  region?: ConnectivityRegionId
): Promise<ConnectivitySiteResult[]> {
  const targets = region
    ? CONNECTIVITY_SITES.filter((s) => s.region === region)
    : CONNECTIVITY_SITES;

  const results: ConnectivitySiteResult[] = [];
  const batchSize = 8;
  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    const batchResults = await Promise.all(batch.map((site) => probeSite(site)));
    results.push(...batchResults);
  }
  return results;
}

const DEFAULT_PING_ENDPOINTS = [
  { target: 'https://claude.ai/', label: 'Claude (claude.ai)', region: '美国' },
  { target: 'https://api.anthropic.com/', label: 'Anthropic API', region: '美国' },
  { target: 'https://chatgpt.com/', label: 'ChatGPT', region: '美国' },
  { target: 'https://github.com/', label: 'GitHub', region: '全球' },
  { target: 'https://www.cloudflare.com/cdn-cgi/trace', label: 'Cloudflare 边缘', region: '就近节点' },
  { target: 'https://www.google.com/generate_204', label: 'Google 全球', region: '美国' },
  { target: 'https://www.yahoo.co.jp/', label: '日本东京线路', region: '日本' },
  { target: 'https://www.baidu.com/', label: '中国直连基准', region: '中国' },
];

async function pingOnce(url: string, timeoutMs = 4000): Promise<number | null> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(url, {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'User-Agent': 'CleanKeeper/1.0.0' },
    });
    return Date.now() - start;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function runPingBatch(customTarget?: string): Promise<PingTargetResult[]> {
  const trimmed = (customTarget || '').trim();
  const list = trimmed
    ? [
        {
          target: /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
          label: trimmed,
          region: '自定义目标',
        },
        ...DEFAULT_PING_ENDPOINTS.slice(0, 5),
      ]
    : DEFAULT_PING_ENDPOINTS;

  return Promise.all(
    list.map(async (item) => {
      const samples: Array<number | null> = [];
      for (let i = 0; i < 4; i++) {
        samples.push(await pingOnce(item.target));
      }
      const valid = samples.filter((v): v is number => v !== null);
      const lossPercent = Math.round(((samples.length - valid.length) / samples.length) * 100);
      if (valid.length === 0) {
        return {
          ...item,
          minMs: null,
          avgMs: null,
          maxMs: null,
          lossPercent,
          samples,
        };
      }
      const minMs = Math.min(...valid);
      const maxMs = Math.max(...valid);
      const avgMs = Math.round(valid.reduce((a, b) => a + b, 0) / valid.length);
      return {
        ...item,
        minMs,
        avgMs,
        maxMs,
        lossPercent,
        samples,
      };
    })
  );
}

const STATUSPAGE_SOURCES: Array<{
  id: string;
  name: string;
  category: 'ai' | 'cloud' | 'dev';
  url: string;
}> = [
  { id: 'claude', name: 'Claude / Anthropic', category: 'ai', url: 'https://status.anthropic.com/api/v2/status.json' },
  { id: 'openai', name: 'OpenAI / ChatGPT', category: 'ai', url: 'https://status.openai.com/api/v2/status.json' },
  { id: 'cursor', name: 'Cursor', category: 'ai', url: 'https://status.cursor.com/api/v2/status.json' },
  { id: 'github', name: 'GitHub', category: 'dev', url: 'https://www.githubstatus.com/api/v2/status.json' },
  { id: 'cloudflare', name: 'Cloudflare', category: 'cloud', url: 'https://www.cloudflarestatus.com/api/v2/status.json' },
  { id: 'vercel', name: 'Vercel', category: 'cloud', url: 'https://www.vercel-status.com/api/v2/status.json' },
  { id: 'discord', name: 'Discord', category: 'dev', url: 'https://discordstatus.com/api/v2/status.json' },
  { id: 'supabase', name: 'Supabase', category: 'cloud', url: 'https://status.supabase.com/api/v2/status.json' },
  { id: 'linear', name: 'Linear', category: 'dev', url: 'https://linearstatus.com/api/v2/status.json' },
];

function translateStatusText(indicator: string, rawDesc: string): string {
  if (indicator === 'none') return '全部服务正常';
  if (indicator === 'minor') return '部分服务波动';
  if (indicator === 'major') return '主要服务异常';
  if (indicator === 'critical') return '严重故障';
  return rawDesc || '状态未知';
}

export async function fetchOfficialServiceStatuses(): Promise<OfficialServiceStatus[]> {
  return Promise.all(
    STATUSPAGE_SOURCES.map(async (src) => {
      const start = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(src.url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'CleanKeeper/1.0.0' },
        });
        const latencyMs = Date.now() - start;
        if (!res.ok) {
          return {
            id: src.id,
            name: src.name,
            category: src.category,
            indicator: 'unknown',
            description: `HTTP ${res.status}`,
            latencyMs,
            updatedAt: null,
          };
        }
        const data = (await res.json()) as Record<string, any>;
        const rawIndicator = String(data?.status?.indicator || 'unknown');
        const indicator = (
          ['none', 'minor', 'major', 'critical'].includes(rawIndicator) ? rawIndicator : 'unknown'
        ) as OfficialServiceStatus['indicator'];
        return {
          id: src.id,
          name: src.name,
          category: src.category,
          indicator,
          description: translateStatusText(indicator, String(data?.status?.description || '')),
          latencyMs,
          updatedAt: data?.page?.updated_at ? String(data.page.updated_at) : null,
        };
      } catch {
        return {
          id: src.id,
          name: src.name,
          category: src.category,
          indicator: 'unknown',
          description: '连接超时',
          latencyMs: null,
          updatedAt: null,
        };
      } finally {
        clearTimeout(timer);
      }
    })
  );
}
