# HANDOFF: animated hero ("recorrido")

Branch `claude/hero-recorrido-20261201`. Started 2026-12-01.

## What it is
The homepage hero is a scroll-driven sequence of a house being built on an empty plot.
The same sequence runs on `/recorrido/` (noindex, not in the sitemap).

## Player: obra's own, not the arq one
Method and contract: `C:\Projects\arq\docs\hero-engine-method.md` (sections 4, 5, 7b).
The arq player (`C:\Projects\arq\assets\recorrido\js`, untracked there on 2026-12-01) was
not copied, for three reasons:
1. It runs scrub clips first and play clips only after a hotspot click. This story starts
   with two played clips, then four scrubbed ones.
2. Its markup uses inline `style=""` attributes, which obra's CSP (`style-src 'self'`) blocks.
3. It was still being written by another session.

So obra has a small player built to the same contract, plain JS, no bundler, no libraries:
- `app/hero/recorrido.json`: the config (clips, stills, steps, cards, texts).
- `app/hero.php`: renderer for both pages.
- `assets/hero/hero.js`, `assets/hero/hero.css`: core plus the `stills` scene.
  A comment in `hero.js` marks where the `video` scene plugs in.
- `tools/hero-audit.mjs`: viewport audit with screenshots (not part of `verify.sh`).

## Reference prompts
"lumen-roof-hero" was opened through the MotionSites MCP: it has no video at all, only a
hidden-swap trick and a 16:9 scale unit. "Fjordlund" could not be found by search or id.
Its techniques are taken from section 1 of the method file, which was written from it.

## Media
- 8 stills, Nano Banana 2.1, 2k: `docs/hero/manifest.json` (job ids, prompts, URLs, cost)
  and `docs/hero/contact-sheet.jpg`. Source PNGs: `C:\dev\.cache\obra-hero\src` (not in git).
- Stills 4 and 5 have the sky of still 1 composited back in (the model changed the clouds).
- Encode script: `C:\dev\.cache\obra-hero\encode.sh` (grade, light grain, WebP 1920 and 960).
- Stills are served from `assets/hero/media/` on the site itself, so the poster needs no
  second host at first paint.

## Video pass (built 2026-12-01, not merged)
- Model: Kling 4.0 (bake-off winner in the method file), 5 s, 1080p, no audio, 18.75 credits
  per clip. 9 jobs, 168.75 credits of the 250 cap.
- Clips: aereo (starts on S0, no end frame), descenso (starts on aereo's last frame, ends on
  S1), limpieza, fundacion, estructura, terminaciones (still to still, scrubbed), puerta
  (S5, S6 as middle frame, S7; on click). S6 and S7 are cropped tighter so the porch roof is
  out of frame: the model draws that roof as a front gable, which does not match S5.
- Sources: `C:\dev\.cache\obra-hero\vid`. Encode: `C:\dev\.cache\obra-hero\encode-clip.sh`
  (same grade as the stills, 1080p and 720p, scrub clips all-intra). Output goes to
  `assets/hero/media/video/`, which is gitignored until the media host is decided.
- Player: `video` scene in `assets/hero/hero.js`; the `stills` scene stays underneath as
  the base layer and the fallback. `mediaBase` in `app/hero/recorrido.json` is the only
  place the clip location lives; an absolute https `mediaBase` is added to the CSP
  `img-src` and `media-src` automatically.
- Hosting is open: obra.com.py is on Hostinger nameservers and no R2 credentials are set.
  Do not merge before the clips have a home, or the live page will request missing files.
- `tools/hero-record.mjs` records the page (phone and desktop) to `audit-shots/hero/`.

## Film mode (homepage, 2026-12-01)
Anton rejected the scroll-driven hero for the homepage (too slow). The homepage now uses
`modes.film` in `app/hero/recorrido.json`: one looping film with cue times for the stage label.
Files (since 2026-12-01, PR "fix/hero-film-light-20261201"):
- `obra-film-v2-540.mp4` (960x540, 2.06 MB, ~1.05 Mbit/s): phones (smaller screen side under
  600 px, or a stage narrower than 760 px).
- `obra-film-v2-720.mp4` (1280x720, 3.70 MB, ~1.9 Mbit/s): tablets and laptops (was
  `obra-film-720.mp4`, 6.1 MB, removed).
- `obra-film-1080.mp4` (12.1 MB): unchanged; wide screens only. A 4 Mbit/s re-encode smeared
  the grass in the fast descent, so it was kept.
New file names on purpose: `.htaccess` caches mp4 for 30 days with no version in the URL.
Encode: `bash C:/dev/.cache/obra-hero/encode-film.sh` from the repo root (two-pass x264 from
`film-master.mp4`, which is already graded; `-preset veryslow -b:v 1100k -maxrate 1300k
-bufsize 1000k` for 540, `-b:v 2000k -maxrate 2300k -bufsize 1800k` for 720, `-g 96`, no audio,
yuv420p, faststart). Frame count (377) and duration (15.708 s) match the master, so the cues hold.
Player: save-data, 2g and 3g get the still only. A pause/play button (`[data-rc-pause]`, names
"Pausar el video" / "Reproducir el video" from `data-label-*` in `app/hero.php`) appears only
while the film plays; a visitor's pause is not undone by the out-of-view or tab logic. `obra_hero_recorrido()` takes the mode from its caller:
`film` on "/", `scroll` on "/recorrido/". The scroll config stays at the top level of the JSON.
The film is cut with ffmpeg from the raw clips in `C:/dev/.cache/obra-hero/vid`
(aereo 2.8x, first 3.2 s of descenso 2.2x, the four stages 2.2x, 3.2 s hold, 0.7 s fade back
to the first frame; master `film-master.mp4`). If the cut changes, update the cue times.
The homepage poster is still 5 (finished house); /recorrido/ keeps still 1.

## Gate changes made on purpose
- `tools/check-reference-images.mjs`: for the home page it now asserts the new hero poster.
- `tools/pw-check.mjs`: the LCP preload check also accepts `/assets/hero/media/`.
- `tools/check-wa.mjs`: skips `.mp4`, `.avif`, `.webm`.
- `tools/verify.mjs`: the events step covers the new `hero_step` event.

## Parked 2026-12-01: where everything is
Anton parked this work on 2026-12-01 to spend time, Claude usage and Higgsfield credits elsewhere.
- Code: `main` (hero merged in PR 30). Not deployed until the zip is uploaded.
- Review of the whole site: `docs/reports/review-2026-12-01.md` (five main changes, smaller
  fixes, a `[COMPLETAR]` list). Built and merged the same day: PRs 34 (small fixes), 35 (lighter
  film: `obra-film-v2-540.mp4`, `obra-film-v2-720.mp4`, pause button) and 36 (shorter form). See STATUS.md.
- Source media, two copies: working copy `C:\dev\.cache\obra-hero` (a cache folder: may be
  cleaned) and archive copy `E:\ai work\Artifacts\obra\2026-12-01\hero-sources`
  (`src` = still PNGs, `vid` = raw Kling clips and `film-master.mp4`, `encoded-video` = the
  16 encoded mp4 files, `encode.sh`, `encode-clip.sh`). Copy back to C: before working;
  never build on E:.
- Encoded /recorrido/ clips: `assets/hero/media/video/` in the checkout, gitignored.
- Every generation (job id, prompt, URL, cost): `docs/hero/manifest.json`. Higgsfield
  result URLs may expire; the local copies are the source of truth.
- Credits left under the caps Anton set: stills 40 of 60, video 81.25 of 250. A new session
  needs a new yes from Anton before spending any.
