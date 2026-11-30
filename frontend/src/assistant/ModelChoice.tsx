/**
 * Model and effort pickers for one-shot helpers (Ask AI in the formula editor).
 * The choice is remembered per helper; "Same as assistant" follows the assistant panel.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Brain, Check, ChevronDown, Cpu } from "lucide-react";
import { Popover } from "../components/database/Popover";
import { THINKING_INFO, displayModel, effectiveThinking, modelKey, resolveModel } from "./models";
import type { ThinkingLevel } from "./models";
import type { OneShotChoice } from "./oneshot";
import { presetFor } from "./providers";
import { useAssistant } from "./store";

const STORAGE_PREFIX = "noteral.oneShot.";

function readChoice(key: string): OneShotChoice {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_PREFIX + key) ?? "null") as OneShotChoice | null;
    if (!raw || typeof raw !== "object") return {};
    const choice: OneShotChoice = {};
    if (typeof raw.providerId === "string" && typeof raw.model === "string" && raw.model) {
      choice.providerId = raw.providerId;
      choice.model = raw.model;
    }
    if (typeof raw.thinking === "string" && raw.thinking in THINKING_INFO) choice.thinking = raw.thinking;
    return choice;
  } catch {
    return {};
  }
}

function writeChoice(key: string, choice: OneShotChoice) {
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(choice));
  } catch {
    // Private windows: the choice lasts for this session only.
  }
}

/** The remembered choice for a helper, dropping a model whose provider is gone or off. */
export function useModelChoice(key: string, defaultThinking: ThinkingLevel = "off") {
  const [stored, setStored] = useState<OneShotChoice>(() => readChoice(key));
  const providers = useAssistant((state) => state.providers);
  const ready = useAssistant((state) => state.ready);
  // The pickers list the assistant's providers, which load with the assistant.
  useEffect(() => {
    if (!ready) void useAssistant.getState().init();
  }, [ready]);
  const live = !ready || !stored.providerId || providers.some((p) => p.id === stored.providerId && p.enabled);
  const choice: OneShotChoice = { ...(live ? stored : { thinking: stored.thinking }), thinking: stored.thinking ?? defaultThinking };
  const update = (patch: OneShotChoice) => {
    setStored((current) => {
      const next = { ...current, ...patch };
      if (!next.providerId || !next.model) {
        delete next.providerId;
        delete next.model;
      }
      writeChoice(key, next);
      return next;
    });
  };
  return { choice, update };
}

interface PickerProps {
  choice: OneShotChoice;
  onChange: (patch: OneShotChoice) => void;
  disabled?: boolean;
}

/** The provider + model a choice ends up using. */
function useTarget(choice: OneShotChoice) {
  const providers = useAssistant((state) => state.providers);
  const settings = useAssistant((state) => state.settings);
  const own = choice.providerId && choice.model ? providers.find((p) => p.id === choice.providerId && p.enabled) : undefined;
  if (own && choice.model) return { provider: own, model: choice.model, follows: false };
  const provider = providers.find((p) => p.id === settings.providerId && p.enabled) ?? providers.find((p) => p.enabled);
  const model = provider
    ? (provider.id === settings.providerId && settings.model) || provider.defaultModel || provider.models?.[0] || presetFor(provider.preset)?.models[0] || ""
    : "";
  return { provider, model, follows: true };
}

/** Model button + menu: "Same as assistant", then every enabled provider's models. */
export function ModelChoicePicker({ choice, onChange, disabled }: PickerProps) {
  const providers = useAssistant((state) => state.providers);
  const settings = useAssistant((state) => state.settings);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [filter, setFilter] = useState("");
  const target = useTarget(choice);
  const labelOf = (providerId: string, model: string) => settings.models[modelKey(providerId, model)]?.label?.trim() || displayModel(model);
  const needle = filter.trim().toLowerCase();
  const groups = useMemo(
    () =>
      providers
        .filter((provider) => provider.enabled)
        .map((provider) => {
          const known = new Set<string>(
            [...(provider.models ?? []), ...(provider.models?.length ? [] : presetFor(provider.preset)?.models ?? []), provider.defaultModel].filter(Boolean),
          );
          if (provider.id === settings.providerId && settings.model) known.add(settings.model);
          if (provider.id === choice.providerId && choice.model) known.add(choice.model);
          const models = [...known].filter((model) => {
            const config = settings.models[modelKey(provider.id, model)];
            const picked = provider.id === choice.providerId && model === choice.model;
            if (config?.hidden && !picked && !needle) return false;
            const label = config?.label?.toLowerCase() ?? "";
            return !needle || model.toLowerCase().includes(needle) || label.includes(needle) || provider.name.toLowerCase().includes(needle);
          });
          return { provider, models };
        })
        .filter((group) => group.models.length),
    [providers, settings.models, settings.providerId, settings.model, choice.providerId, choice.model, needle],
  );
  const enabledCount = providers.filter((provider) => provider.enabled).length;
  if (!enabledCount || !target.provider) return null;

  const close = () => {
    setAnchor(null);
    setFilter("");
  };
  const pick = (patch: OneShotChoice) => {
    onChange(patch);
    close();
  };
  const name = target.model ? labelOf(target.provider.id, target.model) : "Choose a model";

  return (
    <>
      <button
        type="button"
        className={`ai-choice-button${anchor ? " open" : ""}`}
        onClick={(event) => (anchor ? close() : setAnchor(event.currentTarget))}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={Boolean(anchor)}
        title={`Model: ${target.model}${target.follows ? " (same as the assistant)" : ""} · ${target.provider.name}`}
      >
        <Cpu size={12} aria-hidden />
        <span className="ai-choice-label">{name}</span>
        <ChevronDown size={11} aria-hidden />
      </button>
      {anchor ? (
        <Popover anchor={anchor} onClose={close} placement="bottom-start" width={260} label="Model" className="ai-choice-menu">
          <div className="db-menu" role="listbox" aria-label="Model">
            <input
              autoFocus
              className="ai-choice-filter"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter models…"
              spellCheck={false}
              aria-label="Filter models"
            />
            {!needle ? (
              <button type="button" role="option" aria-selected={target.follows} className={`ai-choice-option${target.follows ? " active" : ""}`} onClick={() => pick({ providerId: undefined, model: undefined })}>
                <span className="ai-choice-text">
                  <span>Same as assistant</span>
                  <small>{settings.model ? labelOf(settings.providerId, settings.model) : "The assistant's model"}</small>
                </span>
                {target.follows ? <Check size={12} aria-hidden /> : null}
              </button>
            ) : null}
            {groups.map(({ provider, models }) => (
              <div key={provider.id} className="ai-choice-group">
                <div className="db-menu-label">{provider.name}</div>
                {models.map((model) => {
                  const active = !target.follows && provider.id === choice.providerId && model === choice.model;
                  return (
                    <button
                      key={model}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`ai-choice-option${active ? " active" : ""}`}
                      onClick={() => pick({ providerId: provider.id, model })}
                      title={model}
                    >
                      <span className="ai-choice-text">
                        <span>{labelOf(provider.id, model)}</span>
                      </span>
                      {active ? <Check size={12} aria-hidden /> : null}
                    </button>
                  );
                })}
              </div>
            ))}
            {needle && !groups.length ? <div className="ai-choice-empty">No model matches “{filter.trim()}”.</div> : null}
          </div>
        </Popover>
      ) : null}
    </>
  );
}

/** Effort (thinking level) button + menu, with the levels the chosen model offers. */
export function EffortChoicePicker({ choice, onChange, disabled }: PickerProps) {
  const settings = useAssistant((state) => state.settings);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const target = useTarget(choice);
  const button = useRef<HTMLButtonElement | null>(null);
  if (!target.provider || !target.model) return null;
  const offered = resolveModel(settings.models, settings.discovered, target.provider.id, target.provider.kind, target.model).thinking;
  const current = effectiveThinking(choice.thinking ?? "off", offered);
  if (!current) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`ai-choice-button${anchor ? " open" : ""}${current !== "off" && current !== "auto" ? " on" : ""}`}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={Boolean(anchor)}
        title={`Effort: ${THINKING_INFO[current].label} — ${THINKING_INFO[current].hint}`}
      >
        <Brain size={12} aria-hidden />
        <span className="ai-choice-label">{THINKING_INFO[current].label}</span>
        <ChevronDown size={11} aria-hidden />
      </button>
      {anchor ? (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} placement="bottom-start" width={220} label="Effort" className="ai-choice-menu">
          <div className="db-menu" role="listbox" aria-label="Effort">
            <div className="db-menu-label">Effort</div>
            {offered.map((level) => (
              <button
                key={level}
                type="button"
                role="option"
                aria-selected={level === current}
                className={`ai-choice-option${level === current ? " active" : ""}`}
                onClick={() => {
                  onChange({ thinking: level });
                  setAnchor(null);
                  button.current?.focus();
                }}
              >
                <span className="ai-choice-text">
                  <span>{THINKING_INFO[level].label}</span>
                  <small>{THINKING_INFO[level].hint}</small>
                </span>
                {level === current ? <Check size={12} aria-hidden /> : null}
              </button>
            ))}
          </div>
        </Popover>
      ) : null}
    </>
  );
}
