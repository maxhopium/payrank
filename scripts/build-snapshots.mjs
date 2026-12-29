#!/usr/bin/env node
// PayRank weekly snapshot builder (Node 20+, zero dependencies).
// Reads data-sources.json, scores the board with the same PayRank rules as index.html,
// and writes frozen dated pages plus the archive and sitemap.
//
// Usage:
//   node scripts/build-snapshots.mjs
//   node scripts/build-snapshots.mjs --data path/to/data-sources.json
//   node scripts/build-snapshots.mjs --force
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://maxhopium.github.io/payrank/";
const SNAP_DIR = path.join(ROOT, "snapshots");
const DEEP_DIR = path.join(ROOT, "deep-dives");
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const FORCE = args.includes("--force");
const DATA_PATH = path.resolve(ROOT, opt("--data") || "data-sources.json");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DEFAULT_W = { tr: 40, nav: 30, cv: 20, yld: 10 };
const YIELD_CAP = 100;
const METRICS = [
  { k: "tr", hi: true },
  { k: "nav", hi: true },
  { k: "cv", hi: true },
  { k: "yld", hi: true },
];
const DMW_AUM_DIRE = 5_000_000, DMW_AUM_THIN = 10_000_000, DMW_DOLLAR_VOL_THIN = 100_000, DMW_MIN_AGE_DAYS = 180;
const HP_MIN_YIELD = 70, HP_MAX_NAV = -25;
const RONIN_TICKERS = ["WNTR", "FIAT", "DIPS", "SLTY", "YQQQ", "CRSH"];
const RONIN_NAME_RE = /short|inverse|bear|crush/i;
const HL_MIN_YIELD = 45, HL_MIN_TR = 5, HL_MIN_NAV = -10;
const PRODIGY_MAX_AGE_DAYS = 180;
const KAIJU_MIN_AUM = 500_000_000, KAIJU_MIN_DOLLAR_VOL = 5_000_000;
const CHRONO_MIN_TREND = 20, CHRONO_MIN_TR = -5;
const CIPHER_MIN_AUM = 10_000_000, CIPHER_MAX_AUM = 50_000_000, CIPHER_MIN_TR = 5;
const BASALT_MIN_NAV = -2, BASALT_MIN_STABILITY = 75;
const CHARACTER_TAGS = { dmw: "Dead Man Walking", honeypot: "Honeypot", ronin: "Ronin", highlander: "Highlander", prodigy: "Prodigy", kaiju: "Kaiju", chrono: "Chrono", cipher: "Cipher", basalt: "Basalt" };
const CHARACTER_TAG_CLASS = { dmw: "tagDmw", honeypot: "tagHoneypot", ronin: "tagRonin", highlander: "tagHighlander", prodigy: "tagProdigy", kaiju: "tagKaiju", chrono: "tagChrono", cipher: "tagCipher", basalt: "tagBasalt" };
const SL_SIZE_FULL = 25e6, SL_SIZE_FLOOR = 5e5, SL_VOL_FULL = 25e4, SL_VOL_FLOOR = 1e4;
const SL_SIZE_WEIGHT = 0.65, SL_VOL_WEIGHT = 0.35;
const SL_MAX_YOUNG = 12, SL_MAX_MATURE = 25, SL_RAMP_START_DAYS = 90, SL_RAMP_END_DAYS = 180;
const TIER_ORDER = { S: 0, A: 1, B: 2, C: 3, D: 4, "-": 5 };

const FAVICON = "data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20viewBox=%220%200%2032%2032%22%3E%3Crect%20width=%2232%22%20height=%2232%22%20rx=%226%22%20fill=%22%230e1420%22/%3E%3Crect%20x=%225%22%20y=%2219%22%20width=%226%22%20height=%228%22%20fill=%22%232dd4bf%22/%3E%3Crect%20x=%2213%22%20y=%2212%22%20width=%226%22%20height=%2215%22%20fill=%22%235fb3ff%22/%3E%3Crect%20x=%2221%22%20y=%225%22%20width=%226%22%20height=%2222%22%20fill=%22%23ffc53d%22/%3E%3C/svg%3E";
const MARK = '<svg class="mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><rect width="32" height="32" rx="6" fill="#1b2538" stroke="#28344a"/><rect x="5" y="19" width="6" height="8" fill="#2dd4bf"/><rect x="13" y="12" width="6" height="15" fill="#5fb3ff"/><rect x="21" y="5" width="6" height="22" fill="#ffc53d"/></svg>';
const THEME_INIT = `<script>(function(){try{var t=localStorage.getItem("payrank_theme");if(t!=="light"&&t!=="dark")t="dark";document.documentElement.setAttribute("data-theme",t);var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",t==="light"?"#f7f8fa":"#0b0e14");}catch(e){}})();<\/script>`;
const THEME_JS = `<script>
(function(){
  var SUN='<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4"/></svg>';
  var MOON='<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M13.2 10.2A5.5 5.5 0 0 1 5.8 2.8a5.5 5.5 0 1 0 7.4 7.4Z"/></svg>';
  var btn=document.getElementById("themeToggle");
  function sync(t){
    document.documentElement.setAttribute("data-theme",t);
    var m=document.querySelector('meta[name="theme-color"]');
    if(m)m.setAttribute("content",t==="light"?"#f7f8fa":"#0b0e14");
    if(btn){
      var next=t==="light"?"dark":"light";
      btn.setAttribute("aria-label","Switch to "+next+" mode");
      btn.setAttribute("title","Switch to "+next+" mode");
      btn.innerHTML=(t==="light"?MOON:SUN)+"<span>"+(t==="light"?"Dark":"Light")+"</span>";
    }
  }
  sync(document.documentElement.getAttribute("data-theme")==="light"?"light":"dark");
  if(btn){
    btn.addEventListener("click",function(){
      var cur=document.documentElement.getAttribute("data-theme")==="light"?"light":"dark";
      var next=cur==="light"?"dark":"light";
      try{localStorage.setItem("payrank_theme",next);}catch(e){}
      sync(next);
    });
  }
})();
<\/script>`;

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function isNum(x) { return x != null && isFinite(x); }
function num(x) { const n = parseFloat(x); return isFinite(n) ? n : 0; }
function longDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return MONTHS[m - 1] + " " + d + ", " + y;
}
function editionFriday(asOf) {
  const [y, m, d] = String(asOf).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay();
  if (day === 6) dt.setUTCDate(dt.getUTCDate() - 1);
  else if (day === 0) dt.setUTCDate(dt.getUTCDate() - 2);
  else if (day !== 5) dt.setUTCDate(dt.getUTCDate() + (5 - day));
  return dt.toISOString().slice(0, 10);
}
function listDatedDirs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name))
    .map((e) => e.name)
    .sort();
}
function deepDiveExists(date) {
  return fs.existsSync(path.join(DEEP_DIR, date, "index.html"));
}
function signedPct(x, digits = 2) {
  if (!isNum(x)) return "—";
  return (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(digits) + "%";
}
function pctClass(x) { return x > 0 ? "pos" : x < 0 ? "neg" : ""; }
function fmtScore(x) { return isNum(x) ? x.toFixed(1) : "—"; }
function fmtYield(x) { return isNum(x) ? x.toFixed(2) + "%" : "—"; }
function fmtStab(cv) { return isNum(cv) ? Math.max(0, 100 - cv).toFixed(1) + "%" : "—"; }

function stabilityOf(cv) { return cv == null ? null : Math.max(0, 100 - cv); }
function metricValue(k, v) {
  if (v == null) return v;
  if (k === "yld") return Math.min(v, YIELD_CAP);
  if (k === "cv") return stabilityOf(v);
  return v;
}
function fundAgeDaysOf(f, asOf) {
  if (typeof f.fundAgeDays === "number" && isFinite(f.fundAgeDays) && f.fundAgeDays >= 0) return f.fundAgeDays;
  if (typeof f.inceptionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(f.inceptionDate) && asOf) {
    const d = Math.round((Date.parse(asOf + "T00:00:00Z") - Date.parse(f.inceptionDate + "T00:00:00Z")) / 86400000);
    return isFinite(d) && d >= 0 ? d : null;
  }
  return null;
}
function closureRiskOf(f, asOf) {
  if (!f || f.source !== "verified") return false;
  const age = fundAgeDaysOf(f, asOf);
  if (age == null || age < DMW_MIN_AGE_DAYS) return false;
  if (f.aum == null || !isFinite(f.aum)) return false;
  return f.aum < DMW_AUM_DIRE || (f.aum < DMW_AUM_THIN && f.avgDailyDollarVol != null && isFinite(f.avgDailyDollarVol) && f.avgDailyDollarVol < DMW_DOLLAR_VOL_THIN);
}
function isRoninFund(f) {
  if (!f) return false;
  return RONIN_TICKERS.indexOf(String(f.ticker || "").toUpperCase()) >= 0 || RONIN_NAME_RE.test(String(f.name || ""));
}
function getCharacterTag(f, asOf) {
  if (!f || f.source !== "verified") return null;
  if (closureRiskOf(f, asOf)) return "dmw";
  if (isNum(f.yld) && isNum(f.nav) && f.yld >= HP_MIN_YIELD && f.nav <= HP_MAX_NAV) return "honeypot";
  if (isRoninFund(f)) return "ronin";
  if (isNum(f.yld) && isNum(f.tr) && isNum(f.nav) && f.yld >= HL_MIN_YIELD && f.tr >= HL_MIN_TR && f.nav >= HL_MIN_NAV) return "highlander";
  const age = fundAgeDaysOf(f, asOf);
  if (age != null && age < PRODIGY_MAX_AGE_DAYS && (f.tier === "S" || f.tier === "A")) return "prodigy";
  if (isNum(f.aum) && isNum(f.avgDailyDollarVol) && f.aum >= KAIJU_MIN_AUM && f.avgDailyDollarVol >= KAIJU_MIN_DOLLAR_VOL) return "kaiju";
  if (isNum(f.trendChangePct) && isNum(f.tr) && f.trendChangePct >= CHRONO_MIN_TREND && f.tr > CHRONO_MIN_TR) return "chrono";
  if (isNum(f.aum) && isNum(f.tr) && f.aum >= CIPHER_MIN_AUM && f.aum <= CIPHER_MAX_AUM && f.tr >= CIPHER_MIN_TR) return "cipher";
  if (isNum(f.nav) && isNum(f.cv) && f.nav >= BASALT_MIN_NAV && stabilityOf(f.cv) >= BASALT_MIN_STABILITY) return "basalt";
  return null;
}
function clamp01(x) { return Math.max(0, Math.min(1, x)); }
function logDeficit(v, full, floor) {
  if (v == null || !isFinite(v)) return 0;
  if (v <= 0) return 1;
  if (v >= full) return 0;
  return clamp01((Math.log10(full) - Math.log10(v)) / (Math.log10(full) - Math.log10(floor)));
}
function slMaxPenalty(ageDays) {
  if (ageDays == null || !isFinite(ageDays)) return SL_MAX_MATURE;
  if (ageDays <= SL_RAMP_START_DAYS) return SL_MAX_YOUNG;
  if (ageDays >= SL_RAMP_END_DAYS) return SL_MAX_MATURE;
  return SL_MAX_YOUNG + (SL_MAX_MATURE - SL_MAX_YOUNG) * (ageDays - SL_RAMP_START_DAYS) / (SL_RAMP_END_DAYS - SL_RAMP_START_DAYS);
}
function scaleDebuffOf(f, asOf) {
  if (!f || f.source !== "verified") return 0;
  const sd = logDeficit(f.aum, SL_SIZE_FULL, SL_SIZE_FLOOR);
  const vd = logDeficit(f.avgDailyDollarVol, SL_VOL_FULL, SL_VOL_FLOOR);
  return (SL_SIZE_WEIGHT * sd + SL_VOL_WEIGHT * vd) * slMaxPenalty(fundAgeDaysOf(f, asOf));
}
function tierOf(score, rank, n) {
  if (score == null) return "-";
  const p = (rank - 0.5) / n;
  return p <= 0.10 ? "S" : p <= 0.30 ? "A" : p <= 0.60 ? "B" : p <= 0.85 ? "C" : "D";
}
function scoreRows(rows) {
  const range = {};
  METRICS.forEach((mt) => {
    const vals = rows.map((r) => metricValue(mt.k, r[mt.k])).filter((v) => v != null);
    range[mt.k] = vals.length ? [Math.min(...vals), Math.max(...vals)] : null;
  });
  const out = rows.map((r) => {
    let sw = 0, acc = 0, parts = 0;
    METRICS.forEach((mt) => {
      const v = metricValue(mt.k, r[mt.k]), rg = range[mt.k];
      if (v == null || !rg) return;
      const sc = rg[1] === rg[0] ? 50 : (mt.hi ? (v - rg[0]) : (rg[1] - v)) / (rg[1] - rg[0]) * 100;
      const wk = Math.max(0, num(DEFAULT_W[mt.k]));
      sw += wk; acc += wk * sc; parts++;
    });
    return Object.assign({}, r, { score: sw > 0 && parts ? acc / sw : null });
  });
  const ranked = out.filter((r) => r.score != null).sort((a, b) => b.score - a.score || (a.ticker < b.ticker ? -1 : 1));
  ranked.forEach((r, i) => { r.rank = i + 1; });
  out.forEach((r) => { if (r.score == null) r.rank = null; });
  return out;
}
function buildBoard(funds, asOf) {
  const rows = scoreRows(funds);
  const n = rows.filter((r) => r.score != null).length;
  rows.forEach((r) => { r.tier = tierOf(r.score, r.rank, n); });
  rows.forEach((r) => {
    r.rawScore = r.score;
    const debuff = r.score == null ? 0 : scaleDebuffOf(r, asOf);
    r.debuffPts = debuff;
    if (r.score != null) r.score = Math.max(0, Math.min(100, r.score - debuff));
  });
  function rerank() {
    const ranked = rows.filter((r) => r.score != null).sort((a, b) => b.score - a.score || (a.ticker < b.ticker ? -1 : 1));
    ranked.forEach((r, i) => { r.rank = i + 1; });
    rows.forEach((r) => { r.tier = tierOf(r.score, r.rank, ranked.length); });
    return ranked;
  }
  let ranked = rerank();
  let guard = 0;
  while (guard++ < ranked.length + 2) {
    const offenders = ranked.filter((r) => closureRiskOf(r, asOf) && (r.tier === "S" || r.tier === "A"));
    if (!offenders.length) break;
    let firstSafe = null;
    for (let i = 0; i < ranked.length; i++) {
      if (ranked[i].tier !== "S" && ranked[i].tier !== "A") { firstSafe = ranked[i]; break; }
    }
    const cap = firstSafe && firstSafe.score != null ? firstSafe.score - 1e-6 : 0;
    offenders.forEach((r) => {
      if (r.score == null) return;
      const next = Math.max(0, Math.min(r.score, cap));
      if (next < r.score) {
        r.debuffPts += r.score - next;
        r.score = next;
      }
    });
    ranked = rerank();
  }
  rows.forEach((r) => {
    r.persona = getCharacterTag(r, asOf);
    r.closureRisk = closureRiskOf(r, asOf);
    r.stability = stabilityOf(r.cv);
  });
  return rows.filter((r) => r.rank != null).sort((a, b) => a.rank - b.rank);
}

function mapFunds(doc) {
  return (doc.funds || []).map((f) => ({
    ticker: f.ticker,
    name: f.name,
    issuer: f.issuer,
    price: f.price,
    tr: f.totalReturnPct,
    nav: f.priceChangePct,
    cv: f.payoutCvPct,
    yld: f.annualizedYieldPct,
    trend: f.trend,
    trendChangePct: f.trendChangePct,
    source: "verified",
    aum: f.aum,
    avgDailyDollarVol: f.avgDailyDollarVol,
    inceptionDate: f.inceptionDate,
    fundAgeDays: f.fundAgeDays,
    closureRisk: f.closureRisk,
    u: f.u || null,
  }));
}

function compactFund(r) {
  return {
    ticker: r.ticker,
    name: r.name,
    issuer: r.issuer,
    rank: r.rank,
    tier: r.tier,
    score: r.score == null ? null : Math.round(r.score * 10) / 10,
    price: r.price,
    totalReturnPct: r.tr,
    priceChangePct: r.nav,
    payoutCvPct: r.cv,
    payoutStabilityPct: r.stability == null ? null : Math.round(r.stability * 100) / 100,
    annualizedYieldPct: r.yld,
    persona: r.persona,
    personaLabel: r.persona ? CHARACTER_TAGS[r.persona] : null,
    closureRisk: !!r.closureRisk,
    aum: r.aum,
    avgDailyDollarVol: r.avgDailyDollarVol,
  };
}

function headerHtml(relRoot, active) {
  const rankHref = relRoot || "./";
  const snapHref = relRoot + "snapshots/";
  const deepHref = relRoot + "deep-dives/";
  return `<header class="siteHeader">
  <div class="brandGroup">
    ${MARK}
    <p class="brandName"><a class="brandLink" href="${rankHref}">PayRank</a></p>
    <span class="brandSep" aria-hidden="true">·</span>
    <span class="tagline">Weekly-pay ETFs, ranked every Friday.</span>
  </div>
  <div class="headerActions">
    <a class="navLink${active === "rankings" ? " active" : ""}" href="${rankHref}">Rankings</a>
    <a class="navLink${active === "snapshots" ? " active" : ""}" href="${snapHref}"${active === "snapshots" ? ' aria-current="page"' : ""}>Snapshots</a>
    <a class="navLink${active === "deep" ? " active" : ""}" href="${deepHref}">Deep Dives</a>
    <button type="button" id="themeToggle" class="themeToggle" aria-label="Switch to light mode" title="Switch to light mode"><span>Light</span></button>
  </div>
</header>`;
}

function personaBadge(r) {
  if (!r.persona) return "";
  return ` <span class="charTag ${CHARACTER_TAG_CLASS[r.persona]}">${esc(CHARACTER_TAGS[r.persona])}</span>`;
}

function moversHtml(current, prior, priorDate) {
  if (!prior || !prior.funds) return "";
  const prevBy = Object.fromEntries(prior.funds.map((f) => [f.ticker, f]));
  const leader = current[0];
  const climbers = current
    .map((r) => {
      const p = prevBy[r.ticker];
      if (!p || p.rank == null) return null;
      return { ticker: r.ticker, from: p.rank, to: r.rank, delta: p.rank - r.rank };
    })
    .filter((x) => x && x.delta > 0)
    .sort((a, b) => b.delta - a.delta || a.to - b.to)
    .slice(0, 5);
  const promotions = [];
  const demotions = [];
  current.forEach((r) => {
    const p = prevBy[r.ticker];
    if (!p || !p.tier || !r.tier) return;
    const a = TIER_ORDER[p.tier], b = TIER_ORDER[r.tier];
    if (a == null || b == null || a === b) return;
    const row = { ticker: r.ticker, from: p.tier, to: r.tier };
    if (b < a) promotions.push(row);
    else demotions.push(row);
  });
  const newDmw = current.filter((r) => r.closureRisk && prevBy[r.ticker] && !prevBy[r.ticker].closureRisk);
  const list = (items, empty, fmt) => items.length ? "<ul>" + items.map(fmt).join("") + "</ul>" : `<p class="muted">${empty}</p>`;
  return `<section class="movers" aria-labelledby="moversH">
  <h2 class="secTitle" id="moversH">Week-over-week movers versus ${esc(longDate(priorDate))}</h2>
  <div class="moverGrid">
    <div class="moverCard">
      <h3>Current #1</h3>
      <p><a class="tkLink" href="../../#fund/${esc(leader.ticker)}">${esc(leader.ticker)}</a> · ${esc(leader.tier)}-Tier · score ${fmtScore(leader.score)}</p>
    </div>
    <div class="moverCard">
      <h3>Biggest rank climbers</h3>
      ${list(climbers, "No funds climbed versus the prior Friday.", (c) => `<li><a class="tkLink" href="../../#fund/${esc(c.ticker)}">${esc(c.ticker)}</a> #${c.from} → #${c.to} (+${c.delta})</li>`)}
    </div>
    <div class="moverCard">
      <h3>Tier promotions</h3>
      ${list(promotions.slice(0, 8), "No tier promotions versus the prior Friday.", (c) => `<li><a class="tkLink" href="../../#fund/${esc(c.ticker)}">${esc(c.ticker)}</a> ${esc(c.from)} → ${esc(c.to)}</li>`)}
    </div>
    <div class="moverCard">
      <h3>Tier demotions</h3>
      ${list(demotions.slice(0, 8), "No tier demotions versus the prior Friday.", (c) => `<li><a class="tkLink" href="../../#fund/${esc(c.ticker)}">${esc(c.ticker)}</a> ${esc(c.from)} → ${esc(c.to)}</li>`)}
    </div>
    <div class="moverCard">
      <h3>Newly flagged Dead Man Walking</h3>
      ${list(newDmw, "No funds were newly flagged Dead Man Walking.", (c) => `<li><a class="tkLink" href="../../#fund/${esc(c.ticker)}">${esc(c.ticker)}</a></li>`)}
    </div>
  </div>
</section>`;
}

function tableHtml(rows) {
  const body = rows.map((r) => `<tr>
  <td class="col-rank">${r.rank}</td>
  <td class="col-tier"><span class="tier t${esc(r.tier)}">${esc(r.tier)}</span></td>
  <td class="col-ticker l"><a class="tkLink" href="../../#fund/${esc(r.ticker)}">${esc(r.ticker)}</a>${personaBadge(r)}</td>
  <td class="col-name l"><span class="nm">${esc(r.name)}</span><span class="iss">${esc(r.issuer || "")}</span></td>
  <td class="col-tr ${pctClass(r.tr)}">${signedPct(r.tr)}</td>
  <td class="col-nav ${pctClass(r.nav)}">${signedPct(r.nav)}</td>
  <td class="col-cv">${fmtStab(r.cv)}</td>
  <td class="col-yld">${fmtYield(r.yld)}</td>
  <td class="col-score">${fmtScore(r.score)}</td>
</tr>`).join("\n");
  return `<div class="tbl"><table id="snapTable">
<thead><tr>
  <th class="col-rank">Rank</th>
  <th class="col-tier">Tier</th>
  <th class="col-ticker l">Fund</th>
  <th class="col-name l">Name</th>
  <th class="col-tr">Total Return</th>
  <th class="col-nav">Price Change</th>
  <th class="col-cv">Payout Stability</th>
  <th class="col-yld">Yearly Yield</th>
  <th class="col-score">PayRank</th>
</tr></thead>
<tbody>
${body}
</tbody>
</table></div>`;
}

function jsonLd(edition, asOf, windowLabel, rows) {
  const url = BASE + "snapshots/" + edition + "/";
  const items = rows.map((r) => ({
    "@type": "ListItem",
    position: r.rank,
    name: r.ticker,
    url: BASE + "#fund/" + r.ticker,
  }));
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Dataset",
        name: "PayRank weekly-pay ETF rankings for " + longDate(edition),
        description: "Frozen PayRank S-to-D leaderboard of " + rows.length + " weekly-pay ETFs. Scores use Total Return (40%), Price Change (30%), Payout Stability (20%), and Yearly Yield capped at 100% (10%), then a scale and liquidity adjustment. Data as of " + longDate(asOf) + ".",
        url,
        dateModified: edition,
        temporalCoverage: windowLabel,
        creator: { "@type": "Organization", name: "PayRank" },
        variableMeasured: ["PayRank score", "Total Return", "Price Change", "Payout Stability", "Yearly Yield"],
        measurementTechnique: "Trailing 12-week metrics scaled 0 to 100 across the listed funds, weighted 40/30/20/10, with S-to-D tiers by rank percentile.",
      },
      {
        "@type": "ItemList",
        name: "Weekly-Pay ETF Rankings: " + longDate(edition),
        numberOfItems: rows.length,
        itemListOrder: "https://schema.org/ItemListOrderDescending",
        itemListElement: items,
      },
    ],
  };
}

function snapshotPage({ edition, asOf, windowDisplay, rows, prior, priorDate, prevDate, nextDate }) {
  const titleDate = longDate(edition);
  const asOfLabel = longDate(asOf);
  const canon = BASE + "snapshots/" + edition + "/";
  const desc = "Frozen PayRank weekly-pay ETF rankings for " + titleDate + ". Data as of " + asOfLabel + ". " + rows.length + " funds ranked S to D.";
  const deep = deepDiveExists(edition);
  const prevLink = prevDate ? `<a href="../${prevDate}/">← ${esc(longDate(prevDate))}</a>` : `<span class="muted">No earlier Friday</span>`;
  const nextLink = nextDate ? `<a href="../${nextDate}/">${esc(longDate(nextDate))} →</a>` : `<span class="muted">No later Friday</span>`;
  const deepLink = deep ? `<p class="deepLink">This Friday's research: <a href="../../deep-dives/${edition}/">Weekly Deep Dive for ${esc(titleDate)}</a></p>` : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0b0e14">
<link rel="icon" type="image/svg+xml" href="${FAVICON}">
<title>Weekly-Pay ETF Rankings: ${esc(titleDate)} — PayRank</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${canon}">
${THEME_INIT}
<link rel="stylesheet" href="../snapshots.css">
<script type="application/ld+json">${JSON.stringify(jsonLd(edition, asOf, windowDisplay, rows))}</script>
</head>
<body>
<main>
${headerHtml("../../", "snapshots")}
<nav class="crumbs" aria-label="Breadcrumb">
  <a href="../../">PayRank</a>
  <span aria-hidden="true">/</span>
  <a href="../">Snapshots</a>
  <span aria-hidden="true">/</span>
  <span>${esc(edition)}</span>
</nav>
<div class="liveBanner" role="note">
  <span>Frozen Friday snapshot. Rankings on this page do not change.</span>
  <a href="../../">Back to the live board</a>
</div>
<div class="editionRow">
  <span class="pill pillAccent">Weekly Snapshot</span>
  <span>${esc(titleDate)}</span>
  <span>·</span>
  <span>Data as of ${esc(asOfLabel)}</span>
  <span>·</span>
  <span>${rows.length} funds</span>
</div>
<h1 class="pageTitle">Weekly-Pay ETF Rankings: ${esc(titleDate)}</h1>
<p class="lede">Pre-rendered PayRank leaderboard for the Friday edition of ${esc(titleDate)}. Window: ${esc(windowDisplay)}. Scores and tiers use the same methodology as the live board. Not financial advice.</p>
${deepLink}
${moversHtml(rows, prior, priorDate)}
<h2 class="secTitle">S–D tier table</h2>
<p class="muted">Static ranking rendered at build time. Columns hide on smaller screens so the table stays readable without sideways scrolling.</p>
${tableHtml(rows)}
<nav class="weekNav" aria-label="Adjacent Friday snapshots">
  ${prevLink}
  <a href="../">All snapshots</a>
  ${nextLink}
</nav>
<footer class="siteFooter">
  <span>Not financial advice.</span>
  <div class="footerLinks">
    <a href="../../">Live Rankings</a>
    <a href="../">Snapshot Archive</a>
    ${deep ? `<a href="../../deep-dives/${edition}/">This week's Deep Dive</a>` : ""}
  </div>
</footer>
</main>
${THEME_JS}
</body>
</html>
`;
}

function archivePage(editions) {
  const cards = editions.map((ed) => {
    const top = (ed.top3 || []).map((t, i) => `#${i + 1} ${t.ticker}`).join(" · ");
    const deep = deepDiveExists(ed.date)
      ? `<a class="readMore" href="../deep-dives/${ed.date}/">Deep Dive for ${esc(longDate(ed.date))} →</a>`
      : "";
    return `<a class="postCard" href="${ed.date}/">
    <div class="postMeta">
      <span>${esc(longDate(ed.date))}</span>
      <span>·</span>
      <span>${ed.fundCount} funds</span>
      <span>·</span>
      <span>Data as of ${esc(longDate(ed.asOf))}</span>
    </div>
    <h2>Weekly-Pay ETF Rankings: ${esc(longDate(ed.date))}</h2>
    <p>Top 3: ${esc(top || "—")}</p>
    <span class="readMore">Open ${esc(ed.date)} snapshot →</span>
  </a>
  ${deep ? `<p class="deepUnder">${deep}</p>` : ""}`;
  }).join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0b0e14">
<link rel="icon" type="image/svg+xml" href="${FAVICON}">
<title>Weekly Snapshots — PayRank</title>
<meta name="description" content="Frozen Friday PayRank weekly-pay ETF rankings. Each edition is a permanent public record of that week's S-to-D leaderboard.">
<link rel="canonical" href="${BASE}snapshots/">
${THEME_INIT}
<link rel="stylesheet" href="snapshots.css">
</head>
<body>
<main>
${headerHtml("../", "snapshots")}
<div class="editionRow">
  <span class="pill pillAccent">Friday Archive</span>
  <span>Newest first</span>
</div>
<h1 class="pageTitle">Weekly Snapshots</h1>
<p class="lede">Each Friday after the close, PayRank freezes that week's leaderboard as a public page. These editions stay readable without JavaScript. Not financial advice.</p>
<section aria-label="Published snapshots">
${cards || "<p class=\"muted\">No snapshots published yet.</p>"}
</section>
<footer class="siteFooter">
  <span>Not financial advice.</span>
  <div class="footerLinks">
    <a href="../">Live Rankings</a>
    <a href="../deep-dives/">Deep Dives</a>
  </div>
</footer>
</main>
${THEME_JS}
</body>
</html>
`;
}

function writeSitemap(snapshotDates, deepDates) {
  const urls = [
    BASE,
    BASE + "deep-dives/",
    ...deepDates.map((d) => BASE + "deep-dives/" + d + "/"),
    BASE + "snapshots/",
    ...snapshotDates.map((d) => BASE + "snapshots/" + d + "/"),
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => "  <url><loc>" + u + "</loc></url>").join("\n")}
</urlset>
`;
  fs.writeFileSync(path.join(ROOT, "sitemap.xml"), xml);
}

function loadSnapshotMeta(date) {
  const p = path.join(SNAP_DIR, date, "data.json");
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function rebuildDerived() {
  const dates = listDatedDirs(SNAP_DIR).filter((d) => fs.existsSync(path.join(SNAP_DIR, d, "data.json")));
  const newestFirst = dates.slice().reverse();
  const editions = newestFirst.map((date) => {
    const data = loadSnapshotMeta(date);
    const ranked = (data.funds || []).slice().sort((a, b) => a.rank - b.rank);
    return {
      date,
      asOf: data.as_of,
      fundCount: data.fundCount || ranked.length,
      top3: ranked.slice(0, 3),
    };
  });
  fs.mkdirSync(SNAP_DIR, { recursive: true });
  fs.writeFileSync(path.join(SNAP_DIR, "index.html"), archivePage(editions));
  writeSitemap(dates, listDatedDirs(DEEP_DIR));
  // Refresh prev/next and deep-dive links on every dated page without rewriting frozen ranks
  // unless --force was used for that date. Adjacent links can change when a new Friday lands,
  // so dated HTML is regenerated from frozen data.json.
  dates.forEach((date, i) => {
    const data = loadSnapshotMeta(date);
    const rows = (data.funds || []).map((f) => ({
      ticker: f.ticker,
      name: f.name,
      issuer: f.issuer,
      rank: f.rank,
      tier: f.tier,
      score: f.score,
      tr: f.totalReturnPct,
      nav: f.priceChangePct,
      cv: f.payoutCvPct,
      yld: f.annualizedYieldPct,
      persona: f.persona,
      closureRisk: f.closureRisk,
    }));
    const priorDate = i > 0 ? dates[i - 1] : null;
    const prior = priorDate ? loadSnapshotMeta(priorDate) : null;
    const html = snapshotPage({
      edition: date,
      asOf: data.as_of,
      windowDisplay: data.windowDisplay || "",
      rows,
      prior,
      priorDate,
      prevDate: priorDate,
      nextDate: i < dates.length - 1 ? dates[i + 1] : null,
    });
    fs.writeFileSync(path.join(SNAP_DIR, date, "index.html"), html);
  });
}

function main() {
  if (!fs.existsSync(DATA_PATH)) throw new Error("Missing data file: " + DATA_PATH);
  const doc = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
  if (!doc.as_of || !Array.isArray(doc.funds)) throw new Error("data-sources.json is missing as_of or funds.");
  const asOf = doc.as_of;
  const edition = editionFriday(asOf);
  const windowDisplay = (doc.window && doc.window.display) || "";
  const board = buildBoard(mapFunds(doc), asOf);
  const destDir = path.join(SNAP_DIR, edition);
  const destHtml = path.join(destDir, "index.html");
  const destJson = path.join(destDir, "data.json");
  const exists = fs.existsSync(destHtml) && fs.existsSync(destJson);
  const currentEdition = editionFriday(JSON.parse(fs.readFileSync(path.join(ROOT, "data-sources.json"), "utf8")).as_of);
  const isPast = edition < currentEdition;

  fs.mkdirSync(SNAP_DIR, { recursive: true });

  if (exists && isPast && !FORCE) {
    console.log("Keeping frozen snapshot " + edition + " (pass --force to overwrite).");
  } else {
    fs.mkdirSync(destDir, { recursive: true });
    const payload = {
      product: "PayRank",
      edition,
      as_of: asOf,
      as_of_note: doc.as_of_note || "",
      windowStart: doc.window && doc.window.start_close,
      windowEnd: doc.window && doc.window.end,
      windowDisplay,
      fundCount: board.length,
      methodology: {
        weights: DEFAULT_W,
        yieldCap: YIELD_CAP,
        tiers: "S top 10%, A next 20%, B next 30%, C next 25%, D bottom 15% by rank percentile",
        scaleLiquidity: "Smaller, thinly traded funds take a smooth scale and liquidity adjustment to their PayRank score.",
      },
      funds: board.map(compactFund),
    };
    fs.writeFileSync(destJson, JSON.stringify(payload, null, 1) + "\n");
    console.log("Wrote snapshots/" + edition + "/data.json (" + board.length + " funds, as of " + asOf + ").");
  }

  rebuildDerived();
  console.log("Rebuilt snapshots/index.html and sitemap.xml.");
}

main();
