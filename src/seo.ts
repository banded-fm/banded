/**
 * Each page's title and description. The build writes an HTML file per page with them (vite.config.ts), so search
 * engines and link previews see them without running the app; the app sets the tab's title from them as you move
 * around (Layout). Keep public/sitemap.xml in step with the paths.
 */
export const SITE_URL = "https://banded.fm";

export interface PageMeta {
  path: string;
  title: string;
  description: string;
}

export const PAGES: PageMeta[] = [
  {
    path: "/",
    title: "Banded: map the connections between music artists",
    description: "Banded maps the real-world connections between musical artists: shared band members, side projects, collaborations, producers and tour support. Explore an artist's network, find music scenes on a world map, score how close an artist is to your taste, find upcoming concerts, and play a daily six degrees game.",
  },
  {
    path: "/graph",
    title: "Graph: explore an artist's network · Banded",
    description: "Search any artist and walk through their network: band members, side projects, collaborators, producers and the acts they toured with, from MusicBrainz and setlist.fm.",
  },
  {
    path: "/map",
    title: "Map: the world's music scenes · Banded",
    description: "The world's music scenes on a map: in 80 cities, clusters of connected artists, named by genre and era.",
  },
  {
    path: "/connection",
    title: "Connection score: how close an artist is to your taste · Banded",
    description: "Find out how close any artist is to artists you already know: a connection score from 0 to 100, and how they connect.",
  },
  {
    path: "/upcoming",
    title: "Upcoming: concerts ranked by your taste · Banded",
    description: "Find upcoming concerts in a city, ranked by how close each artist is to the artists you already know.",
  },
  {
    path: "/play",
    title: "Six Degrees of Music: a daily puzzle · Banded",
    description: "Six degrees of music: a daily puzzle. Connect two artists through a series of shared musicians in as few steps as you can, or make your own puzzle and share it.",
  },
  {
    path: "/privacy",
    title: "Privacy · Banded",
    description: "Banded has no accounts, cookies or tracking: what it keeps in your browser, and the services a visit uses.",
  },
  {
    path: "/about",
    title: "About · Banded",
    description: "How Banded works: where its data comes from, how artists are connected and scored, and FAQs.",
  },
];

/** The page at a path (the router's, without the base), or Home's for any other. */
export function pageMeta(pathname: string): PageMeta {
  const path = pathname.replace(/\/+$/, "") || "/";
  return PAGES.find((p) => p.path === path) ?? PAGES[0]!;
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * index.html as a page's own: its title, description, canonical URL, and Open Graph and Twitter title, description and
 * URL. Home's is index.html as it is.
 */
export function pageHtml(html: string, page: PageMeta): string {
  if (page.path === "/") return html;
  const title = escape(page.title), description = escape(page.description), url = `${SITE_URL}${page.path}`;
  const swaps: [RegExp, string][] = [
    [/<title>[^<]*<\/title>/, `<title>${title}</title>`],
    [/(<meta name="description" content=")[^"]*(")/, `$1${description}$2`],
    [/(<link rel="canonical" href=")[^"]*(")/, `$1${url}$2`],
    [/(<meta property="og:url" content=")[^"]*(")/, `$1${url}$2`],
    [/(<meta property="og:title" content=")[^"]*(")/, `$1${title}$2`],
    [/(<meta property="og:description" content=")[^"]*(")/, `$1${description}$2`],
    [/(<meta name="twitter:title" content=")[^"]*(")/, `$1${title}$2`],
    [/(<meta name="twitter:description" content=")[^"]*(")/, `$1${description}$2`],
  ];
  return swaps.reduce((out, [re, to]) => {
    if (!re.test(out)) throw new Error(`index.html has no match for ${re}`);
    return out.replace(re, to);
  }, html);
}
