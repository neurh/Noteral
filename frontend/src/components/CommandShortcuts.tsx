import { useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Keyboard, Search, X } from "lucide-react";
import { commandRegistry, useCommands } from "../lib/commands";
import { formatShortcut, parseShortcut, shortcutFromEvent, shortcutProblem, shortcutText } from "../lib/shortcuts";
import { useAppStore } from "../store";

interface Capture {
  id: string;
  /** The key pressed once that another command already uses, waiting for a second press. */
  pending?: string;
  message?: string;
  error?: boolean;
}

function Keys({ label, mine }: { label: string; mine?: boolean }) {
  return (
    <span className={`command-shortcut-keys${mine ? " is-mine" : ""}`}>
      {label.split(" ").map((part, index) => (
        <kbd key={`${part}-${index}`}>{part}</kbd>
      ))}
    </span>
  );
}

/**
 * Settings → Shortcuts: give any command in the palette a key of your own.
 * Keys go to `settings.shortcuts` ({commandId: "Mod+Alt+K"}) and beat a
 * plugin's own binding; the app's and the editor's keys cannot be taken.
 */
export function CommandShortcuts() {
  const commands = useCommands();
  const bindings = useAppStore((state) => state.settings.shortcuts);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const [filter, setFilter] = useState("");
  const [capture, setCapture] = useState<Capture | null>(null);
  const user = useMemo(() => bindings ?? {}, [bindings]);

  const rows = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return commands.filter((command) => {
      if (!needle) return true;
      return `${command.title} ${command.category} ${command.keywords ?? ""} ${command.shortcut ?? ""}`.toLowerCase().includes(needle);
    });
  }, [commands, filter]);
  const missing = Object.keys(user).filter((id) => !commandRegistry.get(id)).sort();

  function save(next: Record<string, string | undefined>) {
    const clean: Record<string, string> = {};
    for (const [id, value] of Object.entries(next)) if (value) clean[id] = value;
    updateSettings({ shortcuts: clean });
  }

  function clear(id: string) {
    const next = { ...user };
    delete next[id];
    save(next);
    if (capture?.id === id) setCapture(null);
  }

  function onCaptureKey(id: string, event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) return; // let focus move on
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      setCapture(null);
      return;
    }
    const keys = shortcutFromEvent(event.nativeEvent);
    if (!keys) return;
    const text = shortcutText(keys);
    const problem = shortcutProblem(text).replace(`"${text}"`, formatShortcut(keys));
    if (problem) {
      setCapture({ id, message: problem, error: true });
      return;
    }
    const taken = commandRegistry.boundTo(keys, id);
    if (taken && capture?.pending !== text) {
      setCapture({ id, pending: text, message: `${formatShortcut(keys)} is used by “${taken.title}”. Press it again to move it here.` });
      return;
    }
    const next: Record<string, string | undefined> = { ...user, [id]: text };
    if (taken && next[taken.id]) delete next[taken.id];
    save(next);
    setCapture(null);
  }

  return (
    <section className="settings-group command-shortcuts">
      <div className="settings-group-head">
        <h4>Command shortcuts</h4>
        <p>Give any command a key of your own. A key needs Ctrl/⌘ or Alt, or is an F key; the keys above stay as they are.</p>
      </div>
      <label className="library-search command-shortcuts-filter">
        <Search size={15} aria-hidden="true" />
        <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter commands" aria-label="Filter commands" />
      </label>
      <ul className="command-shortcut-list">
        {rows.map((command) => {
          const own = commandRegistry.get(command.id);
          const mine = user[command.id] ? parseShortcut(user[command.id]!) : null;
          const active = mine && !shortcutProblem(user[command.id]!) ? mine : null;
          const capturing = capture?.id === command.id;
          return (
            <li className={`command-shortcut-row${capturing ? " is-capturing" : ""}`} key={command.id}>
              <div className="command-shortcut-name">
                <span className="command-shortcut-title">{command.title}</span>
                <span className="command-shortcut-category">{command.category}</span>
              </div>
              {capturing ? (
                <div
                  className="command-shortcut-capture"
                  data-shortcut-capture=""
                  role="textbox"
                  tabIndex={0}
                  aria-label={`New shortcut for ${command.title}`}
                  ref={(node) => node?.focus()}
                  onKeyDown={(event) => onCaptureKey(command.id, event)}
                  onBlur={() => setCapture((current) => (current?.id === command.id ? null : current))}
                >
                  <Keyboard size={13} aria-hidden="true" />
                  <span>{capture?.pending ? <Keys label={formatShortcut(parseShortcut(capture.pending)!)} /> : "Press keys… Esc cancels"}</span>
                </div>
              ) : (
                <div className="command-shortcut-current">
                  {active ? <Keys label={formatShortcut(active)} mine /> : null}
                  {own?.shortcut && (!active || !own.keys) ? <Keys label={own.shortcut} /> : null}
                </div>
              )}
              <div className="command-shortcut-actions">
                {active ? (
                  <button type="button" className="icon-button tiny" title="Remove your shortcut" aria-label={`Remove your shortcut for ${command.title}`} onMouseDown={(event) => event.preventDefault()} onClick={() => clear(command.id)}>
                    <X size={13} />
                  </button>
                ) : null}
                <button type="button" className="text-button" onMouseDown={(event) => capturing && event.preventDefault()} onClick={() => setCapture(capturing ? null : { id: command.id })}>
                  {capturing ? "Cancel" : active ? "Change" : "Set"}
                </button>
              </div>
              {capturing && capture?.message ? (
                <p className={`command-shortcut-message${capture.error ? " is-error" : ""}`} role="status">{capture.message}</p>
              ) : null}
            </li>
          );
        })}
        {!rows.length ? <li className="command-shortcut-empty">No command matches “{filter}”.</li> : null}
      </ul>
      {missing.length ? (
        <div className="command-shortcut-missing">
          <p>Shortcuts for commands that are not available now, such as a plugin that is off or removed. They work again when it comes back.</p>
          <ul className="command-shortcut-list">
            {missing.map((id) => (
              <li className="command-shortcut-row is-missing" key={id}>
                <div className="command-shortcut-name">
                  <span className="command-shortcut-title">{id}</span>
                </div>
                <div className="command-shortcut-current">
                  {parseShortcut(user[id] ?? "") ? <Keys label={formatShortcut(parseShortcut(user[id]!)!)} /> : null}
                </div>
                <div className="command-shortcut-actions">
                  <button type="button" className="icon-button tiny" title="Remove this shortcut" aria-label={`Remove the shortcut for ${id}`} onClick={() => clear(id)}>
                    <X size={13} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
