import { createBrowserRouter, RouterProvider, Navigate } from "react-router-dom";
import { Layout } from "./components/Layout";
import { HomePage } from "./pages/HomePage";
import { ExplorePage } from "./pages/ExplorePage";
import { PlayPage } from "./pages/PlayPage";
import { DiscoverPage } from "./pages/DiscoverPage";
import { SimilarityPage } from "./pages/SimilarityPage";
import { AboutPage } from "./pages/AboutPage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { RouteError } from "./components/RouteError";
import { isStaleFileError, reloadForNewVersion } from "./staleVersion";
import { redirectLegacyHash } from "./legacyHash";

// Links from before the pages had paths (banded.fm/#/play?…) go to the path (banded.fm/play?…)
redirectLegacyHash();

// Paths (banded.fm/play), so search engines see each page (they ignore what's after a #); Cloudflare serves the app
// for any path (wrangler.jsonc). A data router rather than <BrowserRouter>: links with `viewTransition` (home <-> the
// other pages) only animate with one.
const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      {
        // A page that fails shows RouteError inside the nav bar and footer (not React Router's bare default)
        errorElement: <RouteError />,
        children: [
          { path: "/", element: <HomePage /> },
          { path: "/graph", element: <ExplorePage /> },
          { path: "/play", element: <PlayPage /> },
          { path: "/upcoming", element: <DiscoverPage /> },
          { path: "/connection", element: <SimilarityPage /> },
          // The Connection page was called Proximity (public/_redirects sends /proximity on with a 301 on Cloudflare)
          { path: "/proximity", element: <Navigate to="/connection" replace /> },
          { path: "/about", element: <AboutPage /> },
          { path: "/privacy", element: <PrivacyPage /> },
          // Loaded on demand, with the map library. Its file missing (a deploy since this tab opened): reload once for
          // the new version, waiting meanwhile; past that, RouteError.
          {
            path: "/map",
            lazy: () => import("./pages/ScenesPage")
              .then((m) => ({ Component: m.ScenesPage }))
              .catch((e: unknown) => {
                if (isStaleFileError(e) && reloadForNewVersion()) return new Promise<never>(() => {});
                throw e;
              }),
          },
          { path: "*", element: <Navigate to="/" replace /> },
        ],
      },
    ],
  },
], { basename: import.meta.env.BASE_URL.replace(/\/$/, "") || "/" });

function App() {
  return <RouterProvider router={router} />;
}

export default App;
