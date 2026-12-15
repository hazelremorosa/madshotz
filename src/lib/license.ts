import { create } from "zustand";
import { isAndroidApp, native } from "@/lib/native/platform";
import { settingsStorage } from "@/lib/settingsStorage";
import { useSettings } from "@/store/settings";

/**
 * Remote disable ("allow by default").
 *
 * Every install runs unless the owner disables its device ID on the Worker
 * (`/license/admin`). The app checks in at boot, every couple of hours, and
 * whenever the network comes back. Each check-in also tells the Worker the
 * booth's name and version, which is how the owner finds a device to disable.
 *
 * - **Device ID.** On Android it is ANDROID_ID (via BoothPlugin), which
 *   survives reinstalls and clearing app data, so a disabled booth can't
 *   reinstall its way back in. Elsewhere (the PWA, desktop) there is no such
 *   ID, so a random one is generated and stored. Clearing site data resets it.
 * - **Offline.** An unreachable server means "keep the last answer". A fresh
 *   install that has never reached the server runs. A booth that was disabled
 *   stays locked offline, because the "disabled" answer is saved to disk.
 * - **When it locks.** `disabled` flips as soon as a check says so; the UI
 *   only shows the lock between guests (see LicenseLock).
 */

const BASE = (import.meta.env.VITE_DELIVERY_BASE || "").replace(/\/+$/, "");
const STATE_KEY = "madshots-license";
const WEB_ID_KEY = "madshots-device-id";
const CHECK_EVERY_MS = 2 * 60 * 60 * 1000;
const TIMEOUT_MS = 10_000;

export const licensingEnabled = Boolean(BASE);

interface Persisted {
  disabled: boolean;
  message: string;
  checkedAt: number | null;
}

interface LicenseState extends Persisted {
  deviceId: string | null;
  model: string;
  checking: boolean;
  /** Last check failed (offline, server error). The saved answer still applies. */
  lastError: string | null;
}

export const useLicense = create<LicenseState>(() => ({
  disabled: false,
  message: "",
  checkedAt: null,
  deviceId: null,
  model: "",
  checking: false,
  lastError: null,
}));

let identity: Promise<{ id: string; model: string }> | null = null;

function randomId(): string {
  if (crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "");
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

async function resolveIdentity(): Promise<{ id: string; model: string }> {
  if (isAndroidApp()) {
    try {
      const info = await native<{ id: string | null; model: string }>("device_info");
      if (info.id) return { id: info.id, model: info.model || "" };
    } catch {
      /* fall through to a stored random ID */
    }
  }
  let id = await settingsStorage.getItem(WEB_ID_KEY);
  if (typeof id !== "string" || !id) {
    id = `web-${randomId()}`;
    await settingsStorage.setItem(WEB_ID_KEY, id);
  }
  return { id, model: "" };
}

/** This install's device ID (the one the owner disables). */
export function getDeviceIdentity() {
  return (identity ??= resolveIdentity());
}

async function persist(p: Persisted) {
  await settingsStorage.setItem(STATE_KEY, JSON.stringify(p));
}

async function restore() {
  try {
    const raw = await settingsStorage.getItem(STATE_KEY);
    if (typeof raw !== "string") return;
    const p = JSON.parse(raw) as Partial<Persisted>;
    useLicense.setState({
      disabled: p.disabled === true,
      message: typeof p.message === "string" ? p.message : "",
      checkedAt: typeof p.checkedAt === "number" ? p.checkedAt : null,
    });
  } catch {
    /* corrupt — treat as never checked */
  }
}

/** Ask the Worker whether this device may run. Never throws. */
export async function checkLicense(): Promise<void> {
  if (!BASE || useLicense.getState().checking) return;
  useLicense.setState({ checking: true });
  try {
    const { id, model } = await getDeviceIdentity();
    const qs = new URLSearchParams({
      id,
      name: useSettings.getState().eventName || "",
      v: __APP_VERSION__,
      p: isAndroidApp() ? "android" : "web",
      model,
    });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(`${BASE}/license/check?${qs}`, {
        cache: "no-store",
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { allowed?: unknown; message?: unknown };
    if (typeof body.allowed !== "boolean") throw new Error("bad response");
    const next: Persisted = {
      disabled: !body.allowed,
      message: typeof body.message === "string" ? body.message : "",
      checkedAt: Date.now(),
    };
    useLicense.setState({ ...next, lastError: null });
    await persist(next);
  } catch (e) {
    // Offline or server trouble: keep whatever we last knew.
    useLicense.setState({ lastError: e instanceof Error ? e.message : String(e) });
  } finally {
    useLicense.setState({ checking: false });
  }
}

let started = false;

/** Restore the saved answer, then check now, on a timer, and on reconnect. */
export function startLicenseChecks(): void {
  if (started) return;
  started = true;
  void (async () => {
    // Restore first, so a saved "disabled" can't be overwritten by a stale read.
    await restore();
    const who = await getDeviceIdentity();
    useLicense.setState({ deviceId: who.id, model: who.model });
    if (!BASE) return;
    await checkLicense();
    setInterval(() => void checkLicense(), CHECK_EVERY_MS);
    window.addEventListener("online", () => void checkLicense());
  })();
}
