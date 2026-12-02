#!/usr/bin/env node
// Puerta de calidad local (sin CI). La llaman tools/verify.sh y tools/verify.ps1.
//  1. php -l en cada archivo PHP
//  2. rutas: sitemap 200 sin avisos PHP, 301 heredados, rutas bloqueadas 404
//  3. formulario: matriz de docs/archive/IMPROVE-PLAN.md §5.2 con OBRA_CRM_MOCK=success|fail|sin definir
//  4. check-wa  5. audit + seo-diff contra docs/audit/audit-before.json  6. pw-check (Playwright)
// Opciones: --skip-pw (sin Playwright), --php=<ruta a php>
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtempSync, readdirSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const PHP = (args.find(a => a.startsWith('--php=')) || '').slice(6) || process.env.PHP || 'php';
const OK = '595992279599';
const results = []; const servers = []; const storeOf = {};
const step = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Cada servidor tiene su propio OBRA_STORAGE temporal: eventos, leads pendientes y limites no se mezclan entre casos.
async function server(port, env = {}) {
  const store = env.OBRA_STORAGE || mkdtempSync(join(tmpdir(), `obra-store-${port}-`));
  const p = spawn(PHP, ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, env: { ...process.env, OBRA_LOCAL_CONFIG: '0', OBRA_CRM_MOCK: '', ...env, OBRA_STORAGE: store }, stdio: 'ignore' });
  servers.push(p);
  const base = `http://127.0.0.1:${port}`;
  storeOf[base] = store;
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/robots.txt'); return base; } catch { await sleep(100); } }
  throw new Error(`php -S on ${port} did not start`);
}
const node = (script, a) => spawnSync(process.execPath, [join(root, 'tools', script), ...a], { cwd: root, encoding: 'utf8' });

try {
  // 1. Sintaxis PHP
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*.php'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  const bad = files.filter(f => spawnSync(PHP, ['-l', f], { cwd: root, encoding: 'utf8' }).status !== 0);
  step('php -l', bad.length === 0, `${files.length} files${bad.length ? ', errors: ' + bad.join(' ') : ''}`);

  // Fechas de contenido: cada servicio, especialidad y guia necesita 'updated' (YYYY-MM-DD, no futura) para el lastmod del sitemap.
  const dates = JSON.parse(execFileSync(PHP, ['-r', `require 'app/helpers.php'; $c = require 'app/content.php'; $o = [];
    foreach ($c['services'] as $s => $p) { $o['/' . $s . '/'] = $p['updated'] ?? ''; }
    foreach ($c['children'] as $h => $ps) { foreach ($ps as $s => $p) { $o['/' . $h . '/' . $s . '/'] = $p['updated'] ?? ''; } }
    foreach ($c['guides'] as $s => $p) { $o['guide:' . $s] = $p['updated'] ?? ''; }
    echo json_encode($o);`], { cwd: root, encoding: 'utf8', env: { ...process.env, OBRA_LOCAL_CONFIG: '0' } }));
  const today = new Date().toISOString().slice(0, 10);
  const badDates = Object.entries(dates).filter(([, d]) => !/^\d{4}-\d{2}-\d{2}$/.test(d) || d > today).map(([p, d]) => `${p} "${d}"`);
  step('content dates', badDates.length === 0, `${Object.keys(dates).length} pages with 'updated'` + (badDates.length ? '\n      ' + badDates.join('\n      ') : ''));

  // PHPStan nivel 6 (tools/phpstan.neon). Opcional: tools/phpstan.phar no se versiona.
  // Descarga: curl -sSL -o tools/phpstan.phar https://github.com/phpstan/phpstan/releases/latest/download/phpstan.phar
  if (existsSync(join(root, 'tools', 'phpstan.phar'))) {
    const ps = spawnSync(PHP, [join(root, 'tools', 'phpstan.phar'), 'analyse', '-c', join(root, 'tools', 'phpstan.neon'), '--no-progress', '--error-format=raw', '--memory-limit=1G'], { cwd: root, encoding: 'utf8' });
    step('phpstan', ps.status === 0, ps.status === 0 ? 'level 6, no errors' : (ps.stdout + ps.stderr).trim().split('\n').filter(l => /\.php:\d+:/.test(l)).slice(0, 30).join('\n      '));
  } else step('phpstan', true, 'skipped: tools/phpstan.phar not present (download command in tools/phpstan.neon)');

  const base = await server(8090);
  const referenceImages = node('check-reference-images.mjs', [base]);
  step('reference-images', referenceImages.status === 0, (referenceImages.stdout + referenceImages.stderr).trim());

  // 2. Rutas
  const sm = await (await fetch(base + '/sitemap.xml')).text();
  const paths = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]).pathname);
  const routeFail = [];
  for (const p of paths) {
    const r = await fetch(base + p, { redirect: 'manual' });
    const html = await r.text();
    if (r.status !== 200) routeFail.push(`${p} ${r.status}`);
    if (/(Warning|Notice|Deprecated|Fatal error|Parse error):/.test(html)) routeFail.push(`${p} PHP warning in output`);
    if (!/<\/html>\s*$/.test(html)) routeFail.push(`${p} page truncated (PHP fatal error after output started?)`);
  }
  // Marcador de despliegue: debe servirse como archivo estatico (lo comprueba tambien la produccion tras cada deploy).
  const ver = await fetch(base + '/version.txt');
  if (ver.status !== 200 || !/^live-check r\d{8} obra\s*$/.test(await ver.text())) routeFail.push('/version.txt missing or malformed');
  const legacy = JSON.parse(execFileSync(PHP, ['-r', "require 'app/routes.php'; echo json_encode(obra_legacy_redirects());"], { cwd: root, encoding: 'utf8' }));
  legacy['/piscinas'] = '/piscinas/'; legacy['/sitemap.php'] = '/sitemap.xml';
  for (const [from, to] of Object.entries(legacy)) {
    const r = await fetch(base + from, { redirect: 'manual' });
    if (r.status !== 301 || r.headers.get('location') !== to) routeFail.push(`${from} -> ${r.status} ${r.headers.get('location')} (want 301 ${to})`);
  }
  // /storage/: el router local devuelve 404; el "Require all denied" de storage/.htaccess solo aplica en Apache y no se prueba aqui.
  for (const p of ['/app/', '/app/helpers.php', '/config/', '/config/site.php', '/docs/', '/tools/', '/storage/', '/storage/events-2026-01.log', '/no-existe/', '/CLAUDE.md', '/README.md', '/STATUS.md', '/readme.MD']) {
    const r = await fetch(base + p, { redirect: 'manual' });
    if (r.status !== 404) routeFail.push(`${p} ${r.status} (want 404)`);
  }
  const fg = await fetch(base + '/form.php', { redirect: 'manual' });
  if (fg.status !== 405) routeFail.push(`GET /form.php ${fg.status} (want 405)`);
  step('routes', routeFail.length === 0, `${paths.length} sitemap URLs 200, ${Object.keys(legacy).length} 301s, blocked 404` + (routeFail.length ? '\n      ' + routeFail.join('\n      ') : ''));

  // 3. Formulario
  const formFail = []; let formCases = 0;
  const valid = { name: 'Prueba QA', phone: '0981 123 456', service: 'piscinas', location: 'Luque', terrain: 'si', financing: 'propios', message: 'Prueba automatica del formulario, sin datos reales.', consent: '1', return_path: '/cotizar/', origin_path: '/piscinas/chicas/', placement: 'form', started_at: String(Math.floor(Date.now() / 1000) - 30) };
  // Cada envio abre antes /cotizar/ para obtener la cookie de sesion y el token CSRF del HTML.
  // keepLimit: false borra el contador del limite de envios (la matriz manda muchos POST desde la misma IP).
  const post = async (b, data, { token = true, keepLimit = false, headers = {} } = {}) => {
    const g = await fetch(b + '/cotizar/');
    const cookie = (g.headers.get('set-cookie') || '').split(';')[0];
    const csrf = ((await g.text()).match(/name="csrf" value="([a-f0-9]{32})"/) || [])[1] || '';
    if (!keepLimit) rmSync(join(storeOf[b], 'ratelimit'), { recursive: true, force: true });
    const body = new URLSearchParams(token ? { csrf, ...data } : data).toString();
    const r = await fetch(b + '/form.php', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie, ...headers }, body });
    formCases++;
    return { status: r.status, location: r.headers.get('location') || '', cookie: (r.headers.get('set-cookie') || '').split(';')[0] || cookie };
  };
  const pending = b => { const d = join(storeOf[b], 'leads-pending'); return existsSync(d) ? readdirSync(d).filter(f => f.endsWith('.json')) : []; };
  for (const mock of ['success', 'fail', '']) {
    const b = await server(8091 + ['success', 'fail', ''].indexOf(mock), { OBRA_CRM_MOCK: mock });
    const tag = `mock=${mock || 'unset'}`;
    const r = await post(b, valid);
    if (r.status !== 303 || !/^\/gracias\/\?recibo=[a-f0-9]{32}$/.test(r.location)) formFail.push(`${tag} valid -> ${r.status} ${r.location.slice(0, 60)}`);
    else {
      const receipt = await (await fetch(b + r.location, { headers: { Cookie: r.cookie } })).text();
      const state = mock === 'success' ? 'crm-confirmado' : 'sin-canales';
      if (!receipt.includes(`data-thanks="${state}"`)) formFail.push(`${tag}: incorrect delivery receipt`);
      const wa = receipt.match(/href="(https:\/\/wa\.me\/[^\"]+)"/g)?.find(v => v.includes('Prueba%20QA')) || '';
      const text = wa ? new URL(wa.slice(6, -1).replace(/&amp;/g, '&')).searchParams.get('text') || '' : '';
      if (!text.includes('Prueba QA') || !text.includes('Luque')) formFail.push(`${tag} WA text lacks lead data`);
      if (!text.includes('/piscinas/chicas/')) formFail.push(`${tag} WA text lacks origin page`);
      const forged = await (await fetch(b + '/gracias/?estado=crm-confirmado')).text();
      if (forged.includes('data-thanks="crm-confirmado"')) formFail.push(`${tag}: GET query can forge successful delivery`);
    }
    // Leads que el CRM no acepta quedan en storage/leads-pending/ y tools/replay-leads.php los reenvia.
    const spooled = pending(b);
    if (mock === 'success' && spooled.length !== 0) formFail.push(`${tag}: ${spooled.length} pending lead files (want 0)`);
    if (mock === 'fail') {
      if (spooled.length !== 1 || !/^[a-f0-9]{32}\.json$/.test(spooled[0] || '')) formFail.push(`${tag}: ${spooled.length} pending lead files (want 1)`);
      const keep = spawnSync(PHP, ['tools/replay-leads.php'], { cwd: root, encoding: 'utf8', env: { ...process.env, OBRA_LOCAL_CONFIG: '0', OBRA_STORAGE: storeOf[b], OBRA_CRM_MOCK: 'fail' } });
      if (keep.status !== 1 || pending(b).length !== 1) formFail.push(`replay with failing CRM: exit ${keep.status}, ${pending(b).length} files left (want 1, 1)`);
      const replay = spawnSync(PHP, ['tools/replay-leads.php'], { cwd: root, encoding: 'utf8', env: { ...process.env, OBRA_LOCAL_CONFIG: '0', OBRA_STORAGE: storeOf[b], OBRA_CRM_MOCK: 'success' } });
      if (replay.status !== 0 || pending(b).length !== 0) formFail.push(`replay-leads: exit ${replay.status}, ${pending(b).length} files left (want 0, 0) ${(replay.stdout + replay.stderr).trim()}`);
    }
    if (mock !== 'success') continue;
    const noToken = await post(b, valid, { token: false });
    if (noToken.status !== 303 || noToken.location !== '/cotizar/?error=tiempo') formFail.push(`missing csrf -> ${noToken.status} ${noToken.location}`);
    const badToken = await post(b, { ...valid, csrf: '0'.repeat(32) }, { token: false });
    if (badToken.location !== '/cotizar/?error=tiempo') formFail.push(`wrong csrf -> ${badToken.status} ${badToken.location}`);
    const cross = await post(b, valid, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
    if (cross.status !== 403) formFail.push(`Sec-Fetch-Site cross-site -> ${cross.status} (want 403)`);
    const sameOrigin = await post(b, valid, { headers: { 'Sec-Fetch-Site': 'same-origin' } });
    if (!sameOrigin.location.startsWith('/gracias/?recibo=')) formFail.push(`Sec-Fetch-Site same-origin -> ${sameOrigin.status} ${sameOrigin.location}`);
    const limited = [];
    for (let i = 0; i < 6; i++) limited.push((await post(b, valid, { keepLimit: i > 0 })).location);
    if (limited.slice(0, 5).some(l => !l.startsWith('/gracias/?recibo=')) || limited[5] !== '/cotizar/?error=tiempo') formFail.push(`rate limit (5 per 10 min): ${limited.map(l => l.slice(0, 18)).join(' | ')}`);
    const hp = await post(b, { ...valid, website: 'spam' });
    if (hp.status !== 303 || hp.location !== '/gracias/') formFail.push(`honeypot -> ${hp.location}`);
    const fast = await post(b, { ...valid, started_at: String(Math.floor(Date.now() / 1000)) });
    if (!/error=tiempo/.test(fast.location)) formFail.push(`too fast -> ${fast.location}`);
    for (const k of ['name', 'phone', 'service', 'location', 'message', 'consent']) {
      const d = { ...valid }; delete d[k];
      const m = await post(b, d);
      if (m.status !== 303 || !/^\/cotizar\/\?error=campos/.test(m.location)) formFail.push(`missing ${k} -> ${m.location}`);
      else if (k !== 'service' && !/servicio=piscinas/.test(m.location)) formFail.push(`missing ${k}: service not kept (${m.location})`);
      if (k === 'phone') {
        const returned = await (await fetch(b + m.location, { headers: { Cookie: m.cookie } })).text();
        if (!returned.includes('value="Prueba QA"') || !returned.includes('Prueba automatica del formulario, sin datos reales.') || !returned.includes('id="error-phone"')) formFail.push('validation loses values or field error');
      }
    }
    const foreign = await post(b, { ...valid, phone: '+1 202 555 0147' });
    if (!/error=campos/.test(foreign.location)) formFail.push(`non-PY phone -> ${foreign.location}`);
    const evil = await post(b, { ...valid, name: '', return_path: 'https://evil.example/' });
    if (!evil.location.startsWith('/cotizar/?error=campos')) formFail.push(`off-site return_path -> ${evil.location}`);
    // Terreno y financiacion son opcionales para toda consulta, pero un valor fuera de la lista sigue siendo error.
    for (const k of ['terrain', 'financing']) {
      const bad = await post(b, { ...valid, [k]: 'cualquiera' });
      if (!/^\/cotizar\/\?error=campos/.test(bad.location)) formFail.push(`invalid ${k} -> ${bad.location}`);
    }
    const bare = { ...valid }; delete bare.terrain; delete bare.financing;
    const bareSent = await post(b, bare);
    if (!/^\/gracias\/\?recibo=[a-f0-9]{32}$/.test(bareSent.location)) formFail.push(`without terrain/financing -> ${bareSent.location}`);
    else {
      const bareReceipt = await (await fetch(b + bareSent.location, { headers: { Cookie: bareSent.cookie } })).text();
      const bareWa = bareReceipt.match(/href="(https:\/\/wa\.me\/[^\"]+)"/g)?.find(v => v.includes('Prueba%20QA')) || '';
      const bareText = bareWa ? new URL(bareWa.slice(6, -1).replace(/&amp;/g, '&')).searchParams.get('text') || '' : '';
      if (!bareReceipt.includes('data-thanks="crm-confirmado"') || !bareText.includes('Luque') || /Terreno:|Financiación:/.test(bareText)) formFail.push('submit without terrain/financing: wrong receipt or WA text keeps empty lines');
    }
    const small = { ...valid, service: 'techos', specialty: 'goteras', origin_path: '/techos/goteras/' };
    delete small.terrain; delete small.financing;
    const repair = await post(b, small);
    if (!repair.location.startsWith('/gracias/?recibo=')) formFail.push('repair wrongly requires terrain/financing');
    const repairReceipt = await (await fetch(b + repair.location, { headers: { Cookie: repair.cookie } })).text();
    if (!repairReceipt.includes('Goteras%20y%20filtraciones')) formFail.push('specialty not retained in WhatsApp handoff');
    const xss = await post(b, { ...valid, name: '<script>alert(1)</script>', phone: '' });
    const xssPage = await (await fetch(b + xss.location, { headers: { Cookie: xss.cookie } })).text();
    if (xssPage.includes('<script>alert(1)</script>') || !xssPage.includes('&lt;script&gt;')) formFail.push('restored input not HTML escaped');
  }
  step('form matrix', formFail.length === 0, `${formCases} cases` + (formFail.length ? '\n      ' + formFail.join('\n      ') : ''));

  // 3b. Medicion propia: /t.php guarda eventos sin datos personales y /stats.php exige token
  const evFail = [];
  const store = mkdtempSync(join(tmpdir(), 'obra-events-'));
  const TOKEN = 'verify-token-0123456789';
  const eb = await server(8094, { OBRA_STORAGE: store, OBRA_STATS_TOKEN: TOKEN, OBRA_CRM_MOCK: 'success' });
  const ua = { 'User-Agent': 'Mozilla/5.0 (verify)' };
  const beacon = (body, headers = ua) => fetch(eb + '/t.php', { method: 'POST', headers, body });
  if ((await beacon(JSON.stringify({ e: 'whatsapp_click', p: 'hero', u: '/quinchos/', s: 'quinchos' }))).status !== 204) evFail.push('t.php valid != 204');
  await beacon(JSON.stringify({ e: 'whatsapp_click', p: 'hero', u: '/x/', s: '' }), { 'User-Agent': 'Googlebot/2.1' });
  if ((await beacon(JSON.stringify({ e: 'hero_step', p: 'fundacion', u: '/', s: '' }))).status !== 204) evFail.push('t.php hero_step != 204');
  await beacon(JSON.stringify({ e: 'hack', p: 'x', u: '/x/', s: '' }));
  await beacon(JSON.stringify({ e: 'hero_stepx', p: 'fundacion', u: '/', s: '' }));
  await beacon(JSON.stringify({ e: 'form_lead', p: 'x', u: '/x/', s: '' }));
  await beacon(JSON.stringify({ e: 'tel_click', p: '', u: 'https://evil.example/', s: '' }));
  if ((await fetch(eb + '/t.php')).status !== 405) evFail.push('GET /t.php != 405');
  await post(eb, valid);
  if ((await beacon(JSON.stringify({ e: 'page_view', p: '', u: '/x/', s: '' }), { ...ua, 'Sec-Fetch-Site': 'cross-site' })).status !== 204) evFail.push('t.php cross-site != 204');
  const logs = readdirSync(store).filter(f => f.startsWith('events-'));
  const logText = logs.length ? readFileSync(join(store, logs[0]), 'utf8') : '';
  const logLines = logText.split('\n').filter(Boolean);
  if (logLines.length !== 5) evFail.push(`log lines ${logLines.length} (want 5: click + hero_step + valid attempt + confirmed lead + CRM delivery)`);
  if (!/hero_step\tfundacion\t\/\t/.test(logText)) evFail.push('hero_step line missing');
  if (/hero_stepx|\thack\t/.test(logText)) evFail.push('unknown event was logged');
  if (!/whatsapp_click\thero\t\/quinchos\/\tquinchos/.test(logText)) evFail.push('click line missing');
  if (!/form_lead\tform\t\/piscinas\/chicas\/\tpiscinas/.test(logText)) evFail.push('form_lead line missing');
  if (/(\d{1,3}\.){3}\d{1,3}|Mozilla|Googlebot/.test(logText)) evFail.push('log contains IP or user agent');
  // /stats.php: login por POST (el token nunca va en la URL), sesion de 1 hora, 404 sin sesion.
  const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
  const stGet = await fetch(eb + '/stats.php');
  if (stGet.status !== 404 || (stGet.headers.get('referrer-policy') || '') !== 'no-referrer') evFail.push(`stats GET without session -> ${stGet.status} ${stGet.headers.get('referrer-policy')}`);
  if (!(await stGet.text()).includes('type="password" name="token"')) evFail.push('stats login form missing');
  if ((await fetch(eb + `/stats.php?token=${TOKEN}`)).status !== 404) evFail.push('stats still accepts ?token= in the URL');
  if ((await fetch(eb + '/stats.php', { method: 'POST', redirect: 'manual', headers: form, body: 'token=wrong' })).status !== 404) evFail.push('stats wrong token != 404');
  writeFileSync(join(store, 'events-2020-01.log'), '2020-01-01\tpage_view\t\t/x/\t\n');
  const login = await fetch(eb + '/stats.php', { method: 'POST', redirect: 'manual', headers: form, body: `token=${TOKEN}` });
  const sid = (login.headers.get('set-cookie') || '').split(';')[0];
  if (login.status !== 303 || !sid) evFail.push(`stats login -> ${login.status} (want 303 with session cookie)`);
  const st = await fetch(eb + '/stats.php', { headers: { Cookie: sid } });
  if (st.status !== 200 || !(await st.text()).includes('whatsapp_click')) evFail.push('stats with session lacks data');
  if (existsSync(join(store, 'events-2020-01.log'))) evFail.push('stats did not delete a log older than 13 months');
  const st13 = await fetch(eb + '/stats.php?meses=13', { headers: { Cookie: sid } });
  if (st13.status !== 200 || !(await st13.text()).includes('<strong>13 meses</strong>')) evFail.push('stats ?meses=13 failed');
  const nb = await server(8095, { OBRA_STORAGE: store });
  if ((await fetch(nb + '/stats.php', { method: 'POST', redirect: 'manual', headers: form, body: `token=${TOKEN}` })).status !== 404) evFail.push('stats without configured token != 404');
  // Limite de t.php: 60 eventos cada 10 minutos por IP; el resto responde 204 sin registrar.
  const rb = await server(8096);
  for (let i = 0; i < 61; i++) await fetch(rb + '/t.php', { method: 'POST', headers: ua, body: JSON.stringify({ e: 'page_view', p: '', u: '/casas/', s: '' }) });
  const rlog = readdirSync(storeOf[rb]).filter(f => f.startsWith('events-'));
  const rlines = rlog.length ? readFileSync(join(storeOf[rb], rlog[0]), 'utf8').split('\n').filter(Boolean).length : 0;
  if (rlines !== 60) evFail.push(`t.php rate limit: ${rlines} lines after 61 beacons (want 60)`);
  const rdir = join(storeOf[rb], 'ratelimit');
  if (!existsSync(rdir) || readdirSync(rdir).some(f => !/^[a-f0-9]{64}$/.test(f))) evFail.push('rate limit files missing or not named by hash');
  if ((await fetch(nb + '/storage/')).status !== 404 && (await fetch(nb + '/storage/.gitkeep')).status === 200) evFail.push('storage/ served');
  step('events', evFail.length === 0, 'own analytics (t.php, stats.php)' + (evFail.length ? '\n      ' + evFail.join('\n      ') : ''));

  // 4. WhatsApp
  const wa = node('check-wa.mjs', [base]);
  step('check-wa', wa.status === 0, (wa.stdout + wa.stderr).trim().split('\n').join('\n      '));

  // 5. Auditoria + seo-diff
  const auditFile = join(mkdtempSync(join(tmpdir(), 'obra-verify-')), 'audit-after.json');
  const au = node('audit.mjs', [base, 'https://obra.com.py', auditFile]);
  step('audit', au.status === 0, (au.stdout + au.stderr).trim());
  const sc = node('seo-check.mjs', [auditFile]);
  step('seo-check', sc.status === 0, (sc.stdout + sc.stderr).trim().split('\n').join('\n      '));
  const sd = node('seo-diff.mjs', [join(root, 'docs/audit/audit-before.json'), auditFile]);
  step('seo-diff', sd.status === 0, (sd.stdout + sd.stderr).trim().split('\n').join('\n      '));

  // 6. Playwright
  if (args.includes('--skip-pw')) step('pw-check', true, 'skipped (--skip-pw)');
  else {
    const pw = node('pw-check.mjs', [base, `--shots=${join(root, 'audit-shots')}`]);
    step('pw-check', pw.status === 0, (pw.stdout + pw.stderr).trim().split('\n').slice(0, 40).join('\n      '));
  }
} catch (e) {
  step('verify', false, e.message);
} finally {
  servers.forEach(s => s.kill());
}
const failed = results.filter(r => !r.ok);
console.log(failed.length ? `\nVERIFY FAILED: ${failed.map(r => r.name).join(', ')}` : '\nVERIFY GREEN');
process.exit(failed.length ? 1 : 0);
