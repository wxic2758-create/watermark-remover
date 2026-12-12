import preview from "./previews.json";
export const heroSizes = "(max-width:580px) 90vw, (max-width:790px) 530px, (max-width:1348px) 45vw, 612px";
export const avifSet = (kind: "before" | "after") =>
  Object.entries(kind === "before" ? preview.beforeAvif : preview.afterAvif)
    .map(([w, url]) => url + " " + w + "w")
    .join(", ");
export function responsive(kind: "before" | "after" | "summit", src: string) {
  const sources = Object.entries(preview[kind]).map(([w, url]) => url + " " + w + "w");
  return { src, srcSet: [...sources, src + " 1280w"].join(", "), sizes: heroSizes };
}
