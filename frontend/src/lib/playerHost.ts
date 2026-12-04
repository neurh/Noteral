/**
 * Where embedded players (YouTube, Vimeo, …) are framed from.
 *
 * The desktop app's pages load from a custom scheme (wails://localhost), and a
 * page there sends no Referer, which YouTube answers with "Video player
 * configuration error" (153). The app runs a loopback player host
 * (internal/embedhost) whose http origin sends one; GET /__embed-host names it.
 * Pages served over ordinary http(s) (the server build in a browser) frame the
 * player directly.
 */
let base: Promise<string> | null = null;

/** True when this page's own origin cannot send a referrer to a player. */
export function needsPlayerHost(location: Pick<Location, "protocol" | "hostname"> = window.location): boolean {
  if (location.protocol !== "http:" && location.protocol !== "https:") return true;
  return location.hostname === "wails.localhost";
}

/** The player host's origin, or "" to frame players directly. */
export function playerHostBase(): Promise<string> {
  if (!needsPlayerHost()) return Promise.resolve("");
  base ??= fetch("/__embed-host", { cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .then((value: unknown) => {
      const found = value && typeof value === "object" ? (value as { base?: unknown }).base : "";
      return typeof found === "string" && /^http:\/\/127\.0\.0\.1:\d+$/.test(found) ? found : "";
    })
    .catch(() => "");
  return base;
}

/** The URL to frame for a player: through the host when there is one. */
export function playerFrameUrl(src: string, title: string, host: string): string {
  if (!host) return src;
  return `${host}/embed?${new URLSearchParams({ src, title: title.slice(0, 200) })}`;
}
