# MAD SHOT'Z — Cloudflare delivery Worker

A tiny Worker that (1) stores each finished photo in **R2** and serves it when the
QR is scanned (photos **expire 24h**), and (2) runs the **remote disable** device
list in **KV**.

Events and their templates are **not** stored here. They live only on each tablet
(IndexedDB) and are backed up with **Admin → Events → Export events**, a JSON file
saved to the tablet's `Download/Mad Shots` folder that **Import events** loads back.

## Deploy (one time, ~5 min)

From this `cloudflare/` folder:

```bash
# 1. Install + log in (uses your existing Cloudflare account)
npm i -g wrangler          # or use: npx wrangler ...
wrangler login

# 2. Create the R2 bucket (enable R2 in the dashboard first if prompted — free tier)
wrangler r2 bucket create madshotz-photos

# 3. Create the KV namespace (used by remote disable), then paste the printed id
#    into wrangler.toml ([[kv_namespaces]] → id = "...").
wrangler kv namespace create madshots-data

# 4. Deploy the Worker
wrangler deploy
```

> Upgrading from a version that synced events to the cloud: just re-run
> `wrangler deploy`. The old `events:` / `templates:` keys left in KV are never
> read again; delete them in the dashboard (Workers KV → `madshots-data`) or with
> `wrangler kv key delete --binding KV "<key>"` if you want the space back.

`wrangler deploy` prints your Worker URL, e.g.
`https://madshotz-delivery.YOURNAME.workers.dev`.

## Point the app at it

In the app's root `.env` (copy from `.env.example`):

```
VITE_DELIVERY_BASE=https://madshotz-delivery.YOURNAME.workers.dev
```

Then rebuild/restart the app (`npm run dev` or `npm run build`). Done — finishing a
session uploads the photo and the QR opens it.

## Expiry

The Worker refuses (and deletes) any photo older than 24h, so links expire on their
own. To also reclaim storage automatically, add an R2 **lifecycle rule** in the
dashboard (R2 → `madshotz-photos` → Settings → Object lifecycle) to delete objects
after **1 day**.

## Routes

| Method | Path                    | Purpose                                        |
|--------|-------------------------|------------------------------------------------|
| POST   | `/upload/:code`         | kiosk uploads the composite PNG (R2, 24h)      |
| GET    | `/s/:code`              | branded viewer page (the QR target)            |
| GET    | `/img/:code`            | raw PNG (`?dl=1` to download)                   |
| GET    | `/license/…`            | remote disable (see below)                      |

The photo routes are open (no auth) so the browser kiosk can talk to them
directly; the size cap keeps abuse cheap.

## Remote disable (device licensing)

Every install of Mad Shots runs by default. You only act when you want to
**turn a device off**.

**One-time setup** (from this `cloudflare/` folder):

```bash
# Pick a long random password for yourself — this protects the device list.
wrangler secret put ADMIN_TOKEN
wrangler deploy
```

Until `ADMIN_TOKEN` is set, the admin routes refuse everything (booths still run).

**Managing devices:** open `https://<your-worker>/license/admin`, paste the token,
press **Unlock**. Each booth shows its event name, platform, model, version and
"last seen". Press **Disable** (optionally with a lock-screen message), or
**Enable** to restore it. You can also disable an ID that hasn't checked in yet.

How it behaves on the booth:

- It checks in at launch, every 2 hours, and when the network comes back. The
  booth's ID is shown in **Admin → Status → Device ID** and on the lock screen.
- A disabled booth locks at its next check, **between guests** (never mid-session).
- Once locked it **stays locked offline**; a booth that has never reached the
  server runs.
- On Android the ID is `ANDROID_ID` (`and-…`), which survives reinstalling and
  clearing app data (a factory reset changes it). The browser/PWA version uses a
  stored random ID (`web-…`) that clearing site data resets.

The same thing from the command line:

```bash
curl -H "Authorization: Bearer $TOKEN" https://<worker>/license/devices
curl -X PUT -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -d '{"disabled":true,"message":"Please contact Mad Shots"}' \
  https://<worker>/license/devices/and-XXXXXXXXXXXXXXXX
```
