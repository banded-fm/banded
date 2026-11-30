import { describe, expect, it } from "vitest";
import { pickSpotifyArtistUrl, pickYouTubeArtistUrl, type MBRelation } from "../api/musicbrainz";

const url = (resource: string, extra: Partial<MBRelation> = {}): MBRelation =>
  ({ type: "free streaming", "target-type": "url", direction: "forward", url: { resource }, ...extra });

describe("pickSpotifyArtistUrl", () => {
  it("finds the artist's Spotify page among its links", () => {
    expect(pickSpotifyArtistUrl([
      url("https://www.deezer.com/artist/123"),
      url("https://open.spotify.com/artist/2ye2Wgw4gimLv2eAKyk1NB"),
    ])).toBe("https://open.spotify.com/artist/2ye2Wgw4gimLv2eAKyk1NB");
  });

  it("prefers a current link to an ended one, and ignores albums, tracks and other kinds", () => {
    expect(pickSpotifyArtistUrl([
      url("https://open.spotify.com/artist/old", { ended: true }),
      url("https://open.spotify.com/album/1A2B"),
      url("https://open.spotify.com/artist/new"),
    ])).toBe("https://open.spotify.com/artist/new");
    expect(pickSpotifyArtistUrl([url("https://open.spotify.com/album/1A2B")])).toBeNull();
    expect(pickSpotifyArtistUrl(undefined)).toBeNull();
  });
});

describe("pickYouTubeArtistUrl", () => {
  const yt = (resource: string, extra: Partial<MBRelation> = {}) => url(resource, { type: "youtube", ...extra });

  it("finds the artist's channel: handle, /channel/, /user/ or /c/", () => {
    expect(pickYouTubeArtistUrl([url("https://open.spotify.com/artist/x"), yt("https://www.youtube.com/@ArcticMonkeys")]))
      .toBe("https://www.youtube.com/@ArcticMonkeys");
    expect(pickYouTubeArtistUrl([yt("https://www.youtube.com/channel/UC1a2b3c")])).toBe("https://www.youtube.com/channel/UC1a2b3c");
    expect(pickYouTubeArtistUrl([yt("https://www.youtube.com/user/arcticmonkeys")])).toBe("https://www.youtube.com/user/arcticmonkeys");
    expect(pickYouTubeArtistUrl([yt("https://youtube.com/c/Name/")])).toBe("https://youtube.com/c/Name/");
  });

  it("prefers the youtube relation, then a current link; ignores videos and playlists", () => {
    expect(pickYouTubeArtistUrl([
      url("https://www.youtube.com/channel/UCstreaming"),
      yt("https://www.youtube.com/@old", { ended: true }),
      yt("https://www.youtube.com/@current"),
    ])).toBe("https://www.youtube.com/@current");
    expect(pickYouTubeArtistUrl([yt("https://www.youtube.com/watch?v=abc"), yt("https://www.youtube.com/playlist?list=PL1")])).toBeNull();
    expect(pickYouTubeArtistUrl(undefined)).toBeNull();
  });

  it("opens a YouTube Music channel on YouTube", () => {
    expect(pickYouTubeArtistUrl([url("https://music.youtube.com/channel/UCmusic")])).toBe("https://www.youtube.com/channel/UCmusic");
  });
});
