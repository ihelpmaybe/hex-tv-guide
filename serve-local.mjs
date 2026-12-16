// Local static boot for HEX TV Guide (product root — not lab).
//   node serve-local.mjs
//   http://127.0.0.1:8767/
// Explicit kill is final: refuse start when .killed / chair kill-marker exists.
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.GUIDE_PORT || 8767);
const localKilled = path.join(root, ".killed");
const chairKilled = path.join(root, "..", "tts", "desk", "kill-markers", "hex-tv-guide.killed");
if (fs.existsSync(localKilled) || fs.existsSync(chairKilled)) {
  console.error(
    "BLOCKED: hex-tv-guide kill marker present (explicit kill is final). Clear .killed only when the operator asks to start again."
  );
  process.exit(3);
}
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

function underRoot(full) {
  const normRoot = path.normalize(root + path.sep);
  const normFull = path.normalize(full);
  return normFull.startsWith(normRoot) || normFull === path.normalize(root);
}

http
  .createServer((req, res) => {
    try {
      let rel = decodeURIComponent((req.url || "/").split("?")[0]).replace(/^\/+/, "");
      if (!rel || rel.endsWith("/")) rel = path.posix.join(rel, "index.html");
      if (rel.split("/").some((p) => p === ".." || p.startsWith("."))) {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      // Lab is retired — do not serve that face from the Guide boot.
      if (rel === "lab" || rel.startsWith("lab/")) {
        res.writeHead(410, { "content-type": "text/plain; charset=utf-8" });
        res.end("HEX TV Lab is retired. Use the Guide at /");
        return;
      }
      const file = path.normalize(path.join(root, rel));
      if (!underRoot(file) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        "content-type": types[ext] || "application/octet-stream",
        "cache-control": "no-store",
      });
      fs.createReadStream(file).pipe(res);
    } catch {
      res.writeHead(500);
      res.end("error");
    }
  })
  .listen(port, "127.0.0.1", () => {
    console.log("HEX TV Guide http://127.0.0.1:" + port + "/");
  });
