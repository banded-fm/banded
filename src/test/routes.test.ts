import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { pathFromLegacyHash } from "../legacyHash";
import { PAGES, pageHtml, pageMeta } from "../seo";

describe("pathFromLegacyHash", () => {
  it("turns an old hash route into its path, with its query", () => {
    expect(pathFromLegacyHash("/", "", "#/play?start=a&end=b")).toBe("/play?start=a&end=b");
    expect(pathFromLegacyHash("/", "", "#/graph")).toBe("/graph");
    expect(pathFromLegacyHash("/", "", "#/")).toBe("/");
    expect(pathFromLegacyHash("/banded/", "", "#/map")).toBe("/banded/map");
  });

  it("keeps the page's own query, the hash's winning", () => {
    expect(pathFromLegacyHash("/", "?debug=1", "#/graph")).toBe("/graph?debug=1");
    expect(pathFromLegacyHash("/", "?city=Paris&debug=1", "#/upcoming?city=London")).toBe("/upcoming?city=London&debug=1");
  });

  it("leaves anything else alone", () => {
    expect(pathFromLegacyHash("/", "", "")).toBeNull();
    expect(pathFromLegacyHash("/", "", "#section")).toBeNull();
  });
});

describe("page titles and descriptions", () => {
  const index = readFileSync(new URL("../../index.html", import.meta.url), "utf8");

  it("finds a page by its path, Home for any other", () => {
    expect(pageMeta("/play").title).toBe("Six Degrees of Music: a daily puzzle · Banded");
    expect(pageMeta("/play/").path).toBe("/play");
    expect(pageMeta("/nowhere").path).toBe("/");
  });

  it("writes each page's own title, description and URLs into index.html", () => {
    expect(pageHtml(index, PAGES[0]!)).toBe(index);
    const play = pageHtml(index, pageMeta("/play"));
    expect(play).toContain("<title>Six Degrees of Music: a daily puzzle · Banded</title>");
    expect(play).toContain('<link rel="canonical" href="https://banded.fm/play" />');
    expect(play).toContain('<meta property="og:url" content="https://banded.fm/play" />');
    expect(play).not.toContain("Banded maps the real-world connections");
    expect(pageHtml(index, pageMeta("/graph"))).toContain("Search any artist and walk through their network: band members, side projects, collaborators, producers and the acts they toured with");
  });

  it("lists every page in the sitemap", () => {
    const sitemap = readFileSync(new URL("../../public/sitemap.xml", import.meta.url), "utf8");
    for (const p of PAGES) expect(sitemap).toContain(`<loc>https://banded.fm${p.path}</loc>`);
  });
});
