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

  // CDN URL for the graph DB: the published graph on the R2 bucket's custom
  // domain (the bucket's r2.dev URL is off). The graph isn't in git, so every
  // build has it. Every build tries a same-origin public/graph.db.gz first (a
  // local build, or npm run fetch-graph) and falls back to it; Cloudflare never
  // deploys the file, so there that's one small request answered with the app's
  // index.html (~0.1 s) before the CDN. An explicit VITE_GRAPH_DB_URL env
  // var still overrides.
  const PUBLISHED_GRAPH_URL = "https://cdn.banded.fm/graph.db.gz";
  const graphDbCdnUrl = process.env.VITE_GRAPH_DB_URL ?? PUBLISHED_GRAPH_URL;

  return {
    plugins: [react(), pageHtmlFiles()],
    base,
    define: {
      // Inlined at build; read in src/db/graphDb.ts.
      __GRAPH_DB_CDN_URL__: JSON.stringify(graphDbCdnUrl),
    },
  };
});
