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
