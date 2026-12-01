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

## Video pass (not started; waits for Anton's yes)
- Model: Kling 4.0 (bake-off winner in the method file), start and end frame, 5 s, 1080p,
  no audio, 18.75 credits per clip. Cap 250 credits including retries.
- Clips: aereo (S0 to S1, play), descenso (S0 to S1 is one move; see STATUS for the split),
  limpieza, fundacion, estructura, terminaciones (scrub), puerta (S5 to S6 to S7, on click).
- Encode 1080p and 720p H.264 faststart; scrub clips all-intra (`-g 1`).
- Hosting is open: obra.com.py is on Hostinger nameservers and no R2 credentials are set.
- CSP already has `media-src 'self'`; add the media host there when it is known.

## Gate changes made on purpose
- `tools/check-reference-images.mjs`: for the home page it now asserts the new hero poster.
- `tools/pw-check.mjs`: the LCP preload check also accepts `/assets/hero/media/`.
- `tools/check-wa.mjs`: skips `.mp4`, `.avif`, `.webm`.
- `tools/verify.mjs`: the events step covers the new `hero_step` event.
