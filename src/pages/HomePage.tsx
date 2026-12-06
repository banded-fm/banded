import { Link } from "react-router-dom";
import { SiteFooter } from "../components/SiteFooter";
import { Chevron } from "../components/Chevron";

/** The pages the home screen links to, in nav order: a sentence on wide screens, a few words on phones (the design). */
export const HOME_LINKS = [
  { to: "/graph", label: "Graph", description: "Search artists and walk through their network: band members, side projects and collaborators.", short: "Explore an artist’s network" },
  { to: "/map", label: "Map", description: "Explore the world’s music scenes based on the artist clusters in the graph.", short: "The world’s music scenes" },
  { to: "/connection", label: "Connection", description: "Find out how close any artist is to artists you already know.", short: "How close artists are to your taste" },
  { to: "/upcoming", label: "Upcoming", description: "Find upcoming concerts ranked by how close artists are to ones you know.", short: "Concerts that fit you" },
  { to: "/play", label: "Play", description: "Six degrees of music: a daily puzzle. Connect two artists through a series of shared musicians.", short: "Six degrees of music, daily" },
  { to: "/about", label: "About", description: "How it works and FAQs", short: "How it works" },
];

export function HomePage() {
  return (
    <div className="page-container home-page" style={styles.container}>
      <nav className="home-links" style={styles.links} aria-label="Pages">
        {HOME_LINKS.map((link, i) => (
          <Link key={link.to} to={link.to} viewTransition className="home-card" style={{ ...styles.row, ...(i === HOME_LINKS.length - 1 ? styles.lastRow : {}) }}>
            <span className="home-card-num" style={styles.num} aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
            <span className="home-card-title" style={styles.cardTitle}>{link.label}</span>
            {/* Phones: the design's chevron at the end of the row, level with the name */}
            <Chevron className="home-card-chevron" />
            <span className="home-card-text" style={styles.cardText}>
              <span className="wide-only">{link.description}</span>
              <span className="phone-only">{link.short}</span>
            </span>
          </Link>
        ))}
      </nav>
      {/* The wordmark, with what banded does beside it */}
      <div className="home-foot" style={styles.foot}>
        <h1 className="home-title" style={styles.title}>banded</h1>
        <p className="home-summary" style={styles.summary}>
          <span className="wide-only">
            banded maps the connections between artists: shared band members, side projects,
            collaborations and tour support.
          </span>
          <span className="phone-only">banded maps the connections between artists.</span>
        </p>
      </div>
      <SiteFooter inline />
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    flex: 1,
    overflowY: "auto",
    padding: "0 48px",
    display: "flex",
    flexDirection: "column",
  },
  // Wide screens: the rows centred between the top of the page and the top of the wordmark (phones: index.css)
  links: {
    flex: "1 0 auto",
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    padding: "32px 0",
    maxWidth: "600px",
  },
  // A page per row: its number, its name, what it does; 1px tint rules between
  row: {
    display: "flex",
    alignItems: "baseline",
    gap: "20px",
    padding: "14px 0",
    borderTop: "1px solid #D8CBBB",
    textDecoration: "none",
    color: "#2E0A14",
  },
  lastRow: { borderBottom: "1px solid #D8CBBB" },
  num: { width: "28px", flex: "none", fontSize: "12px", letterSpacing: "0.1em", color: "#7A1631" },
  cardTitle: {
    width: "170px",
    flex: "none",
    fontSize: "30px",
    lineHeight: 1,
    letterSpacing: "-0.04em",
    color: "#2E0A14",
    transition: "color 0.15s",
  },
  cardText: {
    fontSize: "14px",
    fontWeight: 400,
    lineHeight: 1.45,
    color: "#2E0A14",
  },
  // The wordmark at the bottom, just above the footer line; the summary's last line sits a little above its foot (the design)
  foot: {
    // The wordmark's ink is inside its box, but its line (0.8 high) isn't: without this the page scrolls a few px
    overflow: "hidden",
    flex: "none",   // on a short screen the page scrolls rather than squeezing it
    display: "flex",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: "32px",
  },
  title: {
    fontSize: "clamp(96px, 14vw, 190px)",
    fontWeight: 500,
    lineHeight: 0.8,
    letterSpacing: "-0.065em",
    color: "#2E0A14",
    marginLeft: "-8px",
    whiteSpace: "nowrap",
  },
  // Beside the wordmark at every wide width, narrowing (to its max of 552px) as the window does
  summary: {
    flex: "0 1 552px",
    minWidth: 0,
    maxWidth: "552px",
    paddingBottom: "clamp(18px, 2.7vw, 37px)",
    fontSize: "clamp(20px, 2.1vw, 28px)",
    lineHeight: 1.15,
    letterSpacing: "-0.035em",
    color: "#7A1631",
  },
};
