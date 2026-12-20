const origin = 'https://watermarkremovernow.com';
const paths = new Set(['/replay-guide/', '/session-replay/']);
const policy = "default-src 'none'; script-src 'self' https://www.clarity.ms/tag/ https://scripts.clarity.ms; connect-src 'self' https://*.clarity.ms/collect; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function permission({ request }) {
  const url = new URL(request.url);
  const allowed = request.method === 'HEAD' &&
    url.origin === 'https://watermarkremovernow.com' && url.pathname === '/clarity-permission' && !url.search &&
    !['1', 'yes'].includes(request.headers.get('DNT')) && request.headers.get('Sec-GPC') !== '1';
  return new Response(null, {
    status: allowed ? 204 : 404,
    headers: { 'Cache-Control': 'private, no-store', 'X-Clarity-Allowed': allowed ? '1' : '0' },
  });
}

export async function clarityDocument(request, assets, url) {
  if (url.pathname === '/clarity-permission') return permission({ request });
  if (!paths.has(url.pathname)) return;
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, {status: 404});
  const asset = await assets.fetch(request);
  const headers = new Headers(asset.headers);
  headers.set('Content-Security-Policy', policy);
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Robots-Tag', 'noindex');
  return new Response(asset.body, {status: asset.status, headers});
}
