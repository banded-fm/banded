/**
 * Artist ids. Most are MusicBrainz IDs (MBIDs). A person only Discogs knows (a member of a group in the graph,
 * added by scripts/discogs_members.py) has the id "discogs:<Discogs artist id>"; once MusicBrainz has them, the
 * graph's redirects table maps that id to their MBID.
 */
export const DISCOGS_PREFIX = "discogs:";

export function isDiscogsId(id: string): boolean {
  return id.startsWith(DISCOGS_PREFIX);
}

/** The artist's page at its source: Discogs for a discogs: id, else MusicBrainz. */
export function sourcePage(id: string): { site: "Discogs" | "MusicBrainz"; url: string } {
  return isDiscogsId(id)
    ? { site: "Discogs", url: `https://www.discogs.com/artist/${encodeURIComponent(id.slice(DISCOGS_PREFIX.length))}` }
    : { site: "MusicBrainz", url: `https://musicbrainz.org/artist/${encodeURIComponent(id)}` };
}
