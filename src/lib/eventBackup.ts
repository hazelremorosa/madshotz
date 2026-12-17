/**
 * Export / import of every event and its templates as one JSON file.
 *
 * Events live on this device only (IndexedDB, no cloud copy), so this file is
 * their backup: export before an app reinstall, a "Clear storage", or moving
 * to a new tablet, then import it there. Photos and booth settings are not in
 * it — only the events list, the uploaded event templates and their print
 * counts.
 *
 * Import MERGES: an event or template with the same id is replaced by the
 * file's copy, everything else on the device is kept. Nothing is ever deleted.
 */

import type { EventTemplate } from "@/types";
import { useEvents, type EventRecord } from "@/store/events";
import { useTemplates } from "@/store/templates";
import { usePrintStats, type PrintCount } from "@/store/printStats";
import { isAndroidApp } from "@/lib/native";
import { bytesToBase64, native } from "@/lib/native/platform";

const KIND = "madshots-events-backup";
const VERSION = 1;

interface BackupFile {
  kind: typeof KIND;
  version: number;
  exportedAt: string;
  events: EventRecord[];
  templates: EventTemplate[];
  /** Print counts per event (Admin → Events). Absent in older backups. */
  printStats?: Record<string, PrintCount>;
}

/** Where an exported backup lands, for the Admin copy. */
export const BACKUP_LOCATION = isAndroidApp() ? "Download/Mad Shots folder" : "Downloads folder";

function filename(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `mad-shots-events-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` +
    `-${p(d.getHours())}${p(d.getMinutes())}.json`
  );
}

/**
 * Writes all events + templates to a backup file and resolves its name.
 * Android: the shared Downloads folder (via `BoothPlugin.saveFile`).
 * Browser: a normal download.
 */
export async function exportEventsBackup(): Promise<{ filename: string; events: number }> {
  const file: BackupFile = {
    kind: KIND,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    events: useEvents.getState().events,
    templates: useTemplates.getState().templates,
    printStats: usePrintStats.getState().byEvent,
  };
  const json = JSON.stringify(file);
  const name = filename();

  if (isAndroidApp()) {
    await native<{ uri: string }>("save_file", {
      data: bytesToBase64(new TextEncoder().encode(json)),
      mime: "application/json",
      filename: name,
    });
  } else {
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    try {
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      // Give the browser a moment to start the download before revoking.
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
  }
  return { filename: name, events: file.events.length };
}

function isEvent(x: unknown): x is EventRecord {
  const e = x as EventRecord;
  return (
    !!e && typeof e.id === "string" && typeof e.name === "string" &&
    (e.designMode === "template" || e.designMode === "overlay") &&
    typeof e.config === "object" && e.config !== null
  );
}

function isTemplate(x: unknown): x is EventTemplate {
  const t = x as EventTemplate;
  return (
    !!t && typeof t.id === "string" && typeof t.eventId === "string" &&
    typeof t.image === "string" && t.image.startsWith("data:image/") &&
    Array.isArray(t.slots)
  );
}

/**
 * Reads a backup file and merges it into this device's events + templates.
 * Throws an Error with a host-readable message if the file isn't a backup.
 */
export async function importEventsBackup(
  file: File,
): Promise<{ events: number; templates: number }> {
  let data: Partial<BackupFile>;
  try {
    data = JSON.parse(await file.text()) as Partial<BackupFile>;
  } catch {
    throw new Error("That file isn't a Mad Shots events backup");
  }
  if (data?.kind !== KIND || !Array.isArray(data.events) || !Array.isArray(data.templates)) {
    throw new Error("That file isn't a Mad Shots events backup");
  }
  if (typeof data.version !== "number" || data.version > VERSION) {
    throw new Error("That backup is from a newer app version — update the app first");
  }

  const events = data.events.filter(isEvent);
  const templates = data.templates.filter(isTemplate);

  const evIds = new Set(events.map((e) => e.id));
  useEvents.setState((s) => ({
    events: [...events, ...s.events.filter((e) => !evIds.has(e.id))],
  }));

  const tplIds = new Set(templates.map((t) => t.id));
  useTemplates.setState((s) => ({
    templates: [...templates, ...s.templates.filter((t) => !tplIds.has(t.id))],
  }));

  // Print counts: the file's count replaces this device's for the same event.
  if (data.printStats && typeof data.printStats === "object") {
    const ok = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
    const counts = Object.fromEntries(
      Object.entries(data.printStats).filter(
        ([, c]) => c && ok(c.prints) && ok(c.sheets) && ok(c.lastAt),
      ),
    );
    usePrintStats.setState((s) => ({ byEvent: { ...s.byEvent, ...counts } }));
  }

  return { events: events.length, templates: templates.length };
}
