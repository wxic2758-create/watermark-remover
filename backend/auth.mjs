import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { cleanEmail } from './first-month.mjs';

const AUTH_ROOT = '/api/auth/';
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const STATE_TTL_MS = 10 * 60 * 1000;
const KEY_FORMAT = /^[A-Za-z0-9_-]{43}$/;
const HINT_COOKIE = 'shipsite_session_hint';
const STATE_COOKIE = 'wmrn_oauth_state';
const VALID_PLANS = new Set(['week', 'month', 'year']);

function isLocalHttp(url) {
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
}

function sessionCookieName(url) {
  return isLocalHttp(url) ? 'wmrn_auth' : '__Host-wmrn-auth';
}

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

function sha256Base64Url(value) {
  return createHash('sha256').update(value).digest('base64url');
}

function randomToken() {
  return randomBytes(32).toString('base64url');
}

function parseCookies(request) {
  const map = new Map();
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) map.set(key, val);
  }
  return map;
}

export function authMode(env, requestUrl) {
  if (!env?.DB) return 'disabled';
  const url = new URL(requestUrl);
  const hasGoogle = typeof env.GOOGLE_CLIENT_ID === 'string' && env.GOOGLE_CLIENT_ID.trim().length > 10 &&
    typeof env.GOOGLE_CLIENT_SECRET === 'string' && env.GOOGLE_CLIENT_SECRET.trim().length > 6;
  if (hasGoogle) return 'google';
  const isProdLive = env.SHIPSITE_ENVIRONMENT === 'production' && url.hostname === 'watermarkremovernow.com';
  const allowSim = !isProdLive && env.WMRN_LOCAL_AUTH_SIM === '1' &&
    (isLocalHttp(url) || url.hostname.endsWith('.shipsite-preview.dev') || url.hostname === '127.0.0.1');
  return allowSim ? 'local_sim' : 'disabled';
}

export function sanitizeReturnTo(raw, plan, offer) {
  let target = typeof raw === 'string' ? raw.trim() : '/';
  if (!target.startsWith('/') || target.startsWith('//') || /[\r\n\\]/.test(target)) target = '/';
  try {
    const parsed = new URL(target, 'https://watermarkremovernow.com');
    if (parsed.origin !== 'https://watermarkremovernow.com') return '/';
    if (plan && VALID_PLANS.has(plan)) parsed.searchParams.set('auto_checkout', plan);
    if (offer === 'first-month') parsed.searchParams.set('offer', 'first-month');
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return '/';
  }
}

function buildCookie(name, value, url, { httpOnly = true, maxAge = 0 } = {}) {
  const parts = [`${name}=${value}`, 'Path=/', 'SameSite=Lax'];
  if (!isLocalHttp(url)) parts.push('Secure');
  if (httpOnly) parts.push('HttpOnly');
  parts.push(`Max-Age=${maxAge}`);
  return parts.join('; ');
}

function authJson(status, body, cookies = []) {
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Type': 'application/json; charset=utf-8',
  });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify(body), { status, headers });
}

function redirectWithCookies(location, status = 302, cookies = []) {
  const headers = new Headers({
    Location: location,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status, headers });
}

function htmlResponse(html, status = 200, cookies = []) {
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(html, { status, headers });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

export async function currentAuthUser(request, env) {
  if (!env?.DB) return null;
  const url = new URL(request.url);
  const cookies = parseCookies(request);
  const token = cookies.get(sessionCookieName(url));
  if (!token || !KEY_FORMAT.test(token)) return null;
  const tokenHash = sha256Hex('wmrn-auth:' + token);
  try {
    const row = await env.DB.prepare(`SELECT u.id, u.email, u.name, u.picture, s.expires_at
      FROM auth_sessions AS s JOIN auth_users AS u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?`)
      .bind(tokenHash, Date.now()).first();
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name || null,
      picture: typeof row.picture === 'string' && /^https:\/\//.test(row.picture) ? row.picture : null,
    };
  } catch {
    return null;
  }
}

async function createUserSession(env, url, profile) {
  const now = Date.now();
  const email = cleanEmail(profile.email, 254);
  if (!email) throw new Error('invalid_email');
  const id = String(profile.id || '').slice(0, 128);
  if (!id) throw new Error('invalid_user_id');
  const emailHash = sha256Hex('wmrn-email:' + email);
  const name = typeof profile.name === 'string' ? profile.name.trim().slice(0, 80) || null : null;
  const picture = typeof profile.picture === 'string' && /^https:\/\//.test(profile.picture)
    ? profile.picture.slice(0, 512) : null;

  const sessionToken = randomToken();
  const sessionHash = sha256Hex('wmrn-auth:' + sessionToken);
  const expiresAt = now + SESSION_TTL_MS;

  await env.DB.batch([
    env.DB.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').bind(now),
    env.DB.prepare(`INSERT INTO auth_users (id, email, email_hash, name, picture, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET email = excluded.email, email_hash = excluded.email_hash,
        name = excluded.name, picture = excluded.picture, updated_at = excluded.updated_at`)
      .bind(id, email, emailHash, name, picture, now, now),
    env.DB.prepare('INSERT INTO auth_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(sessionHash, id, now, expiresAt),
  ]);

  const user = { id, email, name, picture };
  const cookies = [
    buildCookie(sessionCookieName(url), sessionToken, url, { httpOnly: true, maxAge: Math.floor(SESSION_TTL_MS / 1000) }),
    buildCookie(HINT_COOKIE, '1', url, { httpOnly: false, maxAge: Math.floor(SESSION_TTL_MS / 1000) }),
    buildCookie(STATE_COOKIE, '', url, { httpOnly: true, maxAge: 0 }),
  ];
  return { user, cookies };
}

function renderLocalSimPage(state, returnTo) {
  const accounts = [
    {
      email: 'alex.designer@gmail.com',
      name: 'Alex Rivera',
      tag: 'New buyer · Eligible for $7.99 first-purchase offer',
      initial: 'A',
      color: '#d33c0b',
    },
    {
      email: 'pro.member@gmail.com',
      name: 'Morgan Chen',
      tag: 'Returning Pro · Active 30-day pass (cross-device sync)',
      initial: 'M',
      color: '#165336',
    },
    {
      email: 'studio.team@gmail.com',
      name: 'Taylor Brooks',
      tag: 'Legacy receipt email · Auto-restores prior order',
      initial: 'T',
      color: '#1965b5',
    },
  ];
  const cards = accounts.map((acc) => `
    <form method="POST" action="/api/auth/local-sim/complete" class="acc-form">
      <input type="hidden" name="state" value="${escapeHtml(state)}" />
      <input type="hidden" name="email" value="${escapeHtml(acc.email)}" />
      <input type="hidden" name="name" value="${escapeHtml(acc.name)}" />
      <button type="submit" class="acc-btn">
        <span class="acc-av" style="background:${acc.color}">${escapeHtml(acc.initial)}</span>
        <span class="acc-info">
          <strong>${escapeHtml(acc.name)}</strong>
          <span>${escapeHtml(acc.email)}</span>
          <small>${escapeHtml(acc.tag)}</small>
        </span>
      </button>
    </form>
  `).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Sign in with Google (Local Preview Simulator) · WatermarkRemoverNow</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 20px; background: #f3f1eb; color: #191917; font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Inter", sans-serif; }
  .card { width: min(100%, 440px); background: #fff; border: 1px solid #dfd9ce; border-radius: 20px; padding: 28px; box-shadow: 0 20px 50px rgba(25,25,23,.09); }
  .badge { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; background: #fff0e8; color: #9b3519; font-size: 12px; font-weight: 700; margin-bottom: 14px; }
  h1 { margin: 0 0 6px; font-size: 22px; letter-spacing: -0.03em; }
  p { margin: 0 0 18px; color: #57534c; font-size: 14px; }
  .acc-form { margin: 0 0 10px; }
  .acc-btn { width: 100%; display: flex; align-items: center; gap: 12px; padding: 12px 14px; border: 1px solid #e4dfd6; border-radius: 14px; background: #fffdf9; color: inherit; text-align: left; cursor: pointer; font: inherit; transition: border-color .15s, background .15s; }
  .acc-btn:hover { border-color: #c5370c; background: #fff6f0; }
  .acc-av { flex: none; width: 38px; height: 38px; border-radius: 999px; display: grid; place-items: center; color: #fff; font-weight: 700; font-size: 15px; }
  .acc-info { display: grid; gap: 1px; min-width: 0; }
  .acc-info strong { font-size: 14.5px; }
  .acc-info span { font-size: 13px; color: #57534c; overflow: hidden; text-overflow: ellipsis; }
  .acc-info small { font-size: 12px; color: #8c3416; font-weight: 600; margin-top: 2px; }
  .custom { margin-top: 16px; padding-top: 16px; border-top: 1px solid #ebe6dd; display: grid; gap: 8px; }
  .custom label { font-size: 13px; font-weight: 600; color: #3c3a35; }
  .custom-row { display: flex; gap: 8px; }
  .custom input { flex: 1; min-height: 42px; padding: 0 12px; border: 1px solid #ccc5b8; border-radius: 10px; font: inherit; }
  .custom button { min-height: 42px; padding: 0 16px; border: 0; border-radius: 10px; background: #191917; color: #fff; font: 600 14px/1 inherit; cursor: pointer; }
  .cancel { display: inline-block; margin-top: 14px; color: #57534c; font-size: 13px; text-decoration: underline; }
</style>
</head>
<body>
  <main class="card">
    <div class="badge">Local Preview · Google Sign-In Simulator</div>
    <h1>Choose a Google account</h1>
    <p>Continue to <strong>WatermarkRemoverNow</strong>. Your Pro pass binds to this email and syncs across devices. Photos stay in your browser.</p>
    ${cards}
    <form method="POST" action="/api/auth/local-sim/complete" class="custom">
      <input type="hidden" name="state" value="${escapeHtml(state)}" />
      <label for="custom-email">Or sign in with another test Gmail</label>
      <div class="custom-row">
        <input id="custom-email" type="email" name="email" placeholder="you@gmail.com" required maxlength="64" />
        <button type="submit">Continue</button>
      </div>
    </form>
    <a class="cancel" href="${escapeHtml(returnTo)}">Cancel and go back</a>
  </main>
</body>
</html>`;
}

export async function auth(request, env, { onSignedIn, getAccountPro } = {}) {
  const url = new URL(request.url);
  const action = url.pathname.slice(AUTH_ROOT.length);
  const mode = authMode(env, request.url);

  if (action === 'config' && request.method === 'GET') {
    return authJson(200, { sign_in_ready: mode !== 'disabled', mode });
  }

  if (action === 'me' && request.method === 'GET') {
    const user = await currentAuthUser(request, env);
    if (!user) {
      return authJson(401, { signedIn: false }, [
        buildCookie(HINT_COOKIE, '', url, { httpOnly: false, maxAge: 0 }),
      ]);
    }
    const proSummary = getAccountPro ? await getAccountPro(request, env, user).catch(() => null) : null;
    const isActive = proSummary?.state === 'active';
    return authJson(200, {
      signedIn: true,
      user: { email: user.email, name: user.name, picture: user.picture },
      plan: isActive ? 'pro' : 'free',
      subscription: false,
      ...(isActive ? {
        pro: {
          active: true,
          passDays: proSummary.passDays ?? 30,
          remainingDays: proSummary.remainingDays ?? 1,
          expiresAt: proSummary.expiresAt,
        },
      } : { pro: { active: false } }),
    });
  }

  if (action === 'logout' && request.method === 'POST') {
    const cookies = parseCookies(request);
    const token = cookies.get(sessionCookieName(url));
    if (token && KEY_FORMAT.test(token) && env?.DB) {
      try {
        await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?')
          .bind(sha256Hex('wmrn-auth:' + token)).run();
      } catch { /* ignore */ }
    }
    const clearCookies = [
      buildCookie(sessionCookieName(url), '', url, { httpOnly: true, maxAge: 0 }),
      buildCookie(HINT_COOKIE, '', url, { httpOnly: false, maxAge: 0 }),
    ];
    const isFetch = request.headers.get('x-requested-with') === 'fetch' ||
      (request.headers.get('accept') || '').includes('application/json');
    if (isFetch) return authJson(200, { ok: true }, clearCookies);
    return redirectWithCookies('/', 303, clearCookies);
  }

  if (action === 'google/start' && request.method === 'GET') {
    if (mode === 'disabled') return authJson(503, { error: 'sign_in_unavailable' });
    const returnTo = sanitizeReturnTo(
      url.searchParams.get('returnTo'),
      url.searchParams.get('plan'),
      url.searchParams.get('offer'),
    );
    const state = randomToken();
    const stateHash = sha256Hex('wmrn-oauth-state:' + state);
    const codeVerifier = randomToken() + randomToken().slice(0, 16);
    const nonce = randomToken();
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM auth_oauth_states WHERE expires_at <= ?').bind(now),
      env.DB.prepare(`INSERT INTO auth_oauth_states (state_hash, code_verifier, nonce, return_to, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(stateHash, codeVerifier, nonce, returnTo, now, now + STATE_TTL_MS),
    ]);
    const stateCookie = buildCookie(STATE_COOKIE, state, url, { httpOnly: true, maxAge: Math.floor(STATE_TTL_MS / 1000) });

    if (mode === 'local_sim') {
      const simEmail = cleanEmail(url.searchParams.get('sim_email'), 64);
      if (simEmail) {
        const simName = (url.searchParams.get('sim_name') || simEmail.split('@')[0]).slice(0, 80);
        const simSub = 'sim_' + sha256Hex('sim-user:' + simEmail).slice(0, 24);
        await env.DB.prepare('DELETE FROM auth_oauth_states WHERE state_hash = ?').bind(stateHash).run();
        const { user, cookies } = await createUserSession(env, url, { id: simSub, email: simEmail, name: simName, picture: null });
        if (onSignedIn) await onSignedIn(request, env, user).catch(() => undefined);
        return redirectWithCookies(returnTo, 303, cookies);
      }
      return htmlResponse(renderLocalSimPage(state, returnTo), 200, [stateCookie]);
    }

    const googleAuth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    googleAuth.searchParams.set('client_id', env.GOOGLE_CLIENT_ID.trim());
    googleAuth.searchParams.set('redirect_uri', `${url.origin}/api/auth/google/callback`);
    googleAuth.searchParams.set('response_type', 'code');
    googleAuth.searchParams.set('scope', 'openid email profile');
    googleAuth.searchParams.set('state', state);
    googleAuth.searchParams.set('nonce', nonce);
    googleAuth.searchParams.set('code_challenge', sha256Base64Url(codeVerifier));
    googleAuth.searchParams.set('code_challenge_method', 'S256');
    googleAuth.searchParams.set('prompt', 'select_account');
    return redirectWithCookies(googleAuth.href, 302, [stateCookie]);
  }

  if (action === 'local-sim/complete' && request.method === 'POST') {
    if (mode !== 'local_sim') return authJson(404, { error: 'unavailable' });
    const form = await request.formData().catch(() => null);
    const state = String(form?.get('state') || '');
    const email = cleanEmail(String(form?.get('email') || ''), 64);
    const name = String(form?.get('name') || '').trim().slice(0, 80) || (email ? email.split('@')[0] : '');
    const cookies = parseCookies(request);
    const cookieState = cookies.get(STATE_COOKIE) || '';
    if (!email || !KEY_FORMAT.test(state) || cookieState.length !== state.length ||
        !timingSafeEqual(Buffer.from(cookieState), Buffer.from(state))) {
      return redirectWithCookies('/pricing/?auth_error=invalid_state', 303);
    }
    const stateHash = sha256Hex('wmrn-oauth-state:' + state);
    const row = await env.DB.prepare('DELETE FROM auth_oauth_states WHERE state_hash = ? AND expires_at > ? RETURNING return_to')
      .bind(stateHash, Date.now()).first();
    if (!row) return redirectWithCookies('/pricing/?auth_error=expired_state', 303);
    const simSub = 'sim_' + sha256Hex('sim-user:' + email).slice(0, 24);
    const { user, cookies: outCookies } = await createUserSession(env, url, { id: simSub, email, name, picture: null });
    if (onSignedIn) await onSignedIn(request, env, user).catch(() => undefined);
    return redirectWithCookies(row.return_to || '/', 303, outCookies);
  }

  if (action === 'google/callback' && request.method === 'GET') {
    if (mode !== 'google') return authJson(404, { error: 'unavailable' });
    const state = url.searchParams.get('state') || '';
    const code = url.searchParams.get('code') || '';
    const oauthError = url.searchParams.get('error');
    const cookies = parseCookies(request);
    const cookieState = cookies.get(STATE_COOKIE) || '';
    const clearState = buildCookie(STATE_COOKIE, '', url, { httpOnly: true, maxAge: 0 });
    if (oauthError || !code || !KEY_FORMAT.test(state) || cookieState.length !== state.length ||
        !timingSafeEqual(Buffer.from(cookieState), Buffer.from(state))) {
      return redirectWithCookies('/pricing/?auth_error=cancelled', 303, [clearState]);
    }
    const stateHash = sha256Hex('wmrn-oauth-state:' + state);
    const row = await env.DB.prepare('DELETE FROM auth_oauth_states WHERE state_hash = ? AND expires_at > ? RETURNING code_verifier, nonce, return_to')
      .bind(stateHash, Date.now()).first();
    if (!row) return redirectWithCookies('/pricing/?auth_error=expired', 303, [clearState]);
    try {
      const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID.trim(),
          client_secret: env.GOOGLE_CLIENT_SECRET.trim(),
          redirect_uri: `${url.origin}/api/auth/google/callback`,
          grant_type: 'authorization_code',
          code_verifier: row.code_verifier,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!tokenResp.ok) throw new Error('token_exchange_failed');
      const tokenData = await tokenResp.json();
      if (typeof tokenData.access_token !== 'string' || !tokenData.access_token) throw new Error('missing_access_token');
      if (typeof tokenData.id_token === 'string') {
        const parts = tokenData.id_token.split('.');
        if (parts.length === 3) {
          const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
          if (payload.nonce && payload.nonce !== row.nonce) throw new Error('nonce_mismatch');
          if (payload.aud && payload.aud !== env.GOOGLE_CLIENT_ID.trim()) throw new Error('aud_mismatch');
        }
      }
      const userResp = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!userResp.ok) throw new Error('userinfo_failed');
      const info = await userResp.json();
      if (!info.email_verified || !info.sub || !info.email) throw new Error('unverified_email');
      const { user, cookies: outCookies } = await createUserSession(env, url, {
        id: 'google_' + String(info.sub),
        email: info.email,
        name: info.name || info.given_name || null,
        picture: info.picture || null,
      });
      if (onSignedIn) await onSignedIn(request, env, user).catch(() => undefined);
      return redirectWithCookies(row.return_to || '/', 303, outCookies);
    } catch {
      return redirectWithCookies('/pricing/?auth_error=failed', 303, [clearState]);
    }
  }

  return authJson(404, { error: 'unavailable' });
}
