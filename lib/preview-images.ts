import preview from "./previews.json";
// Keep the preload and picture in sync with the hero grid and its mobile stack.
export const heroSizes =
  "(max-width:740px) min(90vw, 520px), (max-width:975px) 45vw, (max-width:1140px) 45.9vw, min(45.39vw, 612px)";
export const avifSet = (kind: "before" | "after") =>
  Object.entries(kind === "before" ? preview.beforeAvif : preview.afterAvif)
    .map(([w, url]) => url + " " + w + "w")
    .join(", ");
export function responsive(kind: "before" | "after" | "summit", src: string) {
  const sources = Object.entries(preview[kind]).map(([w, url]) => url + " " + w + "w");
  const sizes =
    kind === "summit"
      ? "(max-width:580px) 90vw, (max-width:790px) 530px, (max-width:1348px) 45vw, 612px"
      : heroSizes;
  return { src, srcSet: [...sources, src + " 1280w"].join(", "), sizes };
}
