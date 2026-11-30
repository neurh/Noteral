import { useEffect, useState, type ReactNode } from "react";
import {
  Check,
  Copy,
  FolderOpen,
  Globe,
  HardDrive,
  Info,
  Keyboard,
  LibraryBig,
  LockKeyhole,
  Monitor,
  Moon,
  Palette,
  Puzzle,
  RotateCcw,
  Sun,
} from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { defaultSettings, useAppStore } from "../store";
import { BrowserSettings } from "../browser/BrowserSettings";
import { Modal } from "./Modal";
import { RailCustomizer, RailResetButton } from "./RailCustomizer";

const themes = [
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
  { id: "system", label: "System", icon: Monitor },
] as const;

const sections = [
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "browser", label: "Browser", icon: Globe },
  { id: "data", label: "Data", icon: HardDrive },
  { id: "shortcuts", label: "Shortcuts", icon: Keyboard },
  { id: "about", label: "About", icon: Info },
] as const;

export type SectionId = (typeof sections)[number]["id"];

let requestedSection: SectionId | null = null;

/** Open Settings, optionally at a section. */
export function openSettings(section?: SectionId) {
  requestedSection = section ?? null;
  window.dispatchEvent(new CustomEvent("noteral:settings-section"));
  useAppStore.getState().setOverlay("settings");
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <span className="switch">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} aria-label={label} />
      <span className="switch-track">
        <span className="switch-thumb" />
      </span>
    </span>
  );
}

function SettingsPane({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <div className="settings-pane">
      <header className="settings-pane-head">
        <h3>{title}</h3>
        <p>{description}</p>
      </header>
      {children}
    </div>
  );
}

export function SettingsDialog() {
  const open = useAppStore((state) => state.overlay === "settings");
  const setOverlay = useAppStore((state) => state.setOverlay);
  const settings = useAppStore((state) => state.settings);
  const setTheme = useAppStore((state) => state.setTheme);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const persistSettings = useAppStore((state) => state.persistSettingsNow);
  const bootstrap = useAppStore((state) => state.bootstrap);
  const notify = useAppStore((state) => state.notify);
  const [section, setSection] = useState<SectionId>("appearance");
  const [copied, setCopied] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (!open) {
      setCopied(false);
      setConfirmReset(false);
    }
  }, [open]);

  useEffect(() => {
    setConfirmReset(false);
  }, [section]);

  useEffect(() => {
    const take = () => {
      if (!requestedSection) return;
      setSection(requestedSection);
      requestedSection = null;
    };
    take();
    window.addEventListener("noteral:settings-section", take);
    return () => window.removeEventListener("noteral:settings-section", take);
  }, [open]);

  async function copyDataDir() {
    if (!bootstrap?.dataDir) return;
    try {
      await navigator.clipboard.writeText(bootstrap.dataDir);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  }

  function resetAll() {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    updateSettings({ ...defaultSettings });
    void persistSettings();
    setConfirmReset(false);
    notify("Settings restored to defaults", "success");
  }

  const platform = bootstrap?.platform ?? "";
  const mod = platform === "darwin" ? "⌘" : "Ctrl";
  const activeSection = sections.find((item) => item.id === section) ?? sections[0];

  const shortcutGroups = [
    {
      title: "Navigation",
      items: [
        { label: "Command palette", keys: [mod, "K"] },
        { label: "Search the library", keys: [mod, "P"] },
      ],
    },
    {
      title: "Pages and tabs",
      items: [
        { label: "New page", keys: [mod, "N"] },
        { label: "New tab", keys: [mod, "T"] },
        { label: "Save now", keys: [mod, "S"] },
        { label: "Close tab", keys: [mod, "W"] },
      ],
    },
    {
      title: "Layout",
      items: [
        { label: "Toggle sidebar", keys: [mod, "B"] },
        { label: "Toggle inspector", keys: [mod, "⇧", "B"] },
      ],
    },
    {
      title: "While writing",
      items: [
        { label: "Block menu", keys: ["/"] },
        { label: "Bold", keys: [mod, "B"] },
        { label: "Insert a page link", keys: ["/", "link"] },
      ],
    },
  ];

  return (
    <Modal
      open={open}
      title="Settings"
      subtitle="Make Noteral yours — everything is saved on this device."
      onClose={() => setOverlay(null)}
      width="large"
      className="settings-modal"
      bodyClassName="settings-body"
    >
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          <p className="settings-nav-kicker">Preferences</p>
          <div className="settings-nav-list">
            {sections.map((item) => {
              const Icon = item.icon;
              const selected = item.id === section;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`settings-nav-item ${selected ? "active" : ""}`}
                  aria-current={selected ? "page" : undefined}
                  onClick={() => setSection(item.id)}
                >
                  <Icon size={15} strokeWidth={1.9} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
          <div className="settings-nav-foot">
            <span className="settings-autosave">
              <Check size={12} /> Saved automatically
            </span>
            <button
              type="button"
              className={`settings-reset ${confirmReset ? "confirming" : ""}`}
              onClick={resetAll}
              onBlur={() => setConfirmReset(false)}
              title="Restore all preferences to their defaults"
            >
              <RotateCcw size={12} /> {confirmReset ? "Confirm reset" : "Reset defaults"}
            </button>
          </div>
        </nav>

        <div className="settings-page" role="region" aria-label={`${activeSection.label} settings`}>
          {section === "appearance" ? (
            <SettingsPane title="Appearance" description="Set the mood. Noteral can follow your system theme or stay in one place.">
              <section className="settings-group" aria-labelledby="settings-theme-label">
                <div className="settings-group-head">
                  <h4 id="settings-theme-label">Theme</h4>
                  <p>Warm paper for daylight, a low-light page for late sessions.</p>
                </div>
                <div className="theme-cards" role="group" aria-label="Theme">
                  {themes.map((item) => {
                    const Icon = item.icon;
                    const selected = settings.theme === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`theme-card ${selected ? "selected" : ""}`}
                        aria-pressed={selected}
                        onClick={() => setTheme(item.id)}
                      >
                        <span className={`theme-thumb theme-thumb-${item.id}`} aria-hidden="true">
                          <span className="theme-thumb-rail" />
                          <span className="theme-thumb-side" />
                          <span className="theme-thumb-page">
                            <span className="theme-thumb-title" />
                            <span className="theme-thumb-line" />
                            <span className="theme-thumb-line short" />
                            <span className="theme-thumb-line" />
                          </span>
                        </span>
                        <span className="theme-card-label">
                          <Icon size={14} />
                          <span>{item.label}</span>
                          {selected ? <Check size={14} className="theme-card-check" /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="settings-group">
                <div className="settings-group-head">
                  <h4>Comfort</h4>
                  <p>Small adjustments that make long writing sessions easier.</p>
                </div>
                <label className="settings-row">
                  <span className="settings-row-copy">
                    <span className="settings-row-title">Reduce motion</span>
                    <span className="settings-row-desc">Skip interface transitions and modal easing.</span>
                  </span>
                  <Toggle checked={settings.reduceMotion} onChange={(value) => updateSettings({ reduceMotion: value })} label="Reduce motion" />
                </label>
                <label className="settings-row">
                  <span className="settings-row-copy">
                    <span className="settings-row-title">Show writing stats</span>
                    <span className="settings-row-desc">Display word and block counts in the status bar.</span>
                  </span>
                  <Toggle checked={settings.showStats} onChange={(value) => updateSettings({ showStats: value })} label="Show writing stats" />
                </label>
              </section>

              <section className="settings-group">
                <div className="settings-row">
                  <span className="settings-row-copy">
                    <span className="settings-row-title">Panel layout</span>
                    <span className="settings-row-desc">Restore the sidebar and inspector to their original widths.</span>
                  </span>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => updateSettings({ leftWidth: 272, rightWidth: 296, leftOpen: true, rightOpen: true })}
                  >
                    <RotateCcw size={14} /> Reset panel widths
                  </button>
                </div>
              </section>

              <section className="settings-group" aria-labelledby="settings-rail-label">
                <div className="settings-group-head settings-group-head-row">
                  <div>
                    <h4 id="settings-rail-label">Rail</h4>
                    <p>Choose which buttons the left rail shows, in which group and in what order. Drag a row, or right-click the rail.</p>
                  </div>
                  <RailResetButton />
                </div>
                <div className="settings-rail-customizer">
                  <RailCustomizer />
                </div>
              </section>
            </SettingsPane>
          ) : null}

          {section === "browser" ? (
            <SettingsPane title="Browser" description="Choose a search engine and a home page, and how sites open in browser tabs.">
              <BrowserSettings />
            </SettingsPane>
          ) : null}

          {section === "data" ? (
            <SettingsPane title="Data" description="Your notes, attachments, workspaces, and plugin settings live together in one local library folder.">
              <section className="settings-group">
                <div className="data-card">
                  <span className="data-card-icon"><HardDrive size={18} /></span>
                  <div className="data-card-main">
                    <span className="data-card-label">Library folder</span>
                    <code title={bootstrap?.dataDir}>{bootstrap?.dataDir ?? "…"}</code>
                  </div>
                  <div className="data-card-actions">
                    <button type="button" className="secondary-button" onClick={() => void copyDataDir()}>
                      {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copied" : "Copy"}
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => void api.revealDataDir().catch((error) => notify(errorMessage(error), "error"))}
                    >
                      <FolderOpen size={14} /> Open
                    </button>
                  </div>
                </div>
                <div className="settings-callout">
                  <LockKeyhole size={16} />
                  <div>
                    <strong>No account. No sync. No telemetry.</strong>
                    <p>Back up the folder while Noteral is closed. Move it with the app to take your library anywhere.</p>
                  </div>
                </div>
              </section>

              <section className="settings-group">
                <div className="settings-group-head">
                  <h4>Workspace tools</h4>
                  <p>Jump to the library or manage the extensions that live beside your notes.</p>
                </div>
                <div className="settings-row">
                  <span className="settings-row-copy">
                    <span className="settings-row-title">Search this workspace</span>
                    <span className="settings-row-desc">Find a page by title or its full text.</span>
                  </span>
                  <button type="button" className="secondary-button" onClick={() => setOverlay("library")}>
                    <LibraryBig size={14} /> Open library
                  </button>
                </div>
                <div className="settings-row">
                  <span className="settings-row-copy">
                    <span className="settings-row-title">Plugins</span>
                    <span className="settings-row-desc">Review installed extensions and their permissions.</span>
                  </span>
                  <button type="button" className="secondary-button" onClick={() => setOverlay("plugins")}>
                    <Puzzle size={14} /> Manage plugins
                  </button>
                </div>
              </section>
            </SettingsPane>
          ) : null}

          {section === "shortcuts" ? (
            <SettingsPane title="Shortcuts" description={`A small set of keys that keep your hands on the page. Use ${mod} on this platform.`}>
              {shortcutGroups.map((group) => (
                <section className="settings-group" key={group.title}>
                  <div className="settings-group-head">
                    <h4>{group.title}</h4>
                  </div>
                  <dl className="shortcut-list">
                    {group.items.map((item) => (
                      <div className="shortcut-row" key={item.label}>
                        <dt>{item.label}</dt>
                        <dd>
                          {item.keys.map((key, index) => (
                            <kbd key={`${key}-${index}`}>{key}</kbd>
                          ))}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </SettingsPane>
          ) : null}

          {section === "about" ? (
            <SettingsPane title="About" description="A quiet, local-first place to write — built to keep your library yours.">
              <div className="about-hero">
                <div className="about-mark" aria-hidden="true">N</div>
                <div className="about-hero-copy">
                  <h4>Noteral</h4>
                  <p>Notes with a little more room to think.</p>
                </div>
                <span className="about-version">v{bootstrap?.version ?? "0.1.1"}</span>
              </div>

              <dl className="about-facts">
                <div><dt>Platform</dt><dd>{platform === "linux" ? "Linux" : platform === "darwin" ? "macOS" : platform === "windows" ? "Windows" : platform || "—"}</dd></div>
                <div><dt>Storage</dt><dd>SQLite + versioned BlockNote JSON</dd></div>
                <div><dt>Plugin SDK</dt><dd>1.x · sandboxed</dd></div>
                <div><dt>Data folder</dt><dd className="about-path" title={bootstrap?.dataDir}>{bootstrap?.dataDir ?? "—"}</dd></div>
              </dl>

              <div className="settings-callout">
                <LockKeyhole size={16} />
                <div>
                  <strong>Made for this machine.</strong>
                  <p>No accounts, no cloud, no background sync. Your words stay in the folder you choose.</p>
                </div>
              </div>

              <div className="about-actions">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void api.revealDataDir().catch((error) => notify(errorMessage(error), "error"))}
                >
                  <FolderOpen size={14} /> Open data folder
                </button>
              </div>
            </SettingsPane>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
