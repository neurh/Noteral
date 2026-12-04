import { describe, expect, it } from "vitest";
import { needsPlayerHost, playerFrameUrl } from "./playerHost";

describe("player host", () => {
  it("is needed only where the page cannot send a referrer", () => {
    expect(needsPlayerHost({ protocol: "wails:", hostname: "localhost" })).toBe(true);
    expect(needsPlayerHost({ protocol: "http:", hostname: "wails.localhost" })).toBe(true);
    expect(needsPlayerHost({ protocol: "http:", hostname: "localhost" })).toBe(false);
    expect(needsPlayerHost({ protocol: "https:", hostname: "notes.example.com" })).toBe(false);
  });
  it("wraps the player URL for the host", () => {
    const src = "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?rel=0&autoplay=1";
    expect(playerFrameUrl(src, "Big Buck Bunny", "")).toBe(src);
    const url = new URL(playerFrameUrl(src, "Big Buck Bunny", "http://127.0.0.1:4000"));
    expect(url.origin).toBe("http://127.0.0.1:4000");
    expect(url.pathname).toBe("/embed");
    expect(url.searchParams.get("src")).toBe(src);
    expect(url.searchParams.get("title")).toBe("Big Buck Bunny");
  });
});
