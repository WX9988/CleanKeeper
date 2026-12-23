const UPSTREAM = 'https://xqmmpcqrlbkkyygkvuns.supabase.co/functions/v1/hub';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const subPath = url.pathname.slice(4) || '/';
      const isAdminRoute = subPath === '/admin/login' || subPath.startsWith('/admin/');
      const targetUrl = UPSTREAM + subPath + url.search;
      const headers = new Headers(request.headers);

      headers.delete('host');
      headers.delete('cf-connecting-ip');
      headers.delete('x-forwarded-for');
      headers.delete('x-real-ip');
      headers.delete('x-client-ip');
      headers.delete('x-ck-client-ip');
      headers.delete('x-ck-proxy-secret');

      const ip = request.headers.get('cf-connecting-ip') || '';
      if (ip) {
        headers.set('x-ck-client-ip', ip);
        headers.set('x-forwarded-for', ip);
      }
      if (env && env.REQUIRE_PROXY_SECRET === 'true' && !env.HUB_PROXY_SECRET) {
        return new Response(JSON.stringify({ ok: false, error: '网关未配置代理来源密钥，已暂停转发' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
      if (env && env.HUB_PROXY_SECRET) {
        headers.set('x-ck-proxy-secret', env.HUB_PROXY_SECRET);
      }

      const init = {
        method: request.method,
        headers,
        redirect: 'manual',
      };
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        init.body = request.body;
      }
      let upstreamRes;
      try {
        upstreamRes = await fetch(targetUrl, init);
      } catch {
        return new Response(JSON.stringify({ ok: false, error: '上游中台服务暂时不可达，请稍后重试' }), {
          status: 503,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Access-Control-Allow-Origin': isAdminRoute ? url.origin : '*',
          },
        });
      }
      const outHeaders = new Headers(upstreamRes.headers);
      if (isAdminRoute) {
        outHeaders.set('Access-Control-Allow-Origin', url.origin);
        outHeaders.set('Vary', 'Origin');
      } else {
        outHeaders.set('Access-Control-Allow-Origin', '*');
      }
      outHeaders.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Idempotency-Key');
      outHeaders.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: outHeaders,
      });
    }
    return env.ASSETS.fetch(request);
  },
};
