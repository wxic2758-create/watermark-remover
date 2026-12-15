// Run on a clean production build. Each change lives in a disposable local clone.
// Only Wrangler's dry-run packaging path is invoked. This script has no live mode.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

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
function testBuild(description, html, allowed, evidence) {
  assert.notEqual(html, good, "Test mutation did not apply");
  writeFileSync(target, html);
  const run = spawnSync(
    process.execPath,
    [
      resolve("node_modules/wrangler/bin/wrangler.js"),
      "deploy",
      "--dry-run",
      "--env",
      "production",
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
