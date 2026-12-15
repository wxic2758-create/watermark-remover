# Production release checks

The first verified redesign is [production-wmrn-2b45f40d886b](https://github.com/wxic2758-create/watermark-remover/tree/production-wmrn-2b45f40d886b). That tag identifies the same 219 source files used by [WatermarkRemoverNow](https://watermarkremovernow.com/) on 2026-12-12. The site publishes a source fingerprint in the `shipsite-version` meta tag.

## Before publishing

Use a clean full clone of the latest GitHub `main` with release tags. Run these checks from the repository root using the Node version in `package.json`. The browser tests use Playwright Chromium and WebKit.

```sh
set -eu
git fetch origin main --tags
node ops/check-release.mjs
npm ci
marker="$(node ops/check-release.mjs --marker)"
NEXT_PUBLIC_SHIPSITE_VERSION_ID="$marker" npm test
node ops/check-release.mjs --built
```

The first check compares HEAD with GitHub and requires the live release to be in its history. The build check also inspects the version and production canonical URL in every generated page. If a check stops, review the diff against the live tag and resolve the mismatch. Run the build check again immediately before publishing the exact tested build. These checks only read the site and repository. They do not deploy.

## Recording the next release

For each new source fingerprint, create an annotated tag named `production-<marker>` on the tested commit and protect it against edits and deletion. Reuse an existing tag only when it identifies the same source. Never move one. After a release, run `node ops/check-release.mjs --live` and verify the actual editor, export and contact flow on the production domain. Changes to release documentation or checks alone preserve the fingerprint.

## Shipsite

Use the GitHub import connected to [the canonical main branch](https://github.com/wxic2758-create/watermark-remover/tree/main) for code. The source view and the Actions history are separate. A finished Actions run can belong to a different commit. Check the full commit hash and export when preparing a release.

After installing the dependencies, download the source ZIP from the GitHub import and run the following command with the downloaded path.

```sh
node ops/check-release.mjs --source /path/to/export.zip
```

This compares every exported file against the Git tree, including binary assets and files omitted from the browser's file list. It also checks that the checkout matches the remote branch and contains the deployed release. The ZIP stays on the local machine. A mismatch stops the check. Reopen the source view, verify the selected commit and inspect the differences before using an export.

The site's older launch and its saved jobs predate this baseline. Shipsite's build check uses its own saved source. A GitHub link, a registered import source or a successful workflow run alone cannot prove source parity. Check the actual source snapshot and current GitHub tree before resuming automated edits or publishing from Shipsite. Require a reviewed change based on current main if source parity is uncertain. Never restore the old launch over the production domain.

GitHub blocks deletion and force pushes on `main`. Integrations need an approved pull request. The repository owner retains direct updates. The checks above are manual release checks. A direct Cloudflare deployment is outside GitHub's branch rules.

## Design approval for this site

The approved reference is [production-wmrn-352e470484e2](https://github.com/wxic2758-create/watermark-remover/tree/production-wmrn-352e470484e2). Preserve the orange eraser and wordmark, paper background, ink text, Inter, Manrope and Caveat, spacing, corner radii and shadows. Reuse the existing header, footer, mobile menu, homepage controls, editor and shared styles. Use the same components on new pages. Refer changes to the design or its reference measurements to the site owner.

The production Wrangler build hook runs `ops/check-design.mjs` before packaging. The full release check also invokes it with `--built`. The hook requires a clean checkout with the approved release in its history, a production export for that source and the Playwright browsers. It checks stylesheets, fonts, image assets, inline styling, branding, navigation and layout measurements from the approved site at 1440 × 960 in Chromium and 390 × 844 in WebKit. It opens the editor, repairs the sample and checks the export controls. Every configured page must retain the shared navigation and fit the viewport. A mismatch stops the command. Investigate platform differences in the pinned browser versions before proposing a new reference.

After building, exercise the actual pre-upload hook in an isolated local clone.

```sh
node ops/test-design-deploy.mjs
```

The unnamed target is local only. With no environment selected, `wrangler dev` keeps working and the default custom build rejects packaging. The default name has no production routes or D1. Select `--env preview` for the existing preview Worker and database. Select `--env production` explicitly for production packaging with the original custom domains, D1 and design hook. Keep `CLOUDFLARE_ENV` unset so that an ambient environment cannot select a target. Never promote preview assets directly.

The test reads the resolved targets, simulates the dev hook and uses Wrangler dry runs only. It checks both D1 bindings and the production routes. It accepts the unchanged export and a description edit, and rejects swapped image bytes, a renamed image, an injected style and a layout change. The approved visual digest pairs each sorted `dist/…` path with its SHA-256 using the same names and bytes as the packaged file inventory. This includes fonts, stylesheets and images. The path-aware reference was checked against 107 assets from the live Worker serving `wmrn-352e470484e2`. Other design references are unchanged.

Repository scripts alone cannot restrict a deployer that can replace the configuration, use an older snapshot, upload a Worker directly or switch a version's traffic. Keep automation paused until the service enforces this check from a trusted revision or requires owner approval for each exact release. Confirm the effective Shipsite version, its build output, job state and the serving Worker independently. A source registration or a GitHub import with no release does not replace the live project's build baseline.

## Independent candidate builder

Keep the proposer limited to proposing a change. Run these commands in a separate, disposable full clone. The external runner must supply a protected full `WMRN_POLICY_SHA` chosen by the release administrator, then check out and verify that revision **before** executing repository code. Never derive this value from the PR, its checks, the local HEAD or the package. Install locked dependencies and Playwright browsers at the trusted revision. The builder needs public read access and a clean home with no cloud or repository credentials. Do not run it in a proposal checkout, a shared development directory or a privileged Actions job.

```sh
set -eu
test -n "${WMRN_POLICY_SHA:?Missing protected policy revision}"
git checkout --detach "$WMRN_POLICY_SHA"
test "$(git rev-parse HEAD)" = "$WMRN_POLICY_SHA"
export WMRN_POLICY_SHA
git fetch origin main --tags
git fetch origin "refs/pull/$NUMBER/head:refs/heads/proposal"
base=$(git rev-parse origin/main)
head=$(git rev-parse refs/heads/proposal)
test "$head" = "$EXPECTED_PR_SHA"
node --test ops/non-ui.test.mjs ops/verify-export.test.mjs
node ops/build-candidate.mjs inspect "$base" "$head"
node ops/build-candidate.mjs build "$base" "$head" "$NEW_OUTPUT_DIR"
```

The automatic path accepts synchronized search descriptions and a single 60, 120 or 300 second cache rule for the sitemap and both AI discovery files. Once the reviewed guide registry is installed, a proposal can also append an indexed `/guides/<slug>/` route and its matching `content/guide-<slug>.json` file. Use the existing document Frame with a title, search description, heading, introduction and plain text sections. The shared generators derive the canonical URL, sitemap and both AI discovery files. Keep existing routes, navigation, resources and controls unchanged.

Additional templates, rich embeds, custom links, existing visible copy, arbitrary code, global styling, assets, dependencies and release plumbing require separate checks. A proposer can change the PR workflow. Its checks give early feedback only. On the installation PR the base lacks the inspector and the eligibility step prints a notice without testing eligibility.

The build repeats source checks against the canonical main branch and the live annotated tag. It runs the full tests, design checks and production packaging in a fresh directory. The receipt binds the policy revision, starting main, candidate commit and tree, live Worker, deployed release, build marker, bundled module, configuration and every exported file. Capture the printed SHA-256 directly in a protected record held independently of the proposal and package. Discard failed or partial builds. Never accept a proposer-supplied digest.

```sh
node ops/build-candidate.mjs verify "$base" "$head" "$OUTPUT_DIR" "$TRUSTED_SHA256"
# After a separately authorized merge, in the same pinned policy checkout
git fetch origin main --tags
node ops/build-candidate.mjs merged "$base" "$head" "$OUTPUT_DIR" "$TRUSTED_SHA256"
```

Both checks are read-only. Before release, the independent publisher must require the protected record, current main with the exact tested tree, unchanged serving version and full traffic on that version. Hold the verified package immutable. Upload only the prebuilt module and static bytes to the existing site with the reviewed production bindings. Never execute scripts from the package, rebuild it in the publisher or switch traffic to a different version. Preserve release tags and check the live site as above. The initial installation grants no publisher permissions and does not change approval rules. Keep automatic releases disabled until alternate uploads, restores and traffic changes are denied to the proposer and a failing candidate has been rejected at that boundary.
