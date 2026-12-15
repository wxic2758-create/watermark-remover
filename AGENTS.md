<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Production continuity

Start changes from the latest GitHub `main`. Read [the project memory](.shipsite/memory.md) and [release checks](ops/README.md) before preparing a release. The protected tag `production-wmrn-2b45f40d886b` anchors the first verified redesign. Preserve its history and the newer changes on `main`.

An older Shipsite snapshot can have a successful build and still predate production. Keep automatic publishing paused when its source differs from the accepted GitHub tree. Do not publish, restore, retry or push a stale snapshot. Check that the candidate includes the current release before deploying. Keep production routes, database bindings and the contact handler intact.

## WatermarkRemoverNow design

Use the approved production release at `1b48c6274c023d99f4284147b8f0a6bf682b19e5` as the visual reference. Preserve the orange eraser and wordmark, paper and ink palette, local typefaces, spacing, radii, shadows, homepage composition, header, navigation, mobile menu and photo editor on desktop and phones. Reuse the existing components and styles for added pages and features. The site owner decides design conflicts. Keep the original references and checks until the owner explicitly approves a specific visual change.

Follow the design and release checks in `ops/README.md`. Only enable autonomous work once the correct site has an aligned source, a tested model, no stale jobs and a publishing gate it cannot bypass. Never resume a second copy of the site.
