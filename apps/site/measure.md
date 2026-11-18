# Site measurements

Taken with `bun scripts/shoot.ts --out <dir>` after `bun run build`, driving Google Chrome
157.0.8103.79 headless over the DevTools protocol at 390x844 and 1280x800, device scale factor 1,
with `prefers-color-scheme` and `prefers-reduced-motion` emulated per capture and a 1.4 s settle
(fonts resolved) so entrance motion is finished. Each capture writes its PNG, a JSON of the same
name, and a shared `measurements.json`. Pixel numbers are decoded from the capture itself
(`node:zlib`, no image dependency): the mark's real extent, dot blobs, ink luminance, animation
between two frames, and every pixel of both controls' rims.

Raw captures: `~/.capy/work/site-metal-shots/fixed/` (this change), `branch-craft/` (the
`feat/site-metal` branch before these fixes, measured with this same harness), `before/` (the older
harness's pre-change run, not comparable pixel for pixel), and `checkout/` (the Worker in
`VEX_SITE_MODE=checkout` on `wrangler dev --local`, captured with `--url`).

Eleven states per size and appearance: `rest` (the mark's resting orb), `focus` (the field focused,
mark metal), `morph` (210 ms into the metal→orb change, melt 0.70), `sending`, `done`, `reduced`
(reduced motion, rest), `reducedMetal` (reduced motion, focused), `reducedSending`, `reducedDone`,
`fallback` (`getContext("webgl2")` forced to null), and `noOrb` (the orb chunk blocked with
`Network.setBlockedURLs`, so the import rejects). A page without the waitlist form — checkout mode —
is captured only in `rest`, `reduced` and `fallback`; the driver skips the form states instead of
writing captures that are copies of the resting page.

Two conventions run through the tables:

- **Rim contrast** is, for every pixel of both controls' 2 px rims on the straight parts of all four
  edges, the better of (contrast with the page just outside) and (contrast with the fill just
  inside). A band that fails both is invisible; taking the better is the most generous reading.
- **A ratio is reported against both surfaces together**, never against only the band that happens
  to pass.

## Overflow, fold and clipping

| capture       | horizontal overflow | content below fold | clipped boxes | text or control overlaps |
| ------------- | ------------------- | ------------------ | ------------- | ------------------------ |
| 390 both      | 0 px                | 0 px               | none          | none                     |
| 1280 both     | 0 px                | 0 px               | none          | none                     |
| checkout 390  | 0 px                | 0 px               | none          | none                     |
| checkout 1280 | 0 px                | 0 px               | none          | none                     |

`scrollWidth - innerWidth` is 0 at both widths in every state, and nothing sits outside the viewport.
The only boxes the scan flags are the screen-reader label and the honeypot, both deliberately 1x1 and
clipped.

## The mark's box does not move

| width | mark box                       | states                                                                              |
| ----- | ------------------------------ | ----------------------------------------------------------------------------------- |
| 390   | 177.2 x 177.2 at (106.4,125.6) | rest, focus, morph, sending, reduced, reducedMetal, reducedSending, fallback, noOrb |
| 1280  | 168 x 168 at (556,132.6)       | same                                                                                |

Identical in both appearances and in every one of those states: the metal canvas and the orb canvas
are both `inset: 0` in a box sized by CSS, so no state change can resize or move it. `sending` is in
that list because it is the state that used to break it: `.status` was `display: none` while empty,
so the centred column grew by a 29.5 px line when submit wrote "joining…" and the mark jumped 14.7 px
(140.3 → 125.6 at 390) in the same frame the 620 ms melt began. The line's height is now reserved
(`.status:empty`), so the mark's rest position moved up 14.7 px once, permanently, and nothing moves
it after that.

Cumulative layout shift is 0.000 in every state above at both widths, reduced motion included. The
only shift left is the success state, 0.0936 / 0.0875 at 390 and 0.0124 / 0.0118 at 1280: success
replaces the whole form row with one line, which is a content change rather than a jump, and it moves
the mark 61 px down at 390 and 31 px at 1280. `done` is the one state whose mark box differs, and it is excluded from the table
above for that reason.

Tab order, focus rings and the honeypot are unchanged. The focus ring is 2 px at offset 2, 17.95:1
against the page in dark and 16.16:1 in light.

## Bands, heights and the gap above each (CSS px)

After, 390:

| band          | height | gap above | width |
| ------------- | ------ | --------- | ----- |
| header        | 53.0   | —         | 350   |
| mark          | 177.2  | 72.6      | 177.2 |
| title         | 73.7   | 38.0      | 350   |
| lede          | 52.7   | 17.0      | 350   |
| aside         | 23.3   | 11.0      | 306.6 |
| action        | 177.0  | 33.7      | 350   |
| fine (inside) | 19.5   | —         | 350   |

After, 1280:

| band          | height | gap above | width |
| ------------- | ------ | --------- | ----- |
| header        | 90.2   | —         | 1200  |
| mark          | 168.0  | 42.4      | 168.0 |
| title         | 128.0  | 36.0      | 625.7 |
| lede          | 52.7   | 17.0      | 432.0 |
| aside         | 23.3   | 11.0      | 306.6 |
| action        | 117.0  | 32.0      | 432.0 |
| fine (inside) | 19.5   | —         | 432   |

The action band is the `.access` box, which contains the field row, the reserved status line and the
fine print; `.fine` is inside it, so it has no gap of its own and only its 16 px top margin is
reported. The action band grew 29.5 px at both widths against `branch-craft/` (147.5 → 177.0 at 390,
87.5 → 117.0 at 1280), and every pixel of that growth is the reserved status line: 19.5 px of line
plus its 10 px margin.

The bezel grew nothing. It is inside the control's existing 52 px box (field 52 = input 48 + 2 + 2),
so the field row is 52 px before and after, at both widths, and the field, input and button widths are
identical to the branch's at both sizes. Against `branch-craft/` the only two geometry differences are
that 29.5 px and the mark sitting 14.7 px higher in the hero — the same 177.2 x 177.2 box, re-centred
because the centred column got taller.

Hero content is 791 px tall at 390 and 709.8 px at 1280, and the page still fits without scrolling at
both sizes.

## The action

| capture    | field (bezel)       | input               | button              | label contrast | placeholder | input edge vs fill |
| ---------- | ------------------- | ------------------- | ------------------- | -------------- | ----------- | ------------------ |
| 390 dark   | 350x52 at y=552.2   | 346x48 at y=554.2   | 350x52 at y=612.2   | 17.95:1        | 8.27:1      | 3.09:1             |
| 390 light  | 350x52 at y=552.2   | 346x48 at y=554.2   | 350x52 at y=612.2   | 17.03:1        | 6.22:1      | 3.38:1             |
| 1280 dark  | 280.4x52 at y=600.6 | 276.4x48 at y=602.6 | 143.6x52 at y=600.6 | 17.95:1        | 8.27:1      | 3.09:1             |
| 1280 light | 280.4x52 at y=600.6 | 276.4x48 at y=602.6 | 143.6x52 at y=600.6 | 17.03:1        | 6.22:1      | 3.38:1             |

The checkout row is from the earlier `checkout/` run and was not re-captured in this pass: it needs
`wrangler dev --local` and a `--url` run, and the checkout panel has no status line for this change to
move. Its button carries the same rim, which did change.

The input keeps its own 1 px graphite edge and its focus outline; the button keeps a 2 px transparent
border whose inside is the ink fill, so its label contrast is unchanged at 17.95:1 / 17.03:1. Every
control clears 44 px in height.

## The bezel

Every pixel of the 2 px rim on the straight parts of all four edges, at every state, in both
appearances, against the better of the page and the fill:

| capture    | control | p05  | p10  | p50  | under 3:1 |
| ---------- | ------- | ---- | ---- | ---- | --------- |
| 390 dark   | field   | 4.06 | 4.12 | 4.49 | 0%        |
| 390 dark   | button  | 4.18 | 4.23 | 4.48 | 0%        |
| 390 light  | field   | 4.83 | 6.44 | 9.54 | 0%        |
| 390 light  | button  | 4.97 | 6.44 | 9.54 | 0%        |
| 1280 dark  | field   | 4.01 | 4.12 | 4.49 | 0%        |
| 1280 dark  | button  | 4.24 | 4.31 | 4.61 | 0%        |
| 1280 light | field   | 4.44 | 5.78 | 9.54 | 0%        |
| 1280 light | button  | 4.34 | 4.68 | 8.83 | 0%        |

Against `branch-craft/`, same harness, same states:

| capture    | field p05 / p10 / p50 / under 3:1 | button p05 / p10 / p50 / under 3:1 |
| ---------- | --------------------------------- | ---------------------------------- |
| 390 dark   | 2.79 / 3.41 / 8.16 / 6.5%         | 4.42 / 4.68 / 8.10 / 0%            |
| 390 light  | 1.25 / 1.38 / 2.32 / 62.4%        | 4.37 / 4.59 / 7.69 / 0%            |
| 1280 dark  | 2.66 / 3.16 / 7.50 / 8.3%         | 4.41 / 4.56 / 6.55 / 0%            |
| 1280 light | 1.34 / 1.44 / 2.54 / 59.3%        | 4.17 / 4.29 / 6.24 / 0%            |

The dark field's median fell (8.16 → 4.49) while its floor rose (2.79 → 4.06). That is the change
working: the branch's rim was bright on average and fell to 2.79 in its dark bands, which is where the
rim stopped reading as an edge. The new one is even — every sampling point of the 2 px sits between
4.0 and 5.7 — and evenness is what a machined edge has.

The branch's light field rim sat between the two near-whites (page `#f4f3ef`, fill `#fbfaf7`, 0.06
apart) and cleared 3:1 on 37.6% of its perimeter at 390 and 40.7% at 1280; its own `measure.md` argued
the opposite from the
palette's darkest band, which is the half of the rim nobody looks at. The rim is now appearance-aware:
dark draws steel from `#6d6d76` to `#9999a3`, light draws graphite from `#34343c` to `#6a6a74`, and
the specular `--sheen` layer is white in dark and `rgba(139,139,148,0.9)` in light, which is the
brightest a light-appearance band can be and still clear 3:1 against both surfaces.

The only rim pixels under 3:1 anywhere are on the button while it is `sending`, where
`[aria-disabled="true"]` fades the whole control to 0.7: p05 3.00 at 390 dark, 2.63 at 1280 light,
with 2.4–20% of that control's rim below 3:1. Its median stays above 3 in every case. That fade is
the disabled state, not the bezel, and it is unchanged from the branch.

## The travelling band

The rim's material is now static and only the specular crosses it, so the question the branch's
measurement could not answer is whether one lit region travels while the rest of the rim holds. Eight
to nineteen clipped captures of the field, 40 ms apart across the whole 1500 ms animation, starting
from a fresh focus:

| capture    | frames | fixed point: max swing | at each instant: brightest / median | rim within 0.05 of rest   |
| ---------- | ------ | ---------------------- | ----------------------------------- | ------------------------- |
| 390 dark   | 11     | 0.733                  | 0.914 / 0.187                       | 85.3% (worst frame 51.5%) |
| 390 light  | 13     | 0.190                  | 0.245 / 0.055                       | 90.8% (worst frame 56.1%) |
| 1280 dark  | 16     | 0.742                  | 0.922 / 0.187                       | 82.9% (worst frame 45.0%) |
| 1280 light | 19     | 0.186                  | 0.245 / 0.055                       | 90.3% (worst frame 63.9%) |

A fixed point of the rim gains and loses 0.73 of relative luminance as the band passes it, while at
any instant the brightest rim pixel sits at 0.91 and the median rim pixel stays at the body's 0.19,
with 83–91% of the perimeter within 0.05 of where it was at rest. One hot region, a long falloff, and
a body that does not move.

`branch-craft/`, same harness and the same burst:

| capture    | fixed point: max swing | at each instant: brightest / median | rim within 0.05 of rest  |
| ---------- | ---------------------- | ----------------------------------- | ------------------------ |
| 390 dark   | 0.940                  | 0.991 / 0.374                       | 40.2% (worst frame 4.2%) |
| 390 light  | 0.926                  | 0.991 / 0.369                       | 39.7% (worst frame 4.6%) |
| 1280 dark  | 0.921                  | 0.991 / 0.345                       | 43.0% (worst frame 5.2%) |
| 1280 light | 0.932                  | 0.991 / 0.345                       | 41.7% (worst frame 5.2%) |

There the median rim pixel sat at 0.35–0.37 while the rim ran, and at the worst instant under 5% of
the perimeter was anywhere near where it started: a whole surface changing at once, which with six
highlights in a 360° rotation it had to be.

Under reduced motion the rim is static (`rAF 0/s` in every `reduced*` capture).

## Text contrast (WCAG ratio against the resolved backdrop)

| capture       | title | lede | aside | fine print | sign in | status |
| ------------- | ----- | ---- | ----- | ---------- | ------- | ------ |
| 390 dark      | 17.95 | 8.27 | 8.27  | 8.27       | 8.27    | 8.27   |
| 390 light     | 16.74 | 6.22 | 6.22  | 6.22       | 6.22    | 6.22   |
| 1280 dark     | 17.95 | 8.27 | 8.27  | 8.27       | 8.27    | 8.27   |
| 1280 light    | 16.74 | 6.22 | 6.22  | 6.22       | 6.22    | 6.22   |
| checkout both | same  | same | same  | same       | same    | —      |

The lowest pair is 6.22:1 (light secondary text), unchanged by this work and comfortably above AA for
its sizes. The success status line is 17.95:1 (dark) and 16.74:1 (light).

## The mark

Dots, from the capture's own pixels. `blobs` counts connected ink regions (adjacent dots merge, so it
is a floor on the 566 dots the geometry draws); `rings` is ink coverage per fifth of the radius.

| state                       | ink coverage | blobs | dot radius p10/p50/p90 | rings (inner→outer)         | ink core contrast |
| --------------------------- | ------------ | ----- | ---------------------- | --------------------------- | ----------------- |
| 390 dark rest               | 28.3%        | 130   | 1.13 / 1.78 / 6.26     | 0.8, 14.6, 29.3, 55.4, 20.6 | 14.26:1           |
| 390 light rest              | 43.4%        | 108   | 1.13 / 2.19 / 6.86     | 1.0, 16.0, 32.4, 58.7, 47.8 | 3.77:1            |
| 390 dark focus (metal)      | 72.9%        | 16    | 0.80 / 1.13 / 1.13     | 100, 96.2, 96.3, 97.5, 49.4 | 10.00:1           |
| 390 light focus (metal)     | 88.3%        | 5     | 1.13 / 1.13 / 1.13     | 100, 100, 99.7, 98.1, 77.8  | 7.88:1            |
| 1280 dark rest              | 25.7%        | 134   | 1.13 / 1.69 / 5.23     | 1.0, 12.9, 26.2, 49.3, 19.4 | 15.38:1           |
| 1280 light rest             | 39.7%        | 126   | 1.13 / 1.69 / 5.75     | 1.3, 13.5, 26.3, 49.8, 46.7 | 4.26:1            |
| 390 dark morph (melt 0.70)  | 72.7%        | 15    | 0.98 / 1.13 / 1.13     | 100, 96.3, 96.9, 97.2, 48.9 | 10.56:1           |
| 390 dark done (back to orb) | 28.1%        | 142   | 1.13 / 1.78 / 4.65     | 5.0, 25.4, 32.0, 43.4, 22.4 | 14.39:1           |

- The orb is designed, not scattered: dot radii span a 5.5–6x range (p90 against p10), coverage climbs
  from a hollow centre to a dense limb (rings 0.8% → 55.4% at 390 dark), and ink cores clear the page
  by 14.3:1 in dark and 3.8:1 in light. Ink range p2–p98 is 0.009–0.973 (dark) and 0.018–0.863
  (light).
- The mid-change frame is a real mid-state: sampled 210 ms into the 620 ms cubic ease-out, the melt is
  0.70, and the dots — cut from the very surface that is fading — carry it at an ink median of 0.040
  with p98 0.655. Both substances are present and no frame is blank. The earlier capture sampled at
  90 ms, where the melt is already 0.48 and the ink term at `orb.ts` is `smoothstep(0.42, 0.96, 0.48)
  = 0.03`: dots exist at 3% alpha, which is a frame that cannot show a mid-state.
- Motion at rest: two captures 520 ms apart change 33.0% of the mark's pixels at 390 dark and 33.7% in
  light, 28.5% and 29.6% at 1280 (peak channel delta 247/255 dark, 220–225/255 light). Under reduced
  motion the same pair differs by 0 pixels in both states, so the orb and the disc each hold one still
  frame.

### One size

The two states paint the same silhouette. Radius in px holding 95% and 99% of the ink, measured inside
the box-shadow's outer 6%:

| width | orb (rest)  | disc (focus) | difference |
| ----- | ----------- | ------------ | ---------- |
| 390   | 80.8 / 82.6 | 81.2 / 82.8  | 0.2–0.4 px |
| 1280  | 76.6 / 78.3 | 77.0 / 78.6  | 0.3–0.4 px |

The number that is true is the CSS box: 177.2 px at 390 and 168 at 1280, in both states, with the
painted silhouette at 0.458 of it. The orb's field scale is 1.172 so its outer dots land on the disc's
painted edge.

| width | orb before  | disc before | gap          | orb after   | gap          |
| ----- | ----------- | ----------- | ------------ | ----------- | ------------ |
| 390   | 79.8 / 81.6 | 81.2 / 82.8 | 1.4 / 1.2 px | 80.8 / 82.6 | 0.4 / 0.2 px |
| 1280  | 75.3 / 76.9 | 77.0 / 78.6 | 1.7 / 1.7 px | 76.6 / 78.3 | 0.4 / 0.3 px |

The branch had the orb's field at 1.15, tuned against the mask's geometric cut at 0.448 rather than
the 0.458 the mask paints, so the orb's silhouette came up 1.4–1.7 px short of the disc's — about 2%
of diameter, not the 6.7% an earlier review reported by comparing the orb's ink against the disc's CSS
box rather than the disc's ink. The residual 0.2–0.4 px is the ink threshold's own noise on a sparse
dot field.

## Failure paths

| case     | `.mark-face` opacity | orb canvas | metal canvas opacity | rAF  |
| -------- | -------------------- | ---------- | -------------------- | ---- |
| rest     | 0                    | visible    | 0                    | 60/s |
| noOrb    | 1                    | absent     | 0                    | 0/s  |
| fallback | 0                    | visible    | absent               | 60/s |

With the orb chunk blocked the import rejects, `.mark-face` keeps painting the CSS disc, and no
animation loop runs: the state that used to be an empty circle behind a spinning `requestAnimationFrame`
is now the static disc at the correct size. The other direction is covered too: `is-live` is only set
while a canvas is actually painting the state `want` asks for, so a cold load where the shader resolves
before the orb leaves the placeholder visible instead of blanking it for a chunk round trip.

## Checkout mode

`VEX_SITE_MODE=checkout` under `wrangler dev --local`: `/` returns 200 with the Whop link and no
`data-waitlist` form, `/welcome` returns 302 to `https://app.tryvex.cc/welcome`, and both markdown
twins (`/` with `accept: text/markdown`, `/index.md`) still carry the checkout sentence. In waitlist
mode `/welcome` returns 302 to `/#waitlist`. The checkout panel carries the same metal rim on its
button (`class="button"`), 0 px overflow, and a 350x52 (390) / 432x52 (1280) button at 17.95:1 /
17.03:1 label contrast. (`~/.capy/work/site-metal-shots/checkout/`.)

## Chunk cost

| chunk                   | `main` raw / gzipped | `feat/site-metal` raw / gzipped | this change raw / gzipped |
| ----------------------- | -------------------- | ------------------------------- | ------------------------- |
| entry (CSS)             | 6.04 kB / 2.08 kB    | 6.85 kB / 2.40 kB               | 7.23 kB / 2.45 kB         |
| entry (JS)              | 3.81 kB / 1.72 kB    | 5.66 kB / 2.43 kB               | 5.70 kB / 2.51 kB         |
| `mark-*.js` (shader)    | 8.60 kB / 3.29 kB    | 8.72 kB / 3.36 kB               | 8.72 kB / 3.36 kB         |
| `orb-*.js` (dotted orb) | 13.75 kB / 5.78 kB   | 14.05 kB / 5.93 kB              | 14.10 kB / 5.97 kB        |
| total                   | 32.20 kB / 12.87 kB  | 35.28 kB / 14.12 kB             | 35.75 kB / 14.29 kB       |

This change costs +0.17 kB gzipped over the branch: +0.05 for the rim's second layer and the reserved
status line, +0.08 in the entry for `live()`/`syncLive()`, and +0.04 in the orb for the
`ResizeObserver` it had lost. The branch as a whole costs +1.25 kB gzipped over `main` (the "+0.7 kB"
an earlier version of this file quoted was the entry chunk alone, not the page).

## What this does not prove

- Contrast is computed from computed styles and from decoded pixels, never by eye; it cannot see
  whether the bezel reads as convincing liquid metal at 2 px, or whether the orb reads as a designed
  sphere at 168 px. That is still a judgement for a vision pass, and no number here says the result is
  attractive.
- The `still` share compares each frame against the resting palette, so a region the band has just
  left and one it has just reached both count as moved. It answers "does most of the rim hold still at
  an instant", not "is the moving region small".
- Blob counts are a floor on the dot count: adjacent dots merge in the raster, so 130 blobs are not
  130 dots.
- Band gaps are element boxes; ink edges sit a few px inside them, so these numbers are not glyph
  measurements.
- Nothing here covers Safari or Firefox: the shader is WebGL2 and the headless run is Chrome only.
  `@property` (the rim's travelling angle) is Chrome 85+, Safari 16.4+, Firefox 128+; without it the
  rim keeps its colour and stays still, because `--metal-angle` has a fallback in every `var()`.
  That behaviour is reasoned from the CSS, not captured.
- The screenshot pipeline is Chrome's own encoder; `noOrb` blocks by URL pattern, which is the same
  failure the module loader sees but not the same bytes.
