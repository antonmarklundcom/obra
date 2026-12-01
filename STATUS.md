# STATUS: obra.com.py

Updated 2026-12-01. Work: animated hero ("recorrido"). Branch `claude/hero-recorrido-20261201`.

## Done
- Checkout at `C:\Projects\obra`, registered in `C:/operation manuals/PROJECTS.json`.
- 8 stills generated (Higgsfield, Nano Banana 2.1, 2k): 18 credits of the 60 cap.
  Contact sheet `docs/hero/contact-sheet.jpg`, manifest `docs/hero/manifest.json`.
- Stills-only hero on the homepage and on `/recorrido/` (noindex, not in the sitemap):
  five stages, dissolve driven by native scroll, about four screens.
  - First paint: same H1, same offer line, WhatsApp button, over the still-1 poster.
  - Phones: the site's sticky bottom bar stays through the whole sequence.
  - End card with "Quiero construir". Line "Secuencia ilustrativa de las etapas de una obra."
  - Reduced motion, no JS and very short screens (320x568): no pinning, stills shown as a row.
  - Events: `hero_step` per stage through `t.php`; WhatsApp clicks through the existing tracking.
- `bash tools/verify.sh` green including Playwright; `node tools/hero-audit.mjs` PASS
  (8 viewport sizes from 320 to 2560 px, both pages, reduced motion, no JS).
- Pull request open, not merged (waits for the spend gate).

## Running now
- Nothing. Stopped at the spend gate.

## Needs Anton
1. Say yes or no to the video pass: 7 clips on Kling 4.0, 131.25 credits, at most 250 with retries.
2. Media host for the video. obra.com.py uses Hostinger nameservers, so an R2 custom domain
   under obra.com.py is not possible today, and no `R2_*` variables are set in the shell.
   Choose: (a) R2 bucket `obra-images` on a domain that is already on Cloudflare, or
   (b) ship the clips inside the Hostinger zip (about 60 to 90 MB more).
3. Proof line next to the button: a real one, or it stays hidden (`cta.proof` in
   `app/hero/recorrido.json` is `[COMPLETAR]`).
4. After merge: upload the zip to `public_html` (path is added here when it is built).

## Next step
- After the yes: generate clips, grade and encode, add the `video` scene to `hero.js`,
  upload media, re-run both gates, merge, build the zip.

## Notes
- The site header was not sticky anywhere (`overflow-x:hidden` on `html` and `body`).
  It is fixed on the two hero pages only. A site-wide fix is one line in `site.css`.
- "Fjordlund" could not be found in the MotionSites library; see `HANDOFF.md`.
