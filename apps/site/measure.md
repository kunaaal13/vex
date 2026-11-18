# Site measurements

Taken with `bun scripts/shoot.ts --out <dir>` after `bun run build`, driving Google Chrome
157.0.8103.79 headless over the DevTools protocol at 390x844 and 1280x800, device scale factor 1,
with `prefers-color-scheme` emulated per capture and a 1.4 s settle so entrance motion is finished.

Raw captures: `~/.capy/work/site-shots/after/` and `~/.capy/work/site-shots/before/` (each has the
full-page PNGs, `*-mark.png` close-ups at 2x, and `measurements.json`). The `before` set is the same
harness run against `ef89fcb1` (the pre-redesign page, built in a separate worktree).

## Overflow, fold and clipping

| capture    | horizontal overflow | content below fold | clipped/overflowing boxes            | text overlaps |
| ---------- | ------------------- | ------------------ | ------------------------------------ | ------------- |
| 390 dark   | 0 px                | 0 px               | none but the 1 px `.sr-only`/`.trap` | none          |
| 390 light  | 0 px                | 0 px               | same                                 | none          |
| 1280 dark  | 0 px                | 0 px               | same                                 | none          |
| 1280 light | 0 px                | 0 px               | same                                 | none          |

`scrollWidth - innerWidth` is 0 at both widths. Nothing crosses `innerWidth` or `scrollWidth >
clientWidth`; the only two boxes the scan flags are the screen-reader label and the honeypot, which
are deliberately 1x1 and clipped.

## Bands, heights and the gap above each (CSS px)

Before, 390: content 724.5 px tall — header 69.5, mark 120 (gap 16.3), title 74.9 (gap -4: negative
margin on the orb), lede 38 (16), the three-row value list 247 (22), action 148 (33), fine print 14.

Before, 1280: content 665.2 px — header 78.8, mark 170 (gap -8.5), title 78.7 (-10), lede 20 (18),
value list 196 (32), action 101 (42.5), fine print 15.

After, 390:

| band   | height | gap above | width |
| ------ | ------ | --------- | ----- |
| header | 53.0   | —         | 350   |
| mark   | 177.2  | 87.3      | 177.2 |
| title  | 73.7   | 37.9      | 350   |
| lede   | 52.7   | 17.0      | 350   |
| aside  | 23.3   | 11.0      | 347.5 |
| action | 112.0  | 33.8      | 350   |
| fine   | 19.5   | 16.0      | 326.5 |

After, 1280:

| band   | height | gap above | width |
| ------ | ------ | --------- | ----- |
| header | 90.2   | —         | 1200  |
| mark   | 168.0  | 57.2      | 168.0 |
| title  | 128.0  | 36.0      | 625.7 |
| lede   | 52.7   | 17.0      | 432.0 |
| aside  | 23.3   | 11.0      | 347.5 |
| action | 52.0   | 32.0      | 432.0 |
| fine   | 19.5   | 16.0      | 326.5 |

Hero content is 791 px tall at 390 and 709.8 px at 1280 (was 724.5 and 665.2). The page is taller
because the mark is larger and the form stacks on narrow screens; it still fits without scrolling at
both sizes.

## Primary action

| capture    | input box           | button box          | button label contrast | field edge vs fill |
| ---------- | ------------------- | ------------------- | --------------------- | ------------------ |
| 390 dark   | 350x52 at y=568     | 350x52 at y=627     | 17.95:1               | 3.09:1             |
| 390 light  | 350x52 at y=568     | 350x52 at y=627     | 17.03:1               | 3.38:1             |
| 1280 dark  | 282.4x52 at y=615.3 | 141.6x52 at y=615.3 | 17.95:1               | 3.09:1             |
| 1280 light | 282.4x52 at y=615.3 | 141.6x52 at y=615.3 | 17.03:1               | 3.38:1             |

Before, the button was 138.5x48 on a 350-wide column at 390 and the input 399.4x50 inside a 560 px
column at 1280. Both controls now clear 44 px of height and the field's own edge clears 3:1 in both
appearances; before, the field edge was `currentColor` (18.9:1) which read as a heavy frame.

## Text contrast (WCAG ratio against the resolved backdrop)

| capture    | title | lede | aside | fine print | sign in |
| ---------- | ----- | ---- | ----- | ---------- | ------- |
| 390 dark   | 17.95 | 8.27 | 8.27  | 8.27       | 8.27    |
| 390 light  | 16.74 | 6.22 | 6.22  | 6.22       | 6.22    |
| 1280 dark  | 17.95 | 8.27 | 8.27  | 8.27       | 8.27    |
| 1280 light | 16.74 | 6.22 | 6.22  | 6.22       | 6.22    |

Before: title 19.25/18.32, lede 9.65/5.64, value rows 9.65/6.48, fine print 7.07/6.38. Every pair
was already AA; the lowest after value is 6.22:1 (light secondary text), up from 5.64:1.

## The hero mark

WebGL2 is available in headless Chrome here, so all four captures render the shader rather than a
fallback (`mark.is-live`, canvas at device resolution).

Tone inside the disc, from the 2x close-ups: dark 14–216, light 18–242 (p2–p98), median 61 (dark) and
82 (light). The middle third of the disc crosses 20 horizontal and 21–32 vertical stripe transitions
above a 5/255 luminance step, which is the banding the material needs to read as metal rather than as
a gradient.

- Animation: two frames 500 ms apart differ by 20,764 px with a peak delta of 195/255, and the
  changed region is exactly the mark box (557,147)-(723,313). Nothing else on the page moves after
  the entrance.
- Reduced motion: two frames 600 ms apart differ by 0 px, and the disc is still painted (p50 38,
  p95 206, 70% of the box non-background) — one still frame, no loop.
- No WebGL2: with `getContext("webgl2")` forced to null, the page mounts `mark-canvas
  mark-orb-canvas` (the 2D orb) with no console error and no layout change.
- Chunk cost: the shader is a lazy 8.60 kB (3.29 kB gzipped) chunk; the entry bundle is 3.8 kB
  (1.72 kB gzipped) and the orb fallback 13.75 kB (5.78 kB gzipped), loaded only when the shader
  fails. No React.

## Focus and layout stability

Tab order is wordmark, sign in, email field, join button, privacy link. Every stop shows a 2 px
outline at 2–3 px offset in the focus ink (17.95:1 on the dark page, 16.74:1 on the light one); see
`after/focus-button-2x.png`. Cumulative layout shift over two seconds from navigation is 0.000 with
no shift entries: the `[data-mark]` box is sized by CSS and the canvas, the shader's still frame and
the 2D orb all paint inside it.

## Checkout mode

`VEX_SITE_MODE=checkout` under `wrangler dev --local`: `/` returns 200 with the Whop link and no
`data-waitlist` form; `/welcome` returns 302 to `https://app.tryvex.cc/welcome`. In waitlist mode
`/welcome` returns 302 to `/#waitlist`. Captures of the checkout panel at all four sizes show 0 px
overflow and a 350x52 (390) / 432x52 (1280) button in the same slot as the form.
(`~/.capy/work/site-shots/checkout/`.)

## What this does not prove

- Contrast is computed from computed styles and the resolved backdrop, not sampled from pixels; it
  cannot see a translucent overlay, a blended texture or an image.
- Band gaps are element boxes. Ink edges sit a few px inside them, so these numbers are not glyph
  measurements.
- The shader's appearance is judged from a luminance profile of the region, not by eye. Whether it
  reads as convincing liquid metal at 168 px is a judgement a vision pass still has to make.
- Nothing here covers Safari or Firefox: the shader is WebGL2 and the headless run is Chrome only.
