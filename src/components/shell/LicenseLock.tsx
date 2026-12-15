import { useSession } from "@/store/session";
import { checkLicense, useLicense } from "@/lib/license";
import { LogoMark } from "@/components/Logo";

/**
 * Covers the booth when the owner has disabled this device.
 *
 * Only shown between guests (boot / welcome): a guest mid-session finishes,
 * the flow resets to Welcome, and the lock appears then. It sits under the
 * hidden Admin hotspot (z-60) so the operator can still open Admin with the
 * PIN, but nothing there can start a session or lift the lock.
 */
export function LicenseLock() {
  const disabled = useLicense((s) => s.disabled);
  const message = useLicense((s) => s.message);
  const deviceId = useLicense((s) => s.deviceId);
  const checking = useLicense((s) => s.checking);
  const screen = useSession((s) => s.screen);

  if (!disabled || (screen !== "boot" && screen !== "welcome")) return null;

  return (
    <div className="absolute inset-0 z-[55] flex flex-col items-center justify-center gap-5 bg-cream px-10 text-center text-cocoa">
      <LogoMark size={88} />
      <h1 className="text-2xl font-extrabold">This booth is unavailable</h1>
      <p className="max-w-sm text-sm text-cocoa/70">
        {message || "This copy of Mad Shots has been disabled. Please contact Mad Shots to restore it."}
      </p>
      {deviceId && (
        <div className="rounded-2xl bg-white/70 px-4 py-3 shadow-glass">
          <div className="text-[11px] font-semibold uppercase tracking-widest text-cocoa/50">
            Device ID
          </div>
          <div className="select-all break-all font-mono text-sm">{deviceId}</div>
        </div>
      )}
      <button
        type="button"
        disabled={checking}
        onClick={() => void checkLicense()}
        className="rounded-full bg-cocoa px-6 py-2.5 text-sm font-semibold text-cream disabled:opacity-50"
      >
        {checking ? "Checking…" : "Check again"}
      </button>
    </div>
  );
}
