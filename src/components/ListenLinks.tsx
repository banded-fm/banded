import { useEffect, useState } from "react";
// Spotify's own icon, black (developer.spotify.com/documentation/design: "Icon", black RGB)
import spotifyIcon from "../assets/spotify-icon-black.svg";
// YouTube's own icon, unaltered (YouTube brand resources: "YouTube Icon", almost black)
import youtubeIcon from "../assets/youtube-icon.svg";
import { getArtistLinks, type ArtistLinks } from "../api/musicbrainz";

/**
 * Spotify's and YouTube's icons, linking to the artist: their own Spotify page and YouTube channel when MusicBrainz
 * links them (by MBID, one request for both), else each site's search for the name. In the header of Upcoming's
 * concert panel and the Graph's artist panel.
 */
export function ListenLinks({ name, mbid }: { name: string; mbid?: string }) {
  const [links, setLinks] = useState<{ id: string; links: ArtistLinks } | null>(null);
  useEffect(() => {
    if (!mbid || links?.id === mbid) return;
    let live = true;
    getArtistLinks(mbid)
      .then((l) => { if (live) setLinks({ id: mbid, links: l }); })
      .catch(() => { /* the search links stay */ });
    return () => { live = false; };
  }, [mbid]); // eslint-disable-line react-hooks/exhaustive-deps
  const known = links?.id === mbid ? links?.links : null;
  const q = encodeURIComponent(name);
  return (
    // Set apart from what comes before them (the score, or the group/person label)
    <span style={group}>
      {/* open.spotify.com links open the app where it's installed, as Spotify's guidelines ask */}
      <a
        href={known?.spotify ?? `https://open.spotify.com/search/${q}`}
        target="_blank"
        rel="noopener noreferrer"
        style={style}
        aria-label={`Listen to ${name} on Spotify`}
        title="Listen on Spotify"
      >
        {/* 22 px (Spotify's minimum is 21), with half its height clear around it inside the 44 px tap target */}
        <img src={spotifyIcon} alt="" width={22} height={22} />
      </a>
      <a
        href={known?.youtube ?? `https://www.youtube.com/results?search_query=${q}`}
        target="_blank"
        rel="noopener noreferrer"
        style={style}
        aria-label={`Watch ${name} on YouTube`}
        title="Watch on YouTube"
      >
        {/* A little smaller than Spotify's icon (20 px high, its own proportions), in its own 44 px tap target */}
        <img src={youtubeIcon} alt="" width={28} height={20} />
      </a>
    </span>
  );
}

const group: React.CSSProperties = { display: "flex", alignItems: "center", marginLeft: "12px" };

const style: React.CSSProperties = {
  display: "flex", alignItems: "center", justifyContent: "center", width: "44px", height: "44px", margin: "-11px 0",
};
