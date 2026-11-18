# Site measurements

Taken with `bun scripts/shoot.ts --out <dir>` after `bun run build`, driving Google Chrome
157.0.8103.79 headless over the DevTools protocol at 390x844 and 1280x800, device scale factor 1,
with `prefers-color-scheme` and `prefers-reduced-motion` emulated per capture and a 1.4 s settle so
entrance motion is finished. Each capture writes its PNG, a JSON of the same name, and a shared
`measurements.json`. Pixel numbers are decoded from the capture itself (`node:zlib`, no image
dependency): the mark's real extent, dot blobs, ink luminance, animation between two frames, and the
rim's luminance range.

Raw captures: `~/.capy/work/site-metal-shots/{before,after,checkout}/`. `before` is the same harness's
pre-change run; `checkout` is the Worker in `VEX_SITE_MODE=checkout` on `wrangler dev --local`,
captured with `--url`.

Eight states per size and appearance: `rest` (the mark's resting orb), `focus` (the field focused,
mark metal), `morph` (90 ms into the metal→orb change), `sending`, `done`, `reduced` (reduced motion,
rest), `reducedMetal` (reduced motion, focused), `fallback` (`getContext("webgl2")` forced to null).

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

| width | mark box                       | states                                              |
| ----- | ------------------------------ | --------------------------------------------------- |
| 390   | 177.2 x 177.2 at (106.4,140.3) | rest, focus, morph, reduced, reducedMetal, fallback |
| 1280  | 168 x 168 at (556, 147.4)      | same                                                |

Identical in both appearances and in every mark state: the metal canvas and the orb canvas are both
`inset: 0` in a box sized by CSS, so the state change cannot resize or move it. Tab order, focus
rings and the honeypot are unchanged.

The painted silhouette also holds: in light mode the ink extent is exactly the disc's box edge
(106–284 at 390, 556–724 at 1280) in every state. In dark mode the orb's outer dots read 112–277
against the disc's 107–282 — 94% of the disc's width, because the outermost dots are the dimmest and
smallest by design (edge falloff); the object never grows past the disc.

Cumulative layout shift is 0.000 for every mark-state change (rest → focus → morph → back, and both
reduced-motion states). The only shift on the page is the form's own: 0.0009–0.0053 when the status
line appears on submit and 0.0131–0.1018 when the success state collapses the form. That is the
pre-existing waitlist behaviour, not the mark.

## Bands, heights and the gap above each (CSS px)

After, 390:

| band   | height | gap above | width |
| ------ | ------ | --------- | ----- |
| header | 53.0   | —         | 350   |
| mark   | 177.2  | 87.3      | 177.2 |
| title  | 73.7   | 37.9      | 350   |
| lede   | 52.7   | 17.0      | 350   |
| aside  | 23.3   | 11.0      | 306.6 |
| action | 147.5  | 33.8      | 350   |
| fine   | 19.5   | 16.0      | 350   |

After, 1280:

| band   | height | gap above | width |
| ------ | ------ | --------- | ----- |
| header | 90.2   | —         | 1200  |
| mark   | 168.0  | 57.2      | 168.0 |
| title  | 128.0  | 36.0      | 625.7 |
| lede   | 52.7   | 17.0      | 432.0 |
| aside  | 23.3   | 11.0      | 306.6 |
| action | 87.5   | 32.0      | 432.0 |
| fine   | 19.5   | 16.0      | 432.0 |

Hero content is 791 px tall at 390 and 709.8 px at 1280; the page still fits without scrolling at both
sizes. The action band grew 35 px at 390 and 35.5 px at 1280 because the field now carries a 2 px
bezel outside its own edge and the status line sits inside the measured band.

## The action

| capture       | field (bezel)       | input               | button              | label contrast | placeholder | field edge vs bezel |
| ------------- | ------------------- | ------------------- | ------------------- | -------------- | ----------- | ------------------- |
| 390 dark      | 350x52 at y=567     | 346x48 at y=569     | 350x52 at y=627     | 17.95:1        | 8.27:1      | 3.09:1              |
| 390 light     | 350x52 at y=567     | 346x48 at y=569     | 350x52 at y=627     | 17.03:1        | 6.22:1      | 3.38:1              |
| 1280 dark     | 280.4x52 at y=615.3 | 276.4x48 at y=617.3 | 143.6x52 at y=615.3 | 17.95:1        | 8.27:1      | 3.09:1              |
| 1280 light    | 280.4x52 at y=615.3 | 276.4x48 at y=617.3 | 143.6x52 at y=615.3 | 17.03:1        | 6.22:1      | 3.38:1              |
| checkout 390  | —                   | —                   | 350x52 at y=579.2   | 17.95:1        | —           | —                   |
| checkout 1280 | —                   | —                   | 432x52 at y=597.6   | 17.95:1        | —           | —                   |

The input keeps its own 1 px graphite edge (3.09:1 / 3.38:1 against the field fill) and its focus
outline; the button keeps a 2 px transparent border whose inside is the ink fill, so its label
contrast is unchanged at 17.95:1 / 17.03:1. Every control clears 44 px in height.

### The metal bezel

Sampled from the capture across the bezel's left column and bottom edge:

| capture          | luminance range | vs field fill (darkest band) | vs page (brightest band) |
| ---------------- | --------------- | ---------------------------- | ------------------------ |
| 390 dark rest    | 0.146–0.719     | 3.61:1                       | 14.6:1                   |
| 390 dark focus   | 0.146–0.726     | 3.61:1                       | 14.7:1                   |
| 390 light rest   | 0.146–0.719     | 5.13:1                       | 1.23:1                   |
| 1280 dark focus  | 0.138–0.756     | 3.45:1                       | 15.3:1                   |
| 1280 light focus | 0.138–0.756     | 5.36:1                       | 1.17:1                   |

The bezel is a conic gradient from the shader's own palette (`#fafaff` highlight over a `#1a1a33`
shadow), so its darkest band always clears 3:1 against the field it frames; its brightest band is
lighter than the light page by design, exactly like the mark's highlights.

Focus moves light along the rim: two captures 150 ms apart while the field is focused differ by a
mean 0.24 and a peak 0.67 of relative luminance across the sampled rim — a travelling band, not a
colour flash. Under reduced motion the rim is static (no animation rule applies).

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

| state                       | ink coverage | blobs | dot radius p10/p50/p90 | rings (inner→outer)          | ink core contrast |
| --------------------------- | ------------ | ----- | ---------------------- | ---------------------------- | ----------------- |
| 390 dark rest               | 28.7%        | 113   | 0.8 / 1.7 / 6.6        | 2.2, 18.4, 36.0, 54.5, 19.1  | 14.53:1           |
| 390 light rest              | 45.4%        | 91    | 1.1 / 2.2 / 10.8       | 2.5, 20.0, 41.1, 60.9, 47.3  | 3.32:1            |
| 390 dark focus (metal)      | 73.4%        | 21    | 0.8 / 1.1 / 1.1        | 100, 96.3, 96.4, 97.6, 50.3  | 10.04:1           |
| 390 light focus (metal)     | 89.9%        | 8     | 1.1 / 1.1 / 1.1        | 100, 100, 100, 99.8, 80.2    | 7.88:1            |
| 1280 dark rest              | 24.7%        | 128   | 1.1 / 1.7 / 5.6        | 1.5, 14.8, 30.1, 46.6, 16.9  | 15.82:1           |
| 1280 light rest             | 39.2%        | 124   | 1.1 / 1.7 / 8.1        | 1.7, 14.8, 30.5, 47.5, 45.2  | 4.04:1            |
| 390 dark morph              | 73.2%        | 24    | 0.8 / 1.1 / 1.1        | 99.7, 96.6, 97.8, 97.8, 49.3 | 10.65:1           |
| 390 dark done (back to orb) | 28.5%        | 125   | 1.1 / 1.7 / 4.8        | 2.3, 23.3, 32.9, 49.2, 20.9  | 13.68:1           |

- The orb is designed, not scattered: dot radii span a 3–9x range (p90 is 4–6x p10), coverage climbs
  from a hollow centre to a dense limb (rings 2% → 55% at 390 dark), and ink cores clear the page by
  14.5:1 in dark and 3.3:1 in light. Ink range p2–p98 is 0.008–0.965 (dark) and 0.017–0.871 (light).
- The mid-change frame is a real mid-state: the metal surface is at 0.54 opacity under the dots, the
  dots are cut from it, and the frame's ink median is 0.046 with p98 0.878 — both substances present,
  no blank frame between the states.
- Motion at rest: two captures 520 ms apart change 27.6–33.3% of the mark's pixels (7,935–10,666 px,
  peak channel delta 247/255 dark and 211–225/255 light). Under reduced motion the same pair differs
  by 0 pixels in both states, so the orb and the disc each hold one still frame.
- Without WebGL2: the `fallback` captures mount the orb with the same coverage and blob count as the
  rest state (28.6% / 126 blobs at 390 dark) and the same mark box, with no layout change.

## Checkout mode

`VEX_SITE_MODE=checkout` under `wrangler dev --local`: `/` returns 200 with the Whop link and no
`data-waitlist` form, `/welcome` returns 302 to `https://app.tryvex.cc/welcome`, and both markdown
twins (`/` with `accept: text/markdown`, `/index.md`) still carry the checkout sentence. In waitlist
mode `/welcome` returns 302 to `/#waitlist`. The checkout panel carries the same metal rim on its
button (`class="button"`), 0 px overflow, and a 350x52 (390) / 432x52 (1280) button at 17.95:1 /
17.03:1 label contrast. (`~/.capy/work/site-metal-shots/checkout/`.)

## Chunk cost

| chunk                   | raw      | gzipped |
| ----------------------- | -------- | ------- |
| entry (CSS)             | 6.85 kB  | 2.40 kB |
| entry (JS)              | 5.62 kB  | 2.43 kB |
| `mark-*.js` (shader)    | 8.72 kB  | 3.36 kB |
| `orb-*.js` (dotted orb) | 14.04 kB | 5.93 kB |

Before: entry 3.81 kB (1.72 kB), shader 8.60 kB (3.29 kB), orb 13.75 kB (5.78 kB). The entry grew by
1.81 kB raw (0.71 kB gzipped) for the state coordinator; the shader grew 0.12 kB (0.07 kB gzipped).
The orb chunk is now on the page's normal path rather than only on a WebGL failure, because the
resting mark is the orb; the shader stays lazy and loads with the same module graph.

## What this does not prove

- Contrast is computed from computed styles and from decoded pixels, never by eye; it cannot see
  whether the bezel reads as convincing liquid metal at 2 px, or whether the orb reads as a designed
  sphere at 168 px. That is still a judgement for a vision pass.
- Blob counts are a floor on the dot count: adjacent dots merge in the raster, so 113 blobs are not
  113 dots.
- Band gaps are element boxes; ink edges sit a few px inside them, so these numbers are not glyph
  measurements.
- Nothing here covers Safari or Firefox: the shader is WebGL2 and the headless run is Chrome only.
  `@property` (the rim's travelling angle) is Chrome 85+, Safari 16.4+, Firefox 128+; older browsers
  get the same rim, static.
