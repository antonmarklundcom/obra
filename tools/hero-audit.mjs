#!/usr/bin/env node
// Auditoria en navegador real del hero "recorrido" (/ y /recorrido/). No forma parte de verify.
// Levanta su propio php -S en un puerto libre (PHP en la variable de entorno PHP, por defecto C:/php/php.exe) y lo apaga al terminar.
// Capturas en audit-shots/hero/ (ignorado por git): progreso 0 (primer pintado, antes de cargar las otras imagenes), ~0.3, ~0.6 y final.
// Sale con codigo 1 ante cualquier hallazgo. Uso: node tools/hero-audit.mjs [--base=http://host:puerto]  (sin --base arranca su servidor)
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shots = join(root, 'audit-shots', 'hero');
mkdirSync(shots, { recursive: true });
const t0 = Date.now();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const VIEWPORTS = [[320, 568], [360, 640], [375, 667], [390, 844], [768, 1024], [1366, 768], [1920, 1080], [2560, 1440]];
const PAGES = [{ path: '/', slug: 'home', after: '.trust-band', hash: '#servicios' }, { path: '/recorrido/', slug: 'recorrido', after: '.rc-closing', hash: '' }];
const VERBOSE = process.argv.includes('--verbose');
const fail = [];
const summary = [];

// ---------- servidor propio ----------
let server = null, base = (process.argv.find(a => a.startsWith('--base=')) || '').slice(7).replace(/\/$/, '');
if (!base) {
  const port = await new Promise(res => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  server = spawn(process.env.PHP || 'C:/php/php.exe', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, env: { ...process.env, OBRA_LOCAL_CONFIG: '0', OBRA_CRM_MOCK: '' }, stdio: 'ignore' });
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) { try { await fetch(base + '/robots.txt'); break; } catch { await sleep(100); } }
}
const stopServer = () => { if (server) { server.kill(); server = null; } };
process.on('exit', stopServer);

// Un navegador por trabajador: en un mismo navegador las paginas en paralelo se reparten los fotogramas (rAF) y todo se vuelve lento.
const WORKERS = 4;
const browsers = await Promise.all(Array.from({ length: WORKERS }, () => chromium.launch()));
let browser = browsers[0];

// ---------- dentro de la pagina ----------
const probe = () => {
  const q = s => document.querySelector(s);
  const vis = e => { if (!e) return false; const s = getComputedStyle(e); const b = e.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && b.width > 0 && b.height > 0 && +s.opacity > 0.5; };
  const rect = (e, text) => { let b; if (text) { const r = document.createRange(); r.selectNodeContents(e); b = r.getBoundingClientRect(); } else b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
  const items = {};
  const add = (name, e, text) => { if (vis(e)) items[name] = rect(e, text); };
  if (vis(q('[data-rc-copy]'))) {
    add('eyebrow', q('.rc-copy .eyebrow'), true); add('h1', q('.rc-copy h1'), true); add('deck', q('.rc-copy .hero-deck'), true);
    add('buttons', q('.rc-copy .action-row'), false); add('response', q('.rc-copy .hero-response'), true);
    add('notes', q('.rc-copy .hero-notes'), false); add('method', q('.rc-copy .hero-method'), false);
  }
  if (vis(q('[data-rc-hud]'))) {
    document.querySelectorAll('[data-rc-label]').forEach((e, i) => { if (vis(e)) add('label' + i, e, false); });
    add('progress', q('.rc-progress'), false); add('note', q('.rc-note'), true); add('end', q('[data-rc-end]'), false);
  }
  add('sticky', q('[data-sticky-cta]'), false); add('fab', q('.wa-fab'), false); add('header', q('.site-header'), false);
  const label = [...document.querySelectorAll('[data-rc-label]')].find(e => vis(e));
  if (label) { const parts = [...label.children].filter(c => +getComputedStyle(label).opacity > 0.5).map(c => rect(c, true)); if (parts.length) items['label'] = { l: Math.min(...parts.map(x => x.l)), t: Math.min(...parts.map(x => x.t)), r: Math.max(...parts.map(x => x.r)), b: Math.max(...parts.map(x => x.b)) }; delete items['label' + [...document.querySelectorAll('[data-rc-label]')].indexOf(label)]; }
  // lo que se ve en el centro de cada elemento del HUD tiene que ser el propio elemento (nada lo tapa, p. ej. una capa de imagen)
  const hudEls = { end: q('[data-rc-end]') }; // solo el interactivo (el resto tiene pointer-events:none)
  const covered = Object.keys(hudEls).filter(k => items[k] && (() => { const b = hudEls[k].getBoundingClientRect(); const hit = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2); return !(hit && (hit === hudEls[k] || hudEls[k].contains(hit))); })());
  const stage = rect(q('[data-rc-stage]')), plane = rect(q('[data-rc-plane]'));
  const hero = q('[data-rc-hero]');
  const imgs = [...document.querySelectorAll('.rc-plane img')].map(i => { const s = getComputedStyle(i); return { z: +(i.style.zIndex || 0), op: +s.opacity, hidden: s.visibility === 'hidden', done: i.complete && i.naturalWidth > 0 }; }).sort((a, b) => a.z - b.z);
  const labels = [...document.querySelectorAll('[data-rc-label]')].map(e => Math.round(+getComputedStyle(e).opacity * 100) / 100);
  const bar = q('[data-sticky-cta]');
  return {
    items, covered, pinned: hero.classList.contains('is-pinned'), vw: innerWidth, vh: innerHeight, sy: Math.round(scrollY),
    hscroll: document.documentElement.scrollWidth > innerWidth + 1, stage, plane, imgs, labels,
    barTop: bar && getComputedStyle(bar).display !== 'none' ? bar.getBoundingClientRect().top : innerHeight,
    headerB: q('.site-header').getBoundingClientRect().bottom, copyOp: +getComputedStyle(q('[data-rc-copy]')).opacity,
    copyHidden: getComputedStyle(q('[data-rc-copy]')).visibility === 'hidden', stagePos: getComputedStyle(q('[data-rc-stage]')).position,
  };
};
// espera a que opacidades de capas, etiquetas y texto dejen de cambiar (suavizado terminado)
const settle = async (page, timeout = 4000, min = 600) => { const t = Date.now(); await settleIn(page, timeout, min); if (VERBOSE) console.log('settle', Date.now() - t); };
const settleIn = (page, timeout, min) => page.evaluate(async ([timeout, min]) => {
  const snap = () => [...document.querySelectorAll('.rc-plane img,[data-rc-label],[data-rc-hud],[data-rc-copy],[data-rc-end]')].map(e => Math.round(+getComputedStyle(e).opacity * 500) / 500).join();
  let prev = snap(), same = 0; const t = performance.now();
  while ((same < 5 || performance.now() - t < min) && performance.now() - t < timeout) { await new Promise(r => requestAnimationFrame(r)); const s = snap(); same = s === prev ? same + 1 : 0; prev = s; }
}, [timeout, min]);
const layerProbe = () => ({ imgs: [...document.querySelectorAll('.rc-plane img')].map(i => { const s = getComputedStyle(i); return { z: +(i.style.zIndex || 0), op: +s.opacity, hidden: s.visibility === 'hidden' }; }) });
const frames = (page, n = 2) => page.evaluate(async n => { for (let i = 0; i < n; i++) await new Promise(r => requestAnimationFrame(r)); }, n);
const scrollTo = (page, pr) => page.evaluate(p => {
  const t = document.querySelector('[data-rc-track]'), s = document.querySelector('[data-rc-stage]');
  const head = parseFloat(getComputedStyle(s).top) || 0;
  window.scrollTo({ top: t.getBoundingClientRect().top + scrollY - head + p * (t.offsetHeight - s.offsetHeight), behavior: 'instant' });
}, pr);
const overlaps = (a, b) => a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;

function checkBoxes(f, r) {
  if (r.covered.length) f(`covered by something else: ${r.covered.join(', ')}`);
  const names = Object.keys(r.items);
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) if (overlaps(r.items[names[i]], r.items[names[j]])) f(`overlap ${names[i]} / ${names[j]}`);
  for (const n of names) {
    if (['sticky', 'fab', 'header'].includes(n)) continue;
    const b = r.items[n];
    if (b.l < -1 || b.r > r.vw + 1 || b.t < r.headerB - 1 || b.b > r.vh + 1) f(`${n} outside the viewport (${Math.round(b.l)},${Math.round(b.t)},${Math.round(b.r)},${Math.round(b.b)})`);
    if (b.b > r.barTop + 1) f(`${n} behind the sticky bar`);
  }
}
function checkPlane(f, r) {
  const s = r.stage, p = r.plane;
  if (p.l > s.l + 1 || p.t > s.t + 1 || p.r < s.r - 1 || p.b < s.b - 1) f('plane does not cover the stage');
}
// capas: como mucho dos visibles, y siempre una opaca debajo (sin hueco hacia el fondo oscuro)
function checkLayers(f, r, tag) {
  const shown = r.imgs.filter(i => !i.hidden && i.op > 0.001);
  if (shown.length > 2) f(`${tag}: ${shown.length} layers visible (max 2)`);
  if (!shown.some(i => i.op >= 0.999)) f(`${tag}: no opaque layer under the dissolve (dip to the background)`);
}

async function open(vw, vh, extra = {}, br = browser) {
  const ctx = await br.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1, isMobile: vw <= 768, hasTouch: vw <= 768, ...extra });
  const page = await ctx.newPage();
  const errs = [];
  page.on('console', m => { if (m.type() === 'error' || m.text().includes('Content Security Policy')) errs.push('console: ' + m.text()); });
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('requestfailed', r => { if (r.url().startsWith(base) && !/ERR_ABORTED/.test(r.failure()?.errorText || '')) errs.push('requestfailed: ' + r.url()); });
  page.on('response', r => { if (r.url().startsWith(base) && r.status() >= 400) errs.push(`http ${r.status()}: ${r.url()}`); });
  return { ctx, page, errs };
}

const firstViewport = page => page.evaluate(() => {
  const inView = e => { const b = e.getBoundingClientRect(); const bar = document.querySelector('[data-sticky-cta]'); const barTop = bar && getComputedStyle(bar).display !== 'none' ? bar.getBoundingClientRect().top : innerHeight; const hit = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2); return { ok: b.top >= 0 && b.bottom <= Math.min(innerHeight, barTop) + 1 && b.left >= -1 && b.right <= innerWidth + 1, covered: !(hit && (hit === e || e.contains(hit))), t: Math.round(b.top), b: Math.round(b.bottom), barTop: Math.round(barTop) }; };
  return { h1s: document.querySelectorAll('h1').length, h1: inView(document.querySelector('.rc-copy h1')), wa: inView(document.querySelector('.rc-copy a[data-wa="hero"]')) };
});

async function runPinnedPage(pg, vw, vh, br) {
  const where = `${pg.path} ${vw}x${vh}`, tag = `${pg.slug}-${vw}x${vh}`;
  let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, {}, br);
  const held = [];
  const rx = /recorrido-[2-5]-[a-z]+-(960|1920)\.webp/;
  await page.route(rx, route => held.push(route));
  await page.goto(base + pg.path, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('.hero-media img').complete); await frames(page, 3);
  let r = await page.evaluate(probe);
  await page.screenshot({ path: join(shots, `${tag}-p0.png`) });
  const fv = await firstViewport(page);
  if (fv.h1s !== 1) f(`${fv.h1s} h1`);
  if (!fv.h1.ok || fv.h1.covered) f(`H1 not fully visible at first paint ${JSON.stringify(fv.h1)}`);
  if (!fv.wa.ok || fv.wa.covered) f(`WhatsApp button not fully visible at first paint ${JSON.stringify(fv.wa)}`);
  if (r.hscroll) f('horizontal scroll at first paint');
  if (r.imgs.length !== 1 || !r.imgs[0].done) f('poster not loaded at first paint (or other stills already loaded)');
  const mode = r.pinned ? 'pinned' : 'simple';
  if (!r.pinned) {
    // Layout simple (escenario demasiado corto para el texto): sin fijar, cinco etapas con etiqueta.
    if (r.stagePos === 'sticky') f('stage is sticky in the simple layout');
    const list = await page.evaluate(() => [...document.querySelectorAll('.rc-list li')].map(li => li.querySelector('figcaption')?.textContent.trim() || ''));
    if (list.length !== 5 || list.some(t => t.length < 4)) f(`five labelled stills expected, got ${JSON.stringify(list)}`);
  } else {
    checkBoxes(m => f('p0 ' + m), r);
    held.forEach(rt => rt.continue()); await page.unroute(rx);
    await page.waitForFunction(() => document.querySelectorAll('.rc-layer').length === 4 && [...document.querySelectorAll('.rc-layer')].every(i => i.complete && i.naturalWidth > 0), null, { timeout: 15000 }).catch(() => f('the four other stills did not load'));
    const prevented = await page.evaluate(() => { const ev = new WheelEvent('wheel', { deltaY: 100, cancelable: true, bubbles: true }); document.body.dispatchEvent(ev); const tv = new Event('touchmove', { cancelable: true, bubbles: true }); document.body.dispatchEvent(tv); return ev.defaultPrevented || tv.defaultPrevented; });
    if (prevented) f('wheel/touch default prevented');
    // Capturas y comprobaciones a progreso 0.3 / 0.6 / 1
    for (const pr of [0.3, 0.6, 1]) {
      await scrollTo(page, pr); await settle(page);
      r = await page.evaluate(probe);
      await page.screenshot({ path: join(shots, `${tag}-p${Math.round(pr * 100)}.png`) });
      checkBoxes(m => f(`p${pr} ${m}`), r); checkPlane(m => f(`p${pr} ${m}`), r); checkLayers(m => f(`p${pr} ${m}`), r, `p${pr}`);
      if (r.hscroll) f(`p${pr} horizontal scroll`);
      if (pr === 1 && !r.items.end) f('end card not visible at progress 1');
      if (pr === 0.3 && r.items.end) f('end card visible at 0.3');
      if (pr === 0.3 && (!r.items.label || r.items.h1)) f('at 0.3 expected the stage label and no copy');
    }
    // Barrido: 40 pasos hacia delante y 40 hacia atras; invariantes en cada paso y mismo estado en ida y vuelta
    const sig = r => r.imgs.map(i => (i.hidden ? 0 : Math.round(i.op * 50) / 50)).join() + '|' + r.labels.join();
    const fwd = {}, N = 40, checkpoints = new Set([7, 17, 27, 37]);
    for (let i = 0; i <= N; i++) {
      await scrollTo(page, i / N); await frames(page, 2); r = await page.evaluate(layerProbe); checkLayers(m => f(m), r, `sweep fwd ${i}/${N}`);
      if (checkpoints.has(i)) { await settle(page); fwd[i] = sig(await page.evaluate(probe)); }
    }
    for (let i = N; i >= 0; i--) {
      await scrollTo(page, i / N); await frames(page, 2); r = await page.evaluate(layerProbe); checkLayers(m => f(m), r, `sweep back ${i}/${N}`);
      if (checkpoints.has(i)) {
        await settle(page); const back = sig(await page.evaluate(probe));
        const a = fwd[i].split(/[|,]/).map(Number), b = back.split(/[|,]/).map(Number);
        if (a.some((v, k) => Math.abs(v - b[k]) > 0.05)) f(`state differs going forward vs back at ${i}/${N}: ${fwd[i]} vs ${back}`);
      }
    }
    // Recarga a mitad de recorrido: misma posicion y la etapa que corresponde (3 de 5 a 0.55)
    await scrollTo(page, 0.55); await settle(page);
    const before = (await page.evaluate(probe)).sy;
    await page.reload({ waitUntil: 'load' }); await settle(page);
    r = await page.evaluate(probe);
    const top = r.labels.indexOf(Math.max(...r.labels));
    if (!r.pinned || top !== 2 || Math.abs(r.sy - before) > 3) f(`after reload at 0.55 expected stage 3 at scrollY ${before}; got stage ${top + 1} at ${r.sy} (labels ${r.labels})`);
    checkLayers(m => f(m), r, 'after reload');
    // Giro de pantalla a mitad: el plano sigue cubriendo
    await page.setViewportSize({ width: vh, height: vw }); await settle(page);
    r = await page.evaluate(probe); if (r.pinned) checkPlane(m => f('rotated ' + m), r);
    await page.setViewportSize({ width: vw, height: vh }); await settle(page);
    // Ancla (#servicios) en la pagina de inicio, y luego subir
    if (pg.hash) {
      await page.goto('about:blank'); await page.goto(base + pg.path + pg.hash, { waitUntil: 'load' });
      await page.evaluate(async () => { let last = -1, same = 0; while (same < 10) { await new Promise(r => requestAnimationFrame(r)); same = scrollY === last ? same + 1 : 0; last = scrollY; } });
      await settle(page);
      const a = await page.evaluate(() => { const t = document.querySelector('#servicios').getBoundingClientRect(); return { top: t.top, vh: innerHeight }; });
      if (a.top < -5 || a.top > a.vh * 0.5) f(`anchor ${pg.hash} not at the top of the viewport (top ${Math.round(a.top)})`);
      await scrollTo(page, 0.2); await settle(page); r = await page.evaluate(probe);
      const t2 = r.labels.indexOf(Math.max(...r.labels)); if (t2 !== 1) f(`after anchor then scrolling up to 0.2 expected stage 2, got ${t2 + 1}`);
    }
    // Hasta el final de la pagina y vuelta al inicio
    const reach = await page.evaluate(sel => { const t = document.querySelector(sel); window.scrollTo({ top: t.getBoundingClientRect().top + scrollY - 120, behavior: 'instant' }); const b = t.getBoundingClientRect(); const inView = b.top < innerHeight && b.bottom > 0; window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }); return { inView, atBottom: scrollY + innerHeight >= document.documentElement.scrollHeight - 2 }; }, pg.after);
    if (!reach.inView) f(`${pg.after} not reached by scrolling`);
    if (!reach.atBottom) f('cannot scroll to the bottom');
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await settle(page);
    r = await page.evaluate(probe);
    if (r.copyOp < 0.99 || r.copyHidden) f(`copy not restored at the top (opacity ${r.copyOp})`);
    if (r.imgs.some(i => i.z > 0 && !i.hidden && i.op > 0.001) || r.imgs[0].hidden) f('stage 1 not restored at the top');
    await page.screenshot({ path: join(shots, `${tag}-back.png`) });
  }
  errs.forEach(e => f(e));
  await ctx.close();
  summary.push(`${n === 0 ? 'PASS' : 'FAIL'}  ${where}  ${mode}  (${n} findings)`);
}

async function runSimple(pg, vw, vh, mode, br) {
  const where = `${pg.path} ${vw}x${vh} ${mode}`;
  let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, mode === 'reduced' ? { reducedMotion: 'reduce' } : {}, br);
  // "nojs": se bloquean los scripts (con javaScriptEnabled:false Playwright no puede evaluar en la pagina)
  if (mode === 'nojs') await page.route('**/*.js*', route => route.abort());
  await page.goto(base + pg.path, { waitUntil: 'load' });
  await frames(page, 3);
  const fv = await firstViewport(page);
  if (fv.h1s !== 1) f(`${fv.h1s} h1`);
  if (!fv.h1.ok || fv.h1.covered) f(`H1 not within the first viewport ${JSON.stringify(fv.h1)}`);
  if (!fv.wa.ok || fv.wa.covered) f(`WhatsApp button not within the first viewport ${JSON.stringify(fv.wa)}`);
  await page.screenshot({ path: join(shots, `${pg.slug}-${vw}x${vh}-${mode}.png`) });
  await page.evaluate(() => document.querySelector('.rc-list').scrollIntoView({ block: 'center', behavior: 'instant' }));
  await page.waitForFunction(() => [...document.querySelectorAll('.rc-list img')].every(i => i.complete && i.naturalWidth > 0), null, { timeout: 8000 }).catch(() => {});
  const info = await page.evaluate(() => {
    const hero = document.querySelector('[data-rc-hero]'), st = document.querySelector('[data-rc-stage]');
    return { pinned: hero.classList.contains('is-pinned'), pos: getComputedStyle(st).position, hud: getComputedStyle(document.querySelector('[data-rc-hud]')).display, hscroll: document.documentElement.scrollWidth > innerWidth + 1,
      stills: [...document.querySelectorAll('.rc-list li')].map(li => { const i = li.querySelector('img'); return { ok: i.complete && i.naturalWidth > 0, alt: i.alt.length > 5, shown: i.getBoundingClientRect().width > 40, label: (li.querySelector('figcaption')?.textContent || '').trim().length > 3 }; }) };
  });
  if (info.pinned || info.pos === 'sticky') f('hero is pinned');
  if (info.hud !== 'none') f('HUD visible');
  if (info.hscroll) f('horizontal scroll');
  if (info.stills.length !== 5 || info.stills.some(s => !s.ok || !s.alt || !s.shown || !s.label)) f(`five labelled stills not shown: ${JSON.stringify(info.stills)}`);
  await page.screenshot({ path: join(shots, `${pg.slug}-${vw}x${vh}-${mode}-list.png`) });
  errs.filter(e => mode !== 'nojs' || !/ERR_FAILED|hero.js|site.js/.test(e)).forEach(e => f(e));
  await ctx.close();
  summary.push(`${n === 0 ? 'PASS' : 'FAIL'}  ${where}  (${n} findings)`);
}

try {
  const only = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7); // p. ej. --only=/recorrido/:768x1024
  const jobs = [];
  for (const pg of PAGES) for (const [vw, vh] of VIEWPORTS) if ((!only || only === `${pg.path}:${vw}x${vh}`) && only !== 'simple') jobs.push([`${pg.path} ${vw}x${vh}`, br => runPinnedPage(pg, vw, vh, br)]);
  if (!only || only === 'simple') for (const [vw, vh] of [[390, 844], [1366, 768]]) for (const mode of ['reduced', 'nojs']) for (const pg of PAGES) jobs.push([`${pg.path} ${vw}x${vh} ${mode}`, br => runSimple(pg, vw, vh, mode, br)]);
  const guard = (name, fn, br) => Promise.race([fn(br), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout (90 s)')), 90000))]).catch(e => { fail.push(`${name}: ${e.message}`); summary.push(`FAIL  ${name}  (${e.message})`); });
  const queue = [...jobs];
  await Promise.all(browsers.map(async br => { while (queue.length) { const [name, fn] = queue.shift(); await guard(name, fn, br); } }));
  summary.sort();
} catch (e) {
  fail.push('script error: ' + (e && e.message));
} finally {
  await Promise.race([Promise.all(browsers.map(b => b.close())), sleep(5000)]); // un navegador colgado no debe retener al script
  stopServer();
}
summary.forEach(l => console.log(l));
console.log(`screenshots: ${shots}  (${Math.round((Date.now() - t0) / 1000)} s)`);
if (fail.length) { console.log('\n' + [...new Set(fail)].slice(0, 150).join('\n')); console.log(`\nhero-audit FAIL (${fail.length} findings)`); process.exit(1); }
console.log('hero-audit PASS');
process.exit(0);
