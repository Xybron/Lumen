import http from "node:http";
import fs from "node:fs/promises";
import { watch } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "./build.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(root, "dist");
const port = Number(process.env.PORT || 4175);
await build();
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};
const server = http.createServer(async (request, response) => {
  try {
    if (!["GET", "HEAD"].includes(request.method)) {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    const pathname = decodeURIComponent(
      new URL(request.url, "http://localhost").pathname,
    );
    // Cloudflare Pages serves /privacy from privacy.html; mirror that locally.
    const clean = pathname === "/" ? "/index.html" : path.extname(pathname) ? pathname : pathname + ".html";
    const file = path.resolve(output, "." + clean);
    if (
      !file.startsWith(output + path.sep) ||
      pathname.split("/").some((part) => part.startsWith("."))
    ) {
      response.writeHead(403).end("Forbidden");
      return;
    }
    const data = await fs.readFile(file);
    response.writeHead(200, {
      "Content-Type": mime[path.extname(file)] || "application/octet-stream",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    });
    response.end(request.method === "HEAD" ? undefined : data);
  } catch (error) {
    const missing = error.code === "ENOENT" || error.code === "EISDIR";
    const page = missing ? await fs.readFile(path.join(output, "404.html")).catch(() => null) : null;
    response
      .writeHead(missing ? 404 : 400, {
        "Content-Type": page ? "text/html; charset=utf-8" : "text/plain; charset=utf-8",
      })
      .end(page ?? "Page not found. Return to / for Lumen downloads.");
  }
});
server.listen(port, "127.0.0.1", () =>
  console.log(`Lumen downloads preview: http://127.0.0.1:${port}`),
);
const watchers = [];
let debounce;
let rebuilding = false;
let queued = false;
async function rebuild() {
  if (rebuilding) {
    queued = true;
    return;
  }
  rebuilding = true;
  try {
    await build();
    console.log("Rebuilt. Refresh your browser.");
  } catch (error) {
    console.error("Build failed:", error.message);
  } finally {
    rebuilding = false;
    if (queued) {
      queued = false;
      void rebuild();
    }
  }
}
if (process.argv.includes("--watch")) {
  for (const folder of ["src", "content", "public"])
    watchers.push(
      watch(path.join(root, folder), { recursive: true }, () => {
        clearTimeout(debounce);
        debounce = setTimeout(rebuild, 100);
      }),
    );
}
function close() {
  clearTimeout(debounce);
  watchers.forEach((watcher) => watcher.close());
  server.close();
}
process.once("SIGINT", close);
process.once("SIGTERM", close);
