import { useEffect } from "react";
import { motion } from "framer-motion";
import { LogoMark } from "@/components/Logo";
import { useSession } from "@/store/session";
import { eventsLoaded } from "@/store/events";
import { templatesLoaded } from "@/store/templates";
import { settingsLoaded } from "@/store/settings";

/** How long the logo plays before Welcome. */
const INTRO_MS = 1900;
/** Never hold the booth on the logo longer than this, even if storage stalls. */
const LOAD_TIMEOUT_MS = 6000;

export function BootScreen() {
  const go = useSession((s) => s.go);

  // Settings, events + templates load from IndexedDB asynchronously. Hold on the logo
  // until they're in (normally milliseconds, well inside the intro) so the
  // booth never starts on the Standard Booth for a moment or shows an empty
  // events list.
  useEffect(() => {
    let alive = true;
    const intro = new Promise((r) => window.setTimeout(r, INTRO_MS));
    const loaded = Promise.race([
      Promise.all([settingsLoaded(), eventsLoaded(), templatesLoaded()]),
      new Promise((r) => window.setTimeout(r, LOAD_TIMEOUT_MS)),
    ]);
    void Promise.all([intro, loaded]).then(() => {
      if (alive) go("welcome", 1);
    });
    return () => {
      alive = false;
    };
  }, [go]);

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-6">
      <LogoMark size={128} draw />
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 1 }}
        className="relative overflow-hidden"
      >
        <div className="text-3xl font-extrabold tracking-[0.2em] brand-text">
          MAD SHOTS
        </div>
        <motion.div
          className="absolute inset-y-0 w-1/3 bg-white/40 blur-md"
          initial={{ x: "-120%" }}
          animate={{ x: "320%" }}
          transition={{ delay: 1.15, duration: 0.9, ease: "easeInOut" }}
        />
      </motion.div>
    </div>
  );
}
