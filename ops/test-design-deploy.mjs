// Run on a clean production build. Each change lives in a disposable local clone.
// Only Wrangler's dry-run packaging path is invoked. This script has no live mode.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { unstable_readConfig } from "wrangler";

const fixture = mkdtempSync(join(tmpdir(), "wmrn-release-"));
const target = join(fixture, "dist/index.html");
const good = readFileSync("dist/index.html", "utf8");
const env = {
  PATH: process.env.PATH,
  // WebKit uses the macOS session's real home and temporary directory.
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  LANG: process.env.LANG,
  USER: process.env.USER,
  XDG_CONFIG_HOME: join(fixture, ".cache", "config"),
  WRANGLER_SEND_METRICS: "false",
  CI: "1",
  PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
};
function testBuild(
  description,
  html,
  allowed,
  evidence,
  environment = "production",
) {
  writeFileSync(target, html);
  const run = spawnSync(
    process.execPath,
    [
      resolve("node_modules/wrangler/bin/wrangler.js"),
      "deploy",
      "--dry-run",
      ...(environment ? ["--env", environment] : []),
      "--outdir",
      ".cache/package",
    ],
    { cwd: fixture, env, encoding: "utf8", timeout: 180000 },
  );
  if (run.error) throw run.error;
  const output = (run.stdout + run.stderr).replace(/\x1b\[[0-9;]*m/g, "");
  assert.equal(run.status, allowed ? 0 : 1, output);
  assert.match(output, evidence, output);
  if (allowed) assert.match(output, /--dry-run: exiting now/, output);
  else assert.doesNotMatch(output, /Total Upload:/, output);
  if (allowed && environment === "production") {
    assert.match(output, /env\.DB \(photo-repair-3f73311c-production\)/);
    assert.match(output, /WatermarkRemoverNow design passed/);
  }
  if (environment === "preview")
    assert.doesNotMatch(
      output,
      /WatermarkRemoverNow design passed|photo-repair-3f73311c-production/,
    );
  console.log(description, "Wrangler exit", run.status);
}
try {
  execFileSync("git", [
    "clone",
    "-q",
    "--no-hardlinks",
    "--local",
    ".",
    fixture,
  ]);
  appendFileSync(join(fixture, ".git/info/exclude"), "\n/node_modules\n");
  symlinkSync(resolve("node_modules"), join(fixture, "node_modules"), "dir");
  cpSync("dist", join(fixture, "dist"), { recursive: true });
  const config = (env) =>
    unstable_readConfig(
      { config: join(fixture, "wrangler.toml"), env },
      { hideWarnings: true },
    );
  const local = config(),
    preview = config("preview"),
    prod = config("production");
  assert.equal(local.name, "wmrn-local-only");
  assert.equal(local.workers_dev, false);
  assert.equal(local.routes?.length ?? 0, 0);
  assert.equal(local.d1_databases.length, 0);
  assert.equal(local.build.command, "node ops/require-dev.mjs");
  execFileSync(process.execPath, ["ops/require-dev.mjs"], {
    cwd: fixture,
    env: { ...env, WRANGLER_COMMAND: "dev" },
  });
  assert.equal(prod.name, "shipsite-site-prj-3f73311c-626-watermark-remov");
  assert.equal(prod.build.command, "node ops/check-design.mjs");
  assert.equal(prod.assets.binding, "ASSETS");
  assert.equal(prod.version_metadata.binding, "CF_VERSION_METADATA");
  assert.equal(prod.vars.SHIPSITE_ENVIRONMENT, "production");
  assert.deepEqual(
    prod.routes.map((r) => [r.pattern, r.custom_domain]),
    [
      ["watermarkremovernow.com", true],
      ["www.watermarkremovernow.com", true],
    ],
  );
  assert.deepEqual(
    prod.d1_databases.map((db) => [db.binding, db.database_id]),
    [["DB", "a4956e89-889d-4e86-bdf2-ecf66050c5fe"]],
  );
  assert.equal(preview.name, prod.name + "-preview");
  assert.equal(preview.build.command, "");
  assert.deepEqual(
    preview.d1_databases.map((db) => [db.binding, db.database_id]),
    [["DB", "e544e2b4-ec17-4424-92a1-1a2f078edc64"]],
  );
  testBuild("No environment", good, false, /Local development only/, "");
  testBuild(
    "Preview",
    good,
    true,
    /env\.DB \(photo-repair-3f73311c-preview\)/,
    "preview",
  );
  testBuild(
    "Unchanged production export",
    good,
    true,
    /WatermarkRemoverNow design passed/,
  );
  const before = join(fixture, "dist/preview/before-704.e8a36cba34.avif");
  const after = join(fixture, "dist/preview/after-704.675467a557.avif");
  const first = readFileSync(before),
    second = readFileSync(after);
  assert(!first.equals(second));
  writeFileSync(before, second);
  writeFileSync(after, first);
  testBuild(
    "Swapped comparison image bytes",
    good,
    false,
    /Design differs.*assets/,
  );
  writeFileSync(before, first);
  writeFileSync(after, second);
  renameSync(before, before + ".moved.avif");
  testBuild("Renamed comparison image", good, false, /Design differs.*assets/);
  renameSync(before + ".moved.avif", before);
  assert(good.includes('name="description" content="'));
  testBuild(
    "SEO description",
    good.replace(
      'name="description" content="',
      'name="description" content="Local editing. ',
    ),
    true,
    /WatermarkRemoverNow design passed/,
  );
  testBuild(
    "Injected accent override",
    good.replace(
      "</head>",
      "<style>:root{--accent:#00baff!important}</style></head>",
    ),
    false,
    /Design differs.*sheets/,
  );
  testBuild(
    "Changed homepage layout",
    good.replace('class="hero wrap"', 'class="hero"'),
    false,
    /Design differs.*home|Horizontal overflow on \//,
  );
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
