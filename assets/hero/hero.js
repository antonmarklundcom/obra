/* Hero "recorrido" de Obra.
   Core (geometria del escenario, progreso, bucle, carga, medicion, movimiento reducido) + escena "stills".
   Cada elemento visual es una funcion pura del progreso 0..1: corre hacia atras igual que hacia adelante.
   El scroll es el nativo: nunca se llama a preventDefault ni se bloquea el body. Todo texto vive en el HTML / JSON. */
(() => {
  'use strict';
  const root = document.querySelector('[data-rc-hero]');
  if (!root) return;
  let cfg;
  try { cfg = JSON.parse(root.querySelector('[data-rc-config]').textContent); } catch (e) { return; }

  const $ = sel => root.querySelector(sel);
  const el = {
    track: $('[data-rc-track]'), stage: $('[data-rc-stage]'), plane: $('[data-rc-plane]'),
    copy: $('[data-rc-copy]'), copyIn: $('.rc-copy-in'), scrim: $('[data-rc-scrim]'), hud: $('[data-rc-hud]'),
    end: $('[data-rc-end]'),
    labels: [...root.querySelectorAll('[data-rc-label]')], segs: [...root.querySelectorAll('[data-rc-seg]')],
  };
  if (!el.track || !el.stage || !el.plane) return;

  // Sin overflow-x:clip no se puede devolver a body su comportamiento sticky (ver hero.css): el hero queda en modo simple.
  const canSticky = !!(window.CSS && CSS.supports && CSS.supports('overflow-x', 'clip'));
  if (canSticky) document.body.classList.add('rc-page');
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const smooth = v => { v = clamp(v); return v * v * (3 - 2 * v); }; // easing de los fundidos
  const TAU = 0.12; // constante de tiempo del suavizado (s)
  const mqReduce = matchMedia('(prefers-reduced-motion: reduce)');

  // ---------- Linea de tiempo: ventanas de fundido, una por clip "scrub" ----------
  const stageCfg = cfg.stage || {};
  const [d0, d1] = stageCfg.dissolve || [0.45, 0.8];
  const scrub = (cfg.clips || []).filter(c => c.mode === 'scrub' && Array.isArray(c.progress));
  const windows = scrub.map(c => { const w = c.progress[1] - c.progress[0]; return { id: c.id, from: c.stills.start, to: c.stills.end, a: c.progress[0] + d0 * w, b: c.progress[0] + d1 * w }; });
  const stageIds = windows.length ? [windows[0].from, ...windows.map(w => w.to)] : [];
  const steps = cfg.steps || [];
  const win = (i, p) => clamp((p - windows[i].a) / (windows[i].b - windows[i].a)); // 0..1 dentro de la ventana i

  // ---------- Medicion propia (/t.php), maximo 6 eventos por visita ----------
  const an = cfg.analytics || {};
  const sent = new Set();
  const emit = id => {
    if (sent.has(id) || sent.size >= (an.max || 6)) return;
    sent.add(id);
    try { navigator.sendBeacon('/t.php', JSON.stringify({ e: an.event || 'hero_step', p: id, u: location.pathname, s: '' })); } catch (e) { /* medir nunca rompe la pagina */ }
  };

  // =====================================================================
  // Escena "stills": las cinco imagenes alineadas al pixel, con fundido entre vecinas.
  // Interfaz (docs/hero-engine-method.md, seccion 4): preload, render, onStep, play, fallback, destroy.
  // =====================================================================
  function createStillsScene(config) {
    const byId = {}; (config.stills || []).forEach(s => { byId[s.id] = s; });
    const layers = stageIds.map((id, i) => ({ id, el: i === 0 ? el.plane.querySelector('img') : null, loaded: i === 0, op: i === 0 ? 1 : 0, shown: true }));
    let alive = true;

    const srcset = s => s.widths.map(w => s.src + '-' + w + '.webp ' + w + 'w').join(', ');
    function loadLayer(layer) {
      return new Promise(resolve => {
        const s = byId[layer.id]; if (!s || !alive) { resolve(); return; }
        const attempt = n => {
          if (!alive) { resolve(); return; }
          const img = new Image();
          img.className = 'rc-layer'; img.alt = ''; img.decoding = 'async';
          img.setAttribute('aria-hidden', 'true');
          img.width = 1920; img.height = 1080; img.sizes = (config.poster && config.poster.sizes) || '100vw';
          img.style.opacity = '0'; img.style.visibility = 'hidden'; img.style.zIndex = String(layers.indexOf(layer)); // el orden de apilado es el de la etapa, no el de llegada
          const watchdog = setTimeout(() => resolve(), 12000); // un cuadro lento no frena a los siguientes
          img.onload = () => { clearTimeout(watchdog); layer.el = img; layer.loaded = true; layer.shown = false; el.plane.appendChild(img); resolve(); requestRender(); };
          img.onerror = () => { clearTimeout(watchdog); if (n < 1) setTimeout(() => attempt(n + 1), 1500); else resolve(); };
          img.srcset = srcset(s); img.src = s.src + '-' + Math.min.apply(null, s.widths) + '.webp';
        };
        attempt(0);
      });
    }

    return {
      // El primer cuadro ya esta en el HTML; el resto se pide de a uno, en orden, tras el evento load.
      // La etapa actual primero (tras recargar a mitad de recorrido), luego las siguientes y por ultimo las anteriores.
      async preload(config, ctx) {
        const cur = Math.min(layers.length - 1, Math.max(0, ctx && ctx.current ? ctx.current() : 0));
        const order = []; for (let i = cur; i < layers.length; i++) order.push(i); for (let i = 1; i < cur; i++) order.push(i);
        for (const i of order) { if (!alive) break; if (i > 0 && !layers[i].loaded) await loadLayer(layers[i]); }
      },
      render(p) {
        // t[i]: opacidad de la capa i (fundido de la etapa i-1 a la i). Una capa sin cargar no se muestra: queda la anterior.
        let top = 0;
        const t = layers.map((l, i) => (i === 0 ? 1 : (l.loaded ? smooth(win(i - 1, p)) : 0)));
        for (let i = 1; i < layers.length; i++) if (t[i] >= 0.999) top = i;
        layers.forEach((l, i) => {
          if (!l.el) return;
          const visible = i === 0 ? top === 0 : (i >= top && (t[i] > 0 || i === top));
          const op = i === 0 ? 1 : t[i];
          if (op !== l.op) { l.op = op; l.el.style.opacity = String(Math.round(op * 1000) / 1000); }
          if (visible !== l.shown) { l.shown = visible; l.el.style.visibility = visible ? '' : 'hidden'; }
        });
      },
      onStep() { /* las imagenes no necesitan preparar nada al cambiar de etapa */ },
      play() { return Promise.resolve(); }, // clips "play" con src vacio: se omiten
      fallback() { return null; },
      destroy() { alive = false; layers.forEach((l, i) => { if (i > 0 && l.el) l.el.remove(); }); },
    };
  }

  // ---- Registro de escenas -------------------------------------------------
  // AQUI ENCHUFA LA ESCENA "video" (pasada de video): scrub por currentTime sobre mp4 all-intra y clips "play"
  // encadenados, con fallback() hacia la escena "stills". No hay codigo de video en esta pasada.
  //   scenes.video = config => ({ preload, render, onStep, play, fallback: () => scenes.stills(config), destroy });
  const scenes = { stills: createStillsScene };
  const makeScene = () => (scenes[(cfg.scene || {}).type] || scenes.stills)(cfg);

  // =====================================================================
  // Core
  // =====================================================================
  let restored = false, pinned = false, scene = null, p = 0, rendered = -1, target = 0, raf = 0, last = 0, step = -1, loadStarted = false, endShown = false;

  const stageHeight = () => (pinned ? el.stage.clientHeight : (parseFloat(getComputedStyle(el.stage).minHeight) || el.stage.clientHeight));

  // Plano 16:9 que cubre el escenario, centrado (focusPortrait: reparto horizontal del recorte en vertical).
  function layout() {
    const sw = el.stage.clientWidth, sh = el.stage.clientHeight, ar = (stageCfg.plane || [16, 9]).reduce((a, b) => a / b);
    const pw = Math.max(sw, sh * ar), ph = pw / ar;
    const focus = stageCfg.focusPortrait == null ? 0.5 : stageCfg.focusPortrait;
    el.plane.style.width = pw + 'px'; el.plane.style.height = ph + 'px';
    el.plane.style.left = (sw - pw) * focus + 'px'; el.plane.style.top = (sh - ph) * 0.5 + 'px';
  }

  function readTarget() {
    const r = el.track.getBoundingClientRect();
    const head = parseFloat(getComputedStyle(el.stage).top) || 0;
    const dist = r.height - el.stage.offsetHeight;
    return dist > 0 ? clamp((head - r.top) / dist) : 0;
  }

  function setVis(node, vis, showClass) {
    if (!node) return;
    node.style.opacity = String(Math.round(vis * 1000) / 1000);
    node.style.visibility = vis < 0.01 ? 'hidden' : 'visible';
    if (showClass) node.classList.toggle(showClass, vis >= 0.5);
  }

  // Todo lo visible es funcion pura de p.
  function render(snap) {
    scene.render(p, 0);
    const copyVis = 1 - smooth((p - 0.03) / 0.08);            // el texto se va entre ~0.03 y ~0.11
    el.copy.style.opacity = String(Math.round(copyVis * 1000) / 1000);
    el.copy.style.transform = 'translate3d(0,' + (-(1 - copyVis) * 36).toFixed(1) + 'px,0)';
    el.copy.style.visibility = copyVis < 0.02 ? 'hidden' : '';
    el.scrim.style.opacity = String(Math.round(copyVis * 1000) / 1000);
    const hudVis = smooth((p - 0.09) / 0.05);                   // etiqueta y avance aparecen cuando el texto ya se fue
    setVis(el.hud, hudVis);
    // Etiquetas: la saliente se apaga en la primera mitad del fundido y la entrante aparece en la segunda.
    el.labels.forEach((node, k) => {
      let o = 1;
      if (windows.length) {
        if (k > 0) o = Math.min(o, smooth(win(k - 1, p) * 2 - 1));
        if (k < windows.length) o = Math.min(o, 1 - smooth(win(k, p) * 2));
      }
      node.style.opacity = String(Math.round(o * 1000) / 1000);
    });
    el.segs.forEach((seg, k) => {
      const a = steps[k] ? steps[k].at : 0, b = steps[k + 1] ? steps[k + 1].at : 1;
      seg.firstElementChild.nextElementSibling.style.transform = 'scaleX(' + clamp((p - a) / (b - a)).toFixed(4) + ')';
    });
    const show = (cfg.cards && cfg.cards[0] && cfg.cards[0].show) || 0.97;
    setVis(el.end, smooth((p - (show - 0.03)) / 0.03));
    // Etapa actual y eventos
    let idx = 0; steps.forEach((s, i) => { if (p >= s.at - 1e-6) idx = i; });
    if (idx !== step) {
      const prev = step; step = idx;
      el.segs.forEach((seg, k) => { if (k === idx) seg.setAttribute('aria-current', 'step'); else seg.removeAttribute('aria-current'); });
      scene.onStep(idx, idx > prev ? 1 : -1);
      if (snap || prev < 0) { if (steps[idx]) emit(steps[idx].id); }
      else if (idx > prev) for (let i = prev + 1; i <= idx; i++) emit(steps[i].id);
    }
    const nowEnd = p >= show - 0.015;
    if (nowEnd && !endShown) emit(an.end || 'fin');
    endShown = nowEnd;
    rendered = p;
  }

  function frame(now) {
    raf = 0;
    if (!pinned) return;
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
    target = readTarget();
    const diff = target - p;
    p = Math.abs(diff) < 0.0004 ? target : p + diff * (1 - Math.exp(-dt / TAU)); // suavizado criticamente amortiguado
    if (p !== rendered) render(false);
    if (p !== target) request();
  }
  function request() { if (!raf && pinned) raf = requestAnimationFrame(frame); }
  function requestRender() { rendered = -1; request(); }
  function snapNow() { target = readTarget(); p = target; render(true); }

  function startLoading() {
    if (loadStarted || !scene || document.readyState !== 'complete') return;
    loadStarted = true;
    (window.requestIdleCallback || (f => setTimeout(f, 200)))(() => { if (scene) scene.preload(cfg, { current: () => Math.max(0, step) }); });
  }

  // Causa del salto tras recargar: el navegador restaura el scroll con el documento todavia en modo simple y, al activar
  // .is-pinned (el track pasa a ser ~5 pantallas), el anclaje de scroll lo mueve a otro punto. Se restaura a mano.
  const key = 'obra-rc-scroll:' + location.pathname;
  const navType = ((performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {}).type || '';
  let savedY = null;
  try { const v = sessionStorage.getItem(key); if (v !== null && (navType === 'reload' || navType === 'back_forward')) savedY = +v; } catch (e) { /* sin storage */ }
  const saveY = () => { try { sessionStorage.setItem(key, String(Math.round(scrollY))); } catch (e) { /* sin storage */ } };
  function restoreScroll() {
    if (location.hash.length > 1) { const t = document.getElementById(decodeURIComponent(location.hash.slice(1))); if (t) { t.scrollIntoView({ behavior: 'instant', block: 'start' }); return; } }
    if (savedY !== null && isFinite(savedY)) scrollTo({ top: savedY, behavior: 'instant' });
  }

  function enter() {
    pinned = true;
    root.classList.add('is-pinned');
    root.style.setProperty('--rc-pin', String(stageCfg.pinScreens || 4));
    scene = makeScene();
    layout();
    last = performance.now();
    if (!restored) { restored = true; if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; restoreScroll(); }
    snapNow();
    startLoading();
  }
  function leave() {
    pinned = false;
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    root.classList.remove('is-pinned');
    root.style.removeProperty('--rc-pin');
    if (scene) { scene.destroy(); scene = null; }
    loadStarted = false;
    [el.plane, el.copy, el.scrim, el.hud, el.end].forEach(n => { if (n) n.removeAttribute('style'); });
    el.labels.forEach(n => n.removeAttribute('style'));
    el.segs.forEach(s => { s.removeAttribute('aria-current'); s.firstElementChild.nextElementSibling.removeAttribute('style'); });
    step = -1; rendered = -1; endShown = false;
  }

  // Decide el modo (fijo o simple) segun movimiento reducido y tamano real del escenario.
  function evaluate() {
    const dry = !pinned;
    // Mide con el modo actual: en modo simple el min-height del escenario ya es la altura que tendria fijo.
    const ok = canSticky && !mqReduce.matches && stageHeight() >= (stageCfg.minPinnedHeight || 460) && el.copyIn.scrollHeight <= stageHeight();
    if (ok && dry) enter();
    else if (!ok && pinned) leave();
    else if (pinned) { layout(); snapNow(); }
  }

  let resizeTimer = 0;
  const onResize = () => { cancelAnimationFrame(resizeTimer); resizeTimer = requestAnimationFrame(evaluate); };
  addEventListener('scroll', () => { request(); saveY(); }, { passive: true });
  addEventListener('pagehide', saveY);
  addEventListener('resize', onResize);
  addEventListener('orientationchange', onResize);
  addEventListener('pageshow', e => { if (e.persisted) evaluate(); });
  addEventListener('load', startLoading);
  if (mqReduce.addEventListener) mqReduce.addEventListener('change', evaluate); else if (mqReduce.addListener) mqReduce.addListener(evaluate);
  evaluate();
  startLoading();
})();
