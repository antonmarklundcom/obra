#!/usr/bin/env node
// Records the hero as a visitor sees it (intro on load, scroll through the stages, door clip)
// into audit-shots/hero/record-<name>.mp4. Needs Google Chrome (H.264) and ffmpeg.
// Usage: node tools/hero-record.mjs [--path=/] [--port=8124]
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=')[1] || d;
const path = arg('path', '/');
const port = Number(arg('port', '8124'));
const out = join(root, 'audit-shots', 'hero');
mkdirSync(out, { recursive: true });

const php = spawn(process.env.PHP || 'C:/php/php.exe', ['-S', `127.0.0.1:${port}`, 'router.php'], {
  cwd: root, env: { ...process.env, OBRA_LOCAL_CONFIG: '0' }, stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(1200);

const views = [
  { name: 'phone-390', width: 390, height: 844, mobile: true },
  { name: 'desktop-1366', width: 1366, height: 768, mobile: false },
];

try {
  for (const v of views) {
    const tmp = join(out, `tmp-${v.name}`);
    rmSync(tmp, { recursive: true, force: true });
    const browser = await chromium.launch({ channel: 'chrome' });
    const ctx = await browser.newContext({
      viewport: { width: v.width, height: v.height }, deviceScaleFactor: 1,
      isMobile: v.mobile, hasTouch: v.mobile,
      recordVideo: { dir: tmp, size: { width: v.width, height: v.height } },
    });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}${path}`, { waitUntil: 'load' });
    // Intro: wait for it to start (clips must load) and then to finish.
    const started = await page.waitForFunction(() => document.querySelector('[data-rc-hero]')?.classList.contains('is-intro'), null, { timeout: 25000 }).then(() => true, () => false);
    if (started) await page.waitForFunction(() => !document.querySelector('[data-rc-hero]').classList.contains('is-intro'), null, { timeout: 25000 }).catch(() => {});
    console.log(v.name, 'intro', started ? 'played' : 'did not start');
    await sleep(1200);
    // Scroll through the pinned range at a steady pace (about 14 s), like a visitor.
    const span = await page.evaluate(() => { const t = document.querySelector('[data-rc-track]'); return t.offsetHeight - window.innerHeight; });
    const steps = 14 * 30;
    for (let i = 1; i <= steps; i++) {
      await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), Math.round((span * i) / steps) + 76);
      await sleep(33);
    }
    await sleep(1800);
    const door = page.locator('[data-rc-door]');
    if (await door.isVisible().catch(() => false)) { await door.click(); console.log(v.name, 'door clicked'); await sleep(4500); }
    else console.log(v.name, 'door button not visible');
    // Back up a little, then on to the rest of the page.
    for (let i = 0; i <= 45; i++) { await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), Math.round(span + 76 + i * 22)); await sleep(33); }
    await sleep(800);
    await ctx.close();
    await browser.close();
    const webm = readdirSync(tmp).find((f) => f.endsWith('.webm'));
    const mp4 = join(out, `record-${v.name}.mp4`);
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', join(tmp, webm), '-c:v', 'libx264', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
    renameSync(join(tmp, webm), join(out, `record-${v.name}.webm`));
    rmSync(tmp, { recursive: true, force: true });
    console.log('saved', mp4);
  }
} finally {
  php.kill();
}
