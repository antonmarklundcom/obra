# STATUS: obra.com.py

Updated 2026-12-01. Work: animated hero. PR https://github.com/antonmarklundcom/obra/pull/30 is MERGED into main
(merge commit 7452a36). NOT deployed yet: the live site changes only when the zip is uploaded.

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
- Nothing. Parked by Anton on 2026-12-01. Kickoff notes: "Parked" section in HANDOFF.md.

## Needs Anton
1. Upload `C:\Projects\obra-com-py-hostinger-ready-2026-12-01.zip` (43.7 MB, built from main
   after the merge) to `public_html` on Hostinger. It contains the homepage film (18 MB).
2. After the upload: open obra.com.py on a phone and a laptop and check that the film plays.
   Safari, Firefox and real iOS and Android devices were not tested.
3. Proof line next to the hero button: a real one, or it stays hidden (`cta.proof` in
   `app/hero/recorrido.json` is `[COMPLETAR]`).
4. Optional: a media host for the /recorrido/ clips (about 74 MB, not in git). Until then
   /recorrido/ shows the stills version on the live site. R2 needs a domain that is on
   Cloudflare (obra.com.py uses Hostinger nameservers) and the `R2_*` variables.

## Next step
- Anton uploads the zip (and deletes CLAUDE.md and README.md from public_html: the review found
  both readable on the live site; unverified by the hero session).
- When work resumes: start from docs/reports/review-2026-12-01.md, section
  "Recommended order of work".

## Notes
- Anton approved the film hero on 2026-12-01 ("looks good for now") and asked for the merge.
- Live site: the film ships inside the zip; a clip whose file is missing on the server gets no
  `src` and its stage uses the stills dissolve, so nothing missing is requested.
- Not tested: Safari, Firefox, real iOS and Android devices.
- The site header was not sticky anywhere (`overflow-x:hidden` on `html` and `body`).
  It is fixed on the two hero pages only. A site-wide fix is one line in `site.css`.
- `router.php` (local dev only, not shipped) now answers Range requests for mp4, which
  Chrome needs to seek. Hostinger's Apache does this by itself.
- "Fjordlund" could not be found in the MotionSites library; see `HANDOFF.md`.
