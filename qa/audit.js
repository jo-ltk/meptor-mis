// Usage: node audit.js <label>   -> screenshots/<label>/..., reports/<label>.json
const { chromium } = require('@playwright/test');
const { default: AxeBuilder } = require('@axe-core/playwright');
const fs = require('fs');
const C = require('./lib/creds'); const P = require('./lib/pages');
const label = process.argv[2] || 'before';
const only = process.argv[3] ? new RegExp(process.argv[3]) : null;
const ALL_VP = { d1920: { width: 1920, height: 1080 }, desktop: { width: 1440, height: 900 }, tablet: { width: 768, height: 1024 }, mobile: { width: 390, height: 844 } };
const VIEWPORTS = Object.fromEntries(Object.entries(ALL_VP).filter(([k]) => (process.env.VP || 'desktop,mobile').split(',').includes(k)));
fs.mkdirSync(`screenshots/${label}`, { recursive: true }); fs.mkdirSync('reports', { recursive: true });

async function frappeLogin(ctx) {
  const pg = await ctx.newPage(); await pg.goto(P.F + '/login');
  const st = await pg.evaluate(async (c) => (await fetch('/api/method/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) })).status, { usr: C.frappe.user, pwd: C.frappe.password });
  await pg.close(); if (st !== 200) throw new Error('Frappe login failed ' + st);
}
async function mbLogin(ctx) {
  const r = await ctx.request.post(P.MB + '/api/session', { data: { username: C.metabase.user, password: C.metabase.password } });
  if (!r.ok()) throw new Error('Metabase login failed ' + r.status());
}
async function visit(page, name, url, vp, out) {
  const rec = { name, vp, url, console: [], pageErrors: [], failed: [], axe: [], overflowX: false, ms: 0 };
  const onC = m => { if (['error', 'warning'].includes(m.type())) rec.console.push(`${m.type()}: ${m.text().slice(0, 300)}`); };
  const onE = e => rec.pageErrors.push(String(e).slice(0, 300));
  const onR = r => { if (r.status() >= 400) rec.failed.push(`${r.status()} ${r.request().method()} ${r.url().slice(0, 200)}`); };
  const onF = r => rec.failed.push(`FAILED ${r.failure()?.errorText} ${r.url().slice(0, 200)}`);
  page.on('console', onC); page.on('pageerror', onE); page.on('response', onR); page.on('requestfailed', onF);
  const t = Date.now();
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 });
  } catch (e) { rec.pageErrors.push('NAV ' + e.message.slice(0, 200)); }
  await page.waitForTimeout(1500);
  rec.ms = Date.now() - t;
  rec.overflowX = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2).catch(() => null);
  rec.style = await page.evaluate(() => {
    const cs = (sel, prop) => { const e = document.querySelector(sel); return e ? getComputedStyle(e)[prop] : null; };
    // greenish = hue 75-175 with real saturation, on visible, sizeable elements we did not expect to colour
    const green = [];
    for (const e of document.querySelectorAll('body *')) {
      const r = e.getBoundingClientRect(); if (r.width < 24 || r.height < 12 || r.bottom < 0 || r.top > innerHeight) continue;
      const m = getComputedStyle(e).backgroundColor.match(/\d+(\.\d+)?/g); if (!m || (m[3] !== undefined && +m[3] === 0)) continue;
      const [R, G, B] = m.slice(0, 3).map(Number), mx = Math.max(R, G, B), mn = Math.min(R, G, B); if (mx - mn < 25) continue;
      let h = mx === R ? 60 * (((G - B) / (mx - mn)) % 6) : mx === G ? 60 * ((B - R) / (mx - mn) + 2) : 60 * ((R - G) / (mx - mn) + 4); if (h < 0) h += 360;
      if (h >= 75 && h <= 175) green.push((e.className && e.className.baseVal === undefined ? String(e.className).slice(0, 40) : e.tagName) + ' rgb(' + [R, G, B] + ')');
    }
    // header overlap: anything (not inside the header) drawn over the sticky page head
    const head = document.querySelector('.page-head, header.sticky-top'); let overlap = 0;
    if (head) { const hr = head.getBoundingClientRect(); for (let x = 40; x < innerWidth; x += 120) { const el = document.elementFromPoint(x, hr.top + hr.height / 2); if (el && !head.contains(el) && !el.closest('.body-sidebar, .navbar, .modal, .dropdown-menu, .sidebar-header, aside, .shell-header')) overlap++; } }
    return { body: cs('body', 'backgroundColor'), pageHead: cs('.page-head', 'backgroundColor'), btnPrimary: cs('.btn-primary', 'backgroundColor'),
      font: (cs('body', 'fontFamily') || '').split(',')[0], green: green.slice(0, 6), greenCount: green.length, headOverlap: overlap };
  }).catch((e) => ({ err: e.message }));
  try {
    const a = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    rec.axe = a.violations.filter(v => ['serious', 'critical'].includes(v.impact))
      .map(v => ({ id: v.id, impact: v.impact, n: v.nodes.length, sample: v.nodes.slice(0, 3).map(n => n.target.join(' ')) }));
  } catch (e) { rec.axe = [{ id: 'axe-error', impact: 'n/a', n: 0, sample: [e.message.slice(0, 120)] }]; }
  await page.screenshot({ path: `screenshots/${label}/${name}-${vp}.png`, fullPage: false });
  page.off('console', onC); page.off('pageerror', onE); page.off('response', onR); page.off('requestfailed', onF);
  out.push(rec);
  console.log(`${vp.padEnd(7)} ${name.padEnd(20)} ${rec.ms}ms console=${rec.console.length} errs=${rec.pageErrors.length} failed=${rec.failed.length} axe=${rec.axe.map(a => a.id + ':' + a.n).join(',')} overflowX=${rec.overflowX} body=${rec.style.body} head=${rec.style.pageHead} btn=${rec.style.btnPrimary} font=${rec.style.font} green=${rec.style.greenCount} headOverlap=${rec.style.headOverlap}`);
}
(async () => {
  const browser = await chromium.launch();
  const out = [];
  // Metabase dashboards list
  const mbCtx0 = await browser.newContext(); await mbLogin(mbCtx0);
  const dashes = (await (await mbCtx0.request.get(P.MB + '/api/dashboard/')).json()).filter(d => !d.archived);
  await mbCtx0.close();
  for (const [vp, size] of Object.entries(VIEWPORTS)) {
    const ctx = await browser.newContext({ viewport: size, isMobile: vp === 'mobile', hasTouch: vp !== 'd1920' && vp !== 'desktop' });
    await frappeLogin(ctx); await mbLogin(ctx);
    const page = await ctx.newPage();
    for (const [n, u] of P.frappe) if (!only || only.test(n)) await visit(page, n, P.F + u, vp, out);
    for (const d of dashes) { const n = 'mb-' + d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'); if (!only || only.test(n)) await visit(page, n, `${P.MB}/dashboard/${d.id}`, vp, out); }
    await ctx.close();
  }
  fs.writeFileSync(`reports/${label}.json`, JSON.stringify(out, null, 1));
  await browser.close();
})();
