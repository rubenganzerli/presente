// End-to-end check of the gate against a running worker (default: wrangler dev on :8788).
// node test.mjs [base]  — signup, archive, delete (wrong password refused), login must fail.
const base = process.argv[2] || 'http://127.0.0.1:8788';
const email = `delete-test-${Date.now()}@example.com`;
const password = 'test-' + Math.random().toString(36).slice(2) + '-pw';
let ok = true;
const check = (name, cond) => { console.log((cond ? 'PASS ' : 'FAIL ') + name); ok = ok && cond; };
const post = (path, body, cookie) => fetch(base + path, {
  method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
  body: JSON.stringify(body),
});

const s = await post('/__auth/signup', { email, password });
const cookie = (s.headers.get('set-cookie') || '').split(';')[0];
check('signup 200 + cookie', s.status === 200 && cookie.startsWith('presente_session='));
const a = await post('/__api/archive', { tasks: [{ id: 't1', startedAt: 1, endedAt: 2, blocks: [] }] }, cookie);
check('archive write', a.status === 200);
check('delete without cookie 401', (await post('/__auth/delete', { password })).status === 401);
check('delete wrong password 401', (await post('/__auth/delete', { password: 'wrong-password' }, cookie)).status === 401);
const d = await post('/__auth/delete', { password, newsletter: false }, cookie);
check('delete 200', d.status === 200);
check('delete clears cookie', /Max-Age=0/.test(d.headers.get('set-cookie') || ''));
check('old session dead', (await fetch(base + '/__api/archive', { headers: { Cookie: cookie } })).status === 401);
check('login fails', (await post('/__auth/login', { email, password })).status === 401);
const s2 = await post('/__auth/signup', { email, password });
const c2 = (s2.headers.get('set-cookie') || '').split(';')[0];
const arch = await (await fetch(base + '/__api/archive', { headers: { Cookie: c2 } })).json();
check('re-signup starts with empty archive', s2.status === 200 && arch.tasks.length === 0);
await post('/__auth/delete', { password, newsletter: false }, c2);
console.log('EMAIL', email);
process.exit(ok ? 0 : 1);
