#!/usr/bin/env node
// Auditoria en navegador real del hero "recorrido": "/" (modo film: bloque de una pantalla con pelicula en bucle) y /recorrido/ (escenario fijo, clips guiados por el scroll). No forma parte de verify.
// Levanta su propio php -S en un puerto libre (PHP en la variable de entorno PHP, por defecto C:/php/php.exe) y lo apaga al terminar.
// Capturas en audit-shots/hero/ (ignorado por git): film-*: primer pintado y cada cue; /recorrido/: progreso 0 (primer pintado), ~0.3, ~0.6 y final.
// Pelicula y clips: se prueban en Chrome (channel 'chrome', el unico de Playwright con H.264). Sin H.264 esas pruebas salen SKIPPED (no PASS) y se avisa.
// Sale con codigo 1 ante cualquier hallazgo. Uso: node tools/hero-audit.mjs [--base=http://host:puerto] [--only=film|video|simple|/recorrido/:768x1024]  (sin --base arranca su servidor)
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
const REC = '/recorrido/'; // la pagina con el escenario fijo y los clips guiados por el scroll
const PAGES = [{ path: REC, slug: 'recorrido', after: '.rc-closing', hash: '' }];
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
  const where = `${REC} ${vw}x${vh} video`, tag = `video-${vw}x${vh}`;
  let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, {}, br);
  await page.addInitScript(sampler);
  const reqs = mp4Requests(page), beacons = [];
  page.on('request', r => { if (r.url().endsWith('/t.php')) beacons.push(r.postData() || ''); });
  await page.goto(base + REC, { waitUntil: 'load' });
  // (a) ningun <video> ni request .mp4 antes de window load
  const first = await page.evaluate(() => ({ vids: document.querySelectorAll('video').length, vs: window.__vs, early: performance.getEntriesByType('resource').filter(e => /\.mp4/.test(e.name) && e.startTime < performance.getEntriesByType('navigation')[0].loadEventStart).length }));
  const raw = (await (await page.request.get(base + REC)).text()).replace(/<script type="application\/json" data-rc-config>[\s\S]*?<\/script>/, ''); // todo menos el JSON de configuracion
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
  const where = `${REC} 1920x1080 video quality`; let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(1920, 1080, {}, br);
  const reqs = mp4Requests(page);
  await page.goto(base + REC, { waitUntil: 'load' });
  await page.waitForRequest(r => /\.mp4/.test(r.url()), { timeout: 20000 }).catch(() => f('no clip requested'));
  await sleep(1500);
  if (!reqs.length || reqs.some(r => !/-1080.mp4$/.test(r))) f(`expected -1080 clips, requested: ${[...new Set(reqs)].join(' ')}`);
  errs.forEach(e => f(e));
  await ctx.close();
  summary.push(`${n === 0 ? 'PASS' : 'FAIL'}  ${where}  (${n} findings)`);
}

// (d) un clip scrub bloqueado: esa etapa usa el fundido de imagenes, las demas siguen en video
async function runVideoOneFails(vw, vh, br) {
  const where = `${REC} ${vw}x${vh} video: fundacion blocked`; let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, {}, br, true);
  await page.addInitScript(sampler);
  await page.route(/fundacion-\d+\.mp4/, route => route.abort());
  await page.goto(base + REC, { waitUntil: 'load' });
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
  const where = `${REC} ${vw}x${vh} video: all mp4 blocked`; let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, {}, br, true);
  await page.addInitScript(sampler);
  await page.route(/\.mp4/, route => route.abort());
  await page.goto(base + REC, { waitUntil: 'load' });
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
  const where = `${REC} ${vw}x${vh} video: ${kind}`; let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, kind === 'reduced' ? { reducedMotion: 'reduce' } : {}, br);
  if (kind !== 'reduced') await page.addInitScript(k => Object.defineProperty(navigator, 'connection', { value: k === 'saveData' ? { saveData: true, effectiveType: '4g' } : { saveData: false, effectiveType: k }, configurable: true }), kind);
  const reqs = mp4Requests(page);
  await page.goto(base + REC, { waitUntil: 'load' });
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
  const where = `${REC} ${vw}x${vh} video: end card with door button`; let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, {}, br);
  await page.goto(base + REC, { waitUntil: 'load' });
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

// =====================================================================
// "/" (modo film): un bloque de una pantalla con una pelicula en bucle. Sin escenario fijo, sin pista alta, sin scroll ligado.
// =====================================================================
const CUES = [['Terreno', 0], ['Limpieza y nivelación', 3.24], ['Fundación', 5.51], ['Estructura', 7.79], ['Terminaciones', 10.06]];
const cueIndexAt = t => CUES.reduce((a, c, i) => (t >= c[1] ? i : a), 0);
const filmState = page => page.evaluate(() => {
  const v = document.querySelector('video'), act = [...document.querySelectorAll('[data-rc-label]')].filter(e => e.classList.contains('is-active'));
  const segs = [...document.querySelectorAll('[data-rc-seg] i')].map(i => { const m = getComputedStyle(i).transform.match(/matrix\(([^,]+)/); return m ? +m[1] : 1; });
  return { has: !!v, t: v ? v.currentTime : 0, d: v ? v.duration : 0, paused: v ? v.paused : true, on: v ? v.classList.contains('is-on') : false, src: v ? v.src.split('/').pop() : '', loop: v ? v.loop : null,
    labels: act.map(e => e.textContent.replace(/\s+/g, ' ').trim()), segs };
});
// Mira la pagina con el texto oculto (solo style por CSSOM: el CSP lo permite) y mide la luminancia de lo que hay detras de H1 y entradilla.
async function contrastAt(page, f, tag) {
  const rects = await page.evaluate(() => {
    const copy = document.querySelector('[data-rc-copy]'); copy.style.visibility = 'hidden';
    const r = e => { const g = document.createRange(); g.selectNodeContents(e); const b = g.getBoundingClientRect(); return { x: Math.max(0, b.left), y: Math.max(0, b.top), width: b.width, height: b.height }; };
    return { h1: r(document.querySelector('.rc-copy h1')), deck: r(document.querySelector('.rc-copy .hero-deck')) };
  });
  const out = {};
  for (const k of ['h1', 'deck']) {
    const buf = await page.screenshot({ clip: rects[k] });
    out[k] = await page.evaluate(async b64 => {
      const bin = atob(b64), bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data; let sum = 0; const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      for (let i = 0; i < d.length; i += 4) sum += 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]);
      const L = sum / (d.length / 4); return 1.05 / (L + 0.05); // contraste del texto blanco contra el promedio de la zona
    }, buf.toString('base64'));
  }
  await page.evaluate(() => { document.querySelector('[data-rc-copy]').style.visibility = ''; });
  if (out.deck < 4.5) f(`${tag}: contrast of white text on the deck area ${out.deck.toFixed(2)} (min 4.5)`);
  if (out.h1 < 3) f(`${tag}: contrast of white text on the H1 area ${out.h1.toFixed(2)} (min 3, large text)`);
  return out;
}
const seekTo = (page, t) => page.evaluate(async t => { const v = document.querySelector('video'); await new Promise(r => { v.addEventListener('seeked', r, { once: true }); v.currentTime = t; }); }, t);

// CLS del hero: suma de los layout-shift cuyas fuentes estan dentro de .rc-hero (el resto de la pagina no cuenta aqui).
const clsInit = () => {
  window.__cls = 0;
  new PerformanceObserver(l => l.getEntries().forEach(e => { if (!e.hadRecentInput && (e.sources || []).some(s => s.node && (s.node.nodeType === 1 ? s.node : s.node.parentElement).closest('[data-rc-hero]'))) window.__cls += e.value; })).observe({ type: 'layout-shift', buffered: true });
};
// Movil vertical: banda 16:9 arriba y el texto debajo (misma consulta que hero.css).
const STACKED = '(max-width:759px),(max-width:1023px) and (orientation:portrait)';

// Primer pintado, altura, posiciones, solapes, scroll normal, ancla y restauracion de scroll. No necesita H.264.
async function runFilmLayout(vw, vh, br) {
  const where = `/ ${vw}x${vh} film layout`, tag = `film-${vw}x${vh}`;
  let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, {}, br);
  await page.addInitScript(sampler); await page.addInitScript(clsInit);
  await page.goto(base + '/', { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('.hero-media img').complete); await frames(page, 3);
  const early = await page.evaluate(() => ({ vs: window.__vs, early: performance.getEntriesByType('resource').filter(e => /\.mp4/.test(e.name) && e.startTime < performance.getEntriesByType('navigation')[0].loadEventStart).length }));
  if (early.vs.firstVideoAt !== null && early.vs.firstVideoAt < early.vs.loadAt) f('a <video> existed before window load');
  if (early.early) f(`${early.early} .mp4 requests before window load`);
  const html = (await (await page.request.get(base + '/')).text()).replace(/<script type="application\/json" data-rc-config>[\s\S]*?<\/script>/, '');
  if (/<video|<source|\.mp4/.test(html)) f('the HTML itself mentions video');
  if (/<link[^>]+\.mp4/.test(html)) f('a video link in <head>');
  const r = await page.evaluate(probe);
  await page.screenshot({ path: join(shots, `${tag}-p0.png`) });
  const fv = await firstViewport(page);
  if (fv.h1s !== 1) f(`${fv.h1s} h1`);
  if (!fv.h1.ok || fv.h1.covered) f(`H1 not fully visible at first paint ${JSON.stringify(fv.h1)}`);
  if (!fv.wa.ok || fv.wa.covered) f(`WhatsApp button not fully visible at first paint ${JSON.stringify(fv.wa)}`);
  const g = await page.evaluate(stacked => {
    const hero = document.querySelector('[data-rc-hero]'), img = hero.querySelector('.rc-plane img');
    const moving = [...hero.querySelectorAll('*')].filter(e => ['sticky', 'fixed'].includes(getComputedStyle(e).position)).map(e => e.className || e.tagName);
    const band = document.querySelector('.trust-band');
    const reached = band.getBoundingClientRect().bottom + scrollY <= 2 * innerHeight; // hay un desplazamiento de a lo sumo una pantalla que lo muestra entero
    return { src: img.currentSrc, alt: img.alt, imgs: hero.querySelectorAll('.rc-plane img').length, heroH: Math.round(hero.querySelector('[data-rc-stage]').getBoundingClientRect().height), headH: Math.round(document.querySelector('.site-header').getBoundingClientRect().bottom), vh: innerHeight, moving,
      track: !!hero.querySelector('[data-rc-track]'), pinned: hero.classList.contains('is-pinned'), page: document.body.classList.contains('rc-page'), door: !!document.querySelector('[data-rc-door]'), end: !!document.querySelector('[data-rc-end]'), reached, barH: (bar => (bar && getComputedStyle(bar).display !== 'none' ? bar.getBoundingClientRect().height : 0))(document.querySelector('[data-sticky-cta]')), listShown: getComputedStyle(document.querySelector('.rc-fallback')).display !== 'none', scrollRest: history.scrollRestoration,
      stacked: matchMedia(stacked).matches, plane: (b => ({ l: b.left, t: b.top, r: b.right, b: b.bottom }))(hero.querySelector('.rc-plane').getBoundingClientRect()), imgBox: (b => ({ l: b.left, t: b.top, r: b.right, b: b.bottom }))(img.getBoundingClientRect()) };
  }, STACKED);
  if (!/recorrido-5-terminaciones-(960|1920)\.webp/.test(g.src)) f(`poster is not the finished house: ${g.src}`);
  if (g.alt.length < 20 || !/terminada/i.test(g.alt)) f(`poster alt does not describe the finished house: "${g.alt}"`);
  if (g.imgs !== 1) f(`${g.imgs} images in the plane at first paint (want only the poster)`);
  const fits = g.heroH <= g.vh - g.headH - g.barH + 2; // el texto entero cabe sobre la barra fija
  await sleep(800); const cls = await page.evaluate(() => window.__cls);
  if (cls > 0.0005) f(`hero layout shift ${cls.toFixed(4)} (want 0)`);
  if (g.stacked) {
    // banda: el plano entero y sin recortar (16:9; en pantallas de 600px de alto o menos, 5:2), pegada a la cabecera, con la imagen ocupandola
    const pw = g.plane.r - g.plane.l, ph = g.plane.b - g.plane.t, want = g.vh <= 600 ? 2.5 : 16 / 9;
    if (Math.abs(pw / ph / want - 1) > 0.01) f(`band aspect ${(pw / ph).toFixed(3)}, expected ${want.toFixed(3)}`);
    if (Math.abs(pw - g.vw) > 1 || Math.abs(g.plane.t - g.headH) > 2) f(`band not full width under the header (${JSON.stringify(g.plane)})`);
    if (Math.abs(g.imgBox.l - g.plane.l) > 1 || Math.abs(g.imgBox.r - g.plane.r) > 1 || Math.abs(g.imgBox.t - g.plane.t) > 1 || Math.abs(g.imgBox.b - g.plane.b) > 1) f('the poster image is not the band');
    if (g.plane.b > g.vh - g.barH + 1) f(`the film band is not above the sticky bar (bottom ${Math.round(g.plane.b)}, bar top ${g.vh - g.barH})`);
    for (const k of ['eyebrow', 'h1', 'deck', 'buttons', 'response', 'notes', 'method']) if (r.items[k] && r.items[k].t < g.plane.b - 1) f(`${k} overlaps the film band`);
    for (const k of ['label', 'progress']) if (r.items[k] && (r.items[k].l < g.plane.l - 1 || r.items[k].r > g.plane.r + 1 || r.items[k].t < g.plane.t - 1 || r.items[k].b > g.plane.b + 1)) f(`${k} is not inside the band`);
    if (r.items.note && r.items.note.t < g.plane.b - 1) f('the illustrative line is inside the band (expected right under it)');
    const dk = await page.evaluate(() => { const st = getComputedStyle(document.querySelector('[data-rc-stage]')); return { img: st.backgroundImage }; });
    if (dk.img !== 'none') f('background image behind the copy');
    const deckPx = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.rc-copy .hero-deck')).fontSize)), btn = await page.evaluate(() => document.querySelector('.rc-copy a[data-wa="hero"]').getBoundingClientRect().height);
    if (deckPx < 16) f(`deck font ${deckPx}px (min 16)`);
    if (btn < 44) f(`WhatsApp button ${Math.round(btn)}px tall (min 44)`);
  } else if (g.heroH > g.vh - g.headH + 80) f(`hero block ${g.heroH}px, more than one screen (viewport ${g.vh}, header ${g.headH})`);
  if (!g.stacked && g.heroH < Math.min(g.vh - g.headH, 900) * 0.8 && g.heroH < 420) f(`hero block only ${g.heroH}px tall`);
  if (g.heroH > 900 && g.heroH > g.vh - g.headH + 5) f(`hero block ${g.heroH}px over the 900px cap`);
  if (g.moving.length) f(`sticky or fixed elements inside the hero: ${g.moving.join(', ')}`);
  if (g.track || g.pinned || g.page || g.door || g.end) f(`pinned-mode leftovers (track ${g.track}, pinned ${g.pinned}, body.rc-page ${g.page}, door ${g.door}, end card ${g.end})`);
  if (!g.reached) f('one viewport of scrolling does not reach the trust-band');
  if (!/<p class="rc-label-item is-active" data-rc-label="4"><span class="rc-num">05<i>\/05<\/i><\/span><span class="rc-name">Terminaciones/.test(html)) f('the HTML does not start with the label 05/05 Terminaciones');
  if (g.listShown) f('the five-stills row is shown without reduced motion');
  if (g.scrollRest === 'manual') f('history.scrollRestoration is manual');
  if (r.hscroll) f('horizontal scroll');
  // sin solapes (copy, etiqueta, linea ilustrativa, barra fija, boton redondo, cabecera)
  if (r.covered.length) f(`covered by something else: ${r.covered.join(', ')}`);
  const names = Object.keys(r.items);
  const fixed = ['sticky', 'fab', 'header']; // si el texto no cabe en la pantalla, lo de abajo queda tras la barra fija hasta hacer scroll: es normal
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) if (overlaps(r.items[names[i]], r.items[names[j]]) && (fits || !(fixed.includes(names[i]) || fixed.includes(names[j])) || [names[i], names[j]].includes('header'))) f(`overlap ${names[i]} / ${names[j]}`);
  if (!fits && !g.stacked) summary.push(`NOTE  ${where}: the copy does not fit above the sticky bar (hero ${g.heroH}px, room ${g.vh - g.headH - g.barH}px); the rest is one scroll away`);
  for (const k of ['label', 'progress', 'note']) if (!r.items[k]) f(`${k} not visible`);
  // scroll normal: sin preventDefault, ancla y restauracion
  const prevented = await page.evaluate(() => { const ev = new WheelEvent('wheel', { deltaY: 100, cancelable: true, bubbles: true }); document.body.dispatchEvent(ev); const tv = new Event('touchmove', { cancelable: true, bubbles: true }); document.body.dispatchEvent(tv); return ev.defaultPrevented || tv.defaultPrevented; });
  if (prevented) f('wheel/touch default prevented');
  const still = () => page.evaluate(async () => { let last = -1, same = 0; while (same < 12) { await new Promise(r => requestAnimationFrame(r)); same = scrollY === last ? same + 1 : 0; last = scrollY; } }); // el scroll del sitio es suave
  await page.goto('about:blank'); await page.goto(base + '/#servicios', { waitUntil: 'load' }); await still();
  const a = await page.evaluate(() => ({ top: document.querySelector('#servicios').getBoundingClientRect().top, vh: innerHeight }));
  if (a.top < -5 || a.top > a.vh * 0.5) f(`anchor #servicios not at the top of the viewport (top ${Math.round(a.top)})`);
  await page.goto('about:blank'); await page.goto(base + '/', { waitUntil: 'load' });
  await page.evaluate(() => window.scrollTo({ top: 700, behavior: 'instant' })); await still();
  await page.reload({ waitUntil: 'load' }); await still();
  const y = await page.evaluate(() => scrollY);
  if (Math.abs(y - 700) > 40) f(`scroll position after reload ${y}, expected about 700`);
  errs.forEach(e => f(e));
  await ctx.close();
  summary.push(`${n === 0 ? 'PASS' : 'FAIL'}  ${where}  (${n} findings)`);
}

// La pelicula en Chrome (H.264): arranque, etiqueta por cues, bucle, pausa fuera de vista y con la pestana oculta, medicion, calidad y contraste.
async function runFilmVideo(vw, vh, br, full) {
  const where = `/ ${vw}x${vh} film video`, tag = `film-${vw}x${vh}`;
  let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, {}, br);
  const reqs = mp4Requests(page), beacons = [];
  page.on('request', r => { if (r.url().endsWith('/t.php')) beacons.push(r.postData() || ''); });
  await page.addInitScript(clsInit);
  const count = p => beacons.filter(b => /"hero_step"/.test(b) && b.includes(`"p":"${p}"`)).length;
  await page.goto(base + '/', { waitUntil: 'load' });
  try { await page.waitForFunction(() => { const v = document.querySelector('video'); return v && !v.paused && v.currentTime > 0.9; }, null, { timeout: 40000, polling: 50 }); } catch { f('the film did not start (currentTime never advanced)'); await ctx.close(); summary.push(`FAIL  ${where}`); return; }
  const want = Math.min(vw, vh) < 600 || vw < 760 ? '540' : Math.min(vw, vh) > 767 && vw > 1280 && vw * 1 > 1400 ? '1080' : '720'; // misma regla que pickQuality (screen = viewport aqui)
  if (!reqs.length || reqs.some(r => !r.endsWith(`-${want}.mp4`)) || !reqs.every(r => r.startsWith('obra-film-'))) f(`expected only obra-film-${want}.mp4, requested: ${[...new Set(reqs)].join(' ')}`);
  let st = await filmState(page);
  if (!st.on || !st.loop) f(`video flags: is-on ${st.on}, loop ${st.loop}`);
  const attrs = await page.evaluate(() => { const v = document.querySelector('video'); return { muted: v.muted && v.hasAttribute('muted'), inline: v.playsInline && v.hasAttribute('playsinline'), controls: v.controls, aria: v.getAttribute('aria-hidden'), tab: v.tabIndex, pip: v.disablePictureInPicture, remote: v.disableRemotePlayback, loopAttr: v.hasAttribute('loop') }; });
  if (!attrs.muted || !attrs.inline || attrs.controls || attrs.aria !== 'true' || attrs.tab !== -1 || !attrs.pip || !attrs.remote || !attrs.loopAttr) f(`video attributes ${JSON.stringify(attrs)}`);
  if (count('film') !== 1) f(`film beacon sent ${count('film')} times (want 1)`);
  if (count('loop') !== 0) f('loop beacon sent before the first loop');
  if (beacons.some(b => /"hero_step"/.test(b) && !/"p":"(film|loop)"/.test(b))) f('a hero_step beacon other than film/loop was sent');
  await sleep(900);
  const box = await page.evaluate(() => { const r = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); }; return { v: r(document.querySelector('video')), i: r(document.querySelector('.rc-plane img')), cls: window.__cls }; });
  if (box.v.some((x, k) => Math.abs(x - box.i[k]) > 1)) f(`the video box ${box.v} differs from the poster box ${box.i}`);
  if (box.cls > 0.0005) f(`hero layout shift ${box.cls.toFixed(4)} while the film fades in (want 0)`);
  // boton pausar/reproducir: visible con la pelicula, 44x44, sin tapar H1, boton de WhatsApp, etiqueta, avance, cabecera ni boton redondo
  const pb = await page.evaluate(() => {
    const b = document.querySelector('[data-rc-pause]'); if (!b || b.hidden) return null;
    const r = e => { const q = e.getBoundingClientRect(); return { l: q.left, t: q.top, r: q.right, b: q.bottom }; };
    const txt = e => { const g = document.createRange(); g.selectNodeContents(e); return r(g); };
    const lab = document.querySelector('[data-rc-label].is-active'), fab = document.querySelector('.wa-fab');
    const q = b.getBoundingClientRect(), hit = document.elementFromPoint((q.left + q.right) / 2, (q.top + q.bottom) / 2);
    return { box: r(b), name: b.textContent.trim(), focusable: b.tabIndex >= 0, h1: txt(document.querySelector('.rc-copy h1')), cta: r(document.querySelector('.rc-copy a[data-wa="hero"]')),
      label: lab ? txt(lab) : null, progress: r(document.querySelector('.rc-progress')), header: r(document.querySelector('.site-header')),
      fab: fab && getComputedStyle(fab).display !== 'none' ? r(fab) : null, plane: r(document.querySelector('[data-rc-plane]')), hit: !!hit && (hit === b || b.contains(hit)) };
  });
  if (!pb) f('no visible pause button while the film plays');
  else {
    const w = pb.box.r - pb.box.l, h = pb.box.b - pb.box.t;
    if (w < 44 || h < 44) f(`pause button ${Math.round(w)}x${Math.round(h)} (min 44x44)`);
    if (pb.name !== 'Pausar el video' || !pb.focusable || !pb.hit) f(`pause button name "${pb.name}", focusable ${pb.focusable}, on top ${pb.hit}`);
    for (const k of ['h1', 'cta', 'label', 'progress', 'header', 'fab']) if (pb[k] && overlaps(pb.box, pb[k])) f(`pause button overlaps ${k}`);
    if (pb.box.l < pb.plane.l || pb.box.r > pb.plane.r || pb.box.t < pb.plane.t || pb.box.b > pb.plane.b) f('pause button is not on the film');
  }
  await page.screenshot({ path: join(shots, `${tag}-start.png`) });
  if (full) {
    // bucle: cerca del final, da la vuelta sola; la etiqueta vuelve a "Terreno"
    await seekTo(page, st.d - 0.9);
    try { await page.waitForFunction(() => { const v = document.querySelector('video'); return v.currentTime < 1.5 && v.currentTime > 0.05 && !v.ended; }, null, { timeout: 8000, polling: 40 }); } catch { f('the film did not wrap around by itself (loop)'); }
    await sleep(400); st = await filmState(page);
    if (st.paused) f('the film stopped after the first loop');
    if (!/01\s*\/\s*05\s*Terreno/.test(st.labels.join('|')) || st.labels.length !== 1) f(`label after the wrap should be 01/05 Terreno, got ${JSON.stringify(st.labels)}`);
    if (st.segs.slice(1).some(v => v > 0.05)) f(`segments after the wrap not reset: ${st.segs}`);
    if (count('loop') !== 1) f(`loop beacon sent ${count('loop')} times (want 1)`);
    // etiqueta y avance segun el tiempo: cue + 0.5 s
    for (let i = 0; i < CUES.length; i++) {
      await seekTo(page, CUES[i][1] + 0.5); await sleep(450); st = await filmState(page);
      const idx = cueIndexAt(st.t), exp = `0${idx + 1}/05${CUES[idx][0]}`.replace(/\s+/g, '');
      if (idx !== i) f(`cue ${i + 1}: seeked to ${(CUES[i][1] + 0.5).toFixed(2)} s but the video is at ${st.t.toFixed(2)} s`);
      if (st.labels.length !== 1 || st.labels[0].replace(/\s+/g, '') !== exp) f(`at ${st.t.toFixed(2)} s the label is ${JSON.stringify(st.labels)}, expected ${exp}`);
      const next = i < 4 ? CUES[i + 1][1] : 15.0, fill = Math.min(1, (st.t - CUES[i][1]) / (next - CUES[i][1]));
      st.segs.forEach((v, k) => { const w = k < i ? 1 : k === i ? fill : 0; if (Math.abs(v - w) > 0.12) f(`at ${st.t.toFixed(2)} s segment ${k + 1} is filled ${v.toFixed(2)}, expected about ${w.toFixed(2)}`); });
      if (i === 0 || i === 3) await page.screenshot({ path: join(shots, `${tag}-cue${i + 1}.png`) });
    }
    // pausa fuera de vista y al volver
    await page.evaluate(() => { const h = document.querySelector('[data-rc-hero]'); window.scrollTo({ top: h.getBoundingClientRect().bottom + scrollY + 40, behavior: 'instant' }); });
    await sleep(700); const p1 = await filmState(page); await sleep(500); const p2 = await filmState(page);
    if (!p1.paused || Math.abs(p2.t - p1.t) > 0.02) f('the film keeps playing with the hero fully out of view');
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await sleep(900); const p3 = await filmState(page); await sleep(500); const p4 = await filmState(page);
    if (p3.paused || p4.t === p3.t) f('the film did not resume when the hero came back into view');
    // pestana oculta
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await sleep(500);
    const h1 = await filmState(page); await sleep(400); const h2 = await filmState(page);
    if (!h1.paused || Math.abs(h2.t - h1.t) > 0.02) f('the film keeps playing with the tab hidden');
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await sleep(900);
    const h3 = await filmState(page); await sleep(400); const h4 = await filmState(page);
    if (h3.paused || h4.t === h3.t) f('the film did not resume when the tab came back');
    if (count('film') !== 1 || count('loop') !== 1) f(`beacons after pause/resume: film ${count('film')}, loop ${count('loop')} (want 1 each)`);
    // pausa del visitante: se mantiene al salir y volver a la vista y al ocultar y mostrar la pestana; el teclado la quita
    if (pb) {
      const name = () => page.evaluate(() => document.querySelector('[data-rc-pause]').textContent.trim());
      await page.click('[data-rc-pause]'); await sleep(400);
      const u1 = await filmState(page); await sleep(400); const u2 = await filmState(page);
      if (!u1.paused || Math.abs(u2.t - u1.t) > 0.02) f('the pause button did not pause the film');
      if (await name() !== 'Reproducir el video') f(`paused: button name is "${await name()}" (want "Reproducir el video")`);
      await page.screenshot({ path: join(shots, `${tag}-paused.png`) });
      await page.evaluate(() => { const h = document.querySelector('[data-rc-hero]'); window.scrollTo({ top: h.getBoundingClientRect().bottom + scrollY + 40, behavior: 'instant' }); }); await sleep(600);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await sleep(900);
      await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await sleep(300);
      await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await sleep(900);
      const u3 = await filmState(page);
      if (!u3.paused || Math.abs(u3.t - u2.t) > 0.02) f('a user pause was undone by scrolling back or by the tab coming back');
      await page.focus('[data-rc-pause]'); await page.keyboard.press('Enter'); await sleep(700);
      const u4 = await filmState(page); await sleep(400); const u5 = await filmState(page);
      if (u4.paused || u5.t === u4.t) f('Enter on the button did not resume the film');
      if (await name() !== 'Pausar el video') f(`playing again: button name is "${await name()}" (want "Pausar el video")`);
    }
  }
  // contraste del texto blanco sobre cada cuadro: en cada cue y barrido cada 2,5 s
  const times = [...CUES.map(c => c[1] + 0.5), ...Array.from({ length: 7 }, (_, i) => 0.25 + i * 2.5)];
  await page.evaluate(() => document.querySelector('video').pause());
  let worst = 99;
  for (const t of times) {
    await seekTo(page, t); await sleep(220);
    const c = await contrastAt(page, f, `t=${t.toFixed(2)}s`); worst = Math.min(worst, c.deck);
    if (CUES.some(q => Math.abs(q[1] + 0.5 - t) < 1e-6)) await page.screenshot({ path: join(shots, `${tag}-t${t.toFixed(1)}.png`) });
  }
  if (VERBOSE) console.log(`${where}: worst deck contrast ${worst.toFixed(2)}`);
  errs.forEach(e => f(e));
  await ctx.close();
  summary.push(`${n === 0 ? 'PASS' : 'FAIL'}  ${where}  start, ${full ? 'loop, cues, pause/resume, ' : ''}contrast (worst deck ${worst.toFixed(1)}:1)  (${n} findings)`);
}

// Sin pelicula: mp4 bloqueados, movimiento reducido, ahorro de datos, 2g y sin scripts. Queda la imagen y "05/05 Terminaciones" con los segmentos llenos.
async function runFilmNoVideo(vw, vh, kind, br) {
  const where = `/ ${vw}x${vh} film: ${kind}`; let n = 0; const f = m => { n++; fail.push(`${where}: ${m}`); };
  const { ctx, page, errs } = await open(vw, vh, kind === 'reduced' ? { reducedMotion: 'reduce' } : {}, br, kind === 'blocked');
  if (kind === 'nojs') await page.route('**/*.js*', route => route.abort());
  if (kind === 'blocked') await page.route(/\.mp4/, route => route.abort());
  if (['saveData', '2g', 'slow-2g', '3g'].includes(kind)) await page.addInitScript(k => Object.defineProperty(navigator, 'connection', { value: k === 'saveData' ? { saveData: true, effectiveType: '4g' } : { saveData: false, effectiveType: k }, configurable: true }), kind);
  const reqs = mp4Requests(page);
  await page.goto(base + '/', { waitUntil: 'load' });
  await sleep(kind === 'blocked' ? 3500 : 3000);
  if (kind !== 'blocked' && reqs.length) f(`requested ${reqs.join(' ')}`);
  const st = await page.evaluate(() => {
    const act = [...document.querySelectorAll('[data-rc-label]')].filter(e => e.classList.contains('is-active') && +getComputedStyle(e).opacity > 0.9).map(e => e.textContent.replace(/\s+/g, ' ').trim());
    const segs = [...document.querySelectorAll('[data-rc-seg] i')].map(i => { const m = getComputedStyle(i).transform.match(/matrix\(([^,]+)/); return m ? +m[1] : 1; });
    const img = document.querySelector('.rc-plane img'), b = img.getBoundingClientRect();
    const note = [...document.querySelectorAll('.rc-note')].some(e => e.getBoundingClientRect().height > 0 && /ilustrativa/.test(e.textContent));
    return { vids: document.querySelectorAll('video').length, pause: !!document.querySelector('[data-rc-pause]:not([hidden])'), act, segs, poster: /recorrido-5-terminaciones/.test(img.currentSrc) && img.complete && b.width > 100, note, list: getComputedStyle(document.querySelector('.rc-fallback')).display !== 'none', hscroll: document.documentElement.scrollWidth > innerWidth + 1 };
  });
  if (st.vids) f(`${st.vids} <video> elements left`);
  if (st.pause) f('the pause button is shown without a film');
  if (!st.poster) f('the finished-house poster is not shown');
  if (st.act.length !== 1 || !/05\s*\/\s*05\s*Terminaciones/.test(st.act[0])) f(`label should be 05/05 Terminaciones, got ${JSON.stringify(st.act)}`);
  if (st.segs.length !== 5 || st.segs.some(v => v < 0.99)) f(`segments should all be full: ${st.segs}`);
  if (!st.note) f('the illustrative line is not visible');
  if (st.hscroll) f('horizontal scroll');
  const fv = await firstViewport(page);
  if (!fv.h1.ok || fv.h1.covered || !fv.wa.ok || fv.wa.covered) f(`H1 or WhatsApp button not within the first viewport ${JSON.stringify(fv)}`);
  if (kind === 'reduced') {
    if (!st.list) f('reduced motion: the five-stills row is not shown');
    await page.evaluate(() => document.querySelector('.rc-list').scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.waitForFunction(() => [...document.querySelectorAll('.rc-list img')].every(i => i.complete && i.naturalWidth > 0), null, { timeout: 8000 }).catch(() => f('the five stills did not load'));
    if (await page.evaluate(() => document.querySelectorAll('.rc-list li').length) !== 5) f('five stills expected');
  } else if (st.list) f('the five-stills row is shown without reduced motion');
  await page.screenshot({ path: join(shots, `film-${vw}x${vh}-${kind}.png`) });
  errs.filter(e => kind !== 'nojs' || !/ERR_FAILED|hero.js|site.js/.test(e)).forEach(e => f(e));
  await ctx.close();
  summary.push(`${n === 0 ? 'PASS' : 'FAIL'}  ${where}  (${n} findings)`);
}

function filmJobs(jobs, only) {
  if (only && only !== 'film') return;
  for (const [vw, vh] of VIEWPORTS) jobs.push([`film layout ${vw}x${vh}`, br => runFilmLayout(vw, vh, br)]);
  for (const [vw, vh, kind] of [[390, 844, 'reduced'], [1366, 768, 'reduced'], [1366, 768, 'saveData'], [390, 844, 'saveData'], [1366, 768, '2g'], [1366, 768, 'slow-2g'], [390, 844, '3g'], [390, 844, 'blocked'], [1366, 768, 'blocked'], [1366, 768, 'nojs']]) jobs.push([`film ${kind} ${vw}x${vh}`, br => runFilmNoVideo(vw, vh, kind, br)]);
}
function filmVideoJobs(jobs, only) {
  if (only && only !== 'film') return;
  for (const [vw, vh, full] of [[390, 844, true], [1366, 768, true], [768, 1024, false], [1920, 1080, false], [2560, 1440, false], [320, 568, false]]) jobs.push([`film video ${vw}x${vh}`, br => runFilmVideo(vw, vh, br, full)]);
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
  filmJobs(jobs, only);
  const guard = (name, fn, br) => Promise.race([fn(br), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout (150 s)')), 150000))]).catch(e => { fail.push(`${name}: ${e.message}`); summary.push(`FAIL  ${name}  (${e.message})`); });
  if (VIDEO) { videoJobs(jobs, only); filmVideoJobs(jobs, only); } else if (!only || only === 'video' || only === 'film') summary.push('SKIPPED  video checks (no H.264 in this browser): film start, cues, loop, pause, contrast; scroll intro, scrub sweep, failure fallbacks, door clip');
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
