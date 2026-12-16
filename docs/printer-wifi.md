# Keeping the tablet connected to the printer's Wi-Fi

No setting can promise the tablet *never* drops the printer's Wi-Fi, but the
usual causes are predictable and can almost always be removed.

## Why the tablet disconnects

1. **The printer's own Wi-Fi has no internet.** When the tablet joins the
   printer's Wi-Fi Direct network (a name like `DIRECT-xx-EPSON…`), Android
   notices there's no internet and quietly switches to another saved Wi-Fi
   network or to mobile data. This is the most common cause.
2. **The printer goes to sleep.** Epson printers have a sleep / power-off timer,
   and the Wi-Fi Direct network disappears with the printer.
3. **Too many devices.** A printer's Direct network only allows a few
   connections at once.

There's also a side effect of cause 1: while the tablet is on the printer's own
network it has **no internet**, so guest photo uploads and QR codes fail at the
same time. Photos are queued and upload later, but guests can't download theirs
straight away.

## Fixes, most reliable first

### A. Put both on one small router (recommended for events)

Get a pocket Wi-Fi or travel router, ideally one with a SIM card for internet,
and connect **both the printer and the tablet** to it.

- The tablet is on a normal network with internet, so Android has no reason to
  leave it.
- Printing **and** photo uploads/QR codes work at the same time.
- Set the printer up once (the printer's **Wi-Fi setup**, choose the router's
  network); it rejoins the router automatically at every event.

### B. Tablet settings (free; do these if you stay on the printer's own Wi-Fi)

- When Android asks *"This network has no internet access. Stay connected?"*,
  choose **Yes** and tick **Don't ask again**.
- Turn off **Switch to mobile data automatically** (Settings → Network &
  internet → Internet → Network preferences). On Samsung tablets it's
  **Intelligent Wi-Fi → Switch to mobile data / Auto network switch**.
- **Forget other saved Wi-Fi networks** that could be in range at the venue, or
  turn off **Auto-reconnect** on them.

### C. Printer settings (free)

- In the printer's setup menu, set **Sleep timer** and **Power off timer** to the
  longest option, or **Off**.
- Keep **Wi-Fi Direct** turned on.

### D. App change (possible future work, not built)

The app could tie its printer connection to the printer's Wi-Fi network
(Android `ConnectivityManager` / `Network.bindSocket` in `BoothPlugin.kt` and
`printing/Ipp.kt`), so print jobs still reach the printer while Android prefers
mobile data. It could also warn the host when the printer stops answering
instead of failing silently. This helps, but it cannot stop Android from
dropping Wi-Fi altogether; A and B do that.

## Quick diagnosis

Check which network the tablet is on when the problem happens:

- **A `DIRECT-…` network (the printer's own):** expect causes 1–3; apply B and
  C, or move to A.
- **A router both devices share:** the drop is more likely the printer sleeping
  (C) or a weak router signal; move the router closer to both.
