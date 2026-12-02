/* Hero "recorrido" de Obra. Dos modos, elegidos por el HTML (cfg.mode):
   - "film" ("/"): bloque de una pantalla; una pelicula en bucle (escena "film") sobre la casa terminada. Sin scroll ligado.
   - "scroll" ("/recorrido/"): core con escenario fijo (progreso, bucle, medicion, movimiento reducido) + escenas "stills" y "video".
   Compartido: geometria del plano, carga con watchdog, capacidades, medicion.
   En "scroll" cada elemento visual es una funcion pura del progreso 0..1: corre hacia atras igual que hacia adelante.
   El scroll es el nativo: nunca se llama a preventDefault ni se bloquea el body. Todo texto vive en el HTML / JSON. */
(() => {
  'use strict';
  const root = document.querySelector('[data-rc-hero]');
  if (!root) return;
  let cfg;
  try { cfg = JSON.parse(root.querySelector('[data-rc-config]').textContent); } catch (e) { return; }

  const MODE = cfg.mode === 'film' ? 'film' : 'scroll';
  const $ = sel => root.querySelector(sel);
  const el = {
    track: $('[data-rc-track]'), stage: $('[data-rc-stage]'), plane: $('[data-rc-plane]'),
    copy: $('[data-rc-copy]'), copyIn: $('.rc-copy-in'), scrim: $('[data-rc-scrim]'), hud: $('[data-rc-hud]'),
    end: $('[data-rc-end]'),
    labels: [...root.querySelectorAll('[data-rc-label]')], segs: [...root.querySelectorAll('[data-rc-seg]')],
  };
  if (!el.stage || !el.plane || (MODE === 'scroll' && !el.track)) return;

  // Sin overflow-x:clip no se puede devolver a body su comportamiento sticky (ver hero.css): el hero queda en modo simple. Solo "scroll".
  const canSticky = MODE === 'scroll' && !!(window.CSS && CSS.supports && CSS.supports('overflow-x', 'clip'));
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
  const scrubIds = scrub.map(c => c.id);
  const introIds = (cfg.clips || []).filter(c => c.mode === 'play' && !c.on && c.src).map(c => c.id); // clips "play" encadenados al cargar
  const doorClip = (cfg.clips || []).find(c => c.on === 'click' && c.src);                           // clip "play" del clic (opcional)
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

  // ---------- Compartido por las escenas de video (modos "film" y "scroll") ----------
  const conn = navigator.connection || {};
  const videoWanted = () => !conn.saveData && !/^(slow-2g|2g|3g)$/.test(conn.effectiveType || ''); // 3g como 2g: solo la imagen
  const canPlayH264 = () => !!document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"');
  let quality = ''; // 1080, 720 o 540 (telefonos: pantalla chica o escenario angosto): se decide una sola vez
  const pickQuality = () => quality || (quality = Math.min(screen.width, screen.height) < 600 || el.stage.clientWidth < 760 ? '540'
    : Math.min(screen.width, screen.height) > 767 && el.stage.clientWidth > 1280 && el.stage.clientWidth * (window.devicePixelRatio || 1) > 1400 ? '1080' : '720');
  const pickFile = f => f[pickQuality()] || f['720'] || f['1080'] || f['540']; // un archivo que falta en el JSON: el mas cercano

  // <video> de fondo: muted y playsinline como propiedad Y atributo, antes de src (iOS); sin controles, PiP ni cast.
  function newVideo() {
    const v = document.createElement('video');
    v.muted = true; v.defaultMuted = true; v.setAttribute('muted', '');
    v.playsInline = true; v.setAttribute('playsinline', '');
    v.disablePictureInPicture = true; v.setAttribute('disablepictureinpicture', '');
    v.disableRemotePlayback = true; v.setAttribute('disableremoteplayback', '');
    v.controls = false; v.preload = 'auto'; v.tabIndex = -1; v.setAttribute('aria-hidden', 'true');
    v.className = 'rc-vid';
    return v;
  }
  // Una carga: lista con canplaythrough (o canplay y 3 s de gracia: iOS ignora preload); falla con error o con el watchdog (timeout ms).
  function loadMedia(v, url, timeout) {
    return new Promise(resolve => {
      let timers = [];
      const done = ok => { timers.forEach(clearTimeout); ['canplaythrough', 'canplay', 'error'].forEach(t => v.removeEventListener(t, on[t])); resolve(ok); };
      const on = { canplaythrough: () => done(true), canplay: () => timers.push(setTimeout(() => done(true), 3000)), error: () => done(false) };
      for (const t in on) v.addEventListener(t, on[t]);
      timers.push(setTimeout(() => done(false), timeout));
      v.src = url;
      v.load(); // iOS no carga solo con preload
    });
  }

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
      play() { return Promise.resolve(false); }, // sin video no hay clips que reproducir
      stop() { /* nada en marcha */ },
      fallback() { return null; },
      destroy() { alive = false; layers.forEach((l, i) => { if (i > 0 && l.el) l.el.remove(); }); },
    };
  }

  // =====================================================================
  // Escena "video": mp4 sobre las imagenes. Las imagenes quedan SIEMPRE debajo (la escena "stills" va dentro), asi que un
  // clip que falla, tarda o aun no hizo el seek deja ver la imagen o el fundido de siempre, nunca el fondo.
  //  - clips "scrub" (mp4 all-intra): currentTime sale del progreso, con meseta en los dos extremos de cada ventana.
  //  - clips "play": la intro al cargar (encadenados) y el clip del clic (la puerta), a velocidad suavizada.
  // Nunca hay mas de MAX_VIDEOS elementos <video> vivos; los clips se piden de a uno (la red no se reparte).
  // =====================================================================
  const MAX_VIDEOS = 3, RAMP = 1.2; // RAMP: segundos de clip que dura la rampa de velocidad (1x -> rate -> 1x)
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function createVideoScene(config) {
    const base = createStillsScene(config);
    const clips = {}; (config.clips || []).forEach(c => { clips[c.id] = c; });
    const mediaBase = config.mediaBase || '';
    const loadTimeout = (config.scene || {}).loadTimeout || 12000;
    const state = {};      // id -> 'ready' (cargado al menos una vez) | 'failed'
    const vids = new Map(); // id -> { id, clip, v, ok, loading, on, want, p }
    let ctx = { introPossible: () => false, endShown: () => false, ready() {}, failed() {}, degrade() {} };
    let alive = true, started = false, queue = Promise.resolve(), playing = null, cur = 0, lastKey = '';

    const setOn = (e, on) => { if (!!e.on !== on) { e.on = on; e.v.classList.toggle('is-on', on); } };

    function makeVideo(e) {
      const v = newVideo(), c = e.clip;
      v.style.zIndex = String(c.mode === 'scrub' ? 10 : c.on ? 40 : 30 - introIds.indexOf(c.id)); // intro: el primero encima del segundo
      const first = (config.stills || []).find(s => s.id === (c.stills || {}).start);
      if (c.mode === 'play' && first && !stageIds.includes(first.id)) v.poster = first.src + '-' + (pickQuality() === '1080' ? 1920 : 960) + '.webp'; // primer cuadro sin capa propia: el fundido arranca sobre la imagen
      v.addEventListener('seeked', () => pump(e));
      return v;
    }

    const tryLoad = e => { // sin src (clip no publicado): falla sin pedir nada y la etapa usa el fundido de fotos
      const f = e.clip.src || {}, file = pickFile(f);
      return file ? loadMedia(e.v, mediaBase + file, loadTimeout) : Promise.resolve(false);
    };

    async function run(e) {
      if (!alive || vids.get(e.id) !== e) return null;
      e.v = makeVideo(e); el.plane.appendChild(e.v);
      let ok = false;
      for (let n = 0; n < 2 && !ok && alive; n++) { if (n) await sleep(1500); ok = await tryLoad(e); }
      if (!alive || vids.get(e.id) !== e) return null;
      e.loading = false;
      const sk = e.v.seekable;
      if (ok && e.clip.mode === 'scrub' && !(sk.length && sk.end(sk.length - 1) >= e.v.duration - 0.1)) ok = false; // sin Range en el servidor no hay seek: se queda la imagen
      if (!ok) {
        state[e.id] = 'failed'; release(e.id); ctx.failed(e.id);
        if (introIds.concat(scrubIds).every(id => state[id] === 'failed')) ctx.degrade();
        reconcile(); return null;
      }
      state[e.id] = 'ready'; e.ok = true; ctx.ready(e.id); reconcile(); requestRender();
      return e;
    }

    function attach(id) {
      const have = vids.get(id);
      if (have) return have.p;
      const clip = clips[id];
      if (!alive || !clip || state[id] === 'failed' || vids.size >= MAX_VIDEOS) return Promise.resolve(null);
      const e = { id, clip, v: null, ok: false, loading: true, on: false, want: null, p: null };
      vids.set(id, e);
      return (e.p = queue = queue.then(() => run(e)));
    }
    function release(id) {
      const e = vids.get(id); if (!e) return;
      vids.delete(id);
      if (e.v) { e.v.pause(); e.v.removeAttribute('src'); e.v.load(); e.v.remove(); }
    }

    // Quien debe estar vivo: lo que suena, la intro mientras sea posible, el clip actual con sus vecinos y la puerta en la tarjeta final.
    function needed() {
      const ids = new Set(playing ? playing.ids : []);
      if (ctx.introPossible()) introIds.forEach(id => ids.add(id));
      [cur, cur + 1, cur - 1].forEach(k => { if (scrubIds[k]) ids.add(scrubIds[k]); });
      if (doorClip && ctx.endShown()) ids.add(doorClip.id);
      return [...ids].filter(id => state[id] !== 'failed').slice(0, MAX_VIDEOS);
    }
    function reconcile() {
      if (!alive || !started) return;
      const need = needed();
      [...vids].forEach(([id, e]) => { if (!need.includes(id) && !e.loading) release(id); }); // una carga en curso no se corta
      need.forEach(id => { if (!vids.has(id)) attach(id); });
    }

    // Seek: nunca uno nuevo mientras hay otro en curso; el ultimo objetivo se aplica en 'seeked'. Medio fotograma de tolerancia.
    function pump(e) {
      if (!e.ok || e.v.seeking || e.want === null) return;
      const t = e.want; e.want = null;
      if (Math.abs(t - e.v.currentTime) >= 0.5 / (e.clip.fps || 24)) e.v.currentTime = t;
    }

    function rateAt(v, clip, rampIn, rampOut) {
      const R = clip.rate || 1;
      if (!clip.easeRate) return R;
      let k = 1;
      if (rampIn) k = Math.min(k, smooth(v.currentTime / RAMP));
      if (rampOut) k = Math.min(k, smooth(((v.duration || 5) - v.currentTime) / RAMP));
      return clamp(1 + (R - 1) * k, 0.5, 4);
    }
    // Reproduce un clip hasta 'ended'. false si se corta (stop) o si el navegador rechaza el autoplay.
    function playOne(run, e, rampIn, rampOut) {
      return new Promise(resolve => {
        const v = e.v; let raf = 0;
        const end = ok => { cancelAnimationFrame(raf); v.removeEventListener('ended', onEnd); run.abort = null; resolve(ok); };
        const onEnd = () => end(true);
        const setRate = () => { try { v.playbackRate = rateAt(v, e.clip, rampIn, rampOut); } catch (x) { /* velocidad no admitida: se queda la anterior */ } };
        const tick = () => { setRate(); raf = requestAnimationFrame(tick); };
        v.addEventListener('ended', onEnd);
        run.abort = () => { v.pause(); end(false); };
        setRate();
        const pr = v.play();
        if (pr && pr.then) pr.then(() => { raf = requestAnimationFrame(tick); }, () => end(false));
        else raf = requestAnimationFrame(tick);
      });
    }
    const rewind = v => (v.currentTime > 0.001 ? new Promise(r => { v.addEventListener('seeked', r, { once: true }); v.currentTime = 0; }) : Promise.resolve());

    function halt() {
      if (playing) { const r = playing; playing = null; r.stopped = true; if (r.abort) r.abort(); }
      vids.forEach(e => { if (e.v && e.clip.mode === 'play') { e.v.pause(); e.v.classList.remove('is-fade'); setOn(e, false); } });
    }
    function stop() { halt(); reconcile(); }
    function dispose() { alive = false; halt(); [...vids.keys()].forEach(release); }

    return {
      // Primero las imagenes (base), luego los clips de a uno: intro (si sigue posible), scrub en orden y la puerta al ver la tarjeta final.
      async preload(config, pctx) {
        ctx = Object.assign(ctx, pctx);
        await base.preload(config, pctx);
        if (!alive) return;
        if (!canPlayH264()) { ctx.degrade(); return; }
        started = true; reconcile();
        for (const id of introIds.concat(scrubIds)) {
          if (!alive) return;
          if (state[id] || (introIds.includes(id) && !ctx.introPossible())) continue;
          if (vids.has(id)) await vids.get(id).p; else await attach(id);
          reconcile();
        }
        if (doorClip) { await ctx.whenEnd(); if (alive) { await attach(doorClip.id); reconcile(); } }
      },
      render(p) {
        base.render(p);
        if (!started) return;
        scrub.forEach((c, i) => { if (p >= c.progress[0] - 1e-6) cur = i; });
        scrub.forEach((c, i) => {
          const e = vids.get(c.id); if (!e) return;
          const t = win(i, p);
          e.want = (Math.round(t * (c.frames - 1)) + 0.5) / c.fps; // centro del fotograma: el seek no cae en el vecino
          pump(e);
          if (e.ok) setOn(e, t > 0 && t < 1); // en los extremos (t = 0 o 1) se ve la imagen: los fotogramas de borde son las imagenes
        });
        const key = cur + ':' + ctx.introPossible() + ':' + ctx.endShown();
        if (key !== lastKey) { lastKey = key; reconcile(); }
      },
      onStep(i, dir) { base.onStep(i, dir); },
      // Intro (clips encadenados desde id) o clip del clic. Resuelve true al llegar al ultimo cuadro; false si se corta o falla.
      async play(id) {
        const first = clips[id];
        if (!alive || !first || !started) return false;
        halt();
        const run = { ids: first.on ? [id] : introIds.slice(introIds.indexOf(id)), stopped: false, abort: null };
        playing = run; reconcile();
        const ents = await Promise.all(run.ids.map(attach));
        if (run.stopped) return false;
        if (ents.some(e => !e)) { stop(); return false; }
        await Promise.all(ents.map(e => rewind(e.v)));
        if (run.stopped) return false;
        ents.slice(1).forEach(e => setOn(e, true));        // los siguientes quedan debajo, ya con su primer cuadro: el empalme no deja hueco
        if (!first.on) ents[0].v.classList.add('is-fade'); // la intro entra con un fundido corto desde la imagen
        setOn(ents[0], true);
        for (let i = 0; i < ents.length; i++) {
          if (!await playOne(run, ents[i], i === 0, i === ents.length - 1) || run.stopped) { if (!run.stopped) stop(); return false; }
          if (i < ents.length - 1) { ents[i].v.classList.remove('is-fade'); setOn(ents[i], false); }
        }
        if (!first.on) { playing = null; ents.forEach(e => { e.v.classList.remove('is-fade'); setOn(e, false); }); reconcile(); } // la intro termina sobre la imagen 1
        else playing = null;                                                                                                      // la puerta se queda en su ultimo cuadro
        return true;
      },
      stop,
      fallback() { dispose(); return base; },
      destroy() { dispose(); base.destroy(); },
    };
  }

  // =====================================================================
  // Escena "film": una pelicula en bucle sobre la imagen de la casa terminada (la imagen queda siempre debajo).
  //  - preload: crea el <video> (solo tras window load), lo carga con watchdog y resuelve true si puede reproducirse entera.
  //  - play: arranca o reanuda; el primer arranque abre el fundido imagen -> video cuando ya corre (se oculta el salto del final al principio).
  //  - stop: pausa. fallback / destroy: quitan el <video>; queda la imagen. Un rechazo de play() o un arranque que se atasca hacen lo mismo.
  // El tiempo del video sale por ctx.frame (por fotograma si hay requestVideoFrameCallback, si no por rAF).
  // =====================================================================
  function createFilmScene(config) {
    const film = config.film || {};
    const loadTimeout = film.loadTimeout || 12000;
    let v = null, ready = false, begun = false, alive = true, gen = 0;
    let ctx = { frame() {}, begun() {}, degrade() {} };

    const drop = () => { alive = false; gen++; if (v) { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); v = null; } };
    const fail = () => { drop(); ctx.degrade(); };
    const schedule = f => (v.requestVideoFrameCallback ? v.requestVideoFrameCallback(() => f()) : requestAnimationFrame(f));

    return {
      async preload(config, pctx) {
        ctx = Object.assign(ctx, pctx);
        if (!canPlayH264()) return false;
        v = newVideo(); v.classList.add('is-film'); v.loop = film.loop !== false;
        el.plane.appendChild(v);
        const f = film.src || {};
        ready = await loadMedia(v, (config.mediaBase || '') + pickFile(f), loadTimeout);
        if (alive && !ready) drop();
        return alive && ready;
      },
      render() { /* la pelicula corre sola: no hay nada que dibujar por progreso */ },
      onStep() { /* las etapas cambian con el tiempo del video (ctx.frame) */ },
      async play() {
        if (!alive || !ready) return false;
        const g = ++gen;
        const ok = await Promise.race([v.play().then(() => true, () => false), sleep(loadTimeout).then(() => false)]);
        if (!alive || g !== gen) return false; // pausada o quitada mientras arrancaba
        if (!ok) { fail(); return false; }
        if (!begun) { begun = true; v.classList.add('is-on'); ctx.begun(); }
        const frame = () => { if (!alive || g !== gen) return; ctx.frame(v.currentTime, v.duration); schedule(frame); };
        schedule(frame);
        return true;
      },
      stop() { gen++; if (v && !v.paused) v.pause(); },
      fallback() { drop(); return null; },
      destroy() { drop(); },
    };
  }

  // ---- Registro de escenas -------------------------------------------------
  const scenes = { stills: createStillsScene, video: createVideoScene, film: createFilmScene };
  const makeScene = () => (scenes[MODE === 'film' ? 'film' : videoWanted() ? (cfg.scene || {}).type : 'stills'] || scenes.stills)(cfg);

  // =====================================================================
  // Core del modo "film": un bloque normal, sin escenario fijo ni scroll ligado (el scroll es siempre el del navegador).
  // Tras window load pide la pelicula y la deja sonar en bucle; se pausa cuando el hero sale de la vista o la pestana se oculta.
  // La etiqueta y el avance de etapa salen del tiempo del video por los cues. Sin pelicula (movimiento reducido, ahorro de datos,
  // red lenta, sin H.264, error o espera larga) queda la imagen de la casa terminada y la etiqueta "05/05 Terminaciones" llena.
  // =====================================================================
  function initFilm() {
    const film = cfg.film || {};
    const cues = film.cues || [], loopFade = film.loopFade || Infinity;
    const live = root.querySelector('.rc-hud-top');
    const fills = el.segs.map(() => 1);
    let active = el.labels.length - 1, scene = null, loaded = false, started = false, inView = true, prevT = 0;
    // El plano lo cubre el CSS (object-fit: cover, igual que el recorte 16:9 del escenario fijo): recolocarlo con JS movería el plano tras el primer pintado (CLS).
    if (stageCfg.focusPortrait != null) root.style.setProperty('--rc-focus', String(stageCfg.focusPortrait * 100) + '%');

    // Etiqueta activa y relleno de cada segmento para el tiempo t del video (d: su duracion).
    function renderHud(t, d) {
      const back = t >= loopFade + ((d || loopFade) - loopFade) / 2; // a mitad del fundido de vuelta ya se ve el principio
      let idx = 0; cues.forEach((c, i) => { if (!back && t >= c.at - 1e-6) idx = i; });
      if (idx !== active) { el.labels[active].classList.remove('is-active'); el.labels[idx].classList.add('is-active'); active = idx; }
      el.segs.forEach((seg, k) => {
        const a = cues[k].at, b = cues[k + 1] ? cues[k + 1].at : loopFade;
        const f = back ? 0 : clamp((t - a) / (b - a));
        if (Math.abs(f - fills[k]) > 0.002 || f === 0 || f === 1) { fills[k] = f; seg.firstElementChild.nextElementSibling.style.transform = 'scaleX(' + f.toFixed(3) + ')'; }
      });
    }
    // Solo la imagen: ultima etapa, los cinco segmentos llenos (es lo que dice el CSS sin estilos en linea).
    function posterHud() {
      el.labels.forEach((n, i) => n.classList.toggle('is-active', i === el.labels.length - 1)); active = el.labels.length - 1;
      el.segs.forEach((seg, k) => { fills[k] = 1; seg.firstElementChild.nextElementSibling.style.removeProperty('transform'); });
    }
    // Boton pausar/reproducir (WCAG 2.2.2): solo existe mientras hay pelicula. La pausa del visitante manda: ni volver a la
    // vista ni volver a la pestana la reanudan. El texto de cada estado viene del HTML (data-label-*).
    const pauseBtn = $('[data-rc-pause]'), pauseName = pauseBtn && pauseBtn.querySelector('.rc-sr');
    let userPaused = false;
    function setPauseBtn(show) {
      if (!pauseBtn) return;
      pauseBtn.hidden = !show;
      pauseBtn.classList.toggle('is-paused', userPaused);
      pauseName.textContent = pauseBtn.getAttribute(userPaused ? 'data-label-play' : 'data-label-pause');
    }
    const dropScene = () => { const s = scene; scene = null; loaded = false; if (s) s.fallback(); posterHud(); userPaused = false; setPauseBtn(false); };
    const sync = () => { if (scene && loaded) { if (inView && !document.hidden && !userPaused) scene.play(); else scene.stop(); } };
    if (pauseBtn) pauseBtn.addEventListener('click', () => { if (!scene || !loaded) return; userPaused = !userPaused; setPauseBtn(true); sync(); });
    const sceneCtx = {
      begun: () => { emit('film'); setPauseBtn(true); },
      frame: (t, d) => { if (prevT > d - 1.5 && t < prevT - 1) emit('loop'); prevT = t; renderHud(t, d); }, // 'loop': primera vuelta completa
      degrade: dropScene,
    };

    function start() {
      if (started || document.readyState !== 'complete') return;
      started = true;
      if (mqReduce.matches || !videoWanted()) return;
      const s = scene = makeScene();
      (window.requestIdleCallback || (f => setTimeout(f, 200)))(() => {
        if (scene !== s) return;
        s.preload(cfg, sceneCtx).then(ok => { if (scene !== s) return; if (ok) { loaded = true; sync(); } else dropScene(); });
      });
    }

    if ('IntersectionObserver' in window) new IntersectionObserver(es => { inView = es[es.length - 1].isIntersecting; sync(); }).observe(root);
    document.addEventListener('visibilitychange', sync);
    const onReduce = () => { if (mqReduce.matches) dropScene(); };
    if (mqReduce.addEventListener) mqReduce.addEventListener('change', onReduce); else if (mqReduce.addListener) mqReduce.addListener(onReduce);
    addEventListener('load', start);
    start();
  }

  // =====================================================================
  // Core
  // =====================================================================
  if (MODE === 'film') { initFilm(); return; } // el modo "film" no usa nada de lo que sigue (escenario fijo, scroll, intro, puerta)

  let restored = false, pinned = false, scene = null, p = 0, rendered = -1, target = 0, raf = 0, last = 0, step = -1, loadStarted = false, endShown = false;
  let introDone = false, introActive = false, introY = 0, doorState = '', doorY = 0, endResolve = null, introTimer = 0;
  const endReached = new Promise(r => { endResolve = r; });
  const readyIds = new Set(); // clips verificados (el boton de la puerta solo aparece si su clip esta listo)
  const doorBtn = $('[data-rc-door]');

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
    const hudVis = Math.max(introActive ? 1 : 0, smooth((p - 0.09) / 0.05)); // etiqueta y avance aparecen cuando el texto ya se fue (y durante la intro: "Terreno")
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
    if (nowEnd) endResolve();
    updateDoor();
    rendered = p;
  }

  // ---------- Intro y clip del clic ----------
  // La intro corre una vez por visita, solo si el visitante sigue arriba cuando los dos clips estan listos; cualquier scroll la corta.
  function updateDoor() { if (doorBtn) doorBtn.hidden = !(pinned && endShown && !doorState && doorClip && readyIds.has(doorClip.id)); }
  function endIntro() {
    if (!introActive) return;
    introActive = false; requestRender();
    clearTimeout(introTimer); introTimer = setTimeout(() => root.classList.remove('is-intro'), 450); // deja terminar el fundido del HUD
  }
  function abortIntro() { if (!introActive) return; if (scene) scene.stop(); endIntro(); if (pinned) snapNow(); }
  function tryIntro() {
    if (introDone || !scene || !introIds.length || !introIds.every(id => readyIds.has(id)) || readTarget() >= 0.02) return;
    introDone = introActive = true; introY = scrollY;
    clearTimeout(introTimer); root.classList.add('is-intro'); requestRender();
    const s = scene;
    s.play(introIds[0]).then(() => { if (scene === s) endIntro(); });
  }
  function resetDoor() { if (!doorState) return; doorState = ''; if (scene) scene.stop(); updateDoor(); }
  if (doorBtn) doorBtn.addEventListener('click', () => {
    if (doorState || !scene) return;
    doorState = 'playing'; doorY = scrollY; emit(doorClip.id);
    const s = scene;
    el.end.querySelector('.btn-primary').focus({ preventScroll: true }); // el boton se oculta: el foco pasa al principal
    updateDoor();
    s.play(doorClip.id).then(ok => { if (scene !== s) return; if (ok) doorState = 'held'; else resetDoor(); });
  });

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
    const s = scene;
    const sceneCtx = {
      current: () => Math.max(0, step),
      introPossible: () => !introDone && target < 0.02,
      endShown: () => endShown, whenEnd: () => endReached,
      ready: id => { readyIds.add(id); tryIntro(); updateDoor(); },
      failed: id => { readyIds.delete(id); updateDoor(); },
      degrade: () => { if (scene !== s) return; const f = s.fallback(); if (f) { scene = f; requestRender(); } }, // sin video: la escena de imagenes, igual que sin clips
    };
    (window.requestIdleCallback || (f => setTimeout(f, 200)))(() => { if (scene === s) s.preload(cfg, sceneCtx); });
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
    introActive = false; doorState = ''; clearTimeout(introTimer); root.classList.remove('is-intro'); updateDoor();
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
  addEventListener('scroll', () => {
    request(); saveY();
    if (introActive && Math.abs(scrollY - introY) > 1) abortIntro();
    if (doorState && Math.abs(scrollY - doorY) > 6) resetDoor();
  }, { passive: true });
  addEventListener('pagehide', saveY);
  addEventListener('resize', onResize);
  addEventListener('orientationchange', onResize);
  addEventListener('pageshow', e => { if (e.persisted) evaluate(); });
  addEventListener('load', startLoading);
  if (mqReduce.addEventListener) mqReduce.addEventListener('change', evaluate); else if (mqReduce.addListener) mqReduce.addListener(evaluate);
  evaluate();
  startLoading();
})();
