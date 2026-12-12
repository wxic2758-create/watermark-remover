import localFont from "next/font/local";

// Both the site and its optional comparison cards use the same bundled fonts.
const StudioSans = localFont({
  src: "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  preload: false,
  display: "swap",
  weight: "100 900",
  variable: "--studio-sans",
  declarations: [{ prop: "font-family", value: "StudioSans" }],
});
// Remaining codepoints from the same Inter file. Use the original URL for
// these so a filename in the editor and a later export can share the cache.
const StudioExtra = localFont({
  src: "../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  preload: false,
  adjustFontFallback: false,
  display: "swap",
  weight: "100 900",
  variable: "--studio-extra",
  declarations: [
    { prop: "font-family", value: "StudioExtra" },
    {
      prop: "unicode-range",
      value: "U+00A1-00A8,U+00AA-00AC,U+00AF-00B6,U+00B8-00D6,U+00D8-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+2002,U+2009,U+200B,U+2044",
    },
  ],
});
const StudioDisplay = localFont({
  src: "../node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2",
  display: "swap",
  weight: "200 800",
  variable: "--studio-display",
  declarations: [{ prop: "font-family", value: "StudioDisplay" }],
});
export const fonts = StudioSans.variable + " " + StudioDisplay.variable;
export const homeFonts = fonts + " " + StudioExtra.variable + " home-fonts";
