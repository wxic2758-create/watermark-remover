import type { NativeRouteProps } from "./registry";
import { Frame } from "./Frame";
import Editor from "./Editor";
export function Guide(p: NativeRouteProps) {
  return (
    <Frame {...p}>
      <Editor
        guide={{
          type: p.route.contentKey === "batch" ? "batch" : "date",
          title: p.content.h1,
          lead: p.content.heroText,
        }}
      />
    </Frame>
  );
}
