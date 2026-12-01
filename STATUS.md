# STATUS: obra.com.py

Updated 2026-12-01. Work: animated hero ("recorrido"). Branch `claude/hero-recorrido-20261201`,
PR https://github.com/antonmarklundcom/obra/pull/30 (open, NOT merged).

## Done
- Checkout at `C:\Projects\obra`, registered in `C:/operation manuals/PROJECTS.json`.
- Stills: 10 jobs, 20 credits of the 60 cap. Video: 9 jobs on Kling 4.0, 168.75 credits of
  the 250 cap. Every job, prompt, URL and cost: `docs/hero/manifest.json`.
- Homepage hero and `/recorrido/` (noindex, not in the sitemap):
  - First paint: same H1, same offer line, WhatsApp button, over the still-1 poster.
    No video element and no video request before the page has loaded.
  - Intro plays once on load (aerial view, then descent to the fixed view) at about 2.8x.
  - Scroll scrubs four time-lapse clips: Limpieza y nivelación, Fundación, Estructura,
    Terminaciones. About four screens. Native scroll, forwards and backwards.
  - End card "Quiero construir" plus an optional "Ver la entrada" clip (camera to the door,
    door opens).
  - Phones: same 16:9 clips at 720p cropped to cover; the sticky bottom bar stays visible.
  - Fallbacks: a clip that fails keeps the stills dissolve for its stage; reduced motion,
    save-data, slow connections, no JS and very short screens (320x568) get stills only.
  - Events: `hero_step` per stage and for the door clip, through `t.php`.
- Checks on 2026-12-01 with the real clips: `bash tools/verify.sh` green including Playwright;
  `node tools/hero-audit.mjs` PASS (video checks ran in Chrome with H.264).
- Recordings of the real page: `audit-shots/hero/record-phone-390.mp4` and
  `record-desktop-1366.mp4` (`node tools/hero-record.mjs` makes them again).

## Running now
- Nothing. Waiting for Anton to watch the recordings.

## Needs Anton
1. Watch the two recordings and say: go, or what to change. Two things to look at:
   - Estructura: brick gable walls go up before the roof (two attempts gave the same).
   - Door clip: the roof shifts briefly mid-glide (attempt 2 of 3 is in use).
2. Media host for the clips (about 31 MB at 720p plus 51 MB at 1080p). obra.com.py uses Hostinger
   nameservers, so an R2 custom domain under obra.com.py is not possible today, and no `R2_*`
   variables are set. Choose: (a) R2 bucket `obra-images` on a domain that is already on
   Cloudflare, or (b) ship the clips inside the Hostinger zip. The clips are not in git until
   this is decided, so the PR must not be merged before it.
3. Proof line next to the button: a real one, or it stays hidden (`cta.proof` in
   `app/hero/recorrido.json` is `[COMPLETAR]`).
4. After merge: upload the zip to `public_html` (path is added here when it is built).

## Next step
- After Anton's go and the host decision: upload or track the clips, set `mediaBase`, re-run
  both gates, merge PR 30, build the zip with `node tools/package.mjs`.

## Notes
- Not tested: Safari, Firefox, real iOS and Android devices.
- The site header was not sticky anywhere (`overflow-x:hidden` on `html` and `body`).
  It is fixed on the two hero pages only. A site-wide fix is one line in `site.css`.
- `router.php` (local dev only, not shipped) now answers Range requests for mp4, which
  Chrome needs to seek. Hostinger's Apache does this by itself.
- "Fjordlund" could not be found in the MotionSites library; see `HANDOFF.md`.
