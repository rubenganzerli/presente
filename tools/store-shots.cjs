// Usage: python3 -m http.server 8890 (repo root), then node tools/store-shots.cjs <raw dir>; frame with tools/store-frame.py.
// Presente store screenshots from the local copy (python -m http.server 8890 in the repo root).
const { chromium } = require('playwright');
const out = process.argv[2];
const H = 3600e3, M = 60e3;
const day = new Date(); day.setHours(9, 0, 0, 0);
const t0 = day.getTime();
const tasks = [
  { id: 'task_a', title: 'Scrivere il report', startedAt: t0, endedAt: t0 + 47 * M, blockDurationMs: 15 * M,
    blocks: [{ startedAt: t0, endedAt: t0 + 15 * M, note: 'Scaletta e dati: tre sezioni, numeri verificati.' },
      { startedAt: t0 + 16 * M, endedAt: t0 + 31 * M, note: 'Prima bozza delle conclusioni.' },
      { startedAt: t0 + 32 * M, endedAt: t0 + 47 * M, note: 'Riletto, tagliato, inviato.' }],
    finalNote: 'Acqua, due minuti di stretching. Testa leggera.', updatedAt: t0 + 47 * M },
  { id: 'task_b', title: 'Studiare capitolo 4', startedAt: t0 + 1.5 * H, endedAt: t0 + 1.5 * H + 50 * M, blockDurationMs: 25 * M,
    blocks: [{ startedAt: t0 + 1.5 * H, endedAt: t0 + 1.5 * H + 25 * M, note: 'Letto e sottolineato fino a pagina 80.' },
      { startedAt: t0 + 1.5 * H + 25 * M, endedAt: t0 + 1.5 * H + 50 * M, note: 'Schema a memoria, poi controllato.' }],
    finalNote: 'Pausa vera, fuori.', updatedAt: t0 + 2.4 * H },
  { id: 'task_c', title: 'Allenamento', startedAt: t0 + 3 * H, endedAt: t0 + 3 * H + 30 * M, blockDurationMs: 30 * M,
    blocks: [{ startedAt: t0 + 3 * H, endedAt: t0 + 3 * H + 30 * M, note: 'Mobilità e corsa leggera.' }],
    finalNote: '', updatedAt: t0 + 3.6 * H },
];

const sizes = {
  iphone: { viewport: { width: 440, height: 956 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
  ipad: { viewport: { width: 1032, height: 1376 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  play: { viewport: { width: 360, height: 720 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
};

(async () => {
  const browser = await chromium.launch();
  for (const [name, opts] of Object.entries(sizes)) {
    const shots = [
      { key: 1, store: { tasks, activeTask: null }, act: async () => {} },
      { key: 2, store: { tasks, activeTask: null }, act: async (p) => {
        await p.click('#btn-start-task'); await p.fill('#input-task-title', 'Preparare la presentazione');
        await p.locator('#input-task-title').evaluate((e) => e.blur()); } },
      { key: 3, store: { tasks, activeTask: 'run' }, act: async () => {} },
      { key: 4, store: { tasks, activeTask: 'check' }, act: async (p) => {
        await p.fill('#checkin-note', 'Struttura delle slide fatta, mancano i grafici.');
        await p.locator('#checkin-note').evaluate((e) => e.blur()); } },
      { key: 5, store: { tasks, activeTask: null }, act: async (p) => { await p.click('#btn-archive'); } },
    ];
    for (const s of shots) {
      const ctx = await browser.newContext({ ...opts, locale: 'it-IT' });
      await ctx.route('**/__api/archive', (r) => r.fulfill({ json: { tasks } }));
      await ctx.route('**/sw.js', (r) => r.fulfill({ status: 404, body: '' }));
      await ctx.addInitScript(({ st, now }) => {
        let active = null;
        if (st.activeTask === 'run' || st.activeTask === 'check') {
          const start = Date.now() - (st.activeTask === 'run' ? 5 * 60e3 + 18e3 : 15 * 60e3 + 1e3);
          active = { id: 'task_x', title: 'Preparare la presentazione', startedAt: start - 16 * 60e3,
            blocks: [{ startedAt: start - 16 * 60e3, endedAt: start - 60e3, note: 'Scaletta.' }],
            blockDurationMs: 15 * 60e3, currentBlockStart: start, currentBlockEnd: start + 15 * 60e3 };
        }
        localStorage.setItem('presenteData_v1', JSON.stringify({ tasks: st.tasks, activeTask: active }));
        localStorage.setItem('presenteInstallSnooze', String(Date.now() + 9e9));
        window.AudioContext = undefined; window.webkitAudioContext = undefined;
      }, { st: s.store, now: Date.now() });
      const p = await ctx.newPage();
      await p.goto('http://localhost:8890/');
      await p.evaluate(() => document.fonts.ready);
      await s.act(p);
      await p.waitForTimeout(700);
      if (s.store.activeTask === 'run') await p.evaluate(() => clearInterval(window.timerInterval));
      await p.screenshot({ path: `${out}/${name}-${s.key}.png` });
      await ctx.close();
    }
  }
  await browser.close();
})();
