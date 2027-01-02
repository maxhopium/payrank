#!/usr/bin/env node
// PayRank weekly data refresh (Node 20+, zero dependencies).
// Discovers every publicly traded U.S. weekly-pay ETF from StockAnalysis, verifies each fund's
// distribution history (StockAnalysis) and daily prices (Yahoo Finance), computes the trailing
// 12-week PayRank metrics, writes data-sources.json and updates the embedded dataset in index.html
// between the PAYRANK_DATA_START / PAYRANK_DATA_END markers.
//
// Usage: node scripts/refresh-data.mjs [--dry-run] [--end YYYY-MM-DD] [--concurrency 6] [--voice]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EDITORIAL_SUMMARIES } from "./editorial.mjs";
import specialPayouts from "./special-payouts.cjs";
const { detectSpecialPayouts, SPECIAL_MULTIPLE, SPECIAL_LOOKBACK, SPECIAL_MIN_PRIOR } = specialPayouts;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INDEX = path.join(ROOT, "index.html");
const SOURCES = path.join(ROOT, "data-sources.json");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const DRY = args.includes("--dry-run");
const CONCURRENCY = Math.max(1, Math.min(8, Number(opt("--concurrency")) || 6));
const LIST_URL = "https://stockanalysis.com/list/weekly-dividend-etfs/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, { json = false, tries = 4 } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, Accept: json ? "application/json,text/plain,*/*" : "text/html,application/json,*/*", "Accept-Language": "en-US,en;q=0.9" } });
      if (res.status === 404) { const e = new Error("HTTP 404"); e.status = 404; throw e; }
      if (!res.ok) { const e = new Error("HTTP " + res.status); e.status = res.status; throw e; }
      const text = await res.text();
      return { text, at: new Date() };
    } catch (e) {
      lastErr = e;
      if (e.status === 404) break;
      await sleep(800 * Math.pow(2, i) + Math.random() * 400);
    }
  }
  throw lastErr;
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

// ---------- SvelteKit __data.json decoder ----------
function decodeSvelteData(text) {
  const d = JSON.parse(text);
  return (d.nodes || []).map((n) => {
    if (!n || n.type !== "data" || !Array.isArray(n.data)) return null;
    const arr = n.data, memo = new Map();
    const h = (i) => {
      if (typeof i !== "number") return i;
      if (i === -1) return null;
      if (memo.has(i)) return memo.get(i);
      const v = arr[i];
      if (Array.isArray(v)) {
        if (v.length && typeof v[0] === "string" && ["Date", "BigInt", "RegExp", "Set", "Map"].includes(v[0])) return v;
        const r = []; memo.set(i, r);
        for (const x of v) r.push(h(x));
        return r;
      }
      if (v && typeof v === "object") { const r = {}; memo.set(i, r); for (const [k, x] of Object.entries(v)) r[k] = h(x); return r; }
      return v;
    };
    return h(0);
  });
}
function findKey(obj, key, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 6) return undefined;
  if (!Array.isArray(obj) && Object.prototype.hasOwnProperty.call(obj, key)) return obj[key];
  for (const v of Array.isArray(obj) ? obj : Object.values(obj)) { const r = findKey(v, key, depth + 1); if (r !== undefined) return r; }
  return undefined;
}

// ---------- Discovery ----------
function parseListRows(html) {
  const m = html.match(/stockData:\{columns:\[([^\]]*)\],rows:\[(.*?)\]\}/s);
  if (!m) return [];
  const cols = m[1].split(",").map((c) => c.replace(/"/g, "").trim());
  const si = cols.indexOf("s"), ni = cols.indexOf("n");
  const rows = [];
  const rowRe = /\[((?:"(?:[^"\\]|\\.)*"|[^\[\]])*)\]/g;
  let r;
  while ((r = rowRe.exec(m[2]))) {
    const vals = [];
    const vRe = /"((?:[^"\\]|\\.)*)"|([^,]+)/g; let v;
    while ((v = vRe.exec(r[1]))) vals.push(v[1] !== undefined ? JSON.parse('"' + v[1] + '"') : v[2].trim());
    if (vals[si]) rows.push({ ticker: String(vals[si]).toUpperCase(), name: String(vals[ni] || "") });
  }
  return rows;
}
async function discover() {
  const found = new Map(); const sources = [];
  const first = await get(LIST_URL + "?count=500");
  sources.push({ url: LIST_URL + "?count=500", fetchedAt: first.at.toISOString() });
  let rows = parseListRows(first.text);
  const total = Number((first.text.replace(/<script[\s\S]*?<\/script>/g, "").match(/(\d+)\s*ETFs/) || [])[1] || 0);
  if (!rows.length || (total && rows.length < total)) {
    // Fall back to paginated pages (100 per page).
    for (let p = 1; p <= 10; p++) {
      const url = LIST_URL + (p > 1 ? "?page=" + p : "");
      const pg = await get(url); sources.push({ url, fetchedAt: pg.at.toISOString() });
      const pr = parseListRows(pg.text);
      for (const x of pr) if (!rows.some((y) => y.ticker === x.ticker)) rows.push(x);
      if (pr.length < 100 || (total && rows.length >= total)) break;
    }
  }
  for (const r of rows) if (/^[A-Z][A-Z0-9.\-]{0,9}$/.test(r.ticker)) found.set(r.ticker, r);
  return { list: [...found.values()], total, sources };
}

// ---------- Dates ----------
const isoDay = (d) => d.toISOString().slice(0, 10);
function asIsoDate(v) {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (!/\d{4}/.test(s)) return null;
  const d = new Date(s + " UTC");
  return isNaN(d) ? null : isoDay(d);
}
function addDays(iso, n) { const [y, m, d] = iso.split("-").map(Number); return isoDay(new Date(Date.UTC(y, m - 1, d + n))); }
function nyDate(tsSec) { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(tsSec * 1000)); }
function nyParts(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(date).map((x) => [x.type, x.value]));
  return { weekday: p.weekday, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function longDate(iso, withYear = true) { const [y, m, d] = iso.split("-").map(Number); return MONTHS[m - 1] + " " + d + (withYear ? ", " + y : ""); }
function shortDate(iso) { const [y, m, d] = iso.split("-").map(Number); return MONTHS[m - 1].slice(0, 3) + " " + d; }

// ---------- Per-fund fetch ----------
function inferIssuer(name) {
  const s = String(name || "").trim();
  const known = [
    ["Roundhill", /^Roundhill\b/i],
    ["YieldMax", /^YieldMax\b/i],
    ["Defiance", /^Defiance\b/i],
    ["GraniteShares", /^GraniteShares\b/i],
    ["REX", /^REX\b/i],
    ["Kurv", /^Kurv\b/i],
    ["SoFi", /^SoFi\b/i],
    ["Tidal", /^Tidal\b/i],
    ["NEOS", /^NEOS\b/i],
    ["ProShares", /^ProShares\b/i],
    ["Direxion", /^Direxion\b/i],
    ["Amplify", /^Amplify\b/i],
    ["Global X", /^Global\s+X\b/i],
    ["JPMorgan", /^JPMorgan\b/i],
    ["BlackRock", /^(BlackRock|iShares)\b/i],
    ["VegaShares", /^VegaShares\b/i],
    ["T-Strive", /^T-Strive\b/i],
    ["Strive", /^Strive\b/i],
    ["VistaShares", /^VistaShares\b/i],
    ["NestYield", /^NestYield\b/i],
    ["Innovator", /^Innovator\b/i],
    ["First Trust", /^First\s+Trust\b/i],
    ["Invesco", /^Invesco\b/i],
    ["Fidelity", /^Fidelity\b/i],
    ["Vanguard", /^Vanguard\b/i],
    ["SPDR", /^SPDR\b/i],
  ];
  for (const [label, re] of known) if (re.test(s)) return label;
  const first = s.split(/\s+/)[0];
  return first && first.length > 1 ? first : "Independent";
}

async function fetchDividends(ticker) {
  const url = "https://stockanalysis.com/etf/" + ticker.toLowerCase() + "/dividend/__data.json";
  try {
    const res = await get(url, { json: true });
    const nodes = decodeSvelteData(res.text);
    const infoNode = nodes.find((n) => n && typeof n === "object" && n.info && typeof n.info === "object");
    const pageNode = nodes.find((n) => n && typeof n === "object" && Array.isArray(n.history));
    const info = infoNode ? infoNode.info : (findKey(nodes, "info") || {});
    const history = pageNode ? pageNode.history : null;
    const infoTable = (pageNode && pageNode.infoTable) || findKey(nodes, "infoTable") || {};
    if (Array.isArray(history)) {
      const divs = history.filter((h) => h && /^\d{4}-\d{2}-\d{2}$/.test(h.dt)).map((h) => ({ ex: h.dt, amt: Number(String(h.amt).replace(/[$,]/g, "")), pay: asIsoDate(h.pay) })).filter((h) => isFinite(h.amt));
      return { url, at: res.at.toISOString(), divs, frequency: infoTable.frequency || null, name: info.name || null, provider: info.provider || null, exchange: info.exchange || null, archived: !!info.archived };
    }
  } catch (e) { if (e.status === 404) throw e; }
  // Fallback: parse the HTML table. Columns: Ex-Dividend Date, Cash Amount, Record Date, Pay Date.
  const htmlUrl = "https://stockanalysis.com/etf/" + ticker.toLowerCase() + "/dividend/";
  const res = await get(htmlUrl);
  const divs = [];
  for (const tr of res.text.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || []) {
    const cells = [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => c[1].replace(/<[^>]+>/g, "").trim());
    if (cells.length < 2) continue;
    const d = new Date(cells[0] + " UTC");
    if (isNaN(d) || !/\d{4}/.test(cells[0])) continue;
    const amt = Number(cells[1].replace(/[$,]/g, ""));
    if (isFinite(amt)) divs.push({ ex: isoDay(d), amt, pay: cells.length > 3 ? asIsoDate(cells[3]) : null });
  }
  const freq = (res.text.match(/Payout Frequency<\/td>\s*<td[^>]*>([^<]+)</) || [])[1] || null;
  return { url: htmlUrl, at: res.at.toISOString(), divs, frequency: freq, name: null, provider: null, exchange: null, archived: false };
}
async function fetchPrices(ticker) {
  const url = "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(ticker) + "?range=6mo&interval=1d&events=split";
  const res = await get(url, { json: true });
  const r = JSON.parse(res.text)?.chart?.result?.[0];
  if (!r) throw new Error("Yahoo returned no chart data");
  const ts = r.timestamp || [], q = r.indicators?.quote?.[0] || {};
  const closes = new Map(), volumes = new Map();
  ts.forEach((t, i) => { const c = q.close?.[i]; if (c != null && isFinite(c)) closes.set(nyDate(t), c); const v = q.volume?.[i]; if (v != null && isFinite(v) && v >= 0) volumes.set(nyDate(t), v); });
  const splits = Object.values(r.events?.splits || {}).map((s) => ({ date: nyDate(s.date), ratio: s.numerator / s.denominator }));
  return { url, at: res.at.toISOString(), closes, volumes, meta: r.meta || {}, splits };
}


async function fetchSaPrices(ticker) {
  let lastErr;
  for (const kind of ["etf", "stocks"]) {
    const url = "https://stockanalysis.com/" + kind + "/" + ticker.toLowerCase() + "/history/__data.json";
    try {
      const res = await get(url, { json: true });
      const nodes = decodeSvelteData(res.text);
      const dataNode = nodes.find((n) => n && typeof n === "object" && n.data && Array.isArray(n.data.cols));
      const infoNode = nodes.find((n) => n && typeof n === "object" && n.info && typeof n.info === "object");
      const data = dataNode ? dataNode.data : findKey(nodes, "data");
      const info = infoNode ? infoNode.info : (findKey(nodes, "info") || {});
      const closes = new Map(), volumes = new Map();
      if (data && Array.isArray(data.cols) && Array.isArray(data.v)) {
        const ti = data.cols.indexOf("t"), ci = data.cols.indexOf("c"), vi = data.cols.indexOf("v");
        (data.v[ti] || []).forEach((d, i) => {
          const c = Number(data.v[ci][i]); if (/^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(c) && c > 0) closes.set(d, c);
          const vol = vi >= 0 && data.v[vi] ? Number(data.v[vi][i]) : NaN;
          if (/^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(vol) && vol >= 0) volumes.set(d, vol);
        });
      }
      const q = info.quote || {};
      if (closes.size || q.p > 0) return { url, at: res.at.toISOString(), closes, volumes, quote: q };
      lastErr = new Error("empty StockAnalysis history");
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("no StockAnalysis history");
}

const UNDERLYING_EXPLICIT = {
  AAPW: "AAPL", APLY: "AAPL", AIYY: "AI", AMDW: "AMD", AMDY: "AMD", AMYY: "AMD",
  AMZW: "AMZN", AMZY: "AMZN", AZYY: "AMZN", ARMW: "ARM", AVGW: "AVGO", BABO: "BABA", BABW: "BABA",
  BCCC: "IBIT", XBTY: "IBIT", YBIT: "IBIT", YBTC: "IBIT",
  BIOY: "XBI", BRKC: "BRK-B", BRKW: "BRK-B",
  COIW: "COIN", CONY: "COIN", COYY: "COIN", FIAT: "COIN", COSW: "COST",
  CRCO: "CRCL", CRY: "CRCL", CRSH: "TSLA", CVNY: "CVNA",
  DIPS: "NVDA", DRAY: "DKNG",
  EDGQ: "QQQ", QDTE: "QQQ", QDTY: "QQQ", QQQY: "QQQ", TQQY: "QQQ", YQQQ: "QQQ",
  EDGX: "SPY", SDTY: "SPY", WDTE: "SPY", XDTE: "SPY", YSPY: "SPY",
  EHCC: "ETHA", YETH: "ETHA",
  FBY: "META", METW: "META",
  GDXW: "GDX", GDXY: "GDX", NUGY: "GDX",
  GLDW: "GLD", GOLI: "GLD",
  GMEY: "GME", GOOW: "GOOGL", GOOY: "GOOGL", HIYY: "HIMS",
  HOOW: "HOOD", HOOY: "HOOD", HOYY: "HOOD", INYY: "INTC", IOYY: "IONQ",
  IWMY: "IWM", RDTE: "IWM", RDTY: "IWM",
  JPO: "JPM", MAAY: "MARA", MARO: "MARA", MAGY: "MAGS", MRNY: "MRNA",
  MSFO: "MSFT", MSFW: "MSFT",
  MSST: "MSTR", MST: "MSTR", MSTW: "MSTR", MSTY: "MSTR", WNTR: "MSTR",
  MUYY: "MU", NFLW: "NFLX", NFLY: "NFLX",
  NVDW: "NVDA", NVDY: "NVDA", NVII: "NVDA", NVIT: "NVDA", NVYY: "NVDA", NYYY: "NVDA",
  OARK: "ARKK", PLTW: "PLTR", PLTY: "PLTR", PLYY: "PLTR", PYPY: "PYPL",
  QBY: "QBTS", RBLY: "RBLX", RDYY: "RDDT", RGYY: "RGTI", RTYY: "RIOT",
  SEMY: "SOXX", SMCY: "SMCI", SMYY: "SMCI", SNOY: "SNOW",
  TDAX: "TDAQ", TEST: "TSLA", TSII: "TSLA", TSLW: "TSLA", TSLY: "TSLA", TSYY: "TSLA",
  TSMY: "TSM", TSYW: "TLT", TSYX: "TSPY", UBEW: "UBER", UNHW: "UNH", USOY: "USO",
  WMTI: "WMT", XOMO: "XOM", XYZY: "XYZ", YSPC: "SPCX",
};
const UNDERLYING_BASKET = new Set([
  "AIPI", "BLOX", "CEPI", "CHPY", "DCAP", "DRMP", "DRMY", "FEPI", "FIZY", "GIAX", "GLDN", "GMMF", "GPTY",
  "IQMM", "ISBG", "ISSB", "JMMF", "KEO", "KYLD", "LFGY", "MINY", "MMKT", "NUKX", "ODTE", "PMMF", "SLTY",
  "SLVX", "SPCI", "TOPW", "ULTY", "VAIC", "VAIE", "WEEK", "WEPN", "YMAG", "YMAX", "YRAM",
]);
const UNDERLYING_NAMES = {
  AAPL: "Apple", AI: "C3.ai", AMD: "Advanced Micro Devices", AMZN: "Amazon", ARKK: "ARK Innovation", ARM: "Arm Holdings", AVGO: "Broadcom", BABA: "Alibaba", "BRK-B": "Berkshire Hathaway", COIN: "Coinbase", COST: "Costco", CRCL: "Circle", CVNA: "Carvana", DKNG: "DraftKings", ETHA: "Ethereum Ether", GDX: "Gold Miners", GLD: "Gold", GME: "GameStop", GOOGL: "Google Alphabet", HIMS: "Hims & Hers", HOOD: "Robinhood", IBIT: "Bitcoin BTC", INTC: "Intel", IONQ: "IonQ", IWM: "Russell 2000", JPM: "JPMorgan Chase", MAGS: "Magnificent 7", MARA: "MARA Holdings Marathon Digital", META: "Meta Facebook", MRNA: "Moderna", MSFT: "Microsoft", MSTR: "MicroStrategy Strategy", MU: "Micron", NFLX: "Netflix", NVDA: "Nvidia", PLTR: "Palantir", PYPL: "PayPal", QBTS: "D-Wave Quantum", QQQ: "Nasdaq 100", RBLX: "Roblox", RDDT: "Reddit", RGTI: "Rigetti", RIOT: "Riot Platforms", SMCI: "Super Micro Computer Supermicro", SNOW: "Snowflake", SOXX: "Semiconductors", SPCX: "SpaceX Space", SPY: "S&P 500", TDAQ: "Nasdaq 100", TLT: "Treasury Bonds", TSLA: "Tesla", TSM: "Taiwan Semiconductor TSMC", TSPY: "S&P 500", UBER: "Uber", UNH: "UnitedHealth", USO: "Oil Crude", WMT: "Walmart", XBI: "Biotech", XOM: "Exxon Mobil", XYZ: "Block Square",
};
function inferUnderlying(ticker, name) {
  if (Object.prototype.hasOwnProperty.call(UNDERLYING_EXPLICIT, ticker)) return UNDERLYING_EXPLICIT[ticker];
  if (UNDERLYING_BASKET.has(ticker)) return null;
  const upper = String(name || "").toUpperCase();
  const hits = [...new Set(Object.values(UNDERLYING_EXPLICIT))].filter((u) => new RegExp("\\b" + u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace("-", "[- ]") + "\\b").test(upper));
  return hits.length === 1 ? hits[0] : null;
}
function closesFromSaText(text) {
  const nodes = decodeSvelteData(text);
  const dataNode = nodes.find((n) => n && typeof n === "object" && n.data && Array.isArray(n.data.cols));
  const data = dataNode ? dataNode.data : findKey(nodes, "data");
  const closes = new Map();
  if (data && Array.isArray(data.cols) && Array.isArray(data.v)) {
    const ti = data.cols.indexOf("t"), ci = data.cols.indexOf("c");
    (data.v[ti] || []).forEach((d, i) => { const c = Number(data.v[ci][i]); if (/^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(c) && c > 0) closes.set(d, c); });
  }
  return closes;
}
async function fetchSaHistory(ticker) {
  let lastErr;
  for (const kind of ["etf", "stocks"]) {
    const url = "https://stockanalysis.com/" + kind + "/" + ticker.toLowerCase() + "/history/__data.json";
    try {
      const res = await get(url, { json: true });
      const closes = closesFromSaText(res.text);
      if (closes.size) return { url, at: res.at.toISOString(), closes };
      lastErr = new Error("empty history");
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("no StockAnalysis history");
}
function alignCloses(closes, windowDates) {
  const out = windowDates.map((d) => { const c = closes.get(d); return c != null && isFinite(c) && c > 0 ? r4(c) : null; });
  if (!(out[0] > 0) || !(out[out.length - 1] > 0)) return null;
  for (let i = 1; i < out.length; i++) if (out[i] == null) out[i] = out[i - 1];
  return out.some((x) => !(x > 0)) ? null : out;
}
const r6 = (x) => Math.round(x * 1e6) / 1e6;
async function fetchYahooDividends(ticker) {
  const url = "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(ticker) + "?range=6mo&interval=1d&events=div";
  const res = await get(url, { json: true });
  const r = JSON.parse(res.text)?.chart?.result?.[0];
  const divs = [];
  for (const d of Object.values(r?.events?.dividends || {})) {
    if (!d || d.date == null) continue;
    const amt = Number(d.amount);
    const ex = nyDate(d.date);
    if (/^\d{4}-\d{2}-\d{2}$/.test(ex) && isFinite(amt) && amt > 0) divs.push({ ex, amt });
  }
  return divs;
}
async function fetchSaDividendPays(ticker) {
  const pays = new Map();
  for (const kind of ["stocks", "etf"]) {
    const url = "https://stockanalysis.com/" + kind + "/" + ticker.toLowerCase() + "/dividend/__data.json";
    try {
      const res = await get(url, { json: true });
      const nodes = decodeSvelteData(res.text);
      const pageNode = nodes.find((n) => n && typeof n === "object" && Array.isArray(n.history));
      const history = pageNode ? pageNode.history : null;
      if (!Array.isArray(history)) continue;
      for (const h of history) {
        if (!h || !/^\d{4}-\d{2}-\d{2}$/.test(h.dt) || pays.has(h.dt)) continue;
        pays.set(h.dt, asIsoDate(h.pay));
      }
      if (pays.size) return pays;
    } catch (e) { /* the other listing (stock or ETF) may hold this ticker */ }
  }
  return pays;
}
async function loadUnderlyingDividends(ticker, startNext, endDate) {
  const yahoo = await fetchYahooDividends(ticker);
  const seen = new Set();
  const inWin = [];
  for (const d of yahoo) {
    if (d.ex < startNext || d.ex > endDate || seen.has(d.ex)) continue;
    seen.add(d.ex);
    inWin.push(d);
  }
  inWin.sort((a, b) => (a.ex < b.ex ? -1 : 1));
  if (!inWin.length) return [];
  const pays = await fetchSaDividendPays(ticker);
  return inWin.map((d) => [d.ex, r6(d.amt), pays.get(d.ex) || d.ex]);
}
function cleanText(v) {
  const s = String(v == null ? "" : v).replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
  return s;
}
function tableValue(infoTable, label) {
  if (!Array.isArray(infoTable)) return "";
  const want = label.toLowerCase();
  for (const row of infoTable) {
    if (Array.isArray(row) && String(row[0] || "").toLowerCase() === want) return cleanText(row[1]);
    if (row && String(row.t || "").toLowerCase() === want) return cleanText(row.v);
  }
  return "";
}
function trimSummary(text) {
  const s = cleanText(text);
  if (!s) return "";
  const sentences = s.match(/[^.!?]+[.!?]+(?:\s|$)/g) || [s];
  let out = "";
  for (let i = 0; i < Math.min(3, sentences.length); i++) {
    const next = (out + sentences[i]).trim();
    if (next.length > 420 && out) break;
    out = next;
  }
  if (!out) out = s;
  if (out.length > 420) {
    const cut = out.slice(0, 420);
    const boundary = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    out = boundary > 80 ? cut.slice(0, boundary + 1).trim() : cut.trim();
  }
  return out.trim();
}
function profileFromNodes(nodes) {
  const infoNode = nodes.find((n) => n && n.info && typeof n.info === "object");
  const info = infoNode ? infoNode.info : {};
  const page = nodes.find((n) => n && typeof n.description === "string" && n.description.length > 40) || nodes.find((n) => n && (n.infoTable || n.etf_website));
  if (!page && !info.name) return null;
  const summary = trimSummary(page && page.description);
  const sector = tableValue(page && page.infoTable, "Sector");
  const industry = tableValue(page && page.infoTable, "Industry");
  const site = tableValue(page && page.infoTable, "Website") || cleanText(page && page.etf_website);
  const name = cleanText(info.nameFull || info.name || "");
  const out = {};
  if (name) out.name = name;
  if (sector) out.sector = sector;
  if (industry) out.industry = industry;
  if (summary) out.summary = summary;
  if (/^https:\/\//.test(site)) out.website = site;
  return Object.keys(out).length ? out : null;
}
async function fetchProfile(ticker) {
  const slugs = [...new Set([ticker.toLowerCase(), ticker.toLowerCase().replace(/-/g, ".")])];
  for (const kind of ["stocks", "etf"]) {
    for (const slug of slugs) {
      const url = "https://stockanalysis.com/" + kind + "/" + slug + "/__data.json";
      try {
        const res = await get(url, { json: true });
        const profile = profileFromNodes(decodeSvelteData(res.text));
        if (profile) return profile;
      } catch (e) { /* try the other path */ }
    }
  }
  for (const kind of ["stocks", "etf"]) {
    for (const slug of slugs) {
      try {
        const res = await get("https://stockanalysis.com/" + kind + "/" + slug + "/");
        const meta = res.text.match(/<meta[^>]+name="description"[^>]+content="([^"]+)"/i) || res.text.match(/<meta[^>]+content="([^"]+)"[^>]+name="description"/i);
        const summary = trimSummary(meta && meta[1]);
        if (summary) return { summary };
      } catch (e) { /* keep looking */ }
    }
  }
  return null;
}
async function loadUnderlyingSeries(ticker, windowDates) {
  let yahooErr;
  try {
    const px = await fetchPrices(ticker);
    const aligned = alignCloses(px.closes, windowDates);
    if (aligned) return aligned;
    yahooErr = new Error("incomplete Yahoo history");
  } catch (e) { yahooErr = e; }
  const sa = await fetchSaHistory(ticker);
  const aligned = alignCloses(sa.closes, windowDates);
  if (!aligned) throw new Error(ticker + " underlying prices incomplete (" + (yahooErr && yahooErr.message) + ")");
  return aligned;
}

// ---------- Fund size and liquidity (closure risk) ----------
// "Dead Man Walking" rule (single boolean stored as closureRisk, documented on the page):
//   isMature = fundAgeDays !== null && fundAgeDays >= 180
//   dire = aum !== null && (aum < 5,000,000 OR (aum < 10,000,000 AND avgDailyDollarVol !== null AND avgDailyDollarVol < 100,000))
//   closureRisk = isMature AND dire
// A fund younger than 180 days (about 6 months) is never flagged, because new ETFs are still gathering assets.
// If the inception date is unknown (fundAgeDays null), the fund is not flagged, so a new fund is never warned by mistake.
const DMW_AUM_DIRE = 5_000_000;
const DMW_AUM_THIN = 10_000_000;
const DMW_DOLLAR_VOL_THIN = 100_000;
const CLOSURE_MIN_AGE_DAYS = 180;
const DOLLAR_VOL_DAYS = 20;
const DOLLAR_VOL_MIN_DAYS = 10;
function closureRiskOf(aum, avgDailyDollarVol, fundAgeDays) {
  const isMature = fundAgeDays != null && fundAgeDays >= CLOSURE_MIN_AGE_DAYS;
  const dire = aum != null && (aum < DMW_AUM_DIRE || (aum < DMW_AUM_THIN && avgDailyDollarVol != null && avgDailyDollarVol < DMW_DOLLAR_VOL_THIN));
  return isMature && dire;
}
// Strict ISO calendar date "YYYY-MM-DD" -> same string; anything else -> null (never guessed).
function isoDateOrNull(v, notAfter) {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(s + "T00:00:00Z");
  if (!isFinite(t) || new Date(t).toISOString().slice(0, 10) !== s) return null;
  if (s < "2000-01-01" || (notAfter && s > notAfter)) return null;
  return s;
}
// "Jul 28, 2025" -> "2025-07-28"
function longTextToIso(v) {
  const m = String(v == null ? "" : v).trim().match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s+(\d{4})$/);
  if (!m) return null;
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const mi = months.indexOf(m[1].slice(0, 3).toLowerCase());
  if (mi < 0) return null;
  return m[3] + "-" + String(mi + 1).padStart(2, "0") + "-" + m[2].padStart(2, "0");
}
// "$1.02B", "$958.64K", "$17.88B" -> USD number; anything unparseable -> null (never guessed).
function parseMoneyText(v) {
  if (typeof v === "number") return isFinite(v) && v > 0 ? v : null;
  const m = String(v == null ? "" : v).trim().match(/^\$?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*([KMBT])?$/i);
  if (!m) return null;
  const mult = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[(m[2] || "").toUpperCase()] || 1;
  const n = Number(m[1].replace(/,/g, "")) * mult;
  return isFinite(n) && n > 0 ? Math.round(n) : null;
}
async function fetchAum(ticker) {
  const url = "https://stockanalysis.com/etf/" + ticker.toLowerCase() + "/__data.json";
  const res = await get(url, { json: true });
  const nodes = decodeSvelteData(res.text);
  let raw;
  for (const n of nodes) if (n && typeof n === "object" && !Array.isArray(n) && Object.prototype.hasOwnProperty.call(n, "aum")) { raw = n.aum; break; }
  if (raw === undefined) raw = findKey(nodes, "aum");
  // Inception date from the same overview payload: info.inception is ISO; the page's "inception" text is a fallback.
  let incIso = null, incText = null;
  for (const n of nodes) if (n && typeof n === "object" && !Array.isArray(n) && n.info && typeof n.info === "object" && typeof n.info.inception === "string") { incIso = n.info.inception; break; }
  for (const n of nodes) if (n && typeof n === "object" && !Array.isArray(n) && typeof n.inception === "string") { incText = n.inception; break; }
  const inception = isoDateOrNull(incIso) || isoDateOrNull(longTextToIso(incText));
  return { url, at: res.at.toISOString(), raw: raw == null ? null : String(raw), aum: parseMoneyText(raw), inception, inceptionRaw: incIso || incText || null };
}
// Fallback: Yahoo Finance chart metadata firstTradeDate (the first day the ETF traded), as a New York calendar date.
async function fetchYahooFirstTrade(ticker, endDate) {
  const url = "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(ticker) + "?range=5d&interval=1d";
  const res = await get(url, { json: true });
  const meta = JSON.parse(res.text)?.chart?.result?.[0]?.meta || {};
  const ft = meta.firstTradeDate;
  if (!(typeof ft === "number" && ft > 0)) return { url, inception: null };
  return { url, inception: isoDateOrNull(nyDate(ft), endDate) };
}
// Average daily dollar volume: mean of (daily close x daily share volume) over the last 20 trading days ending on endDate.
// Yahoo Finance daily bars first; StockAnalysis daily history fills days Yahoo is missing.
function avgDollarVolumeOf(f, volDays) {
  const yc = f.px ? f.px.closes : new Map(), yv = f.px && f.px.volumes ? f.px.volumes : new Map();
  const sc = f.sa ? f.sa.closes : new Map(), sv = f.sa && f.sa.volumes ? f.sa.volumes : new Map();
  const vals = []; let yahooDays = 0, saDays = 0;
  for (const d of volDays) {
    let c = yc.get(d), v = yv.get(d), fromSa = false;
    if (!(c > 0 && v >= 0)) { c = sc.get(d); v = sv.get(d); fromSa = true; }
    if (c > 0 && v != null && isFinite(v) && v >= 0) { vals.push(c * v); if (fromSa) saDays++; else yahooDays++; }
  }
  if (vals.length < DOLLAR_VOL_MIN_DAYS) return { value: null, days: vals.length, source: null };
  return { value: Math.round(mean(vals)), days: vals.length, source: saDays ? (yahooDays ? "Yahoo Finance daily prices and volume, gaps filled from StockAnalysis" : "StockAnalysis daily prices and volume") : "Yahoo Finance daily prices and volume" };
}

// ---------- Metrics ----------
const r2 = (x) => Math.round(x * 100) / 100;
const r4 = (x) => Math.round(x * 10000) / 10000;
const r5 = (x) => Math.round(x * 100000) / 100000;
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
function sampleCv(a) { if (a.length < 2) return null; const m = mean(a); if (!(m > 0)) return null; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)) / m; }
function median(a) { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; }
const dayDiff = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);

function dedupeDivs(divs) {
  const byDate = new Map();
  for (const d of [...divs].sort((a, b) => (a.ex < b.ex ? -1 : 1))) if (!byDate.has(d.ex)) byDate.set(d.ex, d);
  return [...byDate.values()];
}

async function main() {
  const startedAt = new Date();
  console.log("PayRank refresh started " + startedAt.toISOString());
  const disc = await discover();
  console.log("Discovered " + disc.list.length + " tickers on the StockAnalysis weekly dividend ETF list (page says " + disc.total + ").");
  if (disc.list.length < 20) throw new Error("Discovery returned too few tickers; refusing to overwrite data.");

  // Previous snapshot, used to tell a real delisting apart from a transient fetch failure.
  let prevDoc = null;
  try { prevDoc = JSON.parse(fs.readFileSync(SOURCES, "utf8")); } catch (e) { prevDoc = null; }
  const prevFunds = new Map(((prevDoc && prevDoc.funds) || []).map((f) => [f.ticker, f]));

  const fetchOne = async (item) => {
    const out = { ...item };
    delete out.divError; delete out.pxError; delete out.saError; delete out.sa; delete out.saTried;
    try { out.div = await fetchDividends(item.ticker); } catch (e) { out.divError = e.message; }
    try { out.px = await fetchPrices(item.ticker); } catch (e) { out.pxError = e.message; }
    // Fallback: some thinly traded funds have incomplete Yahoo Finance daily history; use StockAnalysis daily closes.
    const closes = out.px ? out.px.closes : new Map();
    if (!out.px || closes.size < 30) {
      try { out.sa = await fetchSaPrices(item.ticker); } catch (e) { out.saError = e.message; }
    }
    return out;
  };
  const fetched = await pool(disc.list, CONCURRENCY, fetchOne);
  // Retry pass: a previously ranked fund whose history failed to download gets a slower second chance before it can be dropped.
  for (let pass = 1; pass <= 2; pass++) {
    const retry = fetched.filter((f) => prevFunds.has(f.ticker) && ((f.divError && f.divError !== "HTTP 404") || ((f.pxError && !f.sa) || (f.saError && f.saError !== "HTTP 404"))));
    if (!retry.length) break;
    console.log("Retry pass " + pass + " for " + retry.length + " previously ranked fund(s) with fetch errors: " + retry.map((f) => f.ticker).join(", "));
    await sleep(2500 * pass);
    await pool(retry, 2, async (f) => { Object.assign(f, await fetchOne(f)); });
  }

  // Window end = latest trading day on or before the requested end date, from the price calendar.
  const today = nyDate(Date.now() / 1000);
  const requestedEnd = opt("--end") || today;
  const dateCounts = new Map();
  for (const f of fetched) if (f.px) for (const d of f.px.closes.keys()) if (d <= requestedEnd) dateCounts.set(d, (dateCounts.get(d) || 0) + 1);
  const need = Math.max(1, Math.floor(fetched.filter((f) => f.px).length * 0.5));
  const tradingDays = [...dateCounts.keys()].filter((d) => dateCounts.get(d) >= need).sort();
  const endDate = tradingDays[tradingDays.length - 1];
  if (!endDate) throw new Error("Could not determine the latest trading day.");
  const target = addDays(endDate, -84);
  const startDate = tradingDays.filter((d) => d <= target).pop();
  if (!startDate) throw new Error("Could not determine the window start date.");
  const startNext = addDays(startDate, 1);
  const windowDates = tradingDays.filter((d) => d >= startDate && d <= endDate);
  console.log("Window: " + startDate + " close to " + endDate + " (distributions with ex-dates " + startNext + " to " + endDate + ").");

  // Price timing: closing price if the end day is in the past or today's regular session has closed.
  const nowNy = nyParts(new Date());
  const endIsToday = endDate === today;
  const latestMeta = fetched.find((f) => f.px && f.px.meta.regularMarketTime);
  const marketState = latestMeta ? String(latestMeta.px.meta.marketState || "") : "";
  const closed = !endIsToday || nowNy.minutes >= 16 * 60 + 5 || ["CLOSED", "POST", "POSTPOST", "PREPRE"].includes(marketState);
  const priceKind = closed ? "closing" : "intraday";

  const included = [], excluded = {}, excludedFetchFail = {};
  for (const f of fetched) { // second-pass fallback may fetch
    const t = f.ticker;
    if (f.divError && f.pxError) { excluded[t] = "Could not fetch distribution history (" + f.divError + ") or prices (" + f.pxError + ")"; excludedFetchFail[t] = true; continue; }
    if (f.divError) { excluded[t] = "Could not fetch distribution history from StockAnalysis (" + f.divError + ")"; excludedFetchFail[t] = true; continue; }
    if (f.pxError && !f.sa) { excluded[t] = "Could not fetch prices from Yahoo Finance (" + f.pxError + ") or StockAnalysis (" + (f.saError || "not tried") + ")"; excludedFetchFail[t] = true; continue; }
    const pxMeta = f.px ? f.px.meta : {};
    // Yahoo labels a few newly launched ETFs as EQUITY; the StockAnalysis ETF list is authoritative for ETF status.
    if (pxMeta.instrumentType && !["ETF", "EQUITY"].includes(pxMeta.instrumentType)) { excluded[t] = "Not an ETF on Yahoo Finance (" + pxMeta.instrumentType + ")"; continue; }
    const divs = dedupeDivs(f.div.divs).filter((d) => d.ex <= endDate);
    const freq = f.div.frequency;
    if (freq && !/weekly/i.test(freq)) { excluded[t] = "StockAnalysis lists its payout frequency as " + freq + ", not weekly"; continue; }
    const win = divs.filter((d) => d.ex > startDate && d.ex <= endDate);
    const firstEx = divs.length ? divs[0].ex : null;
    if (win.length < 10) {
      const recent = divs.filter((d) => d.ex > addDays(endDate, -35)).length;
      if (!divs.length) excluded[t] = "No distribution history on StockAnalysis";
      else if (firstEx > startDate) excluded[t] = "Too new: only " + win.length + " distributions with ex-dates in the 12-week window (first ex-date " + firstEx + "); at least 10 required";
      else if (recent === 0) excluded[t] = "No distributions in the last 5 weeks (possibly stopped paying or delisted); " + win.length + " in the 12-week window";
      else excluded[t] = "Only " + win.length + " distributions with ex-dates in the 12-week window; at least 10 required for a weekly payer";
      continue;
    }
    if (win.length > 14) {
      excluded[t] = "Pays more than once per week (not a weekly-pay ETF)";
      continue;
    }
    const gaps = win.slice(1).map((d, i) => dayDiff(win[i].ex, d.ex));
    const medGap = median(gaps);
    if (!(medGap >= 4 && medGap <= 10)) { excluded[t] = "Distributions are not weekly (median gap " + medGap + " days between ex-dates in the window)"; continue; }
    if (divs.length < 8) { excluded[t] = "Fewer than 8 weekly distributions on record (" + divs.length + "), so the 4-week payout trend cannot be computed"; continue; }
    const yCloses = f.px ? f.px.closes : new Map();
    const saCloses = f.sa ? f.sa.closes : new Map();
    let priceSource = "Yahoo Finance";
    const FB = "StockAnalysis (Yahoo Finance daily history incomplete)";
    let startPrice = yCloses.get(startDate);
    if (!(startPrice > 0) && saCloses.get(startDate) > 0) { startPrice = saCloses.get(startDate); priceSource = FB; }
    let endPrice = yCloses.get(endDate);
    const metaDay = pxMeta.regularMarketTime ? nyDate(pxMeta.regularMarketTime) : null;
    if (endIsToday && metaDay === endDate && pxMeta.regularMarketPrice > 0) endPrice = pxMeta.regularMarketPrice;
    if (!(endPrice > 0) && saCloses.get(endDate) > 0) { endPrice = saCloses.get(endDate); priceSource = FB; }
    if (!(endPrice > 0) && f.sa && f.sa.quote && f.sa.quote.td === endDate && Number(f.sa.quote.p) > 0) { endPrice = Number(f.sa.quote.p); priceSource = FB; }
    if (!f.sa && !f.saTried && (!(startPrice > 0) || !(endPrice > 0))) {
      f.saTried = true;
      try { f.sa = await fetchSaPrices(t); } catch (e) { f.saError = e.message; }
      if (f.sa) {
        if (!(startPrice > 0) && f.sa.closes.get(startDate) > 0) { startPrice = f.sa.closes.get(startDate); priceSource = FB; }
        if (!(endPrice > 0) && f.sa.closes.get(endDate) > 0) { endPrice = f.sa.closes.get(endDate); priceSource = FB; }
        if (!(endPrice > 0) && f.sa.quote && f.sa.quote.td === endDate && Number(f.sa.quote.p) > 0) { endPrice = Number(f.sa.quote.p); priceSource = FB; }
        for (const [d, c] of f.sa.closes) saCloses.set(d, c);
      }
    }
    const firstTrade = pxMeta.firstTradeDate ? nyDate(pxMeta.firstTradeDate) : null;
    if (!(startPrice > 0)) { excluded[t] = (firstTrade && firstTrade > startDate ? "Too new: first traded " + firstTrade + ", after the window start " + startDate : "No closing price on the window start date " + startDate + " from Yahoo Finance or StockAnalysis"); continue; }
    if (!(endPrice > 0)) {
      const lastPx = [...new Set([...(f.px ? f.px.closes.keys() : []), ...(f.sa ? f.sa.closes.keys() : [])])].filter((d) => d <= endDate).sort().pop() || null;
      excluded[t] = "No price on the window end date " + endDate + " from Yahoo Finance or StockAnalysis" + (lastPx ? " (last price " + lastPx + "; stopped trading before the window end, possibly delisted, liquidated, or halted)" : " (possibly delisted or halted)");
      excludedFetchFail[t] = !!(f.pxError || f.saError);
      continue;
    }
    const split = (f.px ? f.px.splits : []).find((s) => s.date > startDate && s.date <= endDate);
    const closes = new Map([...saCloses, ...yCloses]);
    const lastTrade = [...closes.keys()].sort().pop();
    if (lastTrade < addDays(endDate, -5)) { excluded[t] = "No recent Yahoo Finance trading data (last price date " + lastTrade + ")"; continue; }

    const windowDistSum = win.reduce((s, d) => s + d.amt, 0);
    const last12 = divs.slice(-12);
    // Keep every window payout (a 12-week span can contain 13 or 14 weekly ex-dates) plus the last 12
    // distributions used for payout stability. Capping hist at 12 dropped the earliest window payout
    // and made the performance chart total return diverge from the published tr.
    const histByEx = new Map();
    for (const d of last12) histByEx.set(d.ex, d);
    for (const d of win) histByEx.set(d.ex, d);
    const histDivs = [...histByEx.values()].sort((a, b) => (a.ex < b.ex ? -1 : a.ex > b.ex ? 1 : 0));
    const amounts = last12.map((d) => d.amt);
    // One-off special payouts (see scripts/special-payouts.cjs) are left out of Payout Stability only.
    // They stay in total return (windowDistSum) and in the yearly yield estimate at their actual amount.
    const specials = detectSpecialPayouts(divs);
    const cv = sampleCv(last12.filter((d) => !specials.has(d.ex)).map((d) => d.amt));
    const last4 = amounts.slice(-4), prev4 = amounts.slice(-8, -4);
    const last4Avg = mean(last4), prev4Avg = mean(prev4);
    const chg = prev4Avg > 0 ? (last4Avg - prev4Avg) / prev4Avg * 100 : 0;
    const trend = chg > 5 ? "up" : chg < -5 ? "down" : "flat";
    const name = (f.div.name || f.name || t).replace(/\s*\(.*\)\s*$/, "");
    const prices = windowDates.map((d, idx) => {
      if (idx === 0) return r4(startPrice);
      if (idx === windowDates.length - 1) return r4(endPrice);
      const c = closes.get(d);
      return c != null && isFinite(c) && c > 0 ? r4(c) : null;
    });
    for (let i = 1; i < prices.length; i++) if (prices[i] == null) prices[i] = prices[i - 1];
    included.push({
      ticker: t, name, issuer: (f.div.provider && String(f.div.provider).trim()) || inferIssuer(name), exchange: f.div.exchange || pxMeta.fullExchangeName || "",
      price: r4(endPrice), startPrice: r4(startPrice),
      windowDistCount: win.length, windowDistSum: r5(windowDistSum),
      totalReturnPct: r2(((endPrice + windowDistSum) / startPrice - 1) * 100),
      priceChangePct: r2((endPrice / startPrice - 1) * 100),
      payoutCvPct: r2(cv * 100), payoutStabilityPct: r2(Math.max(0, 100 - cv * 100)),
      annualizedYieldPct: r2(last4Avg * 52 / endPrice * 100),
      last4Avg: r5(last4Avg), prev4Avg: r5(prev4Avg), trend, trendChangePct: r2(chg),
      u: inferUnderlying(t, name),
      hist: histDivs.map((d) => [d.ex, d.amt, d.pay || null]),
      specialPayouts: histDivs.filter((d) => specials.has(d.ex)).map((d) => { const s = specials.get(d.ex); return { d: d.ex, pay: d.pay || null, a: d.amt, trailingMedian: r5(s.median), multiple: r2(s.multiple) }; }),
      payouts: histDivs.map((d) => ({ d: d.ex, pay: d.pay || null, a: d.amt })),
      winDates: win.map((d) => d.ex), prices,
      splitInWindow: split ? split.ratio : null, priceSource,
      sources: {
        distributions: { url: f.div.url, page: "https://stockanalysis.com/etf/" + t.toLowerCase() + "/dividend/", provider: "StockAnalysis (S&P Global Market Intelligence)", frequency: freq, fetchedAt: f.div.at },
        prices: { source: priceSource, url: f.px ? f.px.url : null, fallbackUrl: priceSource === "Yahoo Finance" ? null : (f.sa ? f.sa.url : null), page: "https://finance.yahoo.com/quote/" + encodeURIComponent(t) + "/history/", fetchedAt: f.px.at, regularMarketTimeUtc: f.px.meta.regularMarketTime ? new Date(f.px.meta.regularMarketTime * 1000).toISOString() : null },
      },
    });
  }
  included.sort((a, b) => a.ticker.localeCompare(b.ticker));
  const splitFunds = included.filter((f) => f.splitInWindow);
  console.log("Included " + included.length + " weekly-pay ETFs; excluded " + Object.keys(excluded).length + ".");
  for (const [t, why] of Object.entries(excluded)) console.log("  excluded " + t + ": " + why);
  if (splitFunds.length) console.log("  splits inside window: " + splitFunds.map((f) => f.ticker + " " + f.splitInWindow).join(", "));
  if (included.length < 14) throw new Error("Only " + included.length + " funds qualified; refusing to overwrite data.");
  // Guard: a previously ranked fund may only disappear for a data reason (delisted, stopped trading, no longer weekly).
  // If it disappeared because its history failed to download, keep the previous files and fail loudly instead of publishing a shrunken roster.
  const includedSet = new Set(included.map((f) => f.ticker));
  const lostToFetch = [...prevFunds.keys()].filter((t) => !includedSet.has(t) && excludedFetchFail[t]);
  if (lostToFetch.length) throw new Error("Previously ranked fund(s) dropped because of fetch errors: " + lostToFetch.map((t) => t + " (" + excluded[t] + ")").join("; ") + ". Refusing to overwrite data.");
  const dropped = [...prevFunds.keys()].filter((t) => !includedSet.has(t));
  if (dropped.length) console.log("Previously ranked funds no longer included: " + dropped.map((t) => t + " (" + (excluded[t] || "no longer on the StockAnalysis weekly dividend ETF list") + ")").join("; "));
  if (prevFunds.size && included.length < prevFunds.size * 0.8) throw new Error("Included fund count fell from " + prevFunds.size + " to " + included.length + " (more than 20%); refusing to overwrite data.");

  const uniqU = [...new Set(included.map((f) => f.u).filter(Boolean))].sort();
  console.log("Fetching " + uniqU.length + " underlying price series.");
  const underlyingPrices = {};
  const underlyingDividends = {};
  const loadUnderlying = async (ticker) => {
    underlyingPrices[ticker] = await loadUnderlyingSeries(ticker, windowDates);
    const divs = await loadUnderlyingDividends(ticker, startNext, endDate);
    if (divs.length) underlyingDividends[ticker] = divs;
  };
  const uFailed = [];
  await pool(uniqU, CONCURRENCY, async (ticker) => {
    try { await loadUnderlying(ticker); } catch (e) { uFailed.push(ticker); }
  });
  for (let pass = 1; uFailed.length && pass <= 2; pass++) {
    console.log("Retry pass " + pass + " for " + uFailed.length + " underlying series: " + uFailed.join(", "));
    await sleep(2500 * pass);
    const again = uFailed.splice(0);
    for (const ticker of again) { try { await loadUnderlying(ticker); } catch (e) { uFailed.push(ticker); } }
  }
  if (uFailed.length) throw new Error("Underlying price series failed after retries: " + uFailed.join(", ") + ". Refusing to overwrite data.");
  console.log("Underlying series loaded: " + Object.keys(underlyingPrices).length + ". Tickers with dividends in the window: " + Object.keys(underlyingDividends).length + ".");

  const profileTickers = [...new Set([...uniqU, ...included.filter((f) => !f.u).map((f) => f.ticker)])].sort();
  console.log("Fetching profiles for " + profileTickers.length + " tickers.");
  const underlyingProfiles = {};
  await pool(profileTickers, CONCURRENCY, async (ticker) => {
    try {
      const profile = await fetchProfile(ticker);
      if (profile) underlyingProfiles[ticker] = profile;
    } catch (e) { console.log("  profile miss " + ticker + ": " + (e && e.message)); }
  });
  for (const [ticker, summary] of Object.entries(EDITORIAL_SUMMARIES)) {
    if (!underlyingProfiles[ticker]) underlyingProfiles[ticker] = { summary };
    else underlyingProfiles[ticker].summary = summary;
  }
  // Fund size (AUM) and liquidity (average daily dollar volume), then the Dead Man Walking flag (stored as closureRisk).
  const fetchedByTicker = new Map(fetched.map((f) => [f.ticker, f]));
  console.log("Fetching assets under management for " + included.length + " funds.");
  const aumByTicker = new Map();
  const loadAum = async (t) => { const a = await fetchAum(t); const old = aumByTicker.get(t); if (!old || a.aum != null || a.inception != null) aumByTicker.set(t, { ...(old || {}), ...a, aum: a.aum != null ? a.aum : old ? old.aum : null, raw: a.aum != null ? a.raw : old ? old.raw : a.raw, inception: a.inception || (old && old.inception) || null }); };
  await pool(included.map((f) => f.ticker), CONCURRENCY, async (t) => { try { await loadAum(t); } catch (e) { /* retried below */ } });
  for (let pass = 1; pass <= 2; pass++) {
    const missing = included.map((f) => f.ticker).filter((t) => !(aumByTicker.get(t) && aumByTicker.get(t).aum != null && aumByTicker.get(t).inception));
    if (!missing.length) break;
    console.log("AUM retry pass " + pass + " for " + missing.length + " fund(s): " + missing.join(", "));
    await sleep(2500 * pass);
    await pool(missing, 2, async (t) => { try { await loadAum(t); } catch (e) { /* stays missing */ } });
  }
  const volDaysAll = tradingDays.filter((d) => d <= endDate);
  // If today's session is still open, today's partial volume is left out of the average.
  const volDays = (priceKind === "intraday" ? volDaysAll.filter((d) => d !== endDate) : volDaysAll).slice(-DOLLAR_VOL_DAYS);
  for (const f of included) {
    const src = fetchedByTicker.get(f.ticker) || {};
    let dv = avgDollarVolumeOf(src, volDays);
    if (dv.value == null && !src.sa) {
      try { src.sa = await fetchSaPrices(f.ticker); dv = avgDollarVolumeOf(src, volDays); } catch (e) { /* volume stays null */ }
    }
    const a = aumByTicker.get(f.ticker);
    const prev = prevFunds.get(f.ticker);
    let aum = a && a.aum != null ? a.aum : null, aumCarried = false;
    if (aum == null && prev && typeof prev.aum === "number" && prev.aum > 0) { aum = prev.aum; aumCarried = true; }
    let adv = dv.value, advCarried = false;
    if (adv == null && prev && typeof prev.avgDailyDollarVol === "number" && prev.avgDailyDollarVol > 0) { adv = prev.avgDailyDollarVol; advCarried = true; }
    // Inception date: StockAnalysis overview, then Yahoo Finance first trade date, then the previous weekly snapshot.
    let inceptionDate = a && a.inception ? isoDateOrNull(a.inception, endDate) : null;
    let inceptionSource = inceptionDate ? "StockAnalysis ETF overview (Inception)" : null;
    let inceptionUrl = inceptionDate && a ? a.url : null;
    if (!inceptionDate) {
      try { const y = await fetchYahooFirstTrade(f.ticker, endDate); if (y.inception) { inceptionDate = y.inception; inceptionSource = "Yahoo Finance first trade date"; inceptionUrl = y.url; } } catch (e) { /* fall through */ }
    }
    if (!inceptionDate && prev && isoDateOrNull(prev.inceptionDate, endDate)) { inceptionDate = prev.inceptionDate; inceptionSource = "Previous weekly snapshot"; inceptionUrl = prev.liquidity ? prev.liquidity.inceptionUrl || null : null; }
    const fundAgeDays = inceptionDate ? dayDiff(inceptionDate, endDate) : null;
    f.aum = aum;
    f.avgDailyDollarVol = adv;
    f.inceptionDate = inceptionDate;
    f.fundAgeDays = fundAgeDays != null && fundAgeDays >= 0 ? fundAgeDays : null;
    f.closureRisk = closureRiskOf(aum, adv, f.fundAgeDays);
    f.liquidity = {
      inceptionSource,
      inceptionUrl,
      aumSource: aumCarried ? "Previous weekly snapshot (StockAnalysis overview unavailable this week)" : aum != null ? "StockAnalysis ETF overview (Assets)" : null,
      aumText: a && a.aum != null ? a.raw : aumCarried && prev.liquidity ? prev.liquidity.aumText || null : null,
      aumUrl: aum != null && !aumCarried ? (a ? a.url : null) : null,
      dollarVolumeDays: advCarried ? (prev.liquidity ? prev.liquidity.dollarVolumeDays || null : null) : dv.days,
      dollarVolumeWindow: volDays.length ? { start: volDays[0], end: volDays[volDays.length - 1] } : null,
      dollarVolumeSource: advCarried ? "Previous weekly snapshot" : dv.source,
    };
  }
  const aumCount = included.filter((f) => f.aum != null).length, advCount = included.filter((f) => f.avgDailyDollarVol != null).length;
  const riskCount = included.filter((f) => f.closureRisk).length;
  const incCount = included.filter((f) => f.inceptionDate != null).length;
  const direOf = (f) => f.aum != null && (f.aum < DMW_AUM_DIRE || (f.aum < DMW_AUM_THIN && f.avgDailyDollarVol != null && f.avgDailyDollarVol < DMW_DOLLAR_VOL_THIN));
  const youngDire = included.filter((f) => f.fundAgeDays != null && f.fundAgeDays < CLOSURE_MIN_AGE_DAYS && direOf(f)).map((f) => f.ticker);
  console.log("AUM: " + aumCount + " of " + included.length + "; average daily dollar volume: " + advCount + " of " + included.length + " (last " + volDays.length + " trading days " + (volDays[0] || "") + " to " + (volDays[volDays.length - 1] || "") + "); inception dates: " + incCount + " of " + included.length + "; Dead Man Walking flagged: " + riskCount + " (dire size but younger than " + CLOSURE_MIN_AGE_DAYS + " days, not flagged: " + (youngDire.join(", ") || "none") + ").");
  if (incCount < included.length * 0.9) throw new Error("Inception date coverage " + incCount + " of " + included.length + " is below 90%; refusing to overwrite data.");
  if (aumCount < included.length * 0.9) throw new Error("AUM coverage " + aumCount + " of " + included.length + " is below 90%; refusing to overwrite data.");

  const profileHits = uniqU.filter((t) => underlyingProfiles[t] && (underlyingProfiles[t].summary || underlyingProfiles[t].name)).length;
  console.log("Profiles: " + Object.keys(underlyingProfiles).length + " (" + profileHits + " of " + uniqU.length + " underlyings).");

  const finishedAt = new Date();
  const sameYear = startDate.slice(0, 4) === endDate.slice(0, 4);
  const windowStartLabel = longDate(startDate, !sameYear);
  const windowEndLabel = longDate(endDate, true);
  const windowLabel = windowStartLabel + " – " + windowEndLabel;
  const sourcesDoc = {
    product: "PayRank",
    as_of: endDate,
    as_of_note: priceKind === "closing" ? "Prices are closing prices on " + longDate(endDate) + "." : "Prices are intraday prices on " + longDate(endDate) + " (U.S. market still open at fetch time).",
    price_kind: priceKind,
    generated_at: finishedAt.toISOString(),
    refresh_schedule: "Every Friday after U.S. market close (GitHub Action, 21:45 UTC Fridays)",
    window: { label: "trailing 12 weeks", start_close: startDate, end: endDate, display: windowLabel },
    discovery: { source: "StockAnalysis list of weekly dividend ETFs (ETF screener filter payoutFrequency = Weekly)", pages: disc.sources, listed_count: disc.list.length, page_total: disc.total },
    definitions: {
      eligibility: "Listed by StockAnalysis as a weekly dividend ETF, payout frequency Weekly, and between 10 and 14 distributions with ex-dates strictly after the window start through the window end, with a median gap of 4 to 10 days between those ex-dates.",
      total_return_pct: "(price on " + endDate + " + distributions with ex-dates " + startNext + " to " + endDate + ") / close on " + startDate + " - 1",
      price_change_pct: "price on " + endDate + " / close on " + startDate + " - 1 (market price used in place of NAV)",
      payout_cv_pct_last_12: "sample standard deviation / mean of the last 12 weekly distributions, leaving out special payouts; Payout Stability = max(0, 100 - CV%)",
      special_payout: "a distribution more than " + SPECIAL_MULTIPLE + "x the median of the " + SPECIAL_LOOKBACK + " regular distributions before it (at least " + SPECIAL_MIN_PRIOR + " earlier regular distributions required, otherwise not judged); left out of Payout Stability only, still counted at its actual amount in total return and the yearly yield estimate",
      annualized_yield_est_pct: "average of last 4 weekly distributions x 52 / price on " + endDate,
      trend: "average of latest 4 weekly distributions vs average of the 4 before: up if > +5%, down if < -5%, else flat",
      aum: "Assets under management in U.S. dollars, from the Assets figure on the StockAnalysis ETF overview page at refresh time; null if unavailable",
      avg_daily_dollar_vol: "average of (daily closing price x daily share volume) over the last 20 trading days ending on the window end date, from Yahoo Finance daily bars (StockAnalysis daily history fills gaps); null if fewer than 10 days are available",
      inception_date: "ETF inception date as YYYY-MM-DD, from the Inception figure on the StockAnalysis ETF overview page; falls back to the Yahoo Finance first trade date, then the previous weekly snapshot; null if unavailable",
      fund_age_days: "calendar days from the inception date to the as-of date (" + endDate + "); null if the inception date is unavailable",
      closure_risk: "Dead Man Walking flag: true only when the fund is at least 180 days old (about 6 months since inception) and assets under management are below $5,000,000, or assets under management are below $10,000,000 and average daily dollar volume is below $100,000; funds younger than 180 days are never flagged, and a fund with an unknown inception date or missing assets under management is not flagged",
    },
    counts: { discovered: disc.list.length, included: included.length, excluded: Object.keys(excluded).length },
    dates: windowDates,
    excluded: Object.fromEntries(Object.entries(excluded).sort()),
    underlyingPrices,
    underlyingDividends,
    underlyingProfiles,
    funds: included,
  };

  // ---------- Embed into index.html ----------
  let html = fs.readFileSync(INDEX, "utf8");
  const S = "/* PAYRANK_DATA_START */", E = "/* PAYRANK_DATA_END */";
  if (!html.includes(S) || !html.includes(E)) throw new Error("index.html is missing the PAYRANK_DATA markers.");
  const meta = {
    windowStart: startDate, windowEnd: endDate, asOfDate: endDate, fundCount: included.length,
    windowStartNext: startNext, priceKind,
    windowStartLabel, windowEndLabel, windowLabel, asOfLabel: windowEndLabel,
    windowStartLong: longDate(startDate), windowEndLong: longDate(endDate),
    windowStartShort: shortDate(startDate), windowEndShort: shortDate(endDate),
    windowStartNextLong: longDate(startNext, false),
    dataVersion: endDate + "-v24-" + included.length,
  };
  const rows = included.map((f) => "  " + JSON.stringify({ id: "v-" + f.ticker, ticker: f.ticker, u: f.u || null, name: f.name, issuer: f.issuer, price: f.price, tr: f.totalReturnPct, nav: f.priceChangePct, cv: f.payoutCvPct, yld: f.annualizedYieldPct, trend: f.trend, trendChangePct: f.trendChangePct, source: "verified", start: f.startPrice, hist: f.hist, winDates: f.winDates, prices: f.prices, aum: f.aum, avgDailyDollarVol: f.avgDailyDollarVol, inceptionDate: f.inceptionDate, fundAgeDays: f.fundAgeDays, closureRisk: f.closureRisk, sp: f.specialPayouts.length ? f.specialPayouts.map((s) => [s.d, s.a, s.pay, s.multiple]) : undefined }));
  const block = S + "\nfunction payrankMeta() { return " + JSON.stringify(meta) + "; }\nfunction payrankDates() { return " + JSON.stringify(windowDates) + "; }\nfunction payrankUnderlying() { return " + JSON.stringify(underlyingPrices) + "; }\nfunction payrankUnderlyingDivs() { return " + JSON.stringify(underlyingDividends) + "; }\nfunction payrankProfiles() { return " + JSON.stringify(underlyingProfiles) + "; }\nfunction verifiedFunds() { return [\n" + rows.join(",\n") + "\n].map(function (f) { return Object.assign({}, f); }); }\n" + E;
  html = html.slice(0, html.indexOf(S)) + block + html.slice(html.indexOf(E) + E.length);
  html = html.replace(/(id="windowPill">)[^<]*(<)/, (m0, a, b) => a + windowLabel + b);
  html = html.replace(/Showing \d+ weekly-pay ETFs/, "Showing " + included.length + " weekly-pay ETFs");
  html = html.replace(/rank all \d+ weekly-pay funds/, "rank all " + included.length + " weekly-pay funds");

  if (DRY) { console.log("Dry run: no files written."); }
  else {
    fs.writeFileSync(SOURCES, JSON.stringify(sourcesDoc, null, 1) + "\n");
    fs.writeFileSync(INDEX, html);
    console.log("Wrote data-sources.json and updated index.html.");
  }
  console.log("Done in " + ((Date.now() - startedAt) / 1000).toFixed(1) + "s.");
}
function replaceReturnedJson(html, fnName, value) {
  const start = html.indexOf("function " + fnName + "()");
  if (start < 0) throw new Error("missing " + fnName);
  const ret = html.indexOf("return ", start);
  const brace = html.indexOf("{", ret);
  let depth = 0;
  let i = brace;
  for (; i < html.length; i++) {
    const c = html[i];
    if (c === '"') {
      i++;
      while (i < html.length) {
        if (html[i] === "\\") { i += 2; continue; }
        if (html[i] === '"') break;
        i++;
      }
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) { i++; break; }
    }
  }
  const semi = html.indexOf(";", i);
  return html.slice(0, ret) + "return " + JSON.stringify(value) + html.slice(semi);
}
function applyVoice() {
  const doc = JSON.parse(fs.readFileSync(SOURCES, "utf8"));
  const endDate = doc.as_of || "2026-12-17";
  const profiles = doc.underlyingProfiles || {};
  for (const [ticker, summary] of Object.entries(EDITORIAL_SUMMARIES)) {
    if (!profiles[ticker]) profiles[ticker] = { summary };
    else profiles[ticker].summary = summary;
  }
  delete doc.underlyingNews;
  doc.underlyingProfiles = profiles;
  const version = endDate + "-v22-" + ((doc.counts && doc.counts.included) || 151);
  let html = fs.readFileSync(INDEX, "utf8");
  html = html.replace(/"dataVersion":"[^"]+"/, '"dataVersion":"' + version + '"');
  html = replaceReturnedJson(html, "payrankProfiles", profiles);
  if (DRY) console.log("Dry voice pass. Version " + version);
  else {
    fs.writeFileSync(SOURCES, JSON.stringify(doc, null, 1) + "\n");
    fs.writeFileSync(INDEX, html);
    console.log("Voice pass wrote profiles. Version " + version + ".");
  }
}
if (args.includes("--voice")) {
  try { applyVoice(); } catch (e) { console.error(e && e.stack || e); process.exit(1); }
} else {
  main().catch((e) => { console.error("Refresh failed: " + (e && e.stack || e)); process.exit(1); });
}
