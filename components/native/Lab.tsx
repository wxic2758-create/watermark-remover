import { Frame } from "./Frame";
import type { NativeRouteProps } from "./registry";
import RepairLab from "@/components/studio/RepairLab";

export default function Lab(p: NativeRouteProps) {
  return (
    <Frame {...p}>
      <RepairLab />
    </Frame>
  );
}
