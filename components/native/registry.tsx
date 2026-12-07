import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import Home from "./Home";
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
  "/about/": About,
  "/contact/": Contact,
  "/pricing/": Pricing,
  "/privacy/": Privacy,
  "/terms/": Terms,
};

