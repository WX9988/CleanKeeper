import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';

export interface ArticlePopupPayload {
  title: string;
  paragraphs: string[];
}

interface WebviewElement extends HTMLElement {
  src: string;
  reload: () => void;
  insertCSS: (css: string) => Promise<string>;
  executeJavaScript: (code: string) => Promise<unknown>;
}

interface Props {
  url: string;
  isDark: boolean;
  refreshToken: number;
  onOpenArticle: (article: ArticlePopupPayload) => void;
}

const CLEAN_EMBED_CSS = `
  header, nav.nav, .site-header, .navbar {
    display: none !important;
  }
  html, body {
    overflow-x: hidden !important;
  }
  body {
    padding-top: 10px !important;
  }
  details > summary {
    cursor: pointer !important;
  }
`;

const INSTALL_ARTICLE_INTERCEPTOR_JS = `
  (() => {
    if (window.__ckArticleHookedV2) return;
    window.__ckArticleHookedV2 = true;

    const emitArticle = (title, paragraphs) => {
      if (title && paragraphs && paragraphs.length > 0) {
        console.log('__CK_ARTICLE__:' + JSON.stringify({ title, paragraphs }));
      }
    };

    document.addEventListener('click', async (ev) => {
      const target = ev.target;
      if (!target || !target.closest) return;

      const summary = target.closest('details > summary');
      if (summary) {
        const details = summary.parentElement;
        if (!details) return;
        ev.preventDefault();
        ev.stopPropagation();
        details.removeAttribute('open');
        const title = (summary.textContent || '').trim();
        const children = Array.from(details.children).filter((c) => c !== summary);
        const blocks = [];
        for (const child of children) {
          const inner = Array.from(child.querySelectorAll('p, li, h3, h4'));
          if (inner.length > 0) {
            for (const n of inner) {
              const t = (n.textContent || '').trim();
              if (t) blocks.push(t);
            }
          } else {
            const t = (child.textContent || '').trim();
            if (t) blocks.push(t);
          }
        }
        emitArticle(title, blocks);
        return;
      }

      const readingLink = target.closest('.reading-grid a[href$=".html"], a[href*="/claude/"][href$=".html"], a[href*="/gpt/"][href$=".html"], a[href*="/news/"][href$=".html"]');
      if (readingLink && readingLink.href) {
        const hrefPath = new URL(readingLink.href, location.href).pathname;
        const segs = hrefPath.split('/').filter(Boolean);
        if (segs.length === 2 && segs[0] === 'news' && /^[0-9]+[.]html$/i.test(segs[1])) {
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        const fallbackTitle = (readingLink.textContent || '').trim() || '拓展阅读';
        try {
          const res = await fetch(readingLink.href);
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const html = await res.text();
          const doc = new DOMParser().parseFromString(html, 'text/html');
          const h1 = doc.querySelector('article h1, main h1, h1');
          const title = (h1 && h1.textContent ? h1.textContent.trim() : '') || fallbackTitle;
          const container = doc.querySelector('article, main, .article-content, .content') || doc.body;
          const nodes = Array.from(container.querySelectorAll('h2, h3, p, li'));
          const paragraphs = nodes
            .map((n) => (n.textContent || '').trim())
            .filter((t) => t.length > 6 && !t.includes('© 2026 Net.Coffee'))
            .slice(0, 120);
          emitArticle(title, paragraphs.length > 0 ? paragraphs : ['暂无可展示正文内容']);
        } catch {
          emitArticle(fallbackTitle, ['加载该文章内容失败，请检查网络连接后重试。']);
        }
      }
    }, true);
  })();
`;

export default function NetCoffeeEmbed({ url, isDark, refreshToken, onOpenArticle }: Props) {
  const webviewRef = useRef<WebviewElement | null>(null);
  const domReadyRef = useRef(false);
  const isDarkRef = useRef(isDark);
  const onOpenArticleRef = useRef(onOpenArticle);
  isDarkRef.current = isDark;
  onOpenArticleRef.current = onOpenArticle;

  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const safeSyncAppearance = (el: WebviewElement, dark: boolean) => {
    if (!domReadyRef.current) return;
    try {
      const cssPromise = el.insertCSS(CLEAN_EMBED_CSS);
      if (cssPromise && typeof cssPromise.catch === 'function') cssPromise.catch(() => {});
    } catch {
    }
    try {
      const p1 = el.executeJavaScript(INSTALL_ARTICLE_INTERCEPTOR_JS);
      if (p1 && typeof p1.catch === 'function') p1.catch(() => {});
    } catch {
    }
    try {
      const themeScript = `
        (() => {
          try {
            const wantDark = ${dark ? 'true' : 'false'};
            const isCurrentlyDark = document.documentElement.classList.contains('dark') || document.documentElement.getAttribute('data-theme') === 'dark';
            if (wantDark !== isCurrentlyDark) {
              const btn = document.querySelector('button[aria-label*="主题"], button[aria-label*="theme" i], button[title*="主题"], button[title*="暗"], button[title*="亮"], header button:last-of-type');
              if (btn) btn.click();
            }
          } catch {}
        })();
      `;
      const p2 = el.executeJavaScript(themeScript);
      if (p2 && typeof p2.catch === 'function') p2.catch(() => {});
    } catch {
    }
  };

  useEffect(() => {
    const el = webviewRef.current;
    if (!el) return;
    domReadyRef.current = false;

    const onStart = () => {
      setLoading(true);
      setLoadFailed(false);
    };
    const onDomReady = () => {
      domReadyRef.current = true;
      safeSyncAppearance(el, isDarkRef.current);
      setLoading(false);
    };
    const onStop = () => {
      if (domReadyRef.current) {
        safeSyncAppearance(el, isDarkRef.current);
      }
      setLoading(false);
    };
    const onFail = (ev: Event & { errorCode?: number }) => {
      if (ev.errorCode === -3) return;
      setLoading(false);
      setLoadFailed(true);
    };
    const onConsole = (ev: Event & { message?: string }) => {
      const msg = ev.message || '';
      if (msg.startsWith('__CK_ARTICLE__:')) {
        try {
          const payload = JSON.parse(msg.slice('__CK_ARTICLE__:'.length)) as ArticlePopupPayload;
          if (payload?.title && Array.isArray(payload.paragraphs)) {
            onOpenArticleRef.current(payload);
          }
        } catch {
        }
      }
    };

    el.addEventListener('did-start-loading', onStart);
    el.addEventListener('dom-ready', onDomReady);
    el.addEventListener('did-finish-load', onDomReady);
    el.addEventListener('did-stop-loading', onStop);
    el.addEventListener('did-fail-load', onFail as EventListener);
    el.addEventListener('console-message', onConsole as EventListener);

    return () => {
      domReadyRef.current = false;
      el.removeEventListener('did-start-loading', onStart);
      el.removeEventListener('dom-ready', onDomReady);
      el.removeEventListener('did-finish-load', onDomReady);
      el.removeEventListener('did-stop-loading', onStop);
      el.removeEventListener('did-fail-load', onFail as EventListener);
      el.removeEventListener('console-message', onConsole as EventListener);
    };
  }, [url]);

  useEffect(() => {
    const el = webviewRef.current;
    if (!el || !domReadyRef.current) return;
    safeSyncAppearance(el, isDark);
  }, [isDark]);

  useEffect(() => {
    if (refreshToken > 0 && domReadyRef.current && webviewRef.current) {
      try {
        webviewRef.current.reload();
      } catch {
      }
    }
  }, [refreshToken]);

  return (
    <div className="relative flex h-full w-full flex-col bg-white dark:bg-[#1C1C1E]">
      {loading && (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden bg-neutral-100 dark:bg-neutral-800">
          <div className="h-full w-1/3 animate-pulse bg-[#34C759]" />
        </div>
      )}

      {loadFailed ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-xs text-neutral-500">
          <span>无法连接到 Net.Coffee 诊断页面，请检查网络或代理</span>
          <button
            onClick={() => {
              setLoadFailed(false);
              setLoading(true);
              try {
                webviewRef.current?.reload();
              } catch {
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E2E7] bg-white px-3.5 py-1.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50 dark:border-[#3A3A3C] dark:bg-[#242426] dark:text-neutral-200"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重试加载
          </button>
        </div>
      ) : (
        React.createElement('webview', {
          ref: webviewRef,
          src: url,
          partition: 'persist:netcoffee',
          style: { width: '100%', height: '100%', border: 'none', flex: 1 },
        })
      )}
    </div>
  );
}
