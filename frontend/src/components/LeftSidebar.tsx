import { useEffect, useRef } from "react";
import { useAppStore } from "../store";
import { useSidebarMotion } from "../lib/sidebarMotion";
import { useCustomizations } from "../lib/customizations";
import { useSidebarCatalog } from "./RightSidebar";
import { SidebarStack } from "./SidebarStack";

export function LeftSidebar() {
  const open = useAppStore((state) => state.settings.leftOpen);
  const width = useAppStore((state) => state.settings.leftWidth);
  const tab = useAppStore((state) => state.leftTab);
  const tabSeq = useAppStore((state) => state.leftTabSeq);
  const setTab = useAppStore((state) => state.setLeftTab);
  const doc = useCustomizations();
  const { available, meta, renderBody } = useSidebarCatalog();
  const updateSettings = useAppStore((state) => state.updateSettings);
  const persistSettings = useAppStore((state) => state.persistSettingsNow);
  const resizing = useRef<{ x: number; width: number } | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const start = resizing.current;
      if (!start) return;
      const next = Math.max(220, Math.min(420, start.width + (event.clientX - start.x)));
      updateSettings({ leftWidth: next }, false);
    };
    const onUp = () => {
      if (!resizing.current) return;
      resizing.current = null;
      document.body.classList.remove("resizing");
      void persistSettings();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
    };
  }, [updateSettings, persistSettings]);

  const shown = useSidebarMotion(open, asideRef, "left");

  if (!shown) return null;
  return (
    <aside className="left-sidebar" ref={asideRef} style={{ width }} aria-label="Sidebar">
      <SidebarStack
        side="left"
        available={available}
        layout={doc.leftSidebar}
        meta={meta}
        renderBody={renderBody}
        focused={tab}
        focusSeq={tabSeq}
        onFocus={setTab}
        contentClassName="left-content"
        label="Sidebar"
      />
      <div
        className="resize-handle resize-handle-left"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        title="Drag to resize sidebar"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          // Keep the pointer while it crosses an embedded frame (custom views, plugin panels).
          try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* not capturable */ }
          resizing.current = { x: event.clientX, width: asideRef.current?.getBoundingClientRect().width ?? width };
          document.body.classList.add("resizing");
        }}
      />
    </aside>
  );
}
