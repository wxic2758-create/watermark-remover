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
const StudioDisplay = localFont({
  src: "../node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2",
  display: "swap",
  weight: "200 800",
  variable: "--studio-display",
  declarations: [{ prop: "font-family", value: "StudioDisplay" }],
});
export const fonts = StudioSans.variable + " " + StudioDisplay.variable;
