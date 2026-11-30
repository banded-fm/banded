import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { PAGES, pageHtml } from "./src/seo";

// An HTML file per page (graph.html, play.html, …: Cloudflare serves them at /graph, /play, …), each index.html with
// the page's own title, description and canonical URL, for search engines and link previews (src/seo.ts).
function pageHtmlFiles(): Plugin {
  let outDir = "";
  return {
    name: "banded-page-html",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    // Once the build is written (index.html with its script and style tags)
    writeBundle() {
      const index = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
      for (const page of PAGES) {
        if (page.path === "/") continue;
        fs.writeFileSync(path.join(outDir, `${page.path.slice(1)}.html`), pageHtml(index, page));
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  // Is this a Cloudflare build? Workers Builds sets WORKERS_CI=1; Cloudflare
  // Pages sets CF_PAGES. Either way, Cloudflare serves at the domain root.
  const isCloudflareBuild = Boolean(process.env.WORKERS_CI || process.env.CF_PAGES);

  // Base path precedence:
  //   1. Explicit DEPLOY_BASE env var (manual override, any host).
  //   2. Cloudflare build → "/" (workers.dev / pages.dev serve at root).
  //   3. Other production builds (the local preview) → "/banded/".
  //   4. Local dev → "/".
  const base =
    process.env.DEPLOY_BASE ??
    (isCloudflareBuild ? "/" : mode === "production" ? "/banded/" : "/");

  // CDN URL for the graph DB. Cloudflare's static-assets-only Worker can't hold
  // env vars, so we can't rely on VITE_GRAPH_DB_URL being set there. Instead,
  // default to the R2 bucket's custom domain on Cloudflare builds (cached by
  // Cloudflare; the bucket's r2.dev URL is off). An explicit VITE_GRAPH_DB_URL
  // env var still overrides.
  const CLOUDFLARE_R2_GRAPH_URL = "https://cdn.banded.fm/graph.db.gz";
  const graphDbCdnUrl =
    process.env.VITE_GRAPH_DB_URL ?? (isCloudflareBuild ? CLOUDFLARE_R2_GRAPH_URL : "");

  return {
    plugins: [react(), pageHtmlFiles()],
    base,
    define: {
      // Inlined at build; read in src/db/graphDb.ts.
      __GRAPH_DB_CDN_URL__: JSON.stringify(graphDbCdnUrl),
      // Cloudflare builds don't deploy graph.db.gz or scenes.json (public/.assetsignore; scenes.json is
      // gitignored), so the app asks the CDN straight away rather than getting a 404 from its own origin first.
      __ASSETS_ON_CDN__: JSON.stringify(isCloudflareBuild && Boolean(graphDbCdnUrl)),
    },
  };
});
