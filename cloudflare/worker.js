/**
 * Mad Shots delivery Worker (Cloudflare R2 + KV).
 *
 * Photo routes (R2, expire after 24h):
 *   POST /upload/:code   — store the finished photo (called by the kiosk app)
 *   GET  /s/:code        — branded viewer page (what the QR opens)
 *   GET  /img/:code      — raw image (?dl=1 forces download)
 *
 * Events and their templates are NOT stored here: they live only on each
 * tablet (IndexedDB), backed up by the app's Admin "Export events" file.
 *
 * Device licensing (KV, "allow by default, remotely disable"):
 *   GET    /license/check?id=…   — called by the app; { allowed, message }.
 *                                  Also logs the device so it shows up below.
 *   GET    /license/admin        — the device-list page for the owner
 *   GET    /license/devices      — list every device            (admin token)
 *   PUT    /license/devices/:id  — set { disabled, message, note } (admin token)
 *   DELETE /license/devices/:id  — forget a device               (admin token)
 *   Admin routes need `Authorization: Bearer <ADMIN_TOKEN>`; set the token with
 *   `wrangler secret put ADMIN_TOKEN`. With no token set they refuse everything.
 *
 * Bind an R2 bucket as `PHOTOS` and a KV namespace as `KV` (see wrangler.toml).
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_BYTES = 8 * 1024 * 1024; // 8 MB safety cap

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "content-type,authorization",
};

const keyFor = (code) => `sessions/${code}.png`;
const CODE_RE = /^[A-Za-z0-9_-]{1,64}$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS });
    }

    let m;
    if ((m = pathname.match(/^\/upload\/(.+)$/)) && request.method === "POST") {
      return handleUpload(request, env, m[1], url.origin);
    }
    if ((m = pathname.match(/^\/img\/([^/.]+)(?:\.png)?$/)) && request.method === "GET") {
      return serveImage(env, m[1], url.searchParams.has("dl"));
    }
    if ((m = pathname.match(/^\/s\/([^/.]+)$/)) && request.method === "GET") {
      return viewerPage(env, m[1], url.origin);
    }
    if (pathname.startsWith("/license/")) {
      return handleLicense(request, env, url);
    }

    return new Response("Mad Shots delivery", { status: 200, headers: CORS });
  },
};

// ── Device licensing ─────────────────────────────────────────────────────────
//
// One KV key per device: `device:<id>`. The record is small, so it is kept in
// the key's *metadata* too — listing devices then needs one KV.list() instead
// of a get per device. Only the /license routes (admin ones token-gated) touch
// these keys.

const DEVICE_RE = /^[A-Za-z0-9_-]{4,128}$/;
/** Don't rewrite "last seen" more often than this: KV's free tier is ~1k writes/day. */
const SEEN_REFRESH_MS = 3 * 60 * 60 * 1000;
const deviceKey = (id) => `device:${id}`;
const clip = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");

async function handleLicense(request, env, url) {
  if (!env.KV) return json({ error: "kv not configured" }, 501);
  const { pathname } = url;

  if (pathname === "/license/check" && request.method === "GET") {
    return licenseCheck(env, url.searchParams);
  }
  if (pathname === "/license/admin" && request.method === "GET") {
    return new Response(ADMIN_PAGE, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }

  // Everything else is the owner's: require the admin token.
  if (!(await isAdmin(request, env))) return json({ error: "unauthorized" }, 401);

  if (pathname === "/license/devices" && request.method === "GET") {
    const devices = [];
    let cursor;
    do {
      const page = await env.KV.list({ prefix: "device:", cursor });
      for (const k of page.keys) if (k.metadata) devices.push(k.metadata);
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    devices.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
    return json(devices, 200);
  }

  const m = pathname.match(/^\/license\/devices\/([^/]+)$/);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (!DEVICE_RE.test(id)) return json({ error: "bad id" }, 400);
    if (request.method === "PUT") {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: "bad json" }, 400);
      }
      // Upsert, so an ID can be disabled before it has ever checked in.
      const rec = (await readDevice(env, id)) || { id, firstSeen: null, lastSeen: null };
      if (typeof body.disabled === "boolean") rec.disabled = body.disabled;
      if (typeof body.message === "string") rec.message = clip(body.message, 200);
      if (typeof body.note === "string") rec.note = clip(body.note, 120);
      rec.changedAt = Date.now();
      await writeDevice(env, rec);
      return json(rec, 200);
    }
    if (request.method === "DELETE") {
      await env.KV.delete(deviceKey(id));
      return json({ ok: true }, 200);
    }
  }
  return notFound();
}

/**
 * The app's check-in. Allowed unless a record says `disabled`. Also keeps the
 * device list current (name, version, last seen), throttled to spare KV writes.
 */
async function licenseCheck(env, params) {
  const id = params.get("id") || "";
  if (!DEVICE_RE.test(id)) return json({ error: "bad id" }, 400);

  const now = Date.now();
  const seen = {
    name: clip(params.get("name"), 60),
    version: clip(params.get("v"), 20),
    platform: clip(params.get("p"), 20),
    model: clip(params.get("model"), 60),
  };
  const rec = await readDevice(env, id);
  const next = rec || { id, disabled: false, firstSeen: now };
  const changed =
    !rec ||
    !rec.lastSeen ||
    now - rec.lastSeen > SEEN_REFRESH_MS ||
    Object.keys(seen).some((k) => seen[k] && seen[k] !== rec[k]);
  if (changed) {
    Object.assign(next, seen, { lastSeen: now });
    if (!next.firstSeen) next.firstSeen = now;
    await writeDevice(env, next);
  }

  const allowed = !next.disabled;
  return new Response(
    JSON.stringify({ allowed, message: allowed ? "" : next.message || "" }),
    {
      status: 200,
      headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store" },
    },
  );
}

async function readDevice(env, id) {
  const raw = await env.KV.get(deviceKey(id));
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function writeDevice(env, rec) {
  // Metadata is capped at 1 KB; every field above is clipped to stay under it.
  await env.KV.put(deviceKey(rec.id), JSON.stringify(rec), { metadata: rec });
}

/** Constant-time compare of the bearer token against the ADMIN_TOKEN secret. */
async function isAdmin(request, env) {
  const want = env.ADMIN_TOKEN;
  if (!want) return false;
  const got = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!got) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(got)),
    crypto.subtle.digest("SHA-256", enc.encode(want)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function handleUpload(request, env, code, origin) {
  if (!CODE_RE.test(code)) return json({ error: "bad code" }, 400);
  const body = await request.arrayBuffer();
  if (body.byteLength === 0) return json({ error: "empty" }, 400);
  if (body.byteLength > MAX_BYTES) return json({ error: "too large" }, 413);

  const contentType = request.headers.get("content-type") || "image/jpeg";
  await env.PHOTOS.put(keyFor(code), body, {
    httpMetadata: { contentType },
    customMetadata: { ts: String(Date.now()), ct: contentType },
  });
  return json({ url: `${origin}/s/${code}` }, 200);
}

function uploadedAt(obj) {
  const ts = obj.customMetadata && obj.customMetadata.ts;
  if (ts) return Number(ts);
  return obj.uploaded ? obj.uploaded.getTime() : 0;
}

function isExpired(obj) {
  return Date.now() - uploadedAt(obj) > DAY_MS;
}

async function serveImage(env, code, download) {
  if (!CODE_RE.test(code)) return notFound();
  const obj = await env.PHOTOS.get(keyFor(code));
  if (!obj) return notFound();
  if (isExpired(obj)) {
    await env.PHOTOS.delete(keyFor(code));
    return new Response("Expired", { status: 410, headers: CORS });
  }
  const ct =
    (obj.httpMetadata && obj.httpMetadata.contentType) ||
    (obj.customMetadata && obj.customMetadata.ct) ||
    "image/jpeg";
  const ext = ct.includes("webp") ? "webp" : ct.includes("png") ? "png" : "jpg";
  const headers = new Headers(CORS);
  headers.set("content-type", ct);
  headers.set("cache-control", "public, max-age=1800");
  if (download) {
    headers.set("content-disposition", `attachment; filename="mad-shots-${code}.${ext}"`);
  }
  return new Response(obj.body, { headers });
}

async function viewerPage(env, code, origin) {
  if (!CODE_RE.test(code)) return htmlResponse(expiredHtml(), 404);
  const obj = await env.PHOTOS.head(keyFor(code));
  if (!obj || isExpired(obj)) {
    if (obj) await env.PHOTOS.delete(keyFor(code));
    return htmlResponse(expiredHtml(), 410);
  }
  const hoursLeft = Math.max(
    0,
    Math.ceil((DAY_MS - (Date.now() - uploadedAt(obj))) / (60 * 60 * 1000)),
  );
  return htmlResponse(viewerHtml(code, origin, hoursLeft), 200);
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, "content-type": "application/json" },
  });
}
function notFound() {
  return new Response("Not found", { status: 404, headers: CORS });
}
function htmlResponse(html, status) {
  return new Response(html, {
    status,
    headers: { ...CORS, "content-type": "text/html; charset=utf-8" },
  });
}

const PAGE_HEAD = `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mad Shots</title>
<style>
  :root{--a:#ff7aad;--b:#b294ff;--c:#7ae0c4}
  *{box-sizing:border-box}
  body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;
    font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#5a4552;
    background:radial-gradient(120% 80% at 50% -10%,#fff 0,#ffeef6 45%,#eee6ff 100%)}
  .card{width:min(92vw,420px);text-align:center;padding:26px}
  .brand{font-weight:800;letter-spacing:.18em;font-size:15px;
    background:linear-gradient(110deg,var(--a),var(--b) 55%,var(--c));
    -webkit-background-clip:text;background-clip:text;color:transparent;margin-bottom:16px}
  img{width:100%;border-radius:18px;box-shadow:0 22px 48px -20px rgba(150,90,120,.5);background:#fff}
  .btn{display:inline-block;margin-top:20px;padding:14px 30px;border-radius:999px;
    font-weight:700;color:#fff;text-decoration:none;
    background:linear-gradient(110deg,var(--a),var(--b) 60%,var(--c));
    box-shadow:0 0 40px -10px var(--a)}
  .note{margin-top:14px;font-size:12px;opacity:.6}
  .big{font-size:22px;font-weight:800;margin:8px 0}
</style></head><body><div class="card">`;

function viewerHtml(code, origin, hoursLeft) {
  return `${PAGE_HEAD}
    <div class="brand">MAD SHOTS</div>
    <img src="${origin}/img/${code}" alt="Your Mad Shots photo"/>
    <div><a class="btn" href="${origin}/img/${code}?dl=1" download>↓ Save photo</a></div>
    <div class="note">Link expires in ~${hoursLeft}h · save it now 💾</div>
  </div></body></html>`;
}

function expiredHtml() {
  return `${PAGE_HEAD}
    <div class="brand">MAD SHOTS</div>
    <div class="big">This link has expired 🕊️</div>
    <div class="note">Photos are available for 24 hours after your session.</div>
  </div></body></html>`;
}

// ── Device admin page (GET /license/admin) ──────────────────────────────────
// Static: no data is baked in. It asks for the admin token, keeps it in this
// browser's localStorage, and calls the token-protected /license/devices API.
// Device names come from kiosks, so everything is rendered with textContent.
const ADMIN_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Mad Shots — Devices</title>
<style>
  body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#faf6f1;color:#3b2a22}
  main{max-width:980px;margin:0 auto;padding:24px 16px}
  h1{font-size:20px;margin:0 0 4px} .sub{opacity:.6;font-size:13px;margin-bottom:18px}
  .bar{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
  input,button{font:inherit;padding:8px 12px;border-radius:10px;border:1px solid #d9cfc6;background:#fff}
  button{cursor:pointer;font-weight:600} button.danger{background:#e5484d;color:#fff;border-color:#e5484d}
  button.ok{background:#30a46c;color:#fff;border-color:#30a46c}
  table{width:100%;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden;font-size:14px}
  th,td{text-align:left;padding:10px;border-bottom:1px solid #f0e8e1;vertical-align:top}
  th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;opacity:.6}
  code{font-size:12px;word-break:break-all} .muted{opacity:.55;font-size:12px}
  .pill{display:inline-block;padding:2px 8px;border-radius:99px;font-size:12px;font-weight:700}
  .on{background:#d3f4e2;color:#18794e} .off{background:#ffdbdc;color:#cd2b31}
  #msg{margin:10px 0;font-size:13px}
</style></head><body><main>
<h1>Mad Shots devices</h1>
<div class="sub">Every install is allowed unless you disable it here. A disabled booth locks at its next check (within ~2 hours), between guests.</div>
<div class="bar">
  <input id="token" type="password" placeholder="Admin token" size="28">
  <button id="save">Unlock</button>
  <button id="reload">Refresh</button>
  <input id="filter" placeholder="Filter by name / ID / note" size="28">
</div>
<div class="bar">
  <input id="newid" placeholder="Disable an ID that hasn't checked in yet" size="40">
  <button id="adddis" class="danger">Disable ID</button>
</div>
<div id="msg"></div>
<table><thead><tr><th>Device</th><th>Status</th><th>Last seen</th><th>Note / lock message</th><th></th></tr></thead>
<tbody id="rows"></tbody></table>
</main><script>
const $ = (id) => document.getElementById(id);
let devices = [];
$("token").value = localStorage.getItem("msToken") || "";
const auth = () => ({ authorization: "Bearer " + $("token").value.trim() });
const say = (t) => { $("msg").textContent = t; };
const ago = (t) => {
  if (!t) return "never";
  const s = (Date.now() - t) / 1000;
  if (s < 90) return "just now";
  if (s < 5400) return Math.round(s / 60) + " min ago";
  if (s < 172800) return Math.round(s / 3600) + " h ago";
  return Math.round(s / 86400) + " days ago";
};
function el(tag, props, kids) {
  const e = document.createElement(tag);
  Object.assign(e, props || {});
  (kids || []).forEach((k) => e.append(k));
  return e;
}
async function load() {
  say("Loading…");
  const r = await fetch("/license/devices", { headers: auth() });
  if (r.status === 401) return say("Wrong or missing admin token.");
  if (!r.ok) return say("Error " + r.status);
  devices = await r.json();
  say(devices.length + " device(s).");
  render();
}
async function save(id, patch) {
  const r = await fetch("/license/devices/" + encodeURIComponent(id), {
    method: "PUT",
    headers: { ...auth(), "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!r.ok) { say("Save failed (" + r.status + ")"); return false; }
  await load();
  return true;
}
function render() {
  const q = $("filter").value.trim().toLowerCase();
  const rows = $("rows");
  rows.textContent = "";
  for (const d of devices) {
    const hay = [d.id, d.name, d.note, d.model].join(" ").toLowerCase();
    if (q && !hay.includes(q)) continue;
    const note = el("input", { value: d.note || "", placeholder: "Your note (customer, city…)", size: 22 });
    const lockMsg = el("input", { value: d.message || "", placeholder: "Message shown on the lock screen", size: 22 });
    const toggle = el("button", {
      textContent: d.disabled ? "Enable" : "Disable",
      className: d.disabled ? "ok" : "danger",
      onclick: () => {
        if (!d.disabled && !confirm("Disable " + (d.name || d.id) + "? It locks at its next check.")) return;
        save(d.id, { disabled: !d.disabled, note: note.value, message: lockMsg.value });
      },
    });
    const keep = el("button", { textContent: "Save text", onclick: () => save(d.id, { note: note.value, message: lockMsg.value }) });
    rows.append(el("tr", {}, [
      el("td", {}, [
        el("div", { textContent: d.name || "(no booth name)" }),
        el("code", { textContent: d.id }),
        el("div", { className: "muted", textContent: [d.platform, d.model, d.version && "v" + d.version].filter(Boolean).join(" · ") }),
      ]),
      el("td", {}, [el("span", { className: "pill " + (d.disabled ? "off" : "on"), textContent: d.disabled ? "Disabled" : "Allowed" })]),
      el("td", {}, [
        el("div", { textContent: ago(d.lastSeen) }),
        el("div", { className: "muted", textContent: d.firstSeen ? "first " + new Date(d.firstSeen).toLocaleDateString() : "" }),
      ]),
      el("td", {}, [note, el("div", { style: "height:6px" }), lockMsg]),
      el("td", {}, [toggle, el("div", { style: "height:6px" }), keep]),
    ]));
  }
}
$("save").onclick = () => { localStorage.setItem("msToken", $("token").value.trim()); load(); };
$("reload").onclick = load;
$("filter").oninput = render;
$("adddis").onclick = async () => {
  const id = $("newid").value.trim();
  if (!id) return;
  if (await save(id, { disabled: true })) $("newid").value = "";
};
if ($("token").value) load();
</script></body></html>`;
