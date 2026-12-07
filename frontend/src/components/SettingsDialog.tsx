import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Bug,
  Check,
  Copy,
  FolderInput,
  FolderOpen,
  Github,
  Globe,
  HardDrive,
  Info,
  Keyboard,
  LibraryBig,
  LockKeyhole,
  Palette,
  Puzzle,
  RotateCcw,
  ScrollText,
} from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { defaultSettings, useAppStore } from "../store";
import { BrowserSettings } from "../browser/BrowserSettings";
import { Modal } from "./Modal";
import { AppearanceSettings } from "./AppearanceSettings";
import { BackupSettings } from "./BackupSettings";
import { UnusedAttachments } from "./UnusedAttachments";
import { MarkdownExportRow } from "./MarkdownExportRow";
import { CommandShortcuts } from "./CommandShortcuts";
import { UpdateSettings } from "./UpdateSettings";
import { hasNewVersion, useUpdates } from "../lib/updates";
import "../styles/backups.css";
import { customizations } from "../lib/customizations";
import { openMarkdownLink } from "../lib/links";
import { SDK_VERSION } from "../sdk-host/handlers";
import { AppMark } from "./AppMark";

const REPO_URL = "https://github.com/neurh/Noteral";
const ABOUT_LINKS = [
  { href: REPO_URL, label: "GitHub", hint: "Source code, stars and discussions", icon: Github },
  { href: `${REPO_URL}/releases`, label: "Release notes", hint: "What changed in each version", icon: ScrollText },
  { href: `${REPO_URL}/issues/new`, label: "Report an issue", hint: "Found a bug or have an idea? Tell us", icon: Bug },
  { href: "https://github.com/neurh/noteral-plugins", label: "Plugin hub", hint: "SDK, docs and community plugins", icon: Puzzle },
];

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
  const updateSettings = useAppStore((state) => state.updateSettings);
  const persistSettings = useAppStore((state) => state.persistSettingsNow);
  const bootstrap = useAppStore((state) => state.bootstrap);
  const updateWaiting = useUpdates((state) => hasNewVersion(state.status));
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
    customizations.update((draft) => {
      delete draft.appearance;
    });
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
        { label: "Quick capture to today's note", keys: [mod, "⇧", "A"] },
        { label: "Undo the last action (outside the editor)", keys: [mod, "Z"] },
      ],
    },
    {
      title: "Layout",
      items: [
        { label: "Toggle sidebar", keys: [mod, "B"] },
        { label: "Toggle inspector", keys: [mod, "⇧", "B"] },
        { label: "Zoom in", keys: [mod, "+"] },
        { label: "Zoom out", keys: [mod, "−"] },
        { label: "Reset zoom", keys: [mod, "0"] },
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
                  {item.id === "about" && updateWaiting ? (
                    <span className="settings-nav-dot" role="img" aria-label="New version available" />
                  ) : null}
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
            <SettingsPane title="Appearance" description="Theme, colour, type and shape: make Noteral look the way you like. Changes apply right away.">
              <AppearanceSettings />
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
                    <p>Daily backups stay inside this folder. For a copy off this machine, use “Save a copy to…” under Backups.</p>
                  </div>
                </div>
              </section>

              <BackupSettings />

              <UnusedAttachments />

              <section className="settings-group">
                <div className="settings-group-head">
                  <h4>Workspace tools</h4>
                  <p>Find pages, move notes in and out as Markdown, or manage the extensions that live beside your notes.</p>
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
                    <span className="settings-row-title">Import Markdown or CSV</span>
                    <span className="settings-row-desc">Bring in an Obsidian vault or a folder of .md notes as a new folder, or a CSV file as a database.</span>
                  </span>
                  <button type="button" className="secondary-button" onClick={() => setOverlay("import")}>
                    <FolderInput size={14} /> Import…
                  </button>
                </div>
                <MarkdownExportRow />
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
            <SettingsPane title="Shortcuts" description={`A small set of keys that keep your hands on the page, and any command you give one. Use ${mod} on this platform.`}>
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
              <CommandShortcuts />
            </SettingsPane>
          ) : null}

          {section === "about" ? (
            <SettingsPane title="About" description="A quiet, local-first place to write — built to keep your library yours.">
              <div className="about-hero">
                <AppMark size={46} className="about-mark" />
                <div className="about-hero-copy">
                  <h4>Noteral</h4>
                  <p>Notes with a little more room to think.</p>
                </div>
                <span className="about-version">v{bootstrap?.version ?? "0.1.4"}</span>
              </div>

              <UpdateSettings />

              <dl className="about-facts">
                <div><dt>Platform</dt><dd>{platform === "linux" ? "Linux" : platform === "darwin" ? "macOS" : platform === "windows" ? "Windows" : platform || "—"}</dd></div>
                <div><dt>Plugin SDK</dt><dd>{SDK_VERSION} · sandboxed</dd></div>
                <div><dt>License</dt><dd>MIT</dd></div>
                <div><dt>Data folder</dt><dd className="about-path" title={bootstrap?.dataDir}>{bootstrap?.dataDir ?? "—"}</dd></div>
              </dl>

              <h5 className="about-subhead">Project</h5>
              <div className="about-links">
                {ABOUT_LINKS.map(({ href, label, hint, icon: Icon }) => (
                  <button type="button" key={href} className="about-link" onClick={() => openMarkdownLink(href)} title={href}>
                    <span className="about-link-icon"><Icon size={15} /></span>
                    <span className="about-link-copy">
                      <strong>{label}</strong>
                      <span>{hint}</span>
                    </span>
                    <ArrowUpRight size={13} className="about-link-arrow" aria-hidden="true" />
                  </button>
                ))}
              </div>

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
                <button type="button" className="secondary-button" onClick={() => void copyDataDir()} disabled={!bootstrap?.dataDir}>
                  {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copied" : "Copy folder path"}
                </button>
              </div>
            </SettingsPane>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
