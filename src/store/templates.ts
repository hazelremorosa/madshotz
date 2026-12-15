import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { EventTemplate, LayoutDef, TemplateSlot } from "@/types";
import { useSettings } from "@/store/settings";
import { deviceStorage } from "@/lib/settingsStorage";

/**
 * Host-uploaded designed event templates (wedding cards, etc.). They carry large
 * images, so they live in their OWN key — never the main settings blob — in
 * IndexedDB, ON THIS DEVICE ONLY (no cloud copy), like the events they belong
 * to. IndexedDB has room for full 300 dpi designs; localStorage's ~5 MB didn't.
 */

export const TEMPLATES_KEY = "madshots.templates.v1";
/** Templates per event (Admin enforces it before an upload; nothing is dropped). */
export const MAX_TEMPLATES = 8;

/** Default positions for the branding + QR (fractions of the design). */
export const DEFAULT_BRAND_SLOT: TemplateSlot = { x: 0.03, y: 0.03, w: 0.24, h: 0.09 };
export const DEFAULT_QR_SLOT: TemplateSlot = { x: 0.85, y: 0.82, w: 0.12, h: 0.16 };

let seq = 0;
function templateId(): string {
  seq += 1;
  return `tpl_${Date.now().toString(36)}_${seq}`;
}

interface TemplatesState {
  templates: EventTemplate[];
  /** Adds a template (newest first) and returns its new id. */
  addTemplate: (t: Omit<EventTemplate, "id">) => string;
  updateTemplate: (id: string, patch: Partial<Omit<EventTemplate, "id">>) => void;
  setSlots: (id: string, slots: TemplateSlot[]) => void;
  removeTemplate: (id: string) => void;
  /** Drops every template belonging to an event (used when the event is deleted). */
  removeTemplatesForEvent: (eventId: string) => void;
}

export const useTemplates = create<TemplatesState>()(
  persist(
    (set) => ({
      templates: [],
      addTemplate: (t) => {
        const id = templateId();
        const rec = { ...t, id };
        // No global cap: trimming the list would silently delete another
        // event's design, and this device copy is the only one.
        set((s) => ({ templates: [rec, ...s.templates] }));
        return id;
      },
      updateTemplate: (id, patch) => {
        set((s) => ({
          templates: s.templates.map((x) => (x.id === id ? { ...x, ...patch } : x)),
        }));
      },
      setSlots: (id, slots) => {
        set((s) => ({
          templates: s.templates.map((x) => (x.id === id ? { ...x, slots } : x)),
        }));
      },
      removeTemplate: (id) => {
        set((s) => ({ templates: s.templates.filter((x) => x.id !== id) }));
      },
      removeTemplatesForEvent: (eventId) =>
        set((s) => ({ templates: s.templates.filter((x) => x.eventId !== eventId) })),
    }),
    { name: TEMPLATES_KEY, storage: createJSONStorage(() => deviceStorage) },
  ),
);

/** Resolves once the saved templates have been read from the device. */
export function templatesLoaded(): Promise<void> {
  if (useTemplates.persist.hasHydrated()) return Promise.resolve();
  return new Promise((resolve) => {
    const unsub = useTemplates.persist.onFinishHydration(() => {
      unsub();
      resolve();
    });
  });
}

/** Look up a template by id (safe outside React). */
export function templateById(
  id: string | null | undefined,
): EventTemplate | undefined {
  if (!id) return undefined;
  return useTemplates.getState().templates.find((t) => t.id === id);
}

/** Templates belonging to a given event. */
export function templatesForEvent(eventId: string): EventTemplate[] {
  return useTemplates.getState().templates.filter((t) => t.eventId === eventId);
}

/**
 * The designed template driving the current session, or undefined. Only an
 * event booth with an active template that actually has photo slots counts —
 * that's what flips the guest flow from "receipt" to "designed template".
 */
export function activeTemplate(): EventTemplate | undefined {
  const s = useSettings.getState();
  if (s.designMode !== "template") return undefined;
  const t = templateById(s.eventTemplateId);
  return t && t.slots.length > 0 ? t : undefined;
}

/** True when the session should use the designed-template flow. */
export function isTemplateMode(): boolean {
  return activeTemplate() !== undefined;
}

/**
 * A stand-in layout so the rest of the session (shot count, capture tray) works
 * unchanged in template mode. Only `shots` matters here; the receipt geometry is
 * never rendered because the template composite replaces it.
 */
export function templateLayout(t: EventTemplate): LayoutDef {
  return {
    id: "template",
    name: t.name,
    shots: t.slots.length,
    kind: "row",
    frameAspect: 1,
    paperAspect: t.aspect,
  };
}
