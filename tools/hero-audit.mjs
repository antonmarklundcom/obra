#!/usr/bin/env node
// Auditoria en navegador real del hero "recorrido" (/ y /recorrido/). No forma parte de verify.
// Levanta su propio php -S en un puerto libre (PHP en la variable de entorno PHP, por defecto C:/php/php.exe) y lo apaga al terminar.
// Capturas en audit-shots/hero/ (ignorado por git): progreso 0 (primer pintado, antes de cargar las otras imagenes), ~0.3, ~0.6 y final.
// Escena de video: se prueba en Chrome (channel 'chrome', el unico de Playwright con H.264). Sin H.264 esas pruebas salen SKIPPED (no PASS) y se avisa.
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
const launch = async () => { try { return { b: await chromium.launch({ channel: 'chrome' }), chrome: true }; } catch { return { b: await chromium.launch(), chrome: false }; } };
const launched = await Promise.all(Array.from({ length: WORKERS }, launch));
const browsers = launched.map(l => l.b);
let browser = browsers[0];
const h264 = await (async () => { const pg = await browser.newPage(); const r = await pg.evaluate(() => !!document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"')); await pg.close(); return r; })();
const VIDEO = launched[0].chrome && h264;
console.log(VIDEO ? 'video checks: RUNNING in Chrome (channel chrome, H.264 supported)' : `video checks: SKIPPED (${launched[0].chrome ? 'Chrome' : 'bundled Chromium'} without H.264); the stills checks still run`);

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

async function open(vw, vh, extra = {}, br = browser, blockedMp4 = false) {
  const ctx = await br.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1, isMobile: vw <= 768, hasTouch: vw <= 768, ...extra });
  const page = await ctx.newPage();
  const errs = [];
  const mp4 = u => blockedMp4 && /[.]mp4/.test(u); // esas pruebas bloquean los mp4 a proposito: el error de red del navegador es lo esperado
  page.on('console', m => { if ((m.type() === 'error' || m.text().includes('Content Security Policy')) && !mp4(m.location().url)) errs.push('console: ' + m.text()); });
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('requestfailed', r => { if (r.url().startsWith(base) && !/ERR_ABORTED/.test(r.failure()?.errorText || '') && !mp4(r.url())) errs.push('requestfailed: ' + r.url()); });
  page.on('response', r => { if (r.url().startsWith(base) && r.status() >= 400 && !mp4(r.url())) errs.push(`http ${r.status()}: ${r.url()}`); });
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

// =====================================================================
// Escena de video (solo con H.264). El muestreador corre en la pagina en cada fotograma: capas de video visibles,
// elementos <video> vivos y que siempre haya una capa opaca (imagen) debajo.
// =====================================================================
const sampler = () => {
  const vs = window.__vs = { frames: 0, uncovered: 0, maxVisible: 0, maxAlive: 0, ended: [], firstVideoAt: null, loadAt: null, introFrames: 0, minCopyIntro: 1, introLabel: 0, badVisible: 0 };
  addEventListener('load', () => { vs.loadAt = performance.now(); });
  new MutationObserver(() => { if (vs.firstVideoAt === null && document.querySelector('video')) vs.firstVideoAt = performance.now(); }).observe(document, { childList: true, subtree: true });
  document.addEventListener('ended', e => { if (e.target.tagName === 'VIDEO') vs.ended.push(e.target.src.split('/').pop().replace(/-\d+\.mp4.*/, '')); }, true);
  const shownOf = n => { const s = getComputedStyle(n); return s.visibility !== 'hidden' && +s.opacity > 0.01; };
  const tick = () => {
    const root = document.querySelector('[data-rc-hero]');
    if (root && root.classList.contains('is-pinned')) {
      const all = [...document.querySelectorAll('video')], layers = [...document.querySelectorAll('.rc-plane img')];
      vs.maxAlive = Math.max(vs.maxAlive, all.length);
      const shown = all.filter(shownOf);
      vs.maxVisible = Math.max(vs.maxVisible, shown.length);
      vs.frames++;
      if (!layers.concat(all).some(n => { const s = getComputedStyle(n); return s.visibility !== 'hidden' && +s.opacity >= 0.999; })) vs.uncovered++;
      if (shown.some(v => !v.seeking && v.readyState < 2)) vs.badVisible++;
      if (root.classList.contains('is-intro')) {
        vs.introFrames++;
        vs.minCopyIntro = Math.min(vs.minCopyIntro, +getComputedStyle(document.querySelector('[data-rc-copy]')).opacity);
        const l = document.querySelector('[data-rc-label="0"]'), h = document.querySelector('[data-rc-hud]');
        if (l && +getComputedStyle(l).opacity > 0.9 && +getComputedStyle(h).opacity > 0.9 && /Terreno/.test(l.textContent)) vs.introLabel++;
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
const vidProbe = () => [...document.querySelectorAll('video')].map(v => ({ id: v.src.split('/').pop().replace(/-\d+\.mp4.*/, ''), file: v.src.split('/').pop(), on: v.classList.contains('is-on'), t: v.currentTime, seeking: v.seeking, rs: v.readyState, ended: v.ended, dur: v.duration }));
const readP = page => page.evaluate(() => {
  const t = document.querySelector('[data-rc-track]'), s = document.querySelector('[data-rc-stage]');
  const head = parseFloat(getComputedStyle(s).top) || 0, dist = t.getBoundingClientRect().height - s.offsetHeight;
  return Math.min(1, Math.max(0, (head - t.getBoundingClientRect().top) / dist));
});
const configOf = page => page.evaluate(() => JSON.parse(document.querySelector('[data-rc-config]').textContent));
// Ventanas de los clips "scrub" y lo esperado a un progreso p (misma formula que hero.js: meseta fuera de la ventana de fundido)
const winsOf = cfg => cfg.clips.filter(c => c.mode === 'scrub').map(c => { const [a0, a1] = c.progress, w = a1 - a0, [d0, d1] = cfg.stage.dissolve; return { id: c.id, a: a0 + d0 * w, b: a0 + d1 * w, frames: c.frames, fps: c.fps }; });
const tIn = (w, p) => Math.min(1, Math.max(0, (p - w.a) / (w.b - w.a)));
const expectedAt = (wins, p) => Object.fromEntries(wins.map(w => { const t = tIn(w, p); return [w.id, { on: t > 0 && t < 1, time: (Math.round(t * (w.frames - 1)) + 0.5) / w.fps, fps: w.fps }]; }));
// Espera (sondeando) a que los videos scrub vivos esten en el fotograma que toca y que se vea solo el clip activo. skip: clips que se espera fallidos.
async function waitScrub(page, wins, label, f, skip = [], timeout = 9000) {
  const t0 = Date.now(); let bad = [];
  await sleep(350); // el suavizado del progreso
  for (;;) {
    const exp = expectedAt(wins, await readP(page)), vids = await page.evaluate(vidProbe);
    bad = []; let off = false; // off: aun no esta exactamente en el fotograma esperado (el suavizado sigue); solo falla si pasa de 1,5 fotogramas al agotar el tiempo
    for (const [id, e] of Object.entries(exp)) {
      if (skip.includes(id)) { if (vids.some(v => v.id === id)) bad.push(`${id} should not exist`); continue; }
      const v = vids.find(x => x.id === id);
      if (e.on && !v) bad.push(`${id} active but missing`);
      if (!v) continue;
      if (v.on !== e.on) bad.push(`${id} on=${v.on} want ${e.on}`);
      if (v.seeking) bad.push(`${id} still seeking`);
      if (Math.abs(v.t - e.time) > 0.6 / e.fps) off = true;
      if (Math.abs(v.t - e.time) > 1.5 / e.fps) bad.push(`${id} t=${v.t.toFixed(3)} want ${e.time.toFixed(3)} (${Math.round((v.t - e.time) * e.fps * 10) / 10} frames)`);
    }
    if (!bad.length && !off) return vids;
    if (Date.now() - t0 > timeout) { if (bad.length) f(`${label}: ${bad.join('; ')}`); return vids; }
    await sleep(120);
  }
}
const videoGlobals = (f, tag, vs, { intro = true } = {}) => {
  if (vs.maxAlive > 3) f(`${tag}: ${vs.maxAlive} <video> elements alive at once (max 3)`);
  if (vs.maxVisible > 2) f(`${tag}: ${vs.maxVisible} video layers visible at once (max 2)`);
  if (vs.uncovered) f(`${tag}: ${vs.uncovered} frames without an opaque layer under the stage (of ${vs.frames})`);
  if (vs.badVisible) f(`${tag}: ${vs.badVisible} frames with a visible video that had no decoded frame`);
};
const mp4Requests = page => { const list = []; page.on('request', r => { if (/\.mp4/.test(r.url())) list.push(r.url().split('/').pop()); }); return list; };

// (a) primer pintado sin video, (b) intro, (c) barrido scrub ida y vuelta, (g) clip del clic, y calidad elegida
async function runVideoMain(vw, vh, br) {
  const where = `/ ${vw}x${vh} video`, tag = `video-${vw}x${vh}`;
  let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, {}, br);
  await page.addInitScript(sampler);
  const reqs = mp4Requests(page), beacons = [];
  page.on('request', r => { if (r.url().endsWith('/t.php')) beacons.push(r.postData() || ''); });
  await page.goto(base + '/', { waitUntil: 'load' });
  // (a) ningun <video> ni request .mp4 antes de window load
  const first = await page.evaluate(() => ({ vids: document.querySelectorAll('video').length, vs: window.__vs, early: performance.getEntriesByType('resource').filter(e => /\.mp4/.test(e.name) && e.startTime < performance.getEntriesByType('navigation')[0].loadEventStart).length }));
  const raw = (await (await page.request.get(base + '/')).text()).replace(/<script type="application\/json" data-rc-config>[\s\S]*?<\/script>/, ''); // todo menos el JSON de configuracion
  first.html = raw.match(/\.mp4|<video|<source/g);
  if (first.vids && first.vs.firstVideoAt !== null && first.vs.firstVideoAt < first.vs.loadAt) f('a <video> existed before window load');
  if (first.early) f(`${first.early} .mp4 requests before window load`);
  if (first.html) f('the HTML itself mentions video: ' + [...new Set(first.html)].join(' '));
  // (b) la intro: los dos clips llegan a 'ended' en orden; capturas a mitad de cada uno
  const midOf = id => page.waitForFunction(i => { const v = [...document.querySelectorAll('video')].find(x => x.src.includes(i)); return v && v.currentTime > 1.6 && !v.ended; }, id, { timeout: 40000, polling: 50 });
  try {
    await midOf('/aereo-'); await page.screenshot({ path: join(shots, `${tag}-intro-aereo.png`) });
    await midOf('/descenso-'); await page.screenshot({ path: join(shots, `${tag}-intro-descenso.png`) });
    await page.waitForFunction(() => window.__vs.ended.length >= 2, null, { timeout: 20000 });
  } catch { f('the intro did not play (aereo / descenso never reached mid-play and ended)'); }
  await sleep(700);
  const afterIntro = await page.evaluate(() => ({ vs: window.__vs, on: [...document.querySelectorAll('video.is-on')].length, alive: document.querySelectorAll('video').length, op1: [...document.querySelectorAll('.rc-plane img')].filter(i => !(+(i.style.zIndex || 0))).map(i => +getComputedStyle(i).opacity) }));
  if (afterIntro.vs.ended.slice(0, 2).join() !== 'aereo,descenso') f(`intro ended order ${afterIntro.vs.ended.join()} (want aereo,descenso)`);
  if (afterIntro.on) f(`${afterIntro.on} video layers still visible after the intro (want the still)`);
  if (afterIntro.vs.minCopyIntro < 0.99) f(`copy block dimmed during the intro (min opacity ${afterIntro.vs.minCopyIntro})`);
  if (!afterIntro.vs.introLabel) f('the stage label "Terreno" was never visible during the intro');
  if (!(afterIntro.op1[0] >= 0.999)) f('still 1 layer not opaque after the intro');
  videoGlobals(f, 'intro', afterIntro.vs);
  await page.screenshot({ path: join(shots, `${tag}-after-intro.png`) });
  // calidad: en este tamano se pide 720 y nunca 1080
  if (!reqs.length || reqs.some(r => !/-720.mp4$/.test(r))) f(`expected only -720 clips at this size, requested: ${[...new Set(reqs)].join(' ')}`);
  // (c) barrido: 40 pasos hacia delante y hacia atras
  const cfg = await configOf(page), wins = winsOf(cfg), N = 40, fwd = {};
  for (let i = 0; i <= N; i++) {
    await scrollTo(page, i / N);
    const v = await waitScrub(page, wins, `sweep fwd ${i}/${N}`, f);
    fwd[i] = Object.fromEntries(v.filter(x => x.on).map(x => [x.id, x.t]));
    if (i === 14 || i === 22) await page.screenshot({ path: join(shots, `${tag}-scrub-${i}.png`) });
  }
  for (let i = N; i >= 0; i--) {
    await scrollTo(page, i / N);
    const v = await waitScrub(page, wins, `sweep back ${i}/${N}`, f);
    for (const x of v.filter(y => y.on)) if (fwd[i][x.id] === undefined || Math.abs(fwd[i][x.id] - x.t) > 1.5 / 24) f(`step ${i}/${N}: ${x.id} at ${x.t.toFixed(3)} going back but ${fwd[i][x.id]} going forward`);
  }
  // (g) clip del clic: boton en la tarjeta final, juega y queda en su ultimo cuadro con la tarjeta visible
  await scrollTo(page, 1); await settle(page);
  try { await page.waitForSelector('[data-rc-door]:not([hidden])', { timeout: 25000 }); } catch { f('the door button never appeared on the end card'); }
  const door = await page.evaluate(() => { const b = document.querySelector('[data-rc-door]'), r = b.getBoundingClientRect(); return { w: r.width, h: r.height, label: b.textContent.trim(), hidden: b.hidden }; });
  if (!door.hidden && (door.w < 44 || door.h < 44)) f(`door button ${Math.round(door.w)}x${Math.round(door.h)} (min 44x44)`);
  if (!door.hidden) {
    await page.focus('[data-rc-door]'); await page.keyboard.press('Enter'); // por teclado
    try { await page.waitForFunction(() => { const v = [...document.querySelectorAll('video')].find(x => x.src.includes('/puerta-')); return v && v.ended; }, null, { timeout: 30000, polling: 50 }); } catch { f('the door clip did not play to its end'); }
    await sleep(500);
    const r = await page.evaluate(probe);
    const end = await page.evaluate(() => { const v = [...document.querySelectorAll('video')].find(x => x.src.includes('/puerta-')); const b = document.querySelector('.rc-end .btn-primary').getBoundingClientRect(); return { on: !!v && v.classList.contains('is-on'), atEnd: !!v && v.duration - v.currentTime < 0.2, btn: b.height > 40, doorHidden: document.querySelector('[data-rc-door]').hidden }; });
    if (!end.on || !end.atEnd) f(`the door clip does not hold its last frame (on ${end.on}, at end ${end.atEnd})`);
    if (!r.items.end || !end.btn) f('end card or "Quiero construir" not visible after the door clip');
    if (!end.doorHidden) f('door button still visible after playing');
    await page.screenshot({ path: join(shots, `${tag}-door-end.png`) });
    if (!beacons.some(b => /"hero_step"/.test(b) && /"puerta"/.test(b))) f('no hero_step beacon with p=puerta');
    await page.evaluate(() => window.scrollBy({ top: -50, behavior: 'instant' })); await sleep(900);
    const reset = await page.evaluate(() => ({ on: [...document.querySelectorAll('video.is-on')].some(v => v.src.includes('/puerta-')), btn: !document.querySelector('[data-rc-door]').hidden }));
    if (reset.on) f('door clip still visible after scrolling away');
    if (!reset.btn) f('door button did not come back after scrolling away');
  }
  videoGlobals(f, 'whole run', await page.evaluate(() => window.__vs));
  errs.forEach(e => f(e));
  await ctx.close();
  summary.push(`${n === 0 ? 'PASS' : 'FAIL'}  ${where}  intro, scrub sweep, door clip  (${n} findings)`);
}

// Un tamano grande pide 1080
async function runVideoQuality(br) {
  const where = '/ 1920x1080 video quality'; let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(1920, 1080, {}, br);
  const reqs = mp4Requests(page);
  await page.goto(base + '/', { waitUntil: 'load' });
  await page.waitForRequest(r => /\.mp4/.test(r.url()), { timeout: 20000 }).catch(() => f('no clip requested'));
  await sleep(1500);
  if (!reqs.length || reqs.some(r => !/-1080.mp4$/.test(r))) f(`expected -1080 clips, requested: ${[...new Set(reqs)].join(' ')}`);
  errs.forEach(e => f(e));
  await ctx.close();
  summary.push(`${n === 0 ? 'PASS' : 'FAIL'}  ${where}  (${n} findings)`);
}

// (d) un clip scrub bloqueado: esa etapa usa el fundido de imagenes, las demas siguen en video
async function runVideoOneFails(vw, vh, br) {
  const where = `/ ${vw}x${vh} video: fundacion blocked`; let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, {}, br, true);
  await page.addInitScript(sampler);
  await page.route(/fundacion-\d+\.mp4/, route => route.abort());
  await page.goto(base + '/', { waitUntil: 'load' });
  try { await page.waitForFunction(() => window.__vs.ended.length >= 2, null, { timeout: 40000 }); } catch { f('the intro did not play with one scrub clip blocked'); }
  await sleep(4000); // los reintentos del clip bloqueado
  const cfg = await configOf(page), wins = winsOf(cfg), mid = id => { const w = wins.find(x => x.id === id); return w.a + 0.5 * (w.b - w.a); };
  for (const id of ['limpieza', 'fundacion', 'estructura', 'terminaciones']) {
    await scrollTo(page, mid(id));
    const v = await waitScrub(page, wins, `mid ${id}`, f, ['fundacion']);
    if (id === 'fundacion') {
      if (v.some(x => x.on)) f('a video is visible on the stage whose clip is blocked');
      await sleep(300);
      const l = await page.evaluate(layerProbe), mixed = l.imgs.filter(i => !i.hidden && i.op > 0.2 && i.op < 0.8);
      if (!mixed.length) f(`the blocked stage does not show the stills dissolve: ${JSON.stringify(l.imgs)}`);
      await page.screenshot({ path: join(shots, `video-${vw}x${vh}-fundacion-blocked.png`) });
    } else if (!v.some(x => x.on && x.id === id)) f(`${id} is not playing as video`);
  }
  videoGlobals(f, 'whole run', await page.evaluate(() => window.__vs));
  errs.forEach(e => f(e));
  await ctx.close();
  summary.push(`${n === 0 ? 'PASS' : 'FAIL'}  ${where}  (${n} findings)`);
}

// (e) todos los mp4 bloqueados: el hero se comporta como con imagenes solas
async function runVideoAllBlocked(vw, vh, br) {
  const where = `/ ${vw}x${vh} video: all mp4 blocked`; let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, {}, br, true);
  await page.addInitScript(sampler);
  await page.route(/\.mp4/, route => route.abort());
  await page.goto(base + '/', { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('.rc-layer').length === 4 && [...document.querySelectorAll('.rc-layer')].every(i => i.complete && i.naturalWidth > 0), null, { timeout: 15000 }).catch(() => f('the four other stills did not load'));
  await sleep(11000); // seis clips, dos intentos cada uno, 1,5 s de espera entre intentos
  const st = await page.evaluate(() => ({ vids: document.querySelectorAll('video').length, vs: window.__vs }));
  if (st.vids) f(`${st.vids} <video> elements left after every clip failed`);
  if (st.vs.ended.length || st.vs.maxVisible) f('a video was shown although every mp4 is blocked');
  const cfg = await configOf(page), wins = winsOf(cfg), smooth = v => { v = Math.min(1, Math.max(0, v)); return v * v * (3 - 2 * v); };
  for (const pr of [0, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1]) {
    await scrollTo(page, pr); await settle(page);
    const l = await page.evaluate(layerProbe), actual = await readP(page);
    const want = [1, ...wins.map(w => smooth(tIn(w, actual)))];
    // una capa tapada por otra ya opaca se oculta a proposito (visibility:hidden); el resto tiene que seguir el fundido de la pasada 1
    l.imgs.forEach((im, i) => { const covered = want.slice(i + 1).some(w => w >= 0.999); if (im.hidden ? (want[i] > 0.001 && !covered) : Math.abs(im.op - want[i]) > 0.05) f(`p=${pr}: layer ${i} ${im.hidden ? 'hidden' : 'opacity ' + im.op.toFixed(2)}, want ${want[i].toFixed(2)} (pass-1 dissolve)`); });
    checkLayers(m => f(m), l, `p${pr}`);
    if (pr === 0.3) await page.screenshot({ path: join(shots, `video-${vw}x${vh}-all-blocked.png`) });
  }
  videoGlobals(f, 'whole run', await page.evaluate(() => window.__vs));
  errs.forEach(e => f(e));
  await ctx.close();
  summary.push(`${n === 0 ? 'PASS' : 'FAIL'}  ${where}  (${n} findings)`);
}

// (f) movimiento reducido, ahorro de datos y redes 2g: nunca se pide un mp4
async function runVideoNeverRequested(vw, vh, kind, br) {
  const where = `/ ${vw}x${vh} video: ${kind}`; let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, kind === 'reduced' ? { reducedMotion: 'reduce' } : {}, br);
  if (kind !== 'reduced') await page.addInitScript(k => Object.defineProperty(navigator, 'connection', { value: k === 'saveData' ? { saveData: true, effectiveType: '4g' } : { saveData: false, effectiveType: k }, configurable: true }), kind);
  const reqs = mp4Requests(page);
  await page.goto(base + '/', { waitUntil: 'load' });
  await sleep(4000);
  if (reqs.length) f(`requested ${reqs.join(' ')}`);
  if (await page.evaluate(() => document.querySelectorAll('video').length)) f('a <video> element exists');
  if (kind !== 'reduced') { // las imagenes siguen funcionando
    await page.waitForFunction(() => document.querySelectorAll('.rc-layer').length === 4, null, { timeout: 15000 }).catch(() => f('the stills did not load'));
    await scrollTo(page, 0.3); await settle(page); checkLayers(m => f(m), await page.evaluate(layerProbe), 'p0.3');
  }
  errs.forEach(e => f(e));
  await ctx.close();
  summary.push(`${n === 0 ? 'PASS' : 'FAIL'}  ${where}  (${n} findings)`);
}

// La tarjeta final con el boton de la puerta (a todos los tamanos donde el hero queda fijo): sin solapes ni tapas, boton de 44x44 o mas
async function runVideoEndCard(vw, vh, br) {
  const where = `/ ${vw}x${vh} video: end card with door button`; let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, {}, br);
  await page.goto(base + '/', { waitUntil: 'load' });
  if (await page.evaluate(() => document.querySelector('[data-rc-hero]').classList.contains('is-pinned'))) {
    await scrollTo(page, 1); await settle(page);
    try { await page.waitForSelector('[data-rc-door]:not([hidden])', { timeout: 25000 }); } catch { f('the door button never appeared'); }
    await settle(page);
    const r = await page.evaluate(probe), b = await page.evaluate(() => { const r = document.querySelector('[data-rc-door]').getBoundingClientRect(); return { w: r.width, h: r.height }; });
    checkBoxes(m => f(m), r);
    if (b.w < 44 || b.h < 44) f(`door button ${Math.round(b.w)}x${Math.round(b.h)} (min 44x44)`);
    await page.screenshot({ path: join(shots, `video-${vw}x${vh}-end-card.png`) });
  }
  errs.forEach(e => f(e));
  await ctx.close();
  summary.push(`${n === 0 ? 'PASS' : 'FAIL'}  ${where}  (${n} findings)`);
}

function videoJobs(jobs, only) {
  if (only && only !== 'video') return;
  for (const [vw, vh] of [[390, 844], [1366, 768]]) {
    jobs.push([`video main ${vw}x${vh}`, br => runVideoMain(vw, vh, br)]);
    jobs.push([`video one blocked ${vw}x${vh}`, br => runVideoOneFails(vw, vh, br)]);
    jobs.push([`video all blocked ${vw}x${vh}`, br => runVideoAllBlocked(vw, vh, br)]);
  }
  for (const [vw, vh] of VIEWPORTS) jobs.push([`video end card ${vw}x${vh}`, br => runVideoEndCard(vw, vh, br)]);
  jobs.push(['video quality 1920x1080', br => runVideoQuality(br)]);
  for (const [vw, vh, kind] of [[1366, 768, 'reduced'], [1366, 768, 'saveData'], [390, 844, 'saveData'], [1366, 768, '2g'], [1366, 768, 'slow-2g']]) jobs.push([`video never ${vw}x${vh} ${kind}`, br => runVideoNeverRequested(vw, vh, kind, br)]);
}

try {
  const only = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7); // p. ej. --only=/recorrido/:768x1024
  const jobs = [];
  for (const pg of PAGES) for (const [vw, vh] of VIEWPORTS) if ((!only || only === `${pg.path}:${vw}x${vh}`) && only !== 'simple') jobs.push([`${pg.path} ${vw}x${vh}`, br => runPinnedPage(pg, vw, vh, br)]);
  if (!only || only === 'simple') for (const [vw, vh] of [[390, 844], [1366, 768]]) for (const mode of ['reduced', 'nojs']) for (const pg of PAGES) jobs.push([`${pg.path} ${vw}x${vh} ${mode}`, br => runSimple(pg, vw, vh, mode, br)]);
  const guard = (name, fn, br) => Promise.race([fn(br), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout (150 s)')), 150000))]).catch(e => { fail.push(`${name}: ${e.message}`); summary.push(`FAIL  ${name}  (${e.message})`); });
  if (VIDEO) videoJobs(jobs, only); else if (!only || only === 'video') summary.push('SKIPPED  video checks (no H.264 in this browser): intro, scrub sweep, failure fallbacks, door clip');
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
