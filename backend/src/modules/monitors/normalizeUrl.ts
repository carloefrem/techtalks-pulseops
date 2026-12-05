/**
 * Duplicate-URL rule (docs/api/README.md §6.3). Two URLs are the same monitor target if they
 * are equal after:
 *   1. lowercasing the scheme and host,
 *   2. removing the default port (:80 for http, :443 for https),
 *   3. removing the #fragment,
 *   4. treating an empty path as "/",
 *   5. keeping the rest of the path and the query string as typed.
 *
 * The WHATWG URL parser already does 1, 2 and 4, so this only drops the fragment.
 * `http://` and `https://` stay different. `/health` and `/health/` stay different.
 *
 * The result is stored in monitors.url_normalized (UNIQUE per user) and is used only for the
 * duplicate check; the API keeps returning the URL as the user typed it.
 * Call it after the URL passed the safety check, which guarantees it parses.
 */
export function normalizeMonitorUrl(raw: string): string {
  const url = new URL(raw.trim());
  url.hash = "";
  return url.href;
}
