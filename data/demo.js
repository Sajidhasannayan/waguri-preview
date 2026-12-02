// Demo data for the preview. Everything lives in memory and resets on restart.
const now = Date.now();
const H = 3600e3, D = 24 * H;

const users = [
  { uid: "1000000000001", username: "waguri",    badges: ["admin", "verified"], nitro: true, profileFlair: "sakura" },
  { uid: "1000000000002", username: "kaoruko",   badges: ["partner", "verified"], nitro: true, profileFlair: "aurora" },
  { uid: "1000000000003", username: "subaru",    badges: ["moderator"] },
  { uid: "1000000000004", username: "rintaro",   badges: ["verified"] },
  { uid: "1000000000005", username: "saku",      badges: [] },
  { uid: "1000000000006", username: "ayame",     badges: [] },
  { uid: "1000000000007", username: "hoshina",   badges: [], nitro: true, profileFlair: "🔥" },
  { uid: "1000000000008", username: "usami",     badges: [] },
  { uid: "1000000000009", username: "tsumugi",   badges: [] },
  { uid: "1000000000010", username: "natsusawa", badges: [] },
].map((u, i) => ({ avatar: null, nitroTheme: null, online: i < 6, banned: false, ...u }));

const POKE = [
  [1,"bulbasaur"],[4,"charmander"],[7,"squirtle"],[25,"pikachu"],[39,"jigglypuff"],[52,"meowth"],
  [54,"psyduck"],[94,"gengar"],[131,"lapras"],[133,"eevee"],[143,"snorlax"],[150,"mewtwo"],
  [151,"mew"],[196,"espeon"],[197,"umbreon"],[245,"suicune"],[249,"lugia"],[282,"gardevoir"],
  [448,"lucario"],[658,"greninja"],
];
function collectionFor(uid) {
  const seed = Number(String(uid).slice(-2)) || 7;
  return POKE.map(([id, name], i) => ({
    index: i, id, name,
    shiny: (i + seed) % 7 === 0,
    caughtAt: new Date(now - ((i + seed) % 20) * D).toISOString(),
    coins: 120 + ((i * 37 + seed) % 400), exp: 50 + ((i * 53 + seed) % 900),
    originalTrainer: users[(i + seed) % users.length].username, tradeHistory: [],
  })).slice(0, 6 + (seed % 14));
}

const WAIFUS = [
  ["Kaoruko Waguri", "Kaoru Hana wa Rin to Saku", 1], ["Rintaro Tsumugi", "Kaoru Hana wa Rin to Saku", 2],
  ["Saku Natsusawa", "Kaoru Hana wa Rin to Saku", 3], ["Ayame Hoshina", "Kaoru Hana wa Rin to Saku", 4],
  ["Subaru Houjou", "Kaoru Hana wa Rin to Saku", 5], ["Mai Sakurajima", "Rascal Does Not Dream", 6],
];

const chat = [
  { id: "m1", uid: users[1].uid, username: users[1].username, text: "Welcome to the preview build. Everything here is demo data.", ts: now - 40 * 60e3, nitro: true },
  { id: "m2", uid: users[3].uid, username: users[3].username, text: "The new twilight theme looks great on mobile.", ts: now - 22 * 60e3 },
  { id: "m3", uid: users[4].uid, username: users[4].username, text: "Anyone up for a PvP battle later?", ts: now - 8 * 60e3 },
];

const market = POKE.slice(0, 12).map(([id, name], i) => ({
  id: "L" + (100 + i), pokemon: { name, id, shiny: i % 5 === 0 },
  price: (i + 1) * 15000, priceStr: ((i + 1) * 15) + "K",
  sellerName: users[(i + 1) % users.length].username, listedAt: new Date(now - i * H).toISOString(),
  timeAgo: i === 0 ? "just now" : i + "h ago",
}));

const prices = {
  wgr:  { price: 1240, ipoPrice: 1000, fullName: "Waguri Holdings", trend: "up" },
  rin:  { price: 870,  ipoPrice: 900,  fullName: "Rin Textiles",    trend: "down" },
  saku: { price: 2310, ipoPrice: 2000, fullName: "Saku Foods",      trend: "up" },
};

module.exports = { users, collectionFor, WAIFUS, chat, market, prices, POKE, now, H, D };
