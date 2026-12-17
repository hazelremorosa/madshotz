import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { deviceStorage } from "@/lib/settingsStorage";

/**
 * How much each event has printed — shown per event in Admin → Events.
 *
 * Counted only when the printer confirms a guest print (`usePrinter().print`
 * resolving true), never test pages. `prints` is copies the guests got (two
 * 3 Strip strips = 2), `sheets` is paper used (those two strips share one
 * sheet when "two per sheet" is on).
 *
 * Kept on this device in IndexedDB like the events themselves (no cloud copy),
 * and included in the Events export/import backup.
 */

export const PRINT_STATS_KEY = "madshots.printStats.v1";

/** Key for prints made with no event loaded. */
export const STANDARD_BOOTH_KEY = "standard";

export interface PrintCount {
  prints: number;
  sheets: number;
  /** When the last counted print finished (ms). */
  lastAt: number;
}

interface PrintStatsState {
  byEvent: Record<string, PrintCount>;
  /** Adds one finished print job to an event's count (null = Standard Booth). */
  record: (eventId: string | null, prints: number, sheets: number) => void;
  /** Sets an event's count back to zero (null = Standard Booth). */
  reset: (eventId: string | null) => void;
}

const keyFor = (eventId: string | null) => eventId ?? STANDARD_BOOTH_KEY;

export const usePrintStats = create<PrintStatsState>()(
  persist(
    (set) => ({
      byEvent: {},
      record: (eventId, prints, sheets) =>
        set((s) => {
          const k = keyFor(eventId);
          const cur = s.byEvent[k] ?? { prints: 0, sheets: 0, lastAt: 0 };
          return {
            byEvent: {
              ...s.byEvent,
              [k]: {
                prints: cur.prints + Math.max(0, Math.round(prints)),
                sheets: cur.sheets + Math.max(0, Math.round(sheets)),
                lastAt: Date.now(),
              },
            },
          };
        }),
      reset: (eventId) =>
        set((s) => {
          const next = { ...s.byEvent };
          delete next[keyFor(eventId)];
          return { byEvent: next };
        }),
    }),
    { name: PRINT_STATS_KEY, storage: createJSONStorage(() => deviceStorage) },
  ),
);

/** An event's count (zeros if it has never printed). */
export function printCountFor(
  byEvent: Record<string, PrintCount>,
  eventId: string | null,
): PrintCount {
  return byEvent[keyFor(eventId)] ?? { prints: 0, sheets: 0, lastAt: 0 };
}
