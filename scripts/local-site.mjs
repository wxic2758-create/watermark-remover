// Serve exactly the static artifact through the Worker's request/response logic.
// The preview has no live database or production credentials.
import { readFile, stat } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import worker from "../worker.mjs";

const base = resolve("dist");
const mimes = {
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".mjs": "text/javascript",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".avif": "image/avif",
  ".webp": "image/webp",
  ".json": "application/json",
  ".xml": "application/xml",
  ".webmanifest": "application/manifest+json",
  ".ico": "image/x-icon",
  ".zip": "application/zip",
  ".csv": "text/csv",
};
const assets = {
  async fetch(request) {
    const url = new URL(request.url || request);
    let path;
    try {
      path = resolve(base, "." + decodeURIComponent(url.pathname));
    } catch {
      return new Response(null, { status: 400 });
    }
    if (path !== base && !path.startsWith(base + sep)) return new Response(null, { status: 404 });
    let status = 200;
    try {
      if ((await stat(path)).isDirectory()) {
        if (!url.pathname.endsWith("/")) {
          url.pathname += "/";
          return Response.redirect(url, 307);
        }
        path = resolve(path, "index.html");
      }
      await stat(path);
    } catch {
      path = resolve(base, "404.html");
      status = 404;
    }
    const headers = { "Content-Type": mimes[extname(path)] || "application/octet-stream" };
    return new Response(request.method === "HEAD" ? null : await readFile(path), { status, headers });
  },
};
export async function serve(port = 0, { DB, productionHeaders = false, streamHome } = {}) {
  await stat(resolve(base, "index.html"));
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1:" + server.address().port);
      const init = { method: req.method, headers: req.headers };
      if (!["GET", "HEAD"].includes(req.method)) Object.assign(init, { body: req, duplex: "half" });
      // A rebuild swaps the inline script hashes under this long-lived local
      // server. A fresh binding keeps the Worker's CSP cache tied to this request.
      const response = await worker.fetch(new Request(url, init), {
        DB,
        ASSETS: { ...assets },
        SHIPSITE_ENVIRONMENT: productionHeaders ? "production" : "preview",
        CSP_SCRIPT_SRC: "enforce",
      });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      const body = new Uint8Array(await response.arrayBuffer());
      if (streamHome && url.pathname === "/" && req.method === "GET") await streamHome(res, body);
      else res.end(body);
    } catch (e) {
      console.error(e.message);
      res.writeHead(500);
      res.end();
    }
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return { server, baseURL: "http://127.0.0.1:" + server.address().port };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { baseURL } = await serve(Number(process.env.PORT ?? 3518));
  console.log("Local preview at " + baseURL);
}
