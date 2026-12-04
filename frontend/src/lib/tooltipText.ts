// Turns the plain hover text the app writes in `title` attributes into the
// parts the tooltip draws: a label, optional detail lines and the keyboard
// shortcut as key caps. "Close tab (Ctrl+W)" → label "Close tab", keys
// [["Ctrl", "W"]]; "Inspector — show details" → label + detail line.

export interface TooltipParts {
  label: string;
  details: string[];
  /** Alternative shortcuts, each a list of keys ("Alt+← or ⌘[" → [["Alt","←"],["⌘","["]]). */
  keys: string[][];
}

const NAMED_KEY = /^(ctrl\/⌘|ctrl|cmd|⌘|⌥|⇧|⌃|shift|alt|option|opt|meta|mod|esc|escape|enter|return|tab|space|delete|del|backspace|home|end|page ?up|page ?down|pgup|pgdn|insert|f\d{1,2}|[←→↑↓]|up|down|left|right|arrow ?(up|down|left|right))$/i;

/** One key of a shortcut: a named key, or a single character ("K", "/", "?", "[", "1"). */
function isKey(part: string): boolean {
  const key = part.trim();
  if (!key) return false;
  if (NAMED_KEY.test(key)) return true;
  return [...key].length === 1;
}

/** A shortcut written in the app's style: "Ctrl+Shift+Z", "⌘[", "Esc", "Shift+Enter". */
function parseCombo(text: string): string[] | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  // "+" alone (zoom in) is a key, not a separator.
  if (trimmed === "+") return ["+"];
  if (isKey(trimmed)) return /^\d$/.test(trimmed) ? null : [trimmed];
  // The app's own format separates keys with spaces: "Ctrl/⌘ ⇧ K".
  let parts = trimmed.includes("+") ? trimmed.split(/\s*\+\s*/).filter(Boolean) : trimmed.split(/\s+/);
  if (trimmed.endsWith("++")) parts = [...trimmed.slice(0, -2).split(/\s*\+\s*/).filter(Boolean), "+"];
  // Mac glyphs run together: "⌘⇧K", "⌘[".
  if (parts.length === 1 && /^[⌘⌥⇧⌃]+.+$/u.test(parts[0])) {
    const chars = [...parts[0]];
    const mods: string[] = [];
    while (chars.length > 1 && "⌘⌥⇧⌃".includes(chars[0])) mods.push(chars.shift()!);
    parts = [...mods, chars.join("")];
  }
  if (!parts.length || parts.length > 4) return null;
  if (!parts.every(isKey)) return null;
  // A lone number is a count ("Comments (3)"), not a key.
  if (parts.length === 1 && /^\d$/.test(parts[0])) return null;
  return parts;
}

/** The shortcuts in "(…)" at the end of a hint, or null when it is not one ("(filters still apply)"). */
export function parseShortcuts(text: string): string[][] | null {
  const alternatives = text.split(/\s+or\s+|\s*,\s*/);
  const combos: string[][] = [];
  for (const alternative of alternatives) {
    const combo = parseCombo(alternative);
    if (!combo) return null;
    combos.push(combo);
  }
  return combos.length ? combos : null;
}

export function parseTooltip(raw: string): TooltipParts {
  const text = raw.replace(/\r/g, "").trim();
  if (!text) return { label: "", details: [], keys: [] };
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  let first = lines[0] ?? "";
  const details = lines.slice(1);
  let keys: string[][] = [];

  const trailing = /\s*\(([^()]{1,40})\)\s*$/.exec(first);
  if (trailing) {
    const parsed = parseShortcuts(trailing[1]);
    if (parsed) {
      keys = parsed;
      first = first.slice(0, trailing.index).trim();
    }
  }

  // "Label — explanation": the explanation reads as a quieter second line.
  const dash = first.indexOf(" — ");
  if (dash > 0 && first.length > 28) {
    details.unshift(first.slice(dash + 3).trim());
    first = first.slice(0, dash).trim();
  } else if (first.includes(" · ") && first.length > 28) {
    // "Drag to move · double-click to reset": one action per line.
    const [head, ...rest] = first.split(" · ");
    first = head.trim();
    details.unshift(...rest.map((part) => part.trim()).filter(Boolean));
  }

  return { label: first, details, keys };
}
