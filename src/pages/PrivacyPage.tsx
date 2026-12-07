import { A, styles } from "./AboutPage";

const SUPPORT = "support@banded.fm";

/**
 * What Banded keeps and which services a visit talks to (/privacy). No accounts, cookies, ads or tracking, so no
 * cookie banner: what the browser keeps is the visitor's own choices and lookups, there for the features they use.
 * Analytics, when added, must be cookieless (no banner then either): see "Visit statistics".
 * Keep it in step with the code: a new service the browser contacts, or new data kept, belongs here.
 */
export function PrivacyPage() {
  return (
    <div className="page-container about-page" style={styles.container}>
      <div className="about-side" style={styles.side}>
        <h1 className="page-title about-title" style={styles.title}>Privacy</h1>
        <div className="eyebrow" style={{ marginTop: "24px" }}>Updated 7 December 2026</div>
      </div>
      <article className="about-content" style={styles.content}>
        <section style={styles.section}>
          <p style={styles.paragraph}>
            Banded has no accounts, cookies, ads or tracking. It doesn't know who you are, and it keeps nothing
            about you. Banded is run by Rahul Jaisimha.
          </p>
        </section>

        <section style={styles.section}>
          <h2 style={styles.heading}>Kept in your browser</h2>
          <p style={styles.paragraph}>
            To remember your choices between visits, Banded saves these in your browser's storage. They stay on
            your device and aren't sent anywhere:
          </p>
          <ul style={list}>
            <li>The artists you like, for Connection and Upcoming, and the last city you searched on Upcoming.</li>
            <li>Your current Six Degrees game.</li>
            <li>The graph you've built on Graph, and which kinds of connection its legend shows.</li>
            <li>Copies of recent lookups (concert listings, artist details), kept for a day so they aren't fetched again.</li>
          </ul>
          <p style={styles.paragraph}>
            To remove them, clear the site data for banded.fm in your browser's settings.
          </p>
        </section>

        <section style={styles.section}>
          <h2 style={styles.heading}>Services Banded uses</h2>
          <p style={styles.paragraph}>
            Like any website, using Banded sends requests from your browser, and with them your IP address, to
            the services it runs on:
          </p>
          <ul style={list}>
            <li>
              <A href="https://www.cloudflare.com/privacypolicy/">Cloudflare</A> hosts the site and the music
              graph your browser downloads.
            </li>
            <li>
              <A href="https://supabase.com/privacy">Supabase</A> hosts Banded's database: artist lookups and
              upcoming concerts go there, carrying the artist or city you searched for. Its servers keep
              standard request logs, which include IP addresses, for a short time.
            </li>
            <li>
              <A href="https://musicbrainz.org/doc/About/Privacy_Policy">MusicBrainz</A> answers some artist
              lookups, and finds an artist's Spotify and YouTube pages.
            </li>
          </ul>
          <p style={styles.paragraph}>
            Banded's own database doesn't store IP addresses or anything else about you. The site's font is
            served by Banded itself, so no font service sees your visit. Links to other sites (Spotify, YouTube,
            Ko-fi, GitHub) only contact them when you follow them.
          </p>
        </section>

        {/* Analytics: when they're added (cookieless only, so no consent banner), name the service and what it
            counts here, and add its host to "Services Banded uses" */}
        <section style={styles.section}>
          <h2 style={styles.heading}>Visit statistics</h2>
          <p style={styles.paragraph}>
            Banded doesn't measure visits yet. If it starts, it will use cookieless analytics that count page
            views without identifying you or following you to other sites, and this page will name the service.
          </p>
        </section>

        <section style={styles.section}>
          <h2 style={styles.heading}>Searches that find nothing</h2>
          <p style={styles.paragraph}>
            When an artist you search for or pick isn't in Banded's data, its name (or its MusicBrainz ID) is
            saved, with the page it came from, so the artist can be added. Concert listings fetched for your
            searches are kept to build Banded's data too. Nothing about you is saved with either.
          </p>
        </section>

        <section style={styles.section}>
          <h2 style={styles.heading}>Contact</h2>
          <p style={styles.paragraph}>
            Questions about this page: <A href={`mailto:${SUPPORT}`}>{SUPPORT}</A>
          </p>
        </section>
      </article>
    </div>
  );
}

const list: React.CSSProperties = { ...styles.paragraph, margin: 0, paddingLeft: "1.2em", display: "flex", flexDirection: "column", gap: "8px" };
