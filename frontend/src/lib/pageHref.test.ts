import { describe, expect, it } from "vitest";
import { pageHref, parsePageHref } from "./pageHref";

describe("parsePageHref", () => {
  it("reads both page-link schemes", () => {
    expect(parsePageHref("noteral://page/pg_abc")).toEqual({ pageId: "pg_abc" });
    expect(parsePageHref("noteral-page://pg_abc")).toEqual({ pageId: "pg_abc" });
  });

  it("reads a block fragment", () => {
    expect(parsePageHref("noteral://page/pg_abc#blk-1")).toEqual({ pageId: "pg_abc", blockId: "blk-1" });
    expect(parsePageHref("noteral-page://pg_abc#b_2")).toEqual({ pageId: "pg_abc", blockId: "b_2" });
  });

  it("ignores case, a trailing slash and a query", () => {
    expect(parsePageHref("NOTERAL://Page/pg_abc")).toEqual({ pageId: "pg_abc" });
    expect(parsePageHref("noteral://page/pg_abc/")).toEqual({ pageId: "pg_abc" });
    expect(parsePageHref("noteral://page/pg_abc?x=1#blk")).toEqual({ pageId: "pg_abc", blockId: "blk" });
  });

  it("rejects other links and empty ids", () => {
    expect(parsePageHref("noteral://page/")).toBeNull();
    expect(parsePageHref("noteral-page://")).toBeNull();
    expect(parsePageHref("https://example.com/noteral://page/x")).toBeNull();
    expect(parsePageHref("noteral://settings/x")).toBeNull();
    expect(parsePageHref("")).toBeNull();
    expect(parsePageHref(undefined)).toBeNull();
  });
});

describe("pageHref", () => {
  it("writes the app scheme", () => {
    expect(pageHref("pg_abc")).toBe("noteral://page/pg_abc");
    expect(pageHref("pg_abc", "blk")).toBe("noteral://page/pg_abc#blk");
  });

  it("round-trips", () => {
    expect(parsePageHref(pageHref("pg_abc", "blk"))).toEqual({ pageId: "pg_abc", blockId: "blk" });
  });
});
