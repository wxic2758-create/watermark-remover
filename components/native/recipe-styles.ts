// The site's own visual recipe, written by the design stage and owned by the
// site's engineer from then on. PageRenderer links it in every page's <head>;
// the platform ships no stylesheet of its own, so the site's look is this
// recipe and the styles its engineer writes. Rules that fetch, execute or
// cover the page are not allowed in it.
export const recipeStyles: string = ":root{--background:#F5A9C0;--surface:#FFF9FB;--text:#301322;--accent:#84103F;--secondary:#F2DBE3}*{box-sizing:border-box}body{margin:0;background:var(--background);color:var(--text);font:17px/1.55 'Public Sans',sans-serif}h1,h2,h3{font-family:'Bricolage Grotesque',sans-serif;text-wrap:balance;line-height:1.05}p,li{max-width:72ch;text-wrap:pretty}#editor{background:var(--surface);padding:clamp(12px,2vw,24px);border-radius:16px}button{min-height:44px;padding:10px 24px;border-radius:6px}:focus-visible{outline:3px solid var(--text);outline-offset:4px}@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}";
