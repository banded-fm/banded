/**
 * The app's pages were hash routes (banded.fm/#/play?start=…) until it moved to paths (banded.fm/play?start=…).
 * Links shared before then still work: the hash becomes the path before the router starts.
 */

/**
 * Where a URL with an old hash route goes: the base, the hash's path, and the query of both (the hash's wins). Null
 * when there's no hash route.
 */
export function pathFromLegacyHash(base: string, search: string, hash: string): string | null {
  if (!hash.startsWith("#/")) return null;
  const route = hash.slice(2);
  const q = route.indexOf("?");
  const path = q < 0 ? route : route.slice(0, q);
  const params = new URLSearchParams(search);
  if (q >= 0) new URLSearchParams(route.slice(q)).forEach((value, key) => params.set(key, value));
  const query = params.toString();
  return `${base.endsWith("/") ? base : `${base}/`}${path}${query ? `?${query}` : ""}`;
}

/** Swaps an old hash route in the address bar for its path, without a reload or a history entry. */
export function redirectLegacyHash(): void {
  const to = pathFromLegacyHash(import.meta.env.BASE_URL, window.location.search, window.location.hash);
  if (to) window.history.replaceState(null, "", to);
}
