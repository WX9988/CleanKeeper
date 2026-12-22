# CleanKeeper Architecture

## Design Principles

1. **Fail-Closed by Default**: Inspired by `Claude-Cage`'s check-before-release circuit breaker, CleanKeeper never silently falls back to direct ISP connections when a proxy drops.
2. **Universal App + Process-Tree Guard**: Protects any user-selected application (Claude Desktop, Claude Code, Orca, Cursor, ChatGPT, Telegram, etc.) including all child processes spawned by orchestrators like Orca.
3. **Built-in Independent IP Purity Engine**: Evaluates network health without scraping third-party web pages, combining multi-exit comparison (default exit vs. Cloudflare edge), ASN/ISP vs. datacenter classification, abuse/risk scoring, and DNS leak detection.
4. **Cross-Platform Ready**: Clean separation between shared core logic (`electron/core/*`), OS-specific adapters (`electron/platform/*`), and UI (`src/*`).

## Module Layout

```text
CleanKeeper/
├── electron/
│   ├── main.ts                  # Electron app lifecycle, tray, IPC handlers
│   ├── preload.ts               # Safe IPC bridge to renderer
│   ├── types.ts                 # Shared TypeScript interfaces
│   ├── core/
│   │   ├── ipInspector.ts       # IP purity score (0-100), residential vs hosting, CF exit, DNS check
│   │   ├── guardEngine.ts       # Continuous monitor, policy evaluator, circuit breaker (Kill Switch)
│   │   └── configStore.ts       # Local JSON persistence for protected apps & guard policies
│   └── platform/
│       ├── processManager.ts    # Cross-platform (Win/macOS) process-tree discovery & termination
│       └── firewallManager.ts   # Cross-platform (Win Firewall / macOS PF) hard-lock adapter
├── src/
│   ├── App.tsx                  # Dashboard: IP Health, Guard Control, Protected Apps, Event Log
│   └── ...
└── .github/workflows/
    └── release.yml              # Automated Windows (.exe) & macOS (.dmg) builds
```

## Protection Modes

| Mode | Admin Needed? | How It Protects | Best For |
| :--- | :--- | :--- | :--- |
| **Lite Mode** | No | Monitors proxy port liveness, local network interface changes, and exit IP purity/country/lock. Immediately kills protected process trees on anomaly. | Quick start, everyday protection |
| **Strict Mode** | Yes (One-time) | Adds OS firewall hard-lock rules blocking direct outbound traffic for protected executables (allowing only loopback proxy / VPN interface) + Lite Mode monitoring. | Zero-leak / fail-closed protection |

## Phase 3 Mobile & Tablet Expansion

Because mobile OSes (iOS/iPadOS/Android) sandbox apps and disallow killing other apps, Phase 3 reuses the same IP purity & policy ruleset inside a system VPN tunnel (`VpnService` on Android, `NEPacketTunnelProvider` on iOS/iPadOS) to block traffic immediately when exit purity fails.
