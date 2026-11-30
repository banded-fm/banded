import { useEffect, useState } from "react";
// Spotify's own icon, unaltered (developer.spotify.com/documentation/design: "Icon", green RGB)
import spotifyIcon from "../assets/spotify-icon-green.svg";
import { getSpotifyArtistUrl } from "../api/musicbrainz";

/**
 * Spotify's icon, linking to the artist: their own Spotify page when MusicBrainz links it (by MBID), else Spotify's
 * search for the name. In the header of Upcoming's concert panel and the Graph's artist panel.
 */
export function SpotifyLink({ name, mbid }: { name: string; mbid?: string }) {
  const [page, setPage] = useState<{ id: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!mbid || page?.id === mbid) return;
    let live = true;
    getSpotifyArtistUrl(mbid)
      .then((url) => { if (live) setPage({ id: mbid, url }); })
      .catch(() => { /* the search link stays */ });
    return () => { live = false; };
  }, [mbid]); // eslint-disable-line react-hooks/exhaustive-deps
  const url = (page?.id === mbid ? page?.url : null) ?? `https://open.spotify.com/search/${encodeURIComponent(name)}`;
  return (
    // open.spotify.com links open the app where it's installed, as Spotify's guidelines ask
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      style={style}
      aria-label={`Listen to ${name} on Spotify`}
      title="Listen on Spotify"
    >
      {/* 22 px (Spotify's minimum is 21), with half its height clear around it inside the 44 px tap target */}
      <img src={spotifyIcon} alt="" width={22} height={22} />
    </a>
  );
}

const style: React.CSSProperties = {
  display: "flex", alignItems: "center", justifyContent: "center", width: "44px", height: "44px", margin: "-11px 0",
};
