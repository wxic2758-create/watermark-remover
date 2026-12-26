import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import { Guide } from "./Guide";
import GuidesHub from "./GuidesHub";
import Lab from "./Lab";
import Home from "./Home";
import { ChallengeLink } from "../studio/Share";
import { Frame } from "./Frame";
import About from "./About";
import Contact from "./Contact";
import Pricing from "./Pricing";
import Privacy from "./Privacy";
import Terms from "./Terms";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": Home,
  "/spot-the-stamp/": (p) => (
    <Frame {...p}>
      <ChallengeLink standalone />
    </Frame>
  ),
  "/batch-watermark-remover/": Guide,
  "/remove-date-stamp/": Guide,
  "/repair-lab/": Lab,
  "/compare/": Frame,
  "/guides/": GuidesHub,
  "/guides/remove-text-and-logo-watermarks-without-blurring-texture/": Frame,
  "/guides/batch-watermark-cleanup-and-logo-replacement-workflow/": Frame,
  "/guides/ecommerce-product-photo-batch-watermark-cleanup-checklist/": Frame,
  "/guides/clean-proof-watermarks-before-client-photo-delivery/": Frame,
  "/about/": About,
  "/contact/": Contact,
  "/pricing/": Pricing,
  "/privacy/": Privacy,
  "/terms/": Terms,
};
