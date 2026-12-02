/**
 * Waguri dashboard preview server.
 * Serves the real dashboard front-end (views/spa.html + public/css) and answers
 * its /waguri/api/* calls with in-memory demo data. No bot, no database.
 * Any login works; use the username "admin" to see the admin and moderation tabs.
 */
const path = require("path");
const crypto = require("crypto");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");
const demo = require("./data/demo");
const CHESS_BOTS = require("./data/chess-bots");

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;
const { users, collectionFor, WAIFUS, chat, market, prices, now, H } = demo;

app.use(express.json({ limit: "1mb" }));
app.use("/css", express.static(path.join(__dirname, "public/css")));
app.get("/health", (_q, r) => r.json({ status: "ok" }));
app.get("/", (_q, r) => r.redirect("/waguri"));

// ── sessions: token → user (unknown tokens fall back to a demo user) ──────────
const sessions = new Map();
const wallets = new Map();   // uid → { money, bank, loan }
const history = new Map();   // uid → bank history
const reports = [];
const wallet = uid => { if (!wallets.has(uid)) wallets.set(uid, { money: 250000, bank: 1200000, loan: 0 }); return wallets.get(uid); };
const byUID = uid => users.find(u => u.uid === uid);
const roleOf = u => (u.badges.includes("admin") ? "admin" : u.badges.includes("partner") ? "partner" : u.badges.includes("moderator") ? "moderator" : "");
const nitroInfo = u => (u.nitro ? { active: true, expiresAt: null, tier: "infinite", infinite: true } : null);


// ── remember-me cookie sessions (same rules as the bot, kept in memory here) ──
const remember = new Map();   // sha256(cookie) → record
const sha = v => crypto.createHash("sha256").update(String(v)).digest("hex");
const readCookie = (req, name) => { for (const p of String(req.headers.cookie || "").split(";")) { const i = p.indexOf("="); if (i > 0 && p.slice(0, i).trim() === name) return decodeURIComponent(p.slice(i + 1).trim()); } return ""; };
const cookieHdr = (req, v, age) => "wg_remember=" + encodeURIComponent(v) + "; Path=" + (req.baseUrl || "/waguri") + "; Max-Age=" + age + "; HttpOnly; SameSite=Lax" + ((req.secure || String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https") ? "; Secure" : "");
const label = ua => { ua = String(ua || ""); return (/Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser") + " on " + (/Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "Unknown OS"); };
function issueRemember(req, res, sess, prev) {
  const raw = crypto.randomBytes(32).toString("hex"), now = Date.now(), ua = String(req.headers["user-agent"] || "");
  remember.set(sha(raw), { uid: sess.uid, username: sess.username, uaHash: sha(ua), device: label(ua), ip: String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim(), createdAt: prev ? prev.createdAt : now, lastUsed: now, expiresAt: now + 30 * 864e5 });
  res.setHeader("Set-Cookie", cookieHdr(req, raw, 30 * 86400));
}

function login(identifier) {
  const id = String(identifier || "").trim().toLowerCase();
  let u;
  if (id === "admin") u = { uid: "admin", username: "admin", badges: ["admin"], isAdmin: true, nitro: true };
  else u = users.find(x => x.username === id || x.uid === id)
    || { uid: String(1000000000100 + sessions.size), username: id || "guest", badges: [], avatar: null };
  if (!byUID(u.uid) && u.uid !== "admin") users.push({ ...u, online: true, banned: false });
  const token = crypto.randomBytes(16).toString("hex");
  sessions.set(token, u);
  return { token, uid: u.uid, username: u.username, isAdmin: !!u.isAdmin || u.badges.includes("admin"), badgeRole: roleOf(u) };
}
const sessionOf = req => sessions.get(req.headers["x-waguri-token"]) || users[3];

// ── SPA + static helpers ──────────────────────────────────────────────────────
const router = express.Router();
const chessSrc = () => require("fs").readFileSync(require.resolve("chess.js/dist/cjs/chess.js"), "utf8");
router.get(["", "/", "/app"], (_q, r) => r.sendFile(path.join(__dirname, "views/spa.html")));
router.get("/chess.js", (_q, r) => {
  r.type("application/javascript").send(`;(function(){var exports={},module={exports:exports};\n${chessSrc()}\nwindow.Chess=exports.Chess;}());`);
});
router.get("/chess-img/:f", (req, r) => {   // placeholder bot portraits
  const ch = (req.params.f || "?")[0].toUpperCase();
  r.type("image/svg+xml").send(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#3b1c32"/><text x="32" y="42" font-family="sans-serif" font-size="30" font-weight="700" text-anchor="middle" fill="#e8d5b7">${ch}</text></svg>`);
});

// ── auth ───────────────────────────────────────────────────────────────────────
router.post("/api/login", (q, r) => {
  const out = login(q.body.identifier);
  if (q.body.remember) issueRemember(q, r, sessions.get(out.token));
  r.json(out);
});
router.post("/api/logout", (q, r) => {
  const raw = readCookie(q, "wg_remember"); if (raw) remember.delete(sha(raw));
  r.setHeader("Set-Cookie", cookieHdr(q, "", 0)); r.json({ success: true });
});
router.post("/api/auto-login", (q, r) => {
  const raw = readCookie(q, "wg_remember"); if (!raw) return r.json({ error: "No remembered session." });
  const key = sha(raw), rec = remember.get(key);
  const fail = m => { remember.delete(key); r.setHeader("Set-Cookie", cookieHdr(q, "", 0)); return r.json({ error: m }); };
  if (!rec) return fail("Remembered session not found.");
  if (rec.expiresAt < Date.now()) return fail("Remembered session expired.");
  if (rec.uaHash !== sha(String(q.headers["user-agent"] || ""))) return fail("This browser doesn't match the one that was saved.");
  const out = login(rec.username);               // demo accounts: re-open the same user
  remember.delete(key); issueRemember(q, r, sessions.get(out.token), rec);
  r.json({ success: true, ...out });
});
router.get("/api/devices", (q, r) => {
  const u = sessionOf(q), cur = sha(readCookie(q, "wg_remember"));
  r.json({ devices: [...remember.entries()].filter(([, v]) => v.uid === u.uid).map(([k, v]) => ({ id: k.slice(0, 16), device: v.device, ip: v.ip, createdAt: v.createdAt, lastUsed: v.lastUsed, current: k === cur })) });
});
router.post("/api/devices/revoke", (q, r) => {
  const u = sessionOf(q), id = String((q.body || {}).id || ""); const k = [...remember.keys()].find(k => k.startsWith(id) && remember.get(k).uid === u.uid);
  if (!k || id.length < 16) return r.json({ error: "Device not found." }); remember.delete(k); r.json({ success: true });
});
router.post("/api/devices/revoke-all", (q, r) => {
  const u = sessionOf(q); for (const [k, v] of remember) if (v.uid === u.uid) remember.delete(k);
  r.setHeader("Set-Cookie", cookieHdr(q, "", 0)); r.json({ success: true });
});
router.post("/api/register", (q, r) => {
  const { uid, username, password } = q.body || {};
  if (!uid || !username || !password) return r.json({ error: "All fields required." });
  if (!/^\d+$/.test(uid)) return r.json({ error: "UID must be numeric." });
  if (String(username).length < 3) return r.json({ error: "Username too short (min 3 chars)." });
  if (String(password).length < 6) return r.json({ error: "Password too short (min 6 chars)." });
  r.json({ success: true });
});
router.post("/api/forgot-password/request", (_q, r) => r.json({ success: true }));
router.post("/api/forgot-password/reset", (_q, r) => r.json({ success: true }));

// ── profile / members ──────────────────────────────────────────────────────────
const meShape = u => ({
  uid: u.uid, username: u.username, isAdmin: !!u.isAdmin || u.badges.includes("admin"), badgeRole: roleOf(u), userData: {},
  avatar: null, avatarExternal: null, coverPic: null, coverExternal: null, bio: "Demo account for the preview build.",
  accentColor: null, statusText: "Browsing the twilight theme", profileFlair: u.profileFlair || null, nitroTheme: null,
  badges: u.badges, nitro: nitroInfo(u),
});
router.get("/api/me", (q, r) => r.json(meShape(sessionOf(q))));
router.get("/api/users", (_q, r) => r.json(users.map(u => ({ uid: u.uid, username: u.username, online: u.online, banned: u.banned, avatar: null, nitro: !!u.nitro, nitroTheme: null, badges: u.badges }))));
router.get("/api/profile/:uid", (q, r) => {
  const u = byUID(q.params.uid) || sessionOf(q);
  const col = collectionFor(u.uid);
  r.json({
    ...meShape(u), totalPokemon: col.length, shinyCount: col.filter(p => p.shiny).length, online: !!u.online,
    chess: { elo: 800 + (Number(String(u.uid).slice(-2)) || 3) * 17, wins: 12, losses: 7, draws: 2, rank: "Club Player", gameHistory: [] },
    joinedAt: new Date(now - 90 * 24 * H).toISOString(),
  });
});
router.get("/api/collection/:uid", (q, r) => {
  const list = collectionFor(q.params.uid);
  if (!q.query.page && !q.query.q && !q.query.shiny) return r.json(list);
  let items = list.filter(p => (!q.query.q || p.name.includes(String(q.query.q).toLowerCase())) && (!q.query.shiny || p.shiny));
  const per = 12, page = Math.max(1, +q.query.page || 1), pages = Math.max(1, Math.ceil(items.length / per));
  r.json({ items: items.slice((page - 1) * per, page * per), page, pages, total: items.length });
});
router.get("/api/top8", (_q, r) => r.json(users.map(u => { const c = collectionFor(u.uid); return { uid: u.uid, username: u.username, total: c.length, shiny: c.filter(p => p.shiny).length }; }).sort((a, b) => b.total - a.total).slice(0, 8)));
router.get("/api/leaderboard", (q, r) => {
  const t = q.query.type || "pokemon";
  const rows = users.map((u, i) => {
    const c = collectionFor(u.uid);
    if (t === "pokemon") return { uid: u.uid, username: u.username, value: c.length, shiny: c.filter(p => p.shiny).length };
    if (t === "balance") return { uid: u.uid, username: u.username, value: 900000 - i * 61000 };
    if (t === "bank")    return { uid: u.uid, username: u.username, value: 4200000 - i * 310000 };
    if (t === "chess")   return { uid: u.uid, username: u.username, value: 1500 - i * 55, wins: 40 - i * 3, losses: 10 + i, draws: 4, rank: "CM", rankIcon: "", rankColor: "#e8d5b7" };
    return null;
  }).filter(Boolean).sort((a, b) => b.value - a.value);
  r.json(rows.slice(0, 20));
});
router.post("/api/profile/customize", (q, r) => {
  const u = sessionOf(q), b = q.body || {};
  if (b.profileFlair !== undefined) u.profileFlair = b.profileFlair || null;
  r.json({ success: true });
});
router.post("/api/nitro/redeem", (_q, r) => r.json({ error: "Demo preview: redeeming is disabled." }));
router.post(["/api/upload/avatar", "/api/upload/cover", "/api/upload/remove-avatar", "/api/upload/remove-cover"], (_q, r) => r.json({ error: "Demo preview: uploads are disabled." }));

// ── game ────────────────────────────────────────────────────────────────────────
router.get("/api/battles", (_q, r) => r.json({ battles: [{ id: "B-204", p1: { uid: users[0].uid, name: users[0].username }, p2: { uid: users[2].uid, name: users[2].username }, turn: 4, isParticipant: false }] }));
router.get("/api/pokedex/:name", (q, r) => {
  const hit = demo.POKE.find(p => p[1] === String(q.params.name).toLowerCase()) || demo.POKE[3];
  r.json({ id: hit[0], name: hit[1], types: ["normal"], height: 4, weight: 60, abilities: [{ name: "static", hidden: false }],
    stats: { hp: 45, attack: 49, defense: 49, "special-attack": 65, "special-defense": 65, speed: 45 }, moves: [], evolutions: [], flavor: "Demo entry for the preview build." });
});
router.get("/api/pokemon/evolutions", (_q, r) => r.json({ evolutions: [] }));
router.get("/api/gtl/market", (q, r) => { const page = +q.query.page || 1; r.json({ listings: market, total: market.length, page, pages: 1 }); });
router.get("/api/gtl/listings", (_q, r) => r.json({ listings: market.slice(0, 3).map(l => ({ ...l, status: "pending", soldAt: null, listingFee: 500 })), total: 3, page: 1, pages: 1, pending: 3, sold: 0, cancelled: 0 }));
router.get("/api/gtl/log", (_q, r) => r.json({ log: [], total: 0, page: 1, pages: 1 }));
router.get("/api/gtl/fees", (_q, r) => r.json({ fees: [{ minPrice: 0, rate: 5, label: "Standard" }, { minPrice: 1000000, rate: 3, label: "High value" }] }));
router.get("/api/waifu/collection/:uid", (q, r) => {
  const items = WAIFUS.map((w, i) => ({ index: i, name: w[0], anime: w[1], image: null, rank: w[2], caughtAt: new Date(now - i * 86400e3).toISOString(), catcherName: users[i % users.length].username }));
  if (!q.query.page && !q.query.q) return r.json(items);
  r.json({ items, page: 1, pages: 1, total: items.length });
});
router.get("/api/waifu/search", (_q, r) => r.json([]));

// ── chess ───────────────────────────────────────────────────────────────────────
router.get("/api/chess/bots", (_q, r) => r.json(CHESS_BOTS));
router.get("/api/chess/stats", (_q, r) => r.json({ elo: 1180, wins: 14, losses: 9, draws: 3, rank: "Club Player", gameHistory: [], credits: 2, unlimited: false }));
router.get("/api/chess/credits", (_q, r) => r.json({ credits: 2, unlimited: false, isNitro: false, maxDaily: 2 }));
router.get(["/api/chess/history", "/api/chess/history/:uid"], (_q, r) => r.json([]));
router.post("/api/chess/save_bot_game", (_q, r) => r.json({ success: true }));
router.post(["/api/chess/bot_move", "/api/chess/analyze", "/api/chess/cache_analysis"], (_q, r) => r.json({ error: "Demo preview: the chess engine is not included." }));

// ── chat / dm ───────────────────────────────────────────────────────────────────
router.get("/api/chat/messages", (_q, r) => r.json(chat.slice(-100)));
router.post("/api/chat/send", (q, r) => {
  const u = sessionOf(q); const text = String((q.body || {}).text || "").slice(0, 500).trim();
  if (!text) return r.json({ error: "Empty message" });
  const msg = { id: crypto.randomBytes(6).toString("hex"), uid: u.uid, username: u.username, text, ts: Date.now() };
  chat.push(msg); ns.emit("chat_message", msg); r.json({ success: true, msg });
});
router.get("/api/dm/threads", (_q, r) => r.json([{ uid: users[1].uid, username: users[1].username, lastMsg: "See you in the arena.", lastTs: now - 15 * 60e3 }]));
router.get("/api/dm/:withUID", (_q, r) => r.json([]));

// ── bank ────────────────────────────────────────────────────────────────────────
router.get("/api/bank/balance", (q, r) => { const w = wallet(sessionOf(q).uid); r.json({ pocket: w.money, bank: w.bank, loan: w.loan, history: (history.get(sessionOf(q).uid) || []).slice(-10), isAdmin: false }); });
router.get("/api/bank/history", (q, r) => r.json((history.get(sessionOf(q).uid) || []).slice(-50).reverse()));
router.get("/api/bank/fulldata", (q, r) => {
  const u = sessionOf(q), w = wallet(u.uid);
  const portfolio = [["wgr", 12], ["saku", 4]].map(([sym, qty]) => ({ sym, fullName: prices[sym].fullName, qty, price: prices[sym].price, value: qty * prices[sym].price, change: (((prices[sym].price - prices[sym].ipoPrice) / prices[sym].ipoPrice) * 100).toFixed(2), trend: prices[sym].trend }));
  const portfolioValue = portfolio.reduce((s, p) => s + p.value, 0);
  r.json({ isAdmin: false, money: w.money, deposit: { amount: w.bank, timestamp: new Date(now - 5 * 86400e3).toISOString() }, loan: { amount: w.loan, timestamp: null },
    stocks: { wgr: 12, saku: 4 }, portfolio, portfolioValue, stockPrices: prices, vip: { type: "silver", expiresAt: new Date(now + 20 * 86400e3).toISOString(), infinite: false },
    interestRate: "0.5", taxRate: "5", pendingInterest: 30000, loanDays: 0, loanPenalty: 0, netWorth: w.money + w.bank + portfolioValue - w.loan, insights: [] });
});
const bankOp = (fn) => (q, r) => {
  const u = sessionOf(q), w = wallet(u.uid), amt = Math.floor(+((q.body || {}).amount));
  if (!(amt > 0)) return r.json({ error: "Enter a valid amount." });
  const err = fn(w, amt, q.body);
  if (err) return r.json({ error: err });
  const h = history.get(u.uid) || []; h.push({ type: q.path.split("/").pop(), amount: amt, ts: Date.now() }); history.set(u.uid, h);
  r.json({ success: true, pocket: w.money, bank: w.bank, loan: w.loan, money: w.money });
};
router.post("/api/bank/deposit",  bankOp((w, a) => (a > w.money ? "Not enough coins in your pocket." : (w.money -= a, w.bank += a, null))));
router.post("/api/bank/withdraw", bankOp((w, a) => (a > w.bank ? "Not enough in your bank." : (w.bank -= a, w.money += a, null))));
router.post("/api/bank/transfer", bankOp((w, a) => (a > w.money ? "Not enough coins." : (w.money -= a, null))));
router.post("/api/bank/loan/repay", bankOp(() => "You have no active loan."));

// ── reports / admin ─────────────────────────────────────────────────────────────
router.get("/api/reports/my", (_q, r) => r.json(reports.slice().reverse()));
router.post("/api/reports/submit", (q, r) => { const b = q.body || {}; reports.push({ id: "R" + (reports.length + 1), type: b.type || "bug", subject: b.subject || "Demo report", status: "open", createdAt: Date.now(), messages: [] }); r.json({ success: true }); });
router.get("/api/reports/all", (_q, r) => r.json(reports));
router.get("/api/admin/stats", (_q, r) => r.json({ totalUsers: users.length, totalThreads: 14, totalRegistered: users.length, totalCaughtPokemon: 183, totalBanned: 0, uptime: "3d 4h", uptimeSeconds: 273600, online: users.filter(u => u.online).length }));
router.get("/api/admin/users", (_q, r) => r.json(users.map(u => ({ uid: u.uid, username: u.username, banned: u.banned, online: u.online, badges: u.badges }))));
router.get(["/api/admin/appeals", "/api/admin/ban-reports", "/api/admin/regtoken/list", "/api/admin/forgot-password/requests", "/api/admin/pending-threads", "/api/admin/gtl/all"], (_q, r) => r.json([]));
router.all("/api/*", (q, r) => (q.method === "GET" ? r.json([]) : r.json({ success: true, note: "Demo preview: no changes were saved." })));

app.use("/waguri", router);
app.use("/pvp", (_q, r) => r.status(200).send("PvP battle room is not part of the preview."));
app.get("*", (_q, r) => r.status(404).json({ error: "Not found" }));

// ── sockets: online list, chat, and quiet no-ops for everything else ───────────
const io = new Server(server, { path: "/waguri-socket/socket.io" });
const ns = io.of("/waguri");
const onlineList = () => users.filter(u => u.online).map(u => ({ uid: u.uid, username: u.username }));
ns.on("connection", socket => {
  socket.emit("online_users", onlineList());
  socket.emit("chat_history", chat.slice(-100));
  socket.on("chat_send", ({ text } = {}) => {
    const t = String(text || "").slice(0, 500).trim(); if (!t) return;
    const u = sessions.get(socket.handshake.auth && socket.handshake.auth.token) || users[3];
    const msg = { id: crypto.randomBytes(6).toString("hex"), uid: u.uid, username: u.username, text: t, ts: Date.now() };
    chat.push(msg); ns.emit("chat_message", msg);
  });
  socket.on("dm_get_threads", () => socket.emit("dm_threads", []));
  socket.on("dm_get_history", () => socket.emit("dm_history", { messages: [] }));
});

server.listen(PORT, () => console.log(`Waguri dashboard preview running on port ${PORT}`));
