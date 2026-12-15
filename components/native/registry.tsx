import type { ComponentType } from "react";

import { siteConfig, type Route, type SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import { Guide } from "./Guide";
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

// Only new article routes use the shared document layout. Existing route
// components below take precedence and keep their own interactions.
const guides = siteConfig.routes.flatMap((route) => {
  const slug = /^\/guides\/([a-z0-9]+(?:-[a-z0-9]+)*)\/$/.exec(route.path)?.[1];
  return slug && route.routeArchetype === "article_guide" && route.contentKey === "guide-" + slug
    ? [[route.path, Frame]]
    : [];
});

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  ...Object.fromEntries(guides),
  "/": Home,
  "/spot-the-stamp/": (p) => (
    <Frame {...p}>
      <ChallengeLink standalone />
    </Frame>
  ),
  "/batch-watermark-remover/": Guide,
  "/remove-date-stamp/": Guide,
  "/repair-lab/": Lab,
  "/about/": About,
  "/contact/": Contact,
  "/pricing/": Pricing,
  "/privacy/": Privacy,
  "/terms/": Terms,
};
