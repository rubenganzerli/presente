// Presente gate: email + password accounts (signup/login) in KV, session cookie.
// Route: presente.rubenganzerli.com/*  ->  authed requests fall through to the origin (GitHub Pages).
const SESSION_TTL = 60 * 60 * 24 * 30;
const COOKIE = 'presente_session';
const PBKDF2_ITER = 100000; // Workers' WebCrypto ceiling
const MAX_ATTEMPTS = 10;     // per IP per minute
// Fetched without cookies by the browser (manifest) or needed by the installer: never gated.
const PUBLIC = new Set(['/manifest.json', '/icon.svg', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png',
  '/favicon.ico', '/favicon-32.png', '/install.js', '/sw.js', '/icon-monochrome-512.png', '/badge-96.png', '/og-image.png',
  '/robots.txt', '/llms.txt', '/screenshot-dashboard.png', '/screenshot-timer.png']);
const MAX_ARCHIVE_BYTES = 4 * 1024 * 1024;
const MAX_TASKS = 20000;
const BACKUP_TTL = 60 * 60 * 24 * 90;
const CLEAR_COOKIE = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/__auth/signup' && request.method === 'POST') return signup(request, env, ctx);
    if (url.pathname === '/__auth/login' && request.method === 'POST') return login(request, env);
    if (url.pathname === '/__auth/logout') return logout(request, env);
    if (url.pathname === '/__auth/delete' && request.method === 'POST') return deleteAccount(request, env);
    if (PUBLIC.has(url.pathname) && request.method === 'GET') return origin(request, env);

    const email = await sessionEmail(request, env);
    if (url.pathname === '/__api/archive') {
      if (!email) return json({ error: 'auth' }, 401);
      return archive(request, env, email);
    }
    if (email) return origin(request, env);

    const wantsHtml = (request.headers.get('Accept') || '').includes('text/html');
    if (request.method === 'GET' && wantsHtml) return gatePage();
    return new Response('Authentication required', { status: 401 });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(backupAll(env));
  },
};

// ORIGIN is unset in production (the route falls through to GitHub Pages); set it for local dev.
function origin(request, env) {
  if (!env.ORIGIN) return fetch(request);
  const u = new URL(request.url);
  return fetch(new Request(env.ORIGIN + u.pathname + u.search, request));
}

// The archive is a set of finished tasks keyed by id. Truth = one KV key per task
// (t:<email>:<id>), so two devices writing at once never touch the same key. a:<email> is
// only a read cache of the whole set; losing a race on it costs nothing, the next read heals it.
const tprefix = (email) => 't:' + encodeURIComponent(email) + ':';

async function archive(request, env, email) {
  if (request.method === 'GET') return json({ tasks: (await readArchive(env, email)).tasks });
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_ARCHIVE_BYTES) return json({ error: 'too large' }, 413);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'json' }, 400); }
  if (!body || !Array.isArray(body.tasks)) return json({ error: 'tasks must be an array' }, 400);
  if (!body.tasks.every(validTask)) return json({ error: 'invalid task' }, 400);
  const { tasks: current, stamps, cached } = await readArchive(env, email);
  const merged = mergeTasks(current, body.tasks);
  if (merged.length > MAX_TASKS) return json({ error: 'too many tasks' }, 413);
  // Every task whose own key is missing or older gets written: new tasks, and old cache-only ones.
  const owed = merged.filter((t) => !(stamps.get(t.id) >= stamp(t)));
  await Promise.all(owed.map((t) => putTask(env, email, t)));
  if (owed.length || cached.length !== merged.length) {
    await env.USERS.put('a:' + email, JSON.stringify(merged));
  }
  return json({ tasks: merged });
}

function putTask(env, email, t) {
  return env.USERS.put(tprefix(email) + encodeURIComponent(t.id), JSON.stringify(t), { metadata: { u: stamp(t) } });
}

// Cache plus every per-task key the cache is missing or holds an older copy of.
async function readArchive(env, email) {
  const cached = (await env.USERS.get('a:' + email, 'json')) || [];
  const stamps = new Map();
  let cursor;
  do {
    const page = await env.USERS.list({ prefix: tprefix(email), cursor });
    for (const k of page.keys) stamps.set(decodeURIComponent(k.name.slice(tprefix(email).length)), (k.metadata && k.metadata.u) || 0);
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  const have = new Map(cached.map((t) => [t.id, stamp(t)]));
  const missing = [...stamps].filter(([id, u]) => !(have.get(id) >= u)).map(([id]) => id);
  const fetched = (await Promise.all(missing.map((id) => env.USERS.get(tprefix(email) + encodeURIComponent(id), 'json')))).filter(Boolean);
  return { tasks: mergeTasks(cached, fetched), stamps, cached };
}

// Nightly: a dated snapshot of every archive into a separate namespace, kept 90 days.
async function backupAll(env) {
  const day = new Date().toISOString().slice(0, 10);
  const emails = new Set();
  let cursor;
  do {
    const page = await env.USERS.list({ prefix: 't:', cursor });
    for (const k of page.keys) emails.add(decodeURIComponent(k.name.split(':')[1]));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  for (const email of emails) {
    const { tasks } = await readArchive(env, email);
    await env.BACKUPS.put('b:' + day + ':' + email, JSON.stringify({ at: new Date().toISOString(), tasks }),
      { expirationTtl: BACKUP_TTL, metadata: { n: tasks.length } });
  }
  await env.BACKUPS.put('last-run', JSON.stringify({ at: new Date().toISOString(), users: emails.size }));
}

function validTask(t) {
  return t && typeof t === 'object' && typeof t.id === 'string' && t.id.length > 0 && t.id.length <= 80 &&
    Number.isFinite(t.startedAt) && Number.isFinite(t.endedAt) && Array.isArray(t.blocks);
}

const stamp = (t) => t.updatedAt || t.endedAt || 0;

function mergeTasks(a, b) {
  const byId = new Map();
  for (const t of [...a, ...b]) {
    const cur = byId.get(t.id);
    if (!cur || stamp(t) > stamp(cur)) byId.set(t.id, t);
  }
  return [...byId.values()].sort((x, y) => y.endedAt - x.endedAt);
}

async function signup(request, env, ctx) {
  const limited = await rateLimit(request, env);
  if (limited) return limited;
  const body = await readCreds(request);
  if (!body) return json({ error: 'Inserisci un indirizzo email valido e una password di almeno 8 caratteri.' }, 400);
  const key = 'u:' + body.email;
  if (await env.USERS.get(key)) return json({ error: 'Esiste già un account con questa email. Accedi.' }, 409);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(body.password, salt);
  await env.USERS.put(key, JSON.stringify({ salt: b64(salt), hash: b64(hash), created: new Date().toISOString() }));
  // Signing up also joins the (non-marketing) newsletter; a failure here never blocks the account.
  // Local tests set NO_NEWSLETTER so a throwaway address never reaches the real list.
  if (!env.NO_NEWSLETTER) ctx.waitUntil(subscribeNewsletter(body.email).catch(() => {}));
  return startSession(env, body.email);
}

async function subscribeNewsletter(email) {
  await fetch('https://rubenganzerli.com/api/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, lang: 'it' }),
  });
}

async function login(request, env) {
  const limited = await rateLimit(request, env);
  if (limited) return limited;
  const body = await readCreds(request, true);
  const bad = json({ error: 'Email o password non corretti.' }, 401);
  if (!body) return bad;
  const rec = await env.USERS.get('u:' + body.email, 'json');
  if (!rec) return bad;
  const hash = await derive(body.password, unb64(rec.salt));
  return equal(hash, unb64(rec.hash)) ? startSession(env, body.email) : bad;
}

async function logout(request, env) {
  const token = cookie(request, COOKIE);
  if (token) await env.USERS.delete('s:' + token);
  return new Response(null, {
    status: 302,
    headers: { Location: '/', 'Set-Cookie': CLEAR_COOKIE },
  });
}

// Account deletion (store requirement: in-app). Needs the session cookie AND the password.
// Deletes the account record, its archive (per-task keys, cache, nightly backups) and every
// session of the account. {"newsletter": false} also removes the address from the newsletter.
async function deleteAccount(request, env) {
  const limited = await rateLimit(request, env);
  if (limited) return limited;
  const email = await sessionEmail(request, env);
  if (!email) return json({ error: 'Sessione scaduta. Accedi di nuovo.' }, 401);
  let b;
  try { b = await request.json(); } catch { return json({ error: 'Richiesta non valida.' }, 400); }
  const password = String((b && b.password) || '');
  const rec = await env.USERS.get('u:' + email, 'json');
  if (!rec || !password || password.length > 200) return json({ error: 'Password non corretta.' }, 401);
  const hash = await derive(password, unb64(rec.salt));
  if (!equal(hash, unb64(rec.hash))) return json({ error: 'Password non corretta.' }, 401);

  // KV listings lag writes by up to a minute: the archive cache names every task too, so a task
  // written just now is deleted by id even when the listing does not show it yet.
  const { tasks } = await readArchive(env, email);
  await env.USERS.delete('u:' + email); // first: from here on nobody can log in to it, and no session counts
  await Promise.all(tasks.map((t) => env.USERS.delete(tprefix(email) + encodeURIComponent(t.id))));
  await deletePrefix(env.USERS, tprefix(email));
  await env.USERS.delete('a:' + email);
  await env.USERS.delete('s:' + cookie(request, COOKIE));
  await deletePrefix(env.BACKUPS, 'b:', (name) => name.endsWith(':' + email));
  await deleteSessions(env, email);
  if (b.newsletter === false && env.SUBSCRIBERS) await env.SUBSCRIBERS.delete(email);
  return json({ ok: true }, 200, { 'Set-Cookie': CLEAR_COOKIE });
}

async function deletePrefix(kv, prefix, keep = () => true) {
  let cursor;
  do {
    const page = await kv.list({ prefix, cursor });
    await Promise.all(page.keys.filter((k) => keep(k.name)).map((k) => kv.delete(k.name)));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
}

// Sessions are s:<token> -> email. New ones carry the email in metadata; older ones are read.
async function deleteSessions(env, email) {
  let cursor;
  do {
    const page = await env.USERS.list({ prefix: 's:', cursor });
    await Promise.all(page.keys.map(async (k) => {
      const owner = k.metadata && k.metadata.e ? k.metadata.e : await env.USERS.get(k.name);
      if (owner === email) await env.USERS.delete(k.name);
    }));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
}

async function startSession(env, email) {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  await env.USERS.put('s:' + token, email, { expirationTtl: SESSION_TTL, metadata: { e: email } });
  return json({ ok: true }, 200, {
    'Set-Cookie': `${COOKIE}=${token}; Path=/; Max-Age=${SESSION_TTL}; HttpOnly; Secure; SameSite=Lax`,
  });
}

async function sessionEmail(request, env) {
  const token = cookie(request, COOKIE);
  if (!token) return null;
  const email = await env.USERS.get('s:' + token);
  // A session whose account is gone (deleted on another device) opens nothing.
  return email && (await env.USERS.get('u:' + email)) ? email : null;
}

async function readCreds(request, loose = false) {
  let b;
  try { b = await request.json(); } catch { return null; }
  const email = String(b.email || '').trim().toLowerCase();
  const password = String(b.password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return null;
  if (!loose && password.length < 8) return null;
  if (password.length > 200) return null;
  return { email, password };
}

async function rateLimit(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const key = 'r:' + ip;
  const n = parseInt((await env.USERS.get(key)) || '0', 10);
  if (n >= MAX_ATTEMPTS) return json({ error: 'Troppi tentativi. Riprova tra un minuto.' }, 429);
  await env.USERS.put(key, String(n + 1), { expirationTtl: 60 });
  return null;
}

async function derive(password, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITER }, k, 256));
}

function equal(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

function cookie(request, name) {
  const m = (request.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : null;
}

const b64 = (u) => btoa(String.fromCharCode(...u));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (u) => b64(u).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function json(obj, status = 200, headers = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

function gatePage() {
  return new Response(PAGE, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Presente-Gate': '1' },
  });
}

const PAGE = `<!doctype html>
<html lang="it"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#050507">
<title>Presente · Un blocco alla volta</title>
<meta name="description" content="Presente è il timer per i tuoi task: dai un nome al task, scegli la durata, lavora un blocco alla volta con check-in e archivio. Di Ruben Ganzerli.">
<link rel="canonical" href="https://presente.rubenganzerli.com/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Presente">
<meta property="og:title" content="Presente · Un blocco alla volta">
<meta property="og:description" content="Il timer per i tuoi task, con check-in e archivio. Installalo sul telefono.">
<meta property="og:url" content="https://presente.rubenganzerli.com/">
<meta property="og:image" content="https://presente.rubenganzerli.com/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Presente: anello oro, un blocco alla volta">
<meta property="og:locale" content="it_IT">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Presente · Un blocco alla volta">
<meta name="twitter:description" content="Il timer per i tuoi task, con check-in e archivio.">
<meta name="twitter:image" content="https://presente.rubenganzerli.com/og-image.png">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebApplication","name":"Presente","url":"https://presente.rubenganzerli.com/","applicationCategory":"ProductivityApplication","operatingSystem":"Web, Android, iOS, Windows, macOS","inLanguage":"it","description":"Timer per i task: scegli la durata, lavora un blocco alla volta, check-in e archivio.","image":"https://presente.rubenganzerli.com/icon-512.png","offers":{"@type":"Offer","price":"0","priceCurrency":"EUR"},"author":{"@type":"Person","name":"Ruben Ganzerli","url":"https://rubenganzerli.com/"}}</script>
<link rel="manifest" href="/manifest.json">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Presente">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;1,300&family=Inter:wght@300;400;500&display=swap" rel="stylesheet">
<style>
:root{--bg:#050507;--fg:#e8e4dc;--dim:#8a8578;--gold:#ffb800;--line:#232226;
--inset-top:var(--safe-area-inset-top,env(safe-area-inset-top,0px));--inset-bottom:var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px));
--inset-left:var(--safe-area-inset-left,env(safe-area-inset-left,0px));--inset-right:var(--safe-area-inset-right,env(safe-area-inset-right,0px))}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font-family:Inter,system-ui,sans-serif;font-weight:300;
padding:max(20px,calc(8px + var(--inset-top))) var(--inset-right) max(20px,calc(8px + var(--inset-bottom))) var(--inset-left)}
body::before{content:'';position:fixed;top:0;left:0;right:0;height:var(--inset-top);background:var(--bg);z-index:10}
main{width:100%;max-width:360px;padding:0 16px}
h1{font-family:'Cormorant Garamond',serif;font-style:italic;font-weight:300;font-size:2.6rem;margin:0 0 .25rem;text-align:center;letter-spacing:.02em}
p.sub{text-align:center;color:var(--dim);margin:0 0 2rem;font-size:.9rem}
p.legal{text-wrap:pretty;margin:1.2rem 0 0;color:var(--dim);font-size:.75rem;line-height:1.5;text-align:center}
p.legal a{color:var(--dim)}
label{display:block;font-size:.75rem;color:var(--dim);margin:1rem 0 .35rem;letter-spacing:.06em;text-transform:uppercase}
input{width:100%;padding:.8rem .9rem;background:transparent;border:1px solid var(--line);border-radius:6px;color:var(--fg);font:inherit;font-size:1rem}
input:focus{outline:none;border-color:var(--gold)}
button.go{width:100%;margin-top:1.5rem;padding:.85rem;background:var(--gold);color:#14110b;border:0;border-radius:6px;font:inherit;font-weight:500;font-size:1rem;cursor:pointer}
button.go:disabled{opacity:.6}
button.alt{display:block;margin:1.2rem auto 0;background:none;border:0;color:var(--dim);font:inherit;font-size:.85rem;cursor:pointer;text-decoration:underline}
#err{min-height:1.2rem;margin-top:1rem;color:#d98a7a;font-size:.85rem;text-align:center}
</style></head><body><main>
<h1>presente</h1>
<p class="sub" id="sub">Crea il tuo accesso.</p>
<form id="f" novalidate>
<label for="e">Email</label><input id="e" type="email" autocomplete="email" required>
<label for="p">Password</label><input id="p" type="password" autocomplete="new-password" minlength="8" required>
<button class="go" id="go" type="submit">Iscriviti</button>
<div id="err" role="alert"></div>
<p class="legal" id="legal">Iscrivendoti crei il tuo account.<br>Ti mandiamo un'email per confermare la newsletter di&nbsp;Ruben&nbsp;Ganzerli: solo testi, nessuna promozione.<br>Ti disiscrivi con un clic da ogni mail.<br>Accetti i <a href="https://rubenganzerli.com/terms.html" target="_blank" rel="noopener">Termini</a> e la <a href="https://rubenganzerli.com/privacy.html" target="_blank" rel="noopener">Privacy</a>.</p>
</form>
<button class="alt" id="alt" type="button">Hai già un account? Accedi</button>
<script>
var mode='signup',f=document.getElementById('f'),e=document.getElementById('e'),p=document.getElementById('p'),
go=document.getElementById('go'),err=document.getElementById('err'),alt=document.getElementById('alt'),sub=document.getElementById('sub');
function setMode(m){mode=m;var s=m==='signup';
go.textContent=s?'Iscriviti':'Accedi';
sub.textContent=s?'Crea il tuo accesso.':'Bentornato.';
alt.textContent=s?'Hai già un account? Accedi':'Nuovo qui? Iscriviti';
p.autocomplete=s?'new-password':'current-password';document.getElementById('legal').style.display=s?'':'none';err.textContent='';}
alt.onclick=function(){setMode(mode==='signup'?'login':'signup')};
f.onsubmit=function(ev){ev.preventDefault();err.textContent='';go.disabled=true;
fetch('/__auth/'+mode,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:e.value,password:p.value})})
.then(function(r){return r.json().then(function(b){return{ok:r.ok,b:b}})})
.then(function(x){if(x.ok){location.reload()}else{err.textContent=x.b.error||'Qualcosa si è fermato. Riprova tra poco.';go.disabled=false}})
.catch(function(){err.textContent='Connessione assente. Riprova appena torni online.';go.disabled=false});};
</script></main><script src="/install.js" defer></script></body></html>`;
