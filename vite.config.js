import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const root = path.dirname(fileURLToPath(import.meta.url));

/** Thin wrap — existing index.html + js/kit. Dark-first in HTML. */
function copyUnbundled(relPaths) {
  return {
    name: "copy-unbundled-face",
    closeBundle() {
      const dist = path.resolve(root, "dist");
      for (const rel of relPaths) {
        const src = path.resolve(root, rel);
        if (!fs.existsSync(src)) continue;
        const dest = path.resolve(dist, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.cpSync(src, dest, { recursive: true });
      }
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [
    copyUnbundled([
      "js",
      "kit",
      "css",
      "data",
      "assets",
      "companion",
      "lab",
      "og.png",
      "analytics.html",
      "robots.txt",
      "sitemap.xml",
    ]),
  ],
  server: {
    host: "127.0.0.1",
    port: 5284,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 5284,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: path.resolve(root, "index.html"),
        analytics: path.resolve(root, "analytics.html"),
      },
    },
  },
});
