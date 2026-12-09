/**
 * How a plugin presents itself in Plugins: its icon (a lucide name, an emoji
 * or an image from its bundle), accent colour, categories, banner and
 * screenshots, plus the editor for the details of plugins and
 * customizations made in Noteral. Images of installed plugins come from the
 * bundle; images of community plugins that aren't installed are fetched by
 * the app from the plugin's release or repository (size and type checked,
 * cached) and arrive as data: URLs.
 */
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { Check, ChevronLeft, ChevronRight, ImageOff, Palette, Puzzle, X } from "lucide-react";
import { createPortal } from "react-dom";
import { api, errorMessage } from "../lib/api";
import type { Info } from "../lib/api";
import { CATEGORIES, CATEGORY_IDS, PLUGIN_COLORS, categoryInfo } from "../lib/pluginCategories";
import type { CategoryId } from "../lib/pluginCategories";
import { IconGlyph, resolveIconName } from "./PageIcon";
import { Modal } from "./Modal";

// Lazy like everywhere else, so the picker (and its emoji data) stays in its own chunk.
const IconPickerDialog = lazy(() => import("./IconPickerDialog").then((module) => ({ default: module.IconPickerDialog })));

/** Where a plugin's bundle images come from. */
export type ImageSource = { pluginId: string; version?: string } | { repo: string } | null;

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|svg)$/i;

/** True when an icon value names a file in the bundle rather than a lucide icon or emoji. */
export function iconIsFile(icon: string | undefined): boolean {
  return Boolean(icon && IMAGE_EXT.test(icon) && !icon.startsWith("emoji:") && !icon.startsWith("data:"));
}

const images = new Map<string, Promise<string>>();

function imageKey(source: NonNullable<ImageSource>, path: string) {
  return "repo" in source ? `repo:${source.repo}:${path}` : `id:${source.pluginId}@${source.version ?? ""}:${path}`;
}

/** Loads (once) a bundle image as a data: URL; "" when it can't be shown. */
export function loadListingImage(source: ImageSource, path: string | undefined): Promise<string> {
  if (!source || !path) return Promise.resolve("");
  const key = imageKey(source, path);
  let pending = images.get(key);
  if (!pending) {
    pending = ("repo" in source ? api.communityPluginImage(source.repo, path) : api.pluginImage(source.pluginId, path)).catch(() => "");
    images.set(key, pending);
    if (images.size > 300) images.delete(images.keys().next().value as string);
  }
  return pending;
}

/** Drop cached images of an installed plugin, after its icon was replaced. */
export function forgetListingImages(pluginId: string) {
  for (const key of [...images.keys()]) if (key.startsWith(`id:${pluginId}@`)) images.delete(key);
}

/** A bundle image as a data: URL: undefined while loading, "" when missing. */
export function useListingImage(source: ImageSource, path: string | undefined): string | undefined {
  const key = source && path ? imageKey(source, path) : "";
  const [state, setState] = useState<{ key: string; url: string } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    void loadListingImage(source, path).then((url) => live && setState({ key, url }));
    return () => {
      live = false;
    };
  }, [key]);
  if (!key) return "";
  return state?.key === key ? state.url : undefined;
}

export interface PluginIconProps {
  icon?: string;
  color?: string;
  enabled?: boolean;
  size?: "sm" | "md" | "lg";
  /** Where a file icon is loaded from. */
  source?: ImageSource;
  /** Shown when there is no icon. */
  fallback?: ReactNode;
}

const GLYPH_SIZE = { sm: 13, md: 16, lg: 20 };

/** A plugin's icon in its rounded tile; falls back to the generic glyph. */
export function PluginIcon({ icon, color, enabled = true, size = "md", source = null, fallback }: PluginIconProps) {
  const value = (icon ?? "").trim();
  const isFile = iconIsFile(value);
  const isData = value.startsWith("data:image/");
  const loaded = useListingImage(isFile ? source : null, isFile ? value : undefined);
  const glyph = GLYPH_SIZE[size];
  const style = color ? ({ "--glyph-color": color } as CSSProperties) : undefined;
  const base = `ps-glyph is-${size}${enabled ? " is-on" : ""}${color ? " has-color" : ""}`;

  const image = isData ? value : isFile ? loaded : undefined;
  if (image) {
    return (
      <span className={`${base} is-image`} style={style} aria-hidden="true">
        <img src={image} alt="" draggable={false} />
      </span>
    );
  }
  let inner: ReactNode = fallback ?? <Puzzle size={glyph} strokeWidth={1.7} />;
  if (value.startsWith("emoji:") && value.length > 6) inner = <span className="ps-glyph-emoji">{value.slice(6)}</span>;
  else if (value && !isFile && !isData) {
    const name = resolveIconName(value);
    if (name) inner = <IconGlyph name={name} size={glyph} />;
  }
  return (
    <span className={base} style={style} aria-hidden="true">
      {inner}
    </span>
  );
}

/** Small labelled category pills ("Themes & appearance"). */
export function CategoryPills({ ids, onPick, max = 3 }: { ids: readonly CategoryId[]; onPick?: (id: CategoryId) => void; max?: number }) {
  if (!ids.length) return null;
  return (
    <span className="ps-cat-pills">
      {ids.slice(0, max).map((id) => {
        const info = categoryInfo(id);
        if (!info) return null;
        const body = (
          <>
            <IconGlyph name={info.icon} size={11} /> {info.label}
          </>
        );
        return onPick ? (
          <button key={id} type="button" className="ps-cat-pill" onClick={() => onPick(id)} title={`Show all in ${info.label}`}>
            {body}
          </button>
        ) : (
          <span key={id} className="ps-cat-pill">
            {body}
          </span>
        );
      })}
    </span>
  );
}

/** "All" plus every category that has something in it, with counts. Scrolls sideways when narrow. */
export function CategoryChips({
  counts,
  total,
  value,
  onChange,
}: {
  counts: ReadonlyMap<CategoryId, number>;
  total: number;
  value: CategoryId | null;
  onChange: (value: CategoryId | null) => void;
}) {
  const present = CATEGORIES.filter((category) => (counts.get(category.id) ?? 0) > 0 || category.id === value);
  if (!present.length) return null;
  return (
    <div className="ps-cats" role="radiogroup" aria-label="Category">
      <button type="button" role="radio" aria-checked={value === null} className={`ps-chip${value === null ? " active" : ""}`} onClick={() => onChange(null)}>
        All categories <small>{total}</small>
      </button>
      {present.map((category) => (
        <button
          key={category.id}
          type="button"
          role="radio"
          aria-checked={value === category.id}
          className={`ps-chip${value === category.id ? " active" : ""}`}
          onClick={() => onChange(value === category.id ? null : category.id)}
        >
          <IconGlyph name={category.icon} size={12} /> {category.label} <small>{counts.get(category.id) ?? 0}</small>
        </button>
      ))}
    </div>
  );
}

export type SortKey = "recommended" | "name" | "updated" | "installed";

const SORT_LABELS: Record<SortKey, string> = {
  recommended: "Recommended",
  name: "Name",
  updated: "Recently updated",
  installed: "Recently installed",
};

/** Community's "browse by category": one tile per category that has plugins in it. */
export function CategoryTiles({ counts, onPick }: { counts: ReadonlyMap<CategoryId, number>; onPick: (id: CategoryId) => void }) {
  const present = CATEGORIES.filter((category) => (counts.get(category.id) ?? 0) > 0);
  if (!present.length) return null;
  return (
    <div className="ps-cat-grid">
      {present.map((category) => {
        const count = counts.get(category.id) ?? 0;
        return (
          <button key={category.id} type="button" className="ps-cat-tile" onClick={() => onPick(category.id)} title={category.blurb}>
            <span className="ps-cat-tile-icon" aria-hidden="true">
              <IconGlyph name={category.icon} size={15} />
            </span>
            <span className="ps-cat-tile-text">
              <strong>{category.label}</strong>
              <small>
                {count} plugin{count === 1 ? "" : "s"}
              </small>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function SortSelect({ value, options, onChange }: { value: SortKey; options: readonly SortKey[]; onChange: (value: SortKey) => void }) {
  return (
    <label className="ps-sort">
      <span>Sort</span>
      <select value={value} onChange={(event) => onChange(event.target.value as SortKey)} aria-label="Sort by">
        {options.map((key) => (
          <option key={key} value={key}>
            {SORT_LABELS[key]}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A plugin's banner image, when it has one. */
export function PluginBanner({ source, path }: { source: ImageSource; path?: string }) {
  const url = useListingImage(path ? source : null, path);
  if (!path || url === "") return null;
  return <div className={`ps-banner${url ? "" : " is-loading"}`}>{url ? <img src={url} alt="" draggable={false} /> : null}</div>;
}

/** Screenshot thumbnails; clicking one opens them full window. */
export function ScreenshotGallery({ source, paths, name }: { source: ImageSource; paths: readonly string[]; name: string }) {
  const [urls, setUrls] = useState<(string | undefined)[]>(() => paths.map(() => undefined));
  const [open, setOpen] = useState<number | null>(null);
  const key = `${source ? imageKey(source, "") : ""}|${paths.join("|")}`;
  useEffect(() => {
    let live = true;
    setUrls(paths.map(() => undefined));
    paths.forEach((path, index) => {
      void loadListingImage(source, path).then((url) => {
        if (live) setUrls((current) => current.map((item, i) => (i === index ? url : item)));
      });
    });
    return () => {
      live = false;
    };
  }, [key]);
  const shown = paths.map((path, index) => ({ path, url: urls[index] })).filter((item) => item.url !== "");
  if (!shown.length) return null;
  const ready = shown.filter((item): item is { path: string; url: string } => Boolean(item.url));
  return (
    <>
      <div className="ps-shots" role="list" aria-label={`${name} screenshots`}>
        {shown.map((item) => {
          const index = ready.findIndex((entry) => entry.path === item.path);
          return (
            <button
              key={item.path}
              type="button"
              role="listitem"
              className={`ps-shot${item.url ? "" : " is-loading"}`}
              disabled={!item.url}
              onClick={() => setOpen(index)}
              aria-label={`Screenshot ${index + 1} of ${ready.length}`}
            >
              {item.url ? <img src={item.url} alt="" draggable={false} /> : null}
            </button>
          );
        })}
      </div>
      {open !== null && ready[open] ? (
        <ShotLightbox urls={ready.map((item) => item.url)} index={open} name={name} onIndex={setOpen} onClose={() => setOpen(null)} />
      ) : null}
    </>
  );
}

function ShotLightbox({ urls, index, name, onIndex, onClose }: { urls: string[]; index: number; name: string; onIndex: (index: number) => void; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const count = urls.length;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => previous?.focus?.();
  }, []);
  useEffect(() => {
    // Capture phase, so Escape closes this and not the plugin manager underneath.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowRight" && count > 1) onIndex((index + 1) % count);
      else if (event.key === "ArrowLeft" && count > 1) onIndex((index - 1 + count) % count);
      else if (event.key === "Tab") closeRef.current?.focus();
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [index, count, onIndex, onClose]);
  const step = (by: number) => (event: React.MouseEvent) => {
    event.stopPropagation();
    onIndex((index + by + count) % count);
  };
  return createPortal(
    <div className="ps-lightbox" role="dialog" aria-modal="true" aria-label={`${name} screenshot ${index + 1} of ${count}`} onClick={onClose}>
      <div className="ps-lightbox-bar" onClick={(event) => event.stopPropagation()}>
        <span className="ps-lightbox-name">{name}</span>
        <span className="ps-lightbox-count">
          {index + 1} of {count}
        </span>
        <button ref={closeRef} type="button" className="ps-lightbox-btn" onClick={onClose} title="Close (Esc)" aria-label="Close">
          <X size={16} />
        </button>
      </div>
      <div className="ps-lightbox-stage">
        {count > 1 ? (
          <button type="button" className="ps-lightbox-step is-prev" onClick={step(-1)} title="Previous (←)" aria-label="Previous screenshot">
            <ChevronLeft size={22} />
          </button>
        ) : null}
        <img key={index} src={urls[index]} alt={`${name} screenshot ${index + 1}`} onClick={(event) => event.stopPropagation()} />
        {count > 1 ? (
          <button type="button" className="ps-lightbox-step is-next" onClick={step(1)} title="Next (→)" aria-label="Next screenshot">
            <ChevronRight size={22} />
          </button>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/* ---------- Editing the details of a plugin or customization made in Noteral ---------- */

export interface ListingDraft {
  name: string;
  icon: string;
  color: string;
  categories: CategoryId[];
  keywords: string[];
}

export interface ListingSave extends ListingDraft {
  /** A newly chosen image: base64 data and its extension, or a data: URL for customizations. */
  upload?: { data: string; type: string; dataUrl: string };
}

interface DetailsEditorProps {
  open: boolean;
  kind: "plugin" | "customization";
  initial: ListingDraft;
  /** Categories it falls into when none are picked. */
  guessed: readonly CategoryId[];
  /** For a file icon already in the bundle. */
  source?: ImageSource;
  /** The largest image upload, in bytes. */
  maxUpload: number;
  onClose: () => void;
  onSave: (next: ListingSave) => Promise<void>;
}

const UPLOAD_TYPES = "image/png,image/jpeg,image/webp,image/gif";

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the image"));
    reader.readAsDataURL(file);
  });
}

/** Name, icon, colour, categories and keywords, saved together. */
export function DetailsEditor({ open, kind, initial, guessed, source = null, maxUpload, onClose, onSave }: DetailsEditorProps) {
  const [draft, setDraft] = useState<ListingDraft>(initial);
  const [upload, setUpload] = useState<ListingSave["upload"]>();
  const [picking, setPicking] = useState(false);
  const [keywordText, setKeywordText] = useState(initial.keywords.join(", "));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setDraft(initial);
    setUpload(undefined);
    setKeywordText(initial.keywords.join(", "));
    setError("");
  }, [open]);

  const shownIcon = upload ? upload.dataUrl : draft.icon;
  const pickerCurrent = useMemo(() => {
    const value = draft.icon;
    if (!value || upload || iconIsFile(value) || value.startsWith("data:")) return "";
    if (value.startsWith("emoji:")) return value;
    return `lucide:${value}${draft.color ? `:${draft.color}` : ""}`;
  }, [draft.icon, draft.color, upload]);

  const toggleCategory = (id: CategoryId) =>
    setDraft((current) => {
      if (current.categories.includes(id)) return { ...current, categories: current.categories.filter((item) => item !== id) };
      if (current.categories.length >= 3) return current;
      return { ...current, categories: CATEGORY_IDS.filter((item) => item === id || current.categories.includes(item)) };
    });

  const save = async () => {
    const name = draft.name.trim();
    if (!name) {
      setError("Give it a name.");
      return;
    }
    const keywords = [...new Set(keywordText.split(",").map((word) => word.trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean))];
    if (keywords.length > 12) {
      setError("Use at most 12 keywords.");
      return;
    }
    if (keywords.some((word) => word.length > 32)) {
      setError("Keep each keyword under 32 characters.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSave({ ...draft, name, keywords, upload });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const noun = kind === "plugin" ? "plugin" : "customization";
  return (
    <>
      <Modal
        open={open && !picking}
        title="Edit details"
        subtitle={`How this ${noun} shows in Plugins.`}
        onClose={onClose}
        width="medium"
        className="ps-details-modal"
        footer={
          <>
            <button type="button" className="secondary-button" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="button" className="primary-button" onClick={() => void save()} disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </button>
          </>
        }
      >
        <div className="ps-details-form">
          <div className="ps-details-identity">
            <PluginIcon icon={shownIcon} color={draft.color || undefined} size="lg" source={source} />
            <label className="ps-details-field">
              <span>Name</span>
              <input value={draft.name} maxLength={80} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            </label>
          </div>

          <div className="ps-details-field">
            <span>Icon</span>
            <div className="ps-details-row">
              <button type="button" className="secondary-button ps-small" onClick={() => setPicking(true)}>
                <Palette size={13} /> Choose icon or image…
              </button>
              {draft.icon || upload ? (
                <button
                  type="button"
                  className="text-button ps-small"
                  onClick={() => {
                    setUpload(undefined);
                    setDraft({ ...draft, icon: "" });
                  }}
                >
                  <ImageOff size={12} /> Use the default
                </button>
              ) : null}
            </div>
          </div>

          <div className="ps-details-field">
            <span>Colour</span>
            <div className="ps-swatches" role="radiogroup" aria-label="Icon colour">
              <button
                type="button"
                role="radio"
                aria-checked={!draft.color}
                className={`ps-swatch is-auto${!draft.color ? " selected" : ""}`}
                onClick={() => setDraft({ ...draft, color: "" })}
                title="App accent"
                aria-label="App accent"
              />
              {PLUGIN_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  role="radio"
                  aria-checked={draft.color === color}
                  className={`ps-swatch${draft.color === color ? " selected" : ""}`}
                  style={{ background: color }}
                  onClick={() => setDraft({ ...draft, color })}
                  title={color}
                  aria-label={color}
                >
                  {draft.color === color ? <Check size={12} /> : null}
                </button>
              ))}
            </div>
          </div>

          <div className="ps-details-field">
            <span>
              Categories <small>{draft.categories.length}/3</small>
            </span>
            <div className="ps-details-cats">
              {CATEGORIES.map((category) => {
                const on = draft.categories.includes(category.id);
                return (
                  <button
                    key={category.id}
                    type="button"
                    aria-pressed={on}
                    className={`ps-chip${on ? " active" : ""}`}
                    disabled={!on && draft.categories.length >= 3}
                    onClick={() => toggleCategory(category.id)}
                  >
                    <IconGlyph name={category.icon} size={12} /> {category.label}
                  </button>
                );
              })}
            </div>
            <p className="ps-details-note">
              {draft.categories.length
                ? "Pick up to three."
                : guessed.length
                  ? `None picked, so it is listed under ${guessed.map((id) => categoryInfo(id)?.label).join(", ")} from what it changes.`
                  : "None picked. Pick up to three so it is easy to find."}
            </p>
          </div>

          {kind === "plugin" ? (
            <label className="ps-details-field">
              <span>Keywords</span>
              <input value={keywordText} placeholder="focus, timer, writing" onChange={(event) => setKeywordText(event.target.value)} />
              <p className="ps-details-note">Separate with commas. Search finds plugins by these too.</p>
            </label>
          ) : null}

          {error ? <div className="plugin-problem">{error}</div> : null}
        </div>
      </Modal>
      {picking ? (
        <Suspense fallback={null}>
          <IconPickerDialog
            open={open && picking}
            onClose={() => setPicking(false)}
            workspaceId=""
            pageId=""
            current={pickerCurrent}
            subtitle={`For this ${noun} in Plugins.`}
            allowLink={false}
            upload={{
              accept: UPLOAD_TYPES,
              maxBytes: maxUpload,
              note: `PNG, JPG, WebP or GIF · up to ${maxUpload >= 1024 * 1024 ? `${Math.round(maxUpload / 1024 / 1024)} MB` : `${Math.round(maxUpload / 1024)} KB`}. A square image looks best.`,
              save: async (file) => {
                const dataUrl = await readAsDataUrl(file);
                const type = file.type.split("/")[1] === "jpeg" ? "jpg" : file.type.split("/")[1] ?? "png";
                setUpload({ data: dataUrl.slice(dataUrl.indexOf(",") + 1), type, dataUrl });
                setPicking(false);
              },
            }}
            onPick={(value) => {
              setUpload(undefined);
              if (!value) setDraft((current) => ({ ...current, icon: "" }));
              else if (value.startsWith("emoji:")) setDraft((current) => ({ ...current, icon: value }));
              else if (value.startsWith("lucide:")) {
                const [, name, color] = value.split(":");
                setDraft((current) => ({ ...current, icon: name, color: color ? color.toLowerCase() : current.color }));
              }
              setPicking(false);
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}

/** The draft for an installed plugin's manifest. */
export function pluginDraft(plugin: Info): ListingDraft {
  const m = plugin.manifest;
  return {
    name: m.name,
    icon: m.icon ?? "",
    color: m.color ?? "",
    categories: (m.categories ?? []).filter((id): id is CategoryId => (CATEGORY_IDS as readonly string[]).includes(id)),
    keywords: m.keywords ?? [],
  };
}
