import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { AppRegion, CleanKeeperConfig, ProtectedApp, ProxyMode } from '../types';

const OVERSEAS_PUBLISHERS_RE =
  /(microsoft|google|apple|adobe|nvidia|intel|amd|vmware|oracle|jetbrains|github|openai|codex|anthropic|claude|cursor|telegram|discord|slack|zoom|notion|figma|spotify|steam|epic|blender|python|node\.?js|git\b|docker|vscode|visual studio|office|msedge|edge|chrome|firefox|opera|brave|clash|flclash|v2ray|sing-box|orca|gemini|grok|chatgpt|comfyui|wallpaper engine|7-zip|media player|k-lite|hp |fujifilm|antigravity)/i;

const DOMESTIC_APPS_RE =
  /(weixin|wechat|微信|qq|tim|feishu|飞书|dingtalk|dingding|钉钉|wecom|企业微信|douyin|抖音|jianying|剪映|bilibili|哔哩|baidu|百度|netease|cloudmusic|网易|kugou|酷狗|kwmusic|酷我|wps|kingsoft|金山|quark|夸克|taobao|淘宝|jd|京东|xhs|小红书|tencent|wemeet|腾讯|alibaba|aliyun|alipan|adrive|阿里|360|sogou|搜狗|xunlei|迅雷|youdao|有道|doubao|豆包|kimi|yuanbao|元宝|deepseek|trae|kuaishou|快手|iqiyi|爱奇艺|youku|优酷|alipay|支付宝|meituan|美团|todesk|sunlogin|向日葵|boss-zhipin|zhipin|直聘|shadowbot|影刀|huorong|火绒|yuque|语雀|apifox|hbuilder|finalshell|lingxi|灵犀|mumu|ldplayer|雷电|huya|虎牙|douyu|斗鱼|eastmoney|东方财富|ths|同花顺|tdx|通达信|lenovo|联想|huawei|华为|xiaomi|小米|foxmail|weiyun|微云|2345|ludashi|鲁大师|dida|滴答|flomo|mubu|幕布|modao|墨刀|lanhu|蓝湖|jsdesign|即时设计|ximalaya|喜马拉雅|zhihu|知乎|weibo|微博|amap|高德|ctrip|携程|pinduoduo|拼多多|dewu|得物|cainiao|菜鸟|wepe|微pe|图吧|阿杜)/i;

export function inferAppRegion(
  name: string,
  processNames: string[],
  executablePath?: string
): AppRegion {
  const combined = `${name} ${processNames.join(' ')} ${executablePath || ''}`;
  if (DOMESTIC_APPS_RE.test(combined)) {
    return 'domestic';
  }
  if (/[\u4e00-\u9fff]/.test(name) && !OVERSEAS_PUBLISHERS_RE.test(name)) {
    return 'domestic';
  }
  return 'overseas';
}

export const DEFAULT_APPS: ProtectedApp[] = [
  {
    id: 'claude-desktop',
    name: 'Claude Desktop',
    category: 'ai',
    region: 'overseas',
    processNames: ['Claude', 'claude.exe'],
    includeProcessTree: true,
    enabled: true,
  },
  {
    id: 'orca',
    name: 'Orca',
    category: 'ai',
    region: 'overseas',
    processNames: ['Orca', 'orca.exe'],
    includeProcessTree: true,
    enabled: true,
  },
  {
    id: 'claude-code',
    name: 'Claude Code CLI',
    category: 'dev',
    region: 'overseas',
    processNames: ['claude', 'claude.exe'],
    includeProcessTree: true,
    enabled: true,
  },
  {
    id: 'cursor',
    name: 'Cursor',
    category: 'dev',
    region: 'overseas',
    processNames: ['Cursor', 'Cursor.exe'],
    includeProcessTree: true,
    enabled: false,
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    category: 'ai',
    region: 'overseas',
    processNames: ['ChatGPT', 'ChatGPT.exe'],
    includeProcessTree: true,
    enabled: false,
  },
  {
    id: 'codex',
    name: 'Codex (OpenAI)',
    category: 'ai',
    region: 'overseas',
    processNames: [
      'Codex',
      'Codex.exe',
      'ChatGPT',
      'ChatGPT.exe',
      'codex-windows-sandbox-service.exe',
      'codex-command-runner.exe',
    ],
    includeProcessTree: true,
    enabled: false,
  },
  {
    id: 'telegram',
    name: 'Telegram',
    category: 'social',
    region: 'overseas',
    processNames: ['Telegram', 'Telegram.exe'],
    includeProcessTree: true,
    enabled: false,
  },
  {
    id: 'discord',
    name: 'Discord',
    category: 'social',
    region: 'overseas',
    processNames: ['Discord', 'Discord.exe'],
    includeProcessTree: true,
    enabled: false,
  },
  {
    id: 'wechat',
    name: '微信',
    category: 'social',
    region: 'domestic',
    processNames: ['Weixin', 'WeChat', 'Weixin.exe', 'WeChat.exe'],
    includeProcessTree: true,
    enabled: false,
  },
  {
    id: 'feishu',
    name: '飞书',
    category: 'social',
    region: 'domestic',
    processNames: ['Feishu', 'Lark', 'Feishu.exe'],
    includeProcessTree: true,
    enabled: false,
  },
];

export const DEFAULT_CONFIG: CleanKeeperConfig = {
  policy: {
    mode: 'lite',
    proxyMode: 'rule',
    checkIntervalSec: 15,
    minPurityScore: 60,
    lockedIp: '',
    proxyAddress: '',
    blockedCountries: ['CN', 'HK', 'MO', 'RU', 'KP', 'IR'],
    requireConsistentExit: false,
    watchInterfaceChanges: true,
    killOnTrip: true,
    tripAction: 'firewall_block',
    silentOnGuard: true,
    autoStartOnLogin: true,
    autoGuardOnStart: true,
    autoElevateOnWindows: true,
    blockOverseasWhenNoProxy: true,
    theme: 'system',
  },
  apps: DEFAULT_APPS,
  hiddenAppIds: [],
};

export class ConfigStore {
  private filePath: string;
  private config: CleanKeeperConfig;

  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'cleankeeper-config.json');
    this.config = this.load();
  }

  private load(): CleanKeeperConfig {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<CleanKeeperConfig>;
        const rawApps =
          Array.isArray(parsed.apps) && parsed.apps.length > 0 ? parsed.apps : DEFAULT_APPS;
        const seenIds = new Set<string>();
        const apps: ProtectedApp[] = [];
        for (const raw of rawApps) {
          const procJoined = (raw.processNames || []).join(' ').toLowerCase();
          let normalizedId = raw.id;
          let normalizedName = raw.name;
          if (raw.id === 'detected-weixin' || (raw.id.startsWith('detected-') && procJoined.includes('weixin'))) {
            normalizedId = 'wechat';
            normalizedName = '微信';
          } else if (raw.id === 'detected-jianyingpro' || (raw.id.startsWith('detected-') && procJoined.includes('jianying'))) {
            normalizedId = 'jianying';
            normalizedName = '剪映专业版';
          }
          if (seenIds.has(normalizedId)) continue;
          seenIds.add(normalizedId);

          const validPath =
            raw.executablePath && fs.existsSync(raw.executablePath)
              ? raw.executablePath
              : undefined;
          const inferred = inferAppRegion(normalizedName, raw.processNames || [], validPath);
          const resolvedRegion: AppRegion =
            raw.region === 'domestic'
              ? 'domestic'
              : inferred === 'domestic'
              ? 'domestic'
              : raw.region || inferred;
          apps.push({
            ...raw,
            id: normalizedId,
            name: normalizedName,
            region: resolvedRegion,
            enabled: resolvedRegion === 'domestic' ? false : raw.enabled,
            launchLocked: resolvedRegion === 'domestic' ? false : Boolean(raw.launchLocked && validPath),
            executablePath: validPath,
            iconDataUrl: validPath ? raw.iconDataUrl : undefined,
          });
        }
        const rawPolicy = (parsed.policy || {}) as Record<string, unknown>;
        const resolvedProxyMode: ProxyMode =
          rawPolicy.proxyMode === 'rule' ||
          rawPolicy.proxyMode === 'global' ||
          rawPolicy.proxyMode === 'direct'
            ? rawPolicy.proxyMode
            : rawPolicy.requireConsistentExit === true
            ? 'global'
            : DEFAULT_CONFIG.policy.proxyMode;
        return {
          policy: {
            mode: rawPolicy.mode === 'strict' ? 'strict' : 'lite',
            proxyMode: resolvedProxyMode,
            checkIntervalSec:
              typeof rawPolicy.checkIntervalSec === 'number'
                ? rawPolicy.checkIntervalSec
                : DEFAULT_CONFIG.policy.checkIntervalSec,
            minPurityScore:
              typeof rawPolicy.minPurityScore === 'number'
                ? rawPolicy.minPurityScore
                : DEFAULT_CONFIG.policy.minPurityScore,
            lockedIp:
              typeof rawPolicy.lockedIp === 'string'
                ? rawPolicy.lockedIp
                : DEFAULT_CONFIG.policy.lockedIp,
            proxyAddress:
              typeof rawPolicy.proxyAddress === 'string'
                ? rawPolicy.proxyAddress
                : DEFAULT_CONFIG.policy.proxyAddress,
            blockedCountries: Array.isArray(rawPolicy.blockedCountries)
              ? (rawPolicy.blockedCountries as string[])
              : DEFAULT_CONFIG.policy.blockedCountries,
            requireConsistentExit:
              typeof rawPolicy.requireConsistentExit === 'boolean'
                ? rawPolicy.requireConsistentExit
                : resolvedProxyMode === 'global',
            watchInterfaceChanges:
              typeof rawPolicy.watchInterfaceChanges === 'boolean'
                ? rawPolicy.watchInterfaceChanges
                : DEFAULT_CONFIG.policy.watchInterfaceChanges,
            killOnTrip:
              typeof rawPolicy.killOnTrip === 'boolean'
                ? rawPolicy.killOnTrip
                : DEFAULT_CONFIG.policy.killOnTrip,
            tripAction:
              rawPolicy.tripAction === 'kill_process' ||
              rawPolicy.tripAction === 'disable_network' ||
              rawPolicy.tripAction === 'firewall_block'
                ? rawPolicy.tripAction
                : DEFAULT_CONFIG.policy.tripAction,
            silentOnGuard:
              typeof rawPolicy.silentOnGuard === 'boolean'
                ? rawPolicy.silentOnGuard
                : DEFAULT_CONFIG.policy.silentOnGuard,
            autoStartOnLogin:
              typeof rawPolicy.autoStartOnLogin === 'boolean'
                ? rawPolicy.autoStartOnLogin
                : DEFAULT_CONFIG.policy.autoStartOnLogin,
            autoGuardOnStart:
              typeof rawPolicy.autoGuardOnStart === 'boolean'
                ? rawPolicy.autoGuardOnStart
                : DEFAULT_CONFIG.policy.autoGuardOnStart,
            autoElevateOnWindows:
              typeof rawPolicy.autoElevateOnWindows === 'boolean'
                ? rawPolicy.autoElevateOnWindows
                : DEFAULT_CONFIG.policy.autoElevateOnWindows,
            blockOverseasWhenNoProxy:
              typeof rawPolicy.blockOverseasWhenNoProxy === 'boolean'
                ? rawPolicy.blockOverseasWhenNoProxy
                : DEFAULT_CONFIG.policy.blockOverseasWhenNoProxy,
            theme:
              rawPolicy.theme === 'light' ||
              rawPolicy.theme === 'dark' ||
              rawPolicy.theme === 'system'
                ? rawPolicy.theme
                : DEFAULT_CONFIG.policy.theme,
          },
          apps,
          hiddenAppIds: Array.isArray(parsed.hiddenAppIds) ? parsed.hiddenAppIds : [],
        };
      }
    } catch {
    }
    return structuredClone(DEFAULT_CONFIG);
  }

  get(): CleanKeeperConfig {
    return this.config;
  }

  save(next: CleanKeeperConfig): CleanKeeperConfig {
    this.config = next;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.config, null, 2), 'utf-8');
    } catch {
    }
    return this.config;
  }
}
