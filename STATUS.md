# STATUS: obra.com.py

Updated 2026-12-01. Work: animated hero ("recorrido"). Branch `claude/hero-recorrido-20261201`,
PR https://github.com/antonmarklundcom/obra/pull/30 (open, NOT merged).

## Done
- Checkout at `C:\Projects\obra`, registered in `C:/operation manuals/PROJECTS.json`.
- Stills: 10 jobs, 20 credits of the 60 cap. Video: 9 jobs on Kling 4.0, 168.75 credits of
  the 250 cap. Every job, prompt, URL and cost: `docs/hero/manifest.json`.
- Homepage hero (changed 2026-12-01 after Anton's review: the scroll-driven version was too slow):
  a normal one-screen hero with ONE film that plays by itself and loops (16 s: plot from the
  air, descent, the four stages, finished house). Cut from the existing clips, no new credits.
  - First paint: same H1, same offer line, WhatsApp button; the still is the finished house.
    No video element and no video request before the page has loaded.
  - Desktop: the film plays behind the copy. Phones and portrait tablets: the film is a full
    16:9 band under the header and the copy sits below it (on 320x568 the band is cropped 5:2).
  - A small label shows the current stage as the film plays.
  - No video for reduced motion, save-data, slow connections or when it fails: the still stays.
  - Events through t.php: hero_step with p=film (film started) and p=loop (first full loop).
- /recorrido/ (noindex, not in the sitemap, nothing links to it) keeps the scroll-driven
  version: intro, four scrubbed stages, end card, door clip.
- Checks on 2026-12-01 on the final files: bash tools/verify.sh green including Playwright;
  node tools/hero-audit.mjs PASS (video checks ran in Chrome with H.264).
- Recordings of the real page: audit-shots/hero/record-phone-390.mp4 and
  record-desktop-1366.mp4 (node tools/hero-record.mjs makes them again;
  --path=/recorrido/ records the scroll version).

## Running now
- Nothing. Waiting for Anton to watch the recordings.

## Needs Anton
1. Watch the film hero (recordings, or http://127.0.0.1:8080/ on the laptop) and say: go, or
   what to change. The film can be re-cut at no cost (shorter, faster, other order).
2. Media host. The homepage needs only the film (6 MB at 720p, 12 MB at 1080p); /recorrido/
   needs the 14 clip files (about 74 MB). obra.com.py uses Hostinger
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
