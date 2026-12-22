import { Frame } from "./Frame";
import type { NativeRouteProps } from "./registry";
import { PricingOffer } from "../studio/ProOffer";

export default function Pricing(props: NativeRouteProps) {
  return <Frame {...props}><PricingOffer /></Frame>;
}
