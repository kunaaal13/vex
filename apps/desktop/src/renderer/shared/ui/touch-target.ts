// The 44px coarse-pointer hit area (docs/interface.md: "Coarse-pointer controls retain 44 CSS-pixel
// hit areas even when their icons are small"). The control stays its drawn size; a centred
// `::after` grows the target under a finger. The control must not clip (`overflow-hidden`).

/** Grows a small control's hit area to at least 44px on touch screens; adds `relative`. */
export const touchTargetClassName =
  "relative pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:left-1/2 pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 pointer-coarse:after:-translate-x-1/2 pointer-coarse:after:-translate-y-1/2"
