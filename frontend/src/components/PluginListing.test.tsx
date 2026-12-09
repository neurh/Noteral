// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", async (original) => {
  const actual = await original<typeof import("../lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      pluginImage: vi.fn(async (_id: string, path: string) => (path === "missing.png" ? Promise.reject(new Error("no")) : `data:image/png;base64,${path}`)),
      communityPluginImage: vi.fn(async (_repo: string, path: string) => `data:image/png;base64,${path}`),
    },
  };
});

const { CategoryChips, CategoryPills, CategoryTiles, DetailsEditor, PluginIcon, iconIsFile } = await import("./PluginListing");
const { api } = await import("../lib/api");

afterEach(cleanup);

describe("PluginIcon", () => {
  it("tells file icons from lucide names and emoji", () => {
    expect(iconIsFile("icon.png")).toBe(true);
    expect(iconIsFile("assets/logo.svg")).toBe(true);
    expect(iconIsFile("timer")).toBe(false);
    expect(iconIsFile("emoji:⏱️")).toBe(false);
  });

  it("renders a lucide icon with the plugin's colour", () => {
    const { container } = render(<PluginIcon icon="timer" color="#2f8f6b" />);
    const tile = container.querySelector(".ps-glyph")!;
    expect(tile.classList.contains("has-color")).toBe(true);
    expect((tile as HTMLElement).style.getPropertyValue("--glyph-color")).toBe("#2f8f6b");
    expect(tile.querySelector("svg")).toBeTruthy();
  });

  it("renders an emoji", () => {
    render(<PluginIcon icon="emoji:🍅" />);
    expect(screen.getByText("🍅")).toBeTruthy();
  });

  it("loads a bundle image, and falls back when it is missing", async () => {
    const { container } = render(<PluginIcon icon="icon.png" source={{ pluginId: "a.b" }} />);
    await vi.waitFor(() => expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,icon.png"));
    expect(api.pluginImage).toHaveBeenCalledWith("a.b", "icon.png");

    const missing = render(<PluginIcon icon="missing.png" source={{ pluginId: "a.b" }} />);
    await vi.waitFor(() => expect(api.pluginImage).toHaveBeenCalledWith("a.b", "missing.png"));
    expect(missing.container.querySelector("img")).toBeNull();
    expect(missing.container.querySelector("svg")).toBeTruthy();
  });

  it("loads a community plugin's image from its repo", async () => {
    const { container } = render(<PluginIcon icon="logo.webp" source={{ repo: "owner/repo" }} />);
    await vi.waitFor(() => expect(container.querySelector("img")).toBeTruthy());
    expect(api.communityPluginImage).toHaveBeenCalledWith("owner/repo", "logo.webp");
  });
});

describe("categories", () => {
  it("chips show only categories with plugins and toggle the filter", () => {
    const onChange = vi.fn();
    render(<CategoryChips counts={new Map([["appearance", 2], ["ai", 1]])} total={3} value={null} onChange={onChange} />);
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    fireEvent.click(screen.getByRole("radio", { name: /Themes & appearance/ }));
    expect(onChange).toHaveBeenCalledWith("appearance");
  });

  it("tiles skip empty categories", () => {
    const onPick = vi.fn();
    render(<CategoryTiles counts={new Map([["templates", 4]])} onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: /Templates/ }));
    expect(onPick).toHaveBeenCalledWith("templates");
    expect(screen.getByText("4 plugins")).toBeTruthy();
    expect(screen.queryByText(/Developer tools/)).toBeNull();
  });

  it("pills link to their category", () => {
    const onPick = vi.fn();
    render(<CategoryPills ids={["productivity"]} onPick={onPick} />);
    fireEvent.click(screen.getByRole("button", { name: /Productivity/ }));
    expect(onPick).toHaveBeenCalledWith("productivity");
  });
});

describe("DetailsEditor", () => {
  const initial = { name: "Focus", icon: "timer", color: "", categories: [] as never[], keywords: ["focus"] };

  it("saves name, colour, categories (max three) and keywords", async () => {
    const onSave = vi.fn(async () => undefined);
    const onClose = vi.fn();
    render(<DetailsEditor open kind="plugin" initial={initial} guessed={["productivity"]} maxUpload={1024 * 1024} onClose={onClose} onSave={onSave} />);
    expect(screen.getByText(/listed under Productivity/)).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue("Focus"), { target: { value: "Deep focus" } });
    fireEvent.click(screen.getByRole("radio", { name: "#2f8f6b" }));
    for (const name of [/Productivity/, /Widgets & Home/, /^AI$/]) fireEvent.click(screen.getByRole("button", { name }));
    expect((screen.getByRole("button", { name: /Templates/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText("focus, timer, writing"), { target: { value: "Focus, Timer, focus" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSave).toHaveBeenCalledWith({ name: "Deep focus", icon: "timer", color: "#2f8f6b", categories: ["home", "productivity", "ai"], keywords: ["focus", "timer"], upload: undefined });
  });

  it("refuses an empty name and too many keywords", async () => {
    const onSave = vi.fn(async () => undefined);
    render(<DetailsEditor open kind="plugin" initial={initial} guessed={[]} maxUpload={1024} onClose={() => undefined} onSave={onSave} />);
    fireEvent.change(screen.getByPlaceholderText("focus, timer, writing"), { target: { value: Array.from({ length: 13 }, (_, i) => `k${i}`).join(",") } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Use at most 12 keywords.")).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue("Focus"), { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Give it a name.")).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows the backend's error and stays open", async () => {
    const onClose = vi.fn();
    render(<DetailsEditor open kind="customization" initial={initial} guessed={[]} maxUpload={1024} onClose={onClose} onSave={async () => Promise.reject(new Error("icon: unknown"))} />);
    expect(screen.queryByPlaceholderText("focus, timer, writing")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/icon: unknown/)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});
