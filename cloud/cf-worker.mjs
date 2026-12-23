const UPSTREAM = 'https://xqmmpcqrlbkkyygkvuns.supabase.co/functions/v1/hub';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const subPath = url.pathname.slice(4) || '/';
      const targetUrl = UPSTREAM + subPath + url.search;
      const headers = new Headers(request.headers);
      headers.delete('host');
      headers.delete('cf-connecting-ip');
      const ip = request.headers.get('cf-connecting-ip');
      if (ip) headers.set('x-forwarded-for', ip);
      const init = {
        method: request.method,
        headers,
        redirect: 'manual',
      };
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        init.body = request.body;
      }
      const upstreamRes = await fetch(targetUrl, init);
      const outHeaders = new Headers(upstreamRes.headers);
      outHeaders.set('Access-Control-Allow-Origin', '*');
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
