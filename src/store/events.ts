import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { BoothConfig } from "@/store/settings";
import { useSettings, snapshotConfig } from "@/store/settings";
import { cloudList, cloudPut, cloudRemove } from "@/lib/cloudStore";

/**
 * Events are the unit administrators create, manage and launch. Each one bundles
 * a category/name/date with a full booth-config snapshot and a design choice
 * (a designed template or the frame-overlay system). Loading an event applies
 * its config to the live booth and marks it active — only one at a time.
 *
 * Events can carry uploaded assets, so they live in their OWN localStorage key
 * (never the settings blob) with a quota-guarded writer, like the templates.
 */

export const EVENTS_KEY = "madshots.events.v1";
export const MAX_EVENTS = 24;

export interface EventRecord {
  id: string;
  name: string;
  /** Display category (Wedding, Birthday, School Event, …). */
  category: string;
  /** Event date (yyyy-mm-dd or free text). */
  date: string;
  /** Design used by this event. */
  designMode: "template" | "overlay";
  /** Full booth config re-applied when the event is loaded. */
  config: BoothConfig;
  /** Last local save (ms) — lets a newer local copy beat a stale cloud one. */
  updatedAt?: number;
}

let seq = 0;
/** A fresh event id — generated up front so a draft's templates can reference it. */
export function newEventId(): string {
  seq += 1;
  return `ev_${Date.now().toString(36)}_${seq}`;
}

const guardedStorage = {
  getItem: (name: string) => localStorage.getItem(name),
  setItem: (name: string, value: string) => {
    try {
      localStorage.setItem(name, value);
    } catch {
      /* out of space — keep in-memory state, just don't persist */
    }
  },
  removeItem: (name: string) => localStorage.removeItem(name),
};

interface EventsState {
  events: EventRecord[];
  /** Inserts (newest first, capped) or replaces the event with this id. */
  upsertEvent: (rec: EventRecord) => void;
  removeEvent: (id: string) => void;
}

export const useEvents = create<EventsState>()(
  persist(
    (set) => ({
      events: [],
      upsertEvent: (input) => {
        const rec = { ...input, updatedAt: Date.now() };
        set((s) =>
          s.events.some((e) => e.id === rec.id)
            ? { events: s.events.map((e) => (e.id === rec.id ? rec : e)) }
            : { events: [rec, ...s.events].slice(0, MAX_EVENTS) },
        );
        // Durable cloud copy so the list is available on every kiosk.
        void cloudPut("events", rec.id, rec);
      },
      removeEvent: (id) => {
        set((s) => ({ events: s.events.filter((e) => e.id !== id) }));
        void cloudRemove("events", id);
      },
    }),
    { name: EVENTS_KEY, storage: createJSONStorage(() => guardedStorage) },
  ),
);

/** Pulls the events list from the cloud into the store (cloud wins). */
export async function hydrateEvents(): Promise<void> {
  const cloud = await cloudList<EventRecord>("events");
  if (!cloud) return;
  // Cloud wins, except where this kiosk holds a newer save (e.g. settings kept
  // on an event switch while offline) — keep that one and re-push it.
  const local = new Map(useEvents.getState().events.map((e) => [e.id, e]));
  const merged = cloud.map((c) => {
    const l = local.get(c.id);
    if (l && (l.updatedAt ?? 0) > (c.updatedAt ?? 0)) {
      void cloudPut("events", l.id, l);
      return l;
    }
    return c;
  });
  useEvents.setState({ events: merged.slice(0, MAX_EVENTS) });
}

/** The currently loaded event, or undefined for the Standard Booth. */
export function activeEvent(): EventRecord | undefined {
  const id = useSettings.getState().activeEventId;
  if (!id) return undefined;
  return useEvents.getState().events.find((e) => e.id === id);
}

/**
 * The Standard Booth's own config, saved when an event takes over the live
 * settings and re-applied when the booth goes back to Standard. Its own
 * quota-guarded key (it can carry uploaded frames/stickers), like the events.
 */
export const STANDARD_CONFIG_KEY = "madshots.standardBooth.v1";

/** Saves the given (or current live) config as the Standard Booth's. */
export function saveStandardConfig(config: BoothConfig = snapshotConfig()) {
  try {
    localStorage.setItem(
      STANDARD_CONFIG_KEY,
      JSON.stringify({ ...config, designMode: "standard" }),
    );
  } catch {
    /* out of space — Standard settings just won't survive an event switch */
  }
}

function readStandardConfig(): BoothConfig | null {
  try {
    const raw = localStorage.getItem(STANDARD_CONFIG_KEY);
    return raw ? (JSON.parse(raw) as BoothConfig) : null;
  } catch {
    return null;
  }
}

/**
 * Saves the live settings back to whichever booth owns them before another
 * booth takes over: the Standard Booth's own copy, or the active event's
 * record. Each booth keeps its settings independently, so switching away and
 * back restores exactly what was configured there.
 *
 * `config`/`ownerId` default to the live settings and active event; Admin
 * passes a pre-draft snapshot when an edit-draft has already changed them.
 */
export function stashBoothConfig(
  config: BoothConfig = snapshotConfig(),
  ownerId: string | null = useSettings.getState().activeEventId,
) {
  if (ownerId === null) {
    // Only the real Standard Booth — never an unsaved new-event draft.
    if (config.designMode === "standard") saveStandardConfig(config);
    return;
  }
  const rec = useEvents.getState().events.find((e) => e.id === ownerId);
  if (!rec) return; // deleted — nothing to keep
  const next: BoothConfig = { ...config, designMode: rec.designMode };
  if (JSON.stringify(next) === JSON.stringify(rec.config)) return;
  useEvents.getState().upsertEvent({ ...rec, config: next });
}

/** Loads an event: applies its config to the live booth and marks it active. */
export function loadEvent(rec: EventRecord) {
  const s = useSettings.getState();
  if (s.activeEventId !== rec.id) stashBoothConfig();
  // Re-read: stashing may have just saved a newer copy of this record.
  const fresh = useEvents.getState().events.find((e) => e.id === rec.id) ?? rec;
  s.applyConfig(fresh.config);
  s.set("activeEventId", fresh.id);
  // applyConfig already sets designMode from the config; keep them in lockstep.
  s.set("designMode", fresh.designMode);
}

/** Unloads any event — back to the plain Standard Booth, its settings restored. */
export function clearActiveEvent() {
  const s = useSettings.getState();
  if (s.activeEventId !== null) {
    stashBoothConfig();
    const standard = readStandardConfig();
    if (standard) s.applyConfig(standard);
  }
  s.set("activeEventId", null);
  s.set("designMode", "standard");
}

/**
 * Forces the live design to match the active event (Standard Booth if none).
 * Called at the start of a guest session so an abandoned Admin edit-draft can't
 * leak a non-standard design onto customers.
 */
export function reconcileDesignMode() {
  const s = useSettings.getState();
  const active = activeEvent();
  const want = active ? active.designMode : "standard";
  if (s.designMode !== want) s.set("designMode", want);
}
