// The pinned Wrangler passes the current command to custom build hooks.
if (process.env.WRANGLER_COMMAND !== "dev") {
  console.error(
    "Local development only. Select --env preview or --env production explicitly.",
  );
  process.exitCode = 1;
}
