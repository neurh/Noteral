import { useSyncExternalStore } from "react";
import { formatShortcut, matchesShortcut, parseShortcut, shortcutId, shortcutProblem, type Shortcut } from "./shortcuts";

export interface AppCommand {
  id: string;
  title: string;
  category: string;
  description?: string;
  keywords?: string;
  shortcut?: string;
  /** A key binding that runs the command (see lib/shortcuts.ts); `shortcut` is its label. */
  keys?: Shortcut;
  run: () => void | Promise<void>;
}

type Listener = () => void;

class CommandRegistry {
  private items = new Map<string, AppCommand>();
  private snapshot: AppCommand[] = [];
  private listeners = new Set<Listener>();
  /** Keys the user bound in Settings, by command id. They beat a command's own `keys`. */
  private user = new Map<string, Shortcut>();

  register(command: AppCommand): () => void {
    this.items.set(command.id, command);
    this.changed();
    return () => this.unregister(command.id);
  }

  registerMany(commands: AppCommand[]): () => void {
    for (const command of commands) this.items.set(command.id, command);
    this.changed();
    return () => {
      for (const command of commands) this.unregister(command.id);
    };
  }

  unregister(id: string) {
    if (this.items.delete(id)) this.changed();
  }

  unregisterPrefix(prefix: string) {
    let changed = false;
    for (const id of [...this.items.keys()]) {
      if (id.startsWith(prefix)) {
        this.items.delete(id);
        changed = true;
      }
    }
    if (changed) this.changed();
  }

  get(id: string): AppCommand | undefined {
    return this.items.get(id);
  }

  /**
   * Sets the keys the user bound in Settings ({commandId: "Mod+Alt+K"}). Keys
   * a plugin could not bind either (reserved, or clashing with typing) are
   * skipped. Bindings for commands that are not registered are kept and wait.
   */
  setUserBindings(bindings: Record<string, string | undefined> | null | undefined) {
    const next = new Map<string, Shortcut>();
    for (const [id, value] of Object.entries(bindings ?? {})) {
      if (!value || shortcutProblem(value)) continue;
      const keys = parseShortcut(value);
      if (keys) next.set(id, keys);
    }
    const same = next.size === this.user.size && [...next].every(([id, keys]) => {
      const current = this.user.get(id);
      return current && shortcutId(current) === shortcutId(keys);
    });
    if (same) return;
    this.user = next;
    this.changed();
  }

  /** The key the user bound to this command, if any. */
  userBinding(id: string): Shortcut | undefined {
    return this.user.get(id);
  }

  /** The key that runs this command now: the user's binding, or its own. */
  keysFor(id: string): Shortcut | undefined {
    return this.user.get(id) ?? this.items.get(id)?.keys;
  }

  /** The command bound to this shortcut, other than `exceptId`. A user binding counts first. */
  boundTo(keys: Shortcut, exceptId?: string): AppCommand | undefined {
    const id = shortcutId(keys);
    for (const [commandId, bound] of this.user) {
      const command = this.items.get(commandId);
      if (command && commandId !== exceptId && shortcutId(bound) === id) return command;
    }
    return [...this.items.values()].find(
      (command) => command.id !== exceptId && !this.user.has(command.id) && command.keys && shortcutId(command.keys) === id,
    );
  }

  /** The command whose key binding this key press is. A user binding wins over a command's own keys. */
  forKeyEvent(event: KeyboardEvent): AppCommand | undefined {
    for (const [id, keys] of this.user) {
      const command = this.items.get(id);
      if (command && matchesShortcut(keys, event)) return command;
    }
    for (const command of this.items.values()) {
      if (this.user.has(command.id)) continue;
      if (command.keys && matchesShortcut(command.keys, event)) return command;
    }
    return undefined;
  }

  getSnapshot = (): AppCommand[] => this.snapshot;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private changed() {
    this.snapshot = [...this.items.values()].map((command) => {
      const user = this.user.get(command.id);
      return user ? { ...command, keys: user, shortcut: formatShortcut(user) } : command;
    }).sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title));
    for (const listener of this.listeners) listener();
  }
}

export const commandRegistry = new CommandRegistry();

export function useCommands(): AppCommand[] {
  return useSyncExternalStore(commandRegistry.subscribe, commandRegistry.getSnapshot, commandRegistry.getSnapshot);
}
