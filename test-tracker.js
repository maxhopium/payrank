// Run: node test-tracker.js   (loads the tracker script from index.html with a tiny DOM stub)
const fs = require("fs");
const html = fs.readFileSync(__dirname + "/index.html", "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
global.window = {};
new Function(script)();
const T = window.EtfTracker;
let fails = 0, passes = 0;
const eq = (name, got, want, tol = 0.005) => { const ok = typeof want === "string" ? got === want : Math.abs(got - want) < tol; ok ? passes++ : fails++; console.log((ok ? "PASS " : "FAIL ") + name + ": got " + got + ", want " + want); };

// Scenario: buy 100 AMDW @ $25 = $2,500. Price now $24.
const st = { holdings: [{ id: "a", ticker: "AMDW", shares: 100, cost: 2500, price: 24 }, { id: "b", ticker: "OTHER", shares: 0, cost: 0, price: 10 }], dists: [] };
let m = T.fundMetrics(st, st.holdings[0]);
eq("cost basis", m.cost, 2500); eq("current value", m.value, 2400);

// Week 1: $0.25/sh x 100 = $25 payout, 80% ROC, reinvested into AMDW: 1 share @ $24
const d1 = { id: "d1", ticker: "AMDW", date: "2026-12-04", ps: 0.25, shares: 100, roc: 80, reinv: { ticker: "AMDW", shares: 1, price: 24 } };
st.dists.push(d1); T.applyReinvest(st, d1, 1);
eq("reinvest adds shares", st.holdings[0].shares, 101); eq("reinvest adds cost", st.holdings[0].cost, 2524);
m = T.fundMetrics(st, st.holdings[0]);
eq("payout amount", m.payouts, 25); eq("ROC portion", m.roc, 20);
eq("ROC-adjusted basis", m.adjCost, 2504);
eq("total return $ (reinvested)", m.tr, 101 * 24 + 25 - 2524);
eq("total return not double counted = payout + price change", m.tr, 25 - 100);

// Week 2: $0.20/sh x 101 = $20.20, no ROC given, reinvested into OTHER: 2 sh @ $10
const d2 = { id: "d2", ticker: "AMDW", date: "2026-12-11", ps: 0.20, shares: 101, roc: null, reinv: { ticker: "OTHER", shares: 2, price: 10 } };
st.dists.push(d2); T.applyReinvest(st, d2, 1);
eq("cross-fund reinvest shares", st.holdings[1].shares, 2); eq("cross-fund reinvest cost", st.holdings[1].cost, 20);
const p = T.portfolioMetrics(st);
eq("portfolio cost", p.cost, 2544); eq("portfolio value", p.value, 101 * 24 + 20);
eq("portfolio payouts", p.payouts, 45.2);
eq("portfolio total return $", p.tr, 101 * 24 + 20 + 45.2 - 2544);
eq("portfolio price return $", p.priceRet, 101 * 24 + 20 - 2544);

// "Already reflected" reinvestment must not change holdings
const d3 = { id: "d3", ticker: "AMDW", date: "2026-12-18", ps: 0.2, shares: 101, reinv: { ticker: "AMDW", shares: 5, price: 24, included: true } };
T.applyReinvest(st, d3, 1); eq("already-reflected reinvest ignored", st.holdings[0].shares, 101);

// Undo a reinvestment (delete/edit)
T.applyReinvest(st, d2, -1); eq("undo cross-fund reinvest", st.holdings[1].shares, 0); T.applyReinvest(st, d2, 1);

// ROC floor at zero
const st2 = { holdings: [{ id: "c", ticker: "X", shares: 10, cost: 50, price: 4 }], dists: [{ id: "e", ticker: "X", date: "2026-12-01", ps: 10, shares: 10, roc: 100 }] };
eq("ROC-adjusted basis floored at 0", T.fundMetrics(st2, st2.holdings[0]).adjCost, 0);

// Yield estimate: last 4 payouts/share avg annualized / price
const st3 = { holdings: [{ id: "y", ticker: "Y", shares: 10, cost: 100, price: 10 }], dists: [0.10, 0.10, 0.10, 0.10, 0.50].map((ps, i) => ({ id: "y" + i, ticker: "Y", date: "2026-11-0" + (i + 1), ps, shares: 10 })) };
eq("yield uses last 4 payouts", T.fundMetrics(st3, st3.holdings[0]).yld, (0.1 * 3 + 0.5) * 13 / 10);

// Weekly grouping + projection
eq("week key Monday", T.weekKey("2026-12-17"), "2026-12-14");
const wk = T.weeklySeries(st); eq("weekly series weeks", wk.length, 2); eq("weekly cumulative", wk[1].cum, 45.2);
const pr = T.project(st, 3); console.log("  projection weeks:", pr.map(x => x.toFixed(2)).join(", "));
eq("projection grows with reinvestment", pr[2] > pr[0] ? 1 : 0, 1);

// Backup validation
eq("bad backup rejected", T.validateBackup({ foo: 1 }) === null ? 1 : 0, 1);
eq("backup keeps tier", T.validateBackup({ holdings: [], dists: [], tier: { funds: [{ ticker: "zz", tr: "3" }], weights: { tr: 50 }, mode: "band" } }).tier.funds[0].ticker, "ZZ");

// ---- Tier list: CV, score, tier ----
eq("CV of [1,1,1]", T.cvOf([1, 1, 1]), 0);
eq("CV of [1,2,3] (sample sd)", T.cvOf([1, 2, 3]), 1 / 2);
const rows = [
  { ticker: "A", tr: 10, nav: 5, cv: 2, yld: 20 },   // best on all
  { ticker: "B", tr: 0, nav: 0, cv: 6, yld: 40 },
  { ticker: "C", tr: -10, nav: -5, cv: 10, yld: 60 }, // worst on all
];
let sc = T.scoreRows(rows, { tr: 35, nav: 25, cv: 25, yld: 15 });
const by = t => sc.find(r => r.ticker === t);
eq("best on 3 of 4 metrics score 85", by("A").score, 85); eq("worst on 3 of 4 metrics score 15", by("C").score, 15);
eq("middle fund scaled 50", by("B").score, 50);
eq("rank of best", by("A").rank, 1);
sc = T.scoreRows(rows, { tr: 0, nav: 0, cv: 0, yld: 100 });
eq("weights respected (yield only flips order)", sc.find(r => r.ticker === "C").score, 100);
const miss = T.scoreRows([{ ticker: "A", tr: 10, nav: null, cv: 2, yld: 20 }, { ticker: "C", tr: -10, nav: -5, cv: 10, yld: 60 }], T.DEFAULT_W);
eq("missing metric: weights renormalized (40/20/10)", miss.find(r => r.ticker === "A").score, 6000 / 70);
eq("no metrics = unranked", T.scoreRows([{ ticker: "Q", tr: null, nav: null, cv: null, yld: null }], T.DEFAULT_W)[0].score === null ? 1 : 0, 1);
eq("percentile tier rank 1/10", T.tierOf(90, 1, 10, "pct"), "S");
eq("percentile tier rank 3/10", T.tierOf(80, 3, 10, "pct"), "A");
eq("percentile tier rank 5/10", T.tierOf(60, 5, 10, "pct"), "B");
eq("percentile tier rank 8/10", T.tierOf(40, 8, 10, "pct"), "C");
eq("percentile tier rank 10/10", T.tierOf(10, 10, 10, "pct"), "D");
eq("band tier 80", T.tierOf(80, 1, 10, "band"), "S");
eq("band tier 64.9", T.tierOf(64.9, 1, 10, "band"), "B");
eq("band tier 20", T.tierOf(20, 1, 10, "band"), "D");
eq("unranked tier", T.tierOf(null, null, 10, "pct"), "-");

// Portfolio funds feed the tier list automatically
const st4 = { holdings: [{ id: "a", ticker: "AMDW", shares: 100, cost: 2500, price: 2400 / 100 }], dists: [0.25, 0.24, 0.26, 0.23].map((ps, i) => ({ id: "p" + i, ticker: "AMDW", date: "2026-11-" + (10 + i * 7), ps, shares: 100 })),
  tier: { funds: [{ id: "s", ticker: "SMPL-A", name: "s", tr: 5, nav: 1, cv: 5, yld: 30, source: "sample" }, { id: "m", ticker: "AMDW", name: "manual", tr: 1, nav: 1, cv: 1, yld: 1, source: "manual" }] } };
let tr = T.tierRows(st4);
eq("manual row overrides portfolio feed", tr.filter(r => r.ticker === "AMDW").length, 1);
eq("manual row kept", tr.find(r => r.ticker === "AMDW").source, "manual");
st4.tier.funds.pop(); tr = T.tierRows(st4);
const pa = tr.find(r => r.ticker === "AMDW");
eq("portfolio row auto-added", pa.source, "portfolio");
eq("portfolio total return %", pa.tr, (2400 + 98 - 2500) / 2500 * 100);
eq("portfolio CV %", pa.cv, T.cvOf([0.25, 0.24, 0.26, 0.23]) * 100);
eq("portfolio yield %", pa.yld, (0.25 + 0.24 + 0.26 + 0.23) * 13 / 24 * 100);
const bl = T.buildTierList(st4, T.DEFAULT_W, "pct");
console.log("  tier list:", bl.map(r => r.ticker + " " + r.score.toFixed(1) + " " + r.tier).join(", "));


// ---- v5: default weights 40/30/20/10, yield cap, trend ----
eq("default weight total return", T.DEFAULT_W.tr, 40); eq("default weight NAV durability", T.DEFAULT_W.nav, 30);
eq("default weight payout consistency", T.DEFAULT_W.cv, 20); eq("default weight yield", T.DEFAULT_W.yld, 10);
eq("yield cap value", T.YIELD_CAP, 100);
eq("metricValue caps yield at 100", T.metricValue("yld", 180), 100);
eq("metricValue leaves yield under 100", T.metricValue("yld", 45), 45);
eq("metricValue leaves other metrics", T.metricValue("tr", 180), 180);
// Without a cap, D's 300% yield would stretch the scale and push E down; with the cap, yields at/above 100 tie at the top.
const capRows = [{ ticker: "D", tr: 0, nav: 0, cv: 5, yld: 300 }, { ticker: "E", tr: 0, nav: 0, cv: 5, yld: 100 }, { ticker: "F", tr: 0, nav: 0, cv: 5, yld: 20 }];
const capSc = T.scoreRows(capRows, { tr: 0, nav: 0, cv: 0, yld: 100 });
eq("capped: 300% yield scores same as 100%", capSc.find(r => r.ticker === "D").score, capSc.find(r => r.ticker === "E").score);
eq("capped: top yield score 100", capSc.find(r => r.ticker === "D").score, 100);
eq("capped: 20% yield scales against 100 cap", capSc.find(r => r.ticker === "F").score, 0);
eq("displayed yield stays uncapped", capSc.find(r => r.ticker === "D").yld, 300);
// Trend helper
const trSt = { dists: [
  { ticker: "UP", date: "2026-12-04", ps: 0.20 }, { ticker: "UP", date: "2026-12-11", ps: 0.25 },
  { ticker: "DN", date: "2026-12-11", ps: 0.18 }, { ticker: "DN", date: "2026-12-04", ps: 0.22 },
  { ticker: "FL", date: "2026-12-04", ps: 0.2 }, { ticker: "FL", date: "2026-12-11", ps: 0.2 },
  { ticker: "ONE", date: "2026-12-11", ps: 0.2 }] };
eq("trend up when latest payout higher", T.payoutTrend(trSt, "UP"), "up");
eq("trend down when latest payout lower (unsorted input)", T.payoutTrend(trSt, "DN"), "down");
eq("trend flat when equal", T.payoutTrend(trSt, "FL"), "flat");
eq("trend neutral with fewer than 2 payouts", T.payoutTrend(trSt, "ONE"), "flat");
eq("trend neutral with no payouts", T.payoutTrend(trSt, "NONE"), "flat");
const trRows = T.tierRows({ holdings: [{ id: "h", ticker: "UP", shares: 10, cost: 100, price: 10 }], dists: trSt.dists.map((d, i) => ({ ...d, id: "t" + i, shares: 10 })), tier: { funds: [{ id: "s1", ticker: "SMPL-X", tr: 1, nav: 1, cv: 1, yld: 1, trend: "down", source: "sample" }, { id: "m1", ticker: "MAN", tr: 1, nav: 1, cv: 1, yld: 1, trend: "up", source: "manual" }] } });
eq("roster row gets derived trend", trRows.find(r => r.ticker === "UP").trend, "up");
eq("sample trend kept", trRows.find(r => r.ticker === "SMPL-X").trend, "down");
eq("manual trend kept", trRows.find(r => r.ticker === "MAN").trend, "up");
eq("backup keeps trend", T.validateBackup({ holdings: [], dists: [], tier: { funds: [{ ticker: "q", trend: "up" }, { ticker: "r", trend: "sideways" }] } }).tier.funds.map(f => String(f.trend)).join(","), "up,null");
eq("old default weights migrate to 40/30/20/10", JSON.stringify(T.validateBackup({ holdings: [], dists: [], tier: { funds: [], weights: { tr: 35, nav: 25, cv: 25, yld: 15 } } }).tier.weights), JSON.stringify({ tr: 40, nav: 30, cv: 20, yld: 10 }));
eq("custom weights kept", T.validateBackup({ holdings: [], dists: [], tier: { funds: [], weights: { tr: 50, nav: 25, cv: 25, yld: 15 } } }).tier.weights.tr, 50);

// ---- PayRank v14: full verified weekly-pay ETF universe ----
const vf = T.verifiedFunds();
const meta = T.PAYRANK_META;
eq("verified universe has at least 140 weekly-pay ETFs", vf.length >= 140 ? 1 : 0, 1);
eq("PAYRANK_META.fundCount matches verifiedFunds().length", meta.fundCount, vf.length);
eq("DATA_VERSION tied to PAYRANK_META.dataVersion", T.DATA_VERSION, meta.dataVersion);
eq("verified universe includes core weekly payers (IWMY, WDTE, XDTE, AMDW, NVDW)", ["IWMY","WDTE","XDTE","AMDW","NVDW"].every(t => vf.some(f => f.ticker === t)) ? 1 : 0, 1);
eq("zero blank issuers across full universe", vf.filter(f => !f.issuer || !f.issuer.trim()).length, 0);
eq("verified rows all sourced verified with 4 numeric metrics and valid trend", vf.every(f => f.source === "verified" && ["tr","nav","cv","yld"].every(k => typeof f[k] === "number" && isFinite(f[k])) && ["up","down","flat"].includes(f.trend)) ? 1 : 0, 1);
eq("twice-weekly QLDY excluded from weekly universe", vf.some(f => f.ticker === "QLDY") ? 1 : 0, 0);
const vlist = T.buildTierList({ holdings: [], dists: [], tier: { funds: vf } }, T.DEFAULT_W, "pct");
eq("verified list ranks every fund", vlist.filter(r => r.rank != null).length, vf.length);
console.log("  PayRank top 5:", vlist.filter(r => r.rank && r.rank <= 5).sort((a, b) => a.rank - b.rank).map(r => r.rank + "." + r.ticker + " " + r.tier + " " + r.score.toFixed(1)).join(", "));

// ---- PayRank v7: production clean ----
const htmlSrc = fs.readFileSync(__dirname + "/index.html", "utf8");
eq("no ad slot markup", /data-ad-slot|AD SLOT|class="ad"/.test(htmlSrc) ? 1 : 0, 0);
eq("no ad CSS rule", /(^|\n)\.ad\{/.test(htmlSrc) ? 1 : 0, 0);
eq("no affiliate section", /affH|sponsored|Affiliate/.test(htmlSrc) ? 1 : 0, 0);
eq("no EXWKB", /EXWKB/.test(htmlSrc) ? 1 : 0, 0);
eq("no SMPL-", /SMPL-/.test(htmlSrc) ? 1 : 0, 0);
eq("no example roster code", /example roster/i.test(htmlSrc) ? 1 : 0, 0);

// ---- PayRank v8: Payout Stability ----
eq("stability of 4.23% CV is 95.77", T.stabilityOf(4.23), 95.77, 0.001);
eq("stability floors at 0", T.stabilityOf(140), 0);
eq("metricValue maps CV to stability", T.metricValue("cv", 4.23), 95.77, 0.001);
const stabSc = T.scoreRows([{ ticker: "LO", tr: 0, nav: 0, cv: 5, yld: 10 }, { ticker: "HI", tr: 0, nav: 0, cv: 30, yld: 10 }], { tr: 0, nav: 0, cv: 100, yld: 0 });
eq("lower CV (steadier) scores higher on stability", stabSc.find(r => r.ticker === "LO").score > stabSc.find(r => r.ticker === "HI").score ? 1 : 0, 1);

// ---- PayRank v9: personas + podium ----
const P = (f, sc) => T.PERSONAS[T.getPersona(f, sc)] || null;
eq("persona Glass Cannon", P({ yld: 60, nav: -30, tr: -20, cv: 10, trend: "down" }, 50) === "Glass Cannon" ? 1 : 0, 1);
eq("persona Heavy Hitter", P({ yld: 55, nav: -12, tr: -2, cv: 35, trend: "up" }, 80) === "Heavy Hitter" ? 1 : 0, 1);
eq("persona High Voltage", P({ yld: 42, nav: -20, tr: -12, cv: 35, trend: "flat" }, 60) === "High Voltage" ? 1 : 0, 1);
eq("persona Clockwork", P({ yld: 25, nav: -10, tr: -6, cv: 5, trend: "down" }, 84) === "Clockwork" ? 1 : 0, 1);
eq("persona Hidden OP", P({ yld: 22, nav: 3, tr: 12, cv: 20, trend: "flat" }, 40) === "Hidden OP" ? 1 : 0, 1);
eq("persona Breakout", P({ yld: 30, nav: -20, tr: -12, cv: 22, trend: "up" }, 70) === "Breakout" ? 1 : 0, 1);
eq("persona Breakout at 50", P({ yld: 20, nav: -5, tr: -2, cv: 20, trend: "up" }, 50) === "Breakout" ? 1 : 0, 1);
eq("persona Workhorse", P({ yld: 25, nav: -17, tr: -10, cv: 12, trend: "down" }, 75) === "Workhorse" ? 1 : 0, 1);
eq("persona Workhorse at 50", P({ yld: 20, nav: -5, tr: -2, cv: 20, trend: "down" }, 50) === "Workhorse" ? 1 : 0, 1);
eq("persona Ice Cold", P({ yld: 20, nav: -20, tr: -15, cv: 25, trend: "down" }, 40) === "Ice Cold" ? 1 : 0, 1);
eq("persona Ice Cold at -10% total return", P({ yld: 15, nav: -12, tr: -10, cv: 20, trend: "down" }, 48) === "Ice Cold" ? 1 : 0, 1);
eq("persona Grey Zone", P({ yld: 20, nav: -8, tr: -4, cv: 20, trend: "down" }, 45) === "Grey Zone" ? 1 : 0, 1);
eq("persona Underdog is gone", !Object.values(T.PERSONAS).includes("Underdog") && !/Underdog/.test(htmlSrc) ? 1 : 0, 1);
eq("persona is null without a score", T.getPersona({ yld: 25 }, null) === null ? 1 : 0, 1);
eq("persona deterministic (same input, same output)", T.getPersona({ yld: 60, nav: -30, tr: -20, cv: 10 }, 50) === T.getPersona({ yld: 60, nav: -30, tr: -20, cv: 10 }, 50) ? 1 : 0, 1);
eq("every verified fund receives a valid persona", vlist.every(r => !!P(r, r.score)) ? 1 : 0, 1);
eq("verified personas use at least 4 distinct types", new Set(vlist.map(r => P(r, r.score))).size >= 4 ? 1 : 0, 1);
const t3 = T.topThree(vlist);
eq("topThree returns ranks 1,2,3 in order", t3.map(r => r.rank).join(","), "1,2,3");
eq("topThree scores are descending", t3[0].score >= t3[1].score && t3[1].score >= t3[2].score ? 1 : 0, 1);
const stabOnly = T.buildTierList({ holdings: [], dists: [], tier: { funds: vf } }, { tr: 0, nav: 0, cv: 100, yld: 0 }, "pct");
eq("topThree updates when weights change", T.topThree(stabOnly)[0].ticker !== t3[0].ticker ? 1 : 0, 1);
eq("Top 3 Leaders and On the Come Up boxes are removed; toolbar sits directly above rankings table", (() => { const noPod = !/id="podium"/.test(htmlSrc) && !/id="podH"/.test(htmlSrc) && !/id="comeUpSection"/.test(htmlSrc) && !/id="comeUpGrid"/.test(htmlSrc); const c = htmlSrc.search(/class="row lbTools"/), d = htmlSrc.search(/<table id="tierTable"/); return noPod && c > 0 && c < d ? 1 : 0; })(), 1);
eq("methodology documents style rules", /Style<\/strong> badges describe each fund's numbers in the last 12 weeks, checked in this order/.test(htmlSrc) ? 1 : 0, 1);

// ---- PayRank v10: player card persona explanations ----
const W = (f, sc) => T.personaWhy(f, sc);
eq("why Glass Cannon", W({ yld: 61.64, nav: -26.62, tr: -14.71, cv: 12.39, trend: "down" }, 70.1) === "Earned Glass Cannon with a 61.6% yearly yield and a steep -26.6% price change over the last 12 weeks." ? 1 : 0, 1);
eq("why Heavy Hitter", W({ yld: 57.26, nav: -12.63, tr: -2.55, cv: 35.86, trend: "up" }, 79.8) === "Earned Heavy Hitter with a -2.5% total return and a 57.3% yearly yield over the last 12 weeks." ? 1 : 0, 1);
eq("why High Voltage", W({ yld: 42, nav: -20, tr: -12, cv: 35, trend: "flat" }, 60) === "Earned High Voltage with a 42.0% yearly yield and 65.0% payout stability over the last 12 weeks." ? 1 : 0, 1);
eq("why Clockwork", W({ yld: 31.21, nav: -12.75, tr: -6.74, cv: 4.23, trend: "down" }, 84.9) === "Earned Clockwork with 95.8% payout stability and a contained -12.8% price change over the last 12 weeks." ? 1 : 0, 1);
eq("why Breakout", W({ yld: 41.08, nav: -20.92, tr: -13.2, cv: 19.38, trend: "up" }, 67.8) === "Earned Breakout with payouts trending up and a PayRank score of 67.8 over the last 12 weeks." ? 1 : 0, 1);
eq("why Workhorse", W({ yld: 23.37, nav: -10.27, tr: -5.47, cv: 20.68, trend: "down" }, 78.4) === "Earned Workhorse with a balanced PayRank score of 78.4 over the last 12 weeks." ? 1 : 0, 1);
eq("why Hidden OP", W({ yld: 22, nav: 3, tr: 12, cv: 20, trend: "flat" }, 40) === "Earned Hidden OP with a quiet 22.0% yearly yield, +12.0% total return, and +3.0% price change over the last 12 weeks." ? 1 : 0, 1);
eq("why Ice Cold", W({ yld: 20, nav: -20, tr: -15, cv: 25, trend: "down" }, 40) === "Running Ice Cold with a -15.0% total return and a PayRank score of 40.0 over the last 12 weeks." ? 1 : 0, 1);
eq("why Grey Zone", W({ yld: 20, nav: -8, tr: -4, cv: 20, trend: "down" }, 45) === "Sitting in the Grey Zone with a PayRank score of 45.0 over the last 12 weeks." ? 1 : 0, 1);
eq("why is empty without a score", W({ yld: 20 }, null) === "" ? 1 : 0, 1);
eq("every verified fund explanation names its own persona", vlist.filter(r => T.personaWhy(r, r.score).indexOf(T.PERSONAS[T.getPersona(r, r.score)]) > 0).length, vf.length);
eq("verified explanations avoid abbreviations", vlist.some(r => /\b(12W|CV|NAV|ROC|avg|n\/a)\b/.test(T.personaWhy(r, r.score))) ? 1 : 0, 0);
eq("Weekly Rankings has no Edit column, add/edit form or Restore button", /data-edit-t|data-del-t|tierFormWrap|btnTierReset/.test(htmlSrc) ? 1 : 0, 0);
eq("stat sheet container present", /id="fundView" class="statSheet"/.test(htmlSrc) ? 1 : 0, 1);

// ---- PayRank v14: header tagline + pill, no top Why 12 weeks?, concise tooltips, Price label, Friday close schedule ----
const pos = (re) => htmlSrc.search(re);
eq("v14 DOM order: header(tagline + windowPill + themeToggle) < toolbar < table < dataNote", (() => {
  const a = pos(/<header>/), b = pos(/id="tagline"/), c = pos(/id="windowPill"/), t = pos(/id="themeToggle"/), d = pos(/<\/header>/), g = pos(/class="row lbTools"/), h = pos(/<table id="tierTable"/), i = pos(/id="dataNote"/);
  return a > 0 && a < b && b < c && c < t && t < d && d < g && g < h && h < i ? 1 : 0;
})(), 1);
eq("v14 header includes tagline Weekly-pay ETFs, ranked every Friday.", /id="tagline">Weekly-pay ETFs, ranked every Friday\.</.test(htmlSrc) ? 1 : 0, 1);
eq("header pill shows the date range and not Last 12 Weeks", !!meta.windowLabel && htmlSrc.includes('id="windowPill">' + meta.windowLabel + '<') && htmlSrc.includes('"windowLabel":"' + meta.windowLabel + '"') && !/id="windowPill">[^<]*Last 12 Weeks/.test(htmlSrc) ? 1 : 0, 1);
eq("v14 no top Why 12 weeks? link (kept in FAQ)", !/id="why12Link"|class="whyLink"/.test(htmlSrc) && /<details id="why12w"><summary>Why does PayRank use the last 12 weeks\?<\/summary>/.test(htmlSrc) ? 1 : 0, 1);
eq("v14 no tab bar and no roster-only UI", !/<nav class="tabs"|id="tabTracker"|id="trackerView"|ssAddRoster/.test(htmlSrc) ? 1 : 0, 1);
eq("v14 brand is a home link", /id="brandHome" href="#"/.test(htmlSrc) ? 1 : 0, 1);
eq("v14 no trend pill markup rendered on podium or leaderboard rows", /trendPill\(r\)/.test(htmlSrc) ? 1 : 0, 0);
eq("v14 stat sheet key stats label is 4-Week Payout Trend with exact % versus prior 4 weeks", /stat\("4-Week Payout Trend"/.test(htmlSrc) && /% versus prior 4 weeks/.test(htmlSrc) ? 1 : 0, 1);
const theadSrc = (htmlSrc.match(/<table id="tierTable"><thead>[\s\S]*?<\/thead>/) || [""])[0];
eq("v14 column headings have zero ? icons and no .thInfo buttons", theadSrc.length > 0 && !theadSrc.includes("?") && !/thInfo/.test(htmlSrc) ? 1 : 0, 1);
eq("v14 column header labels carry the tooltip trigger", (theadSrc.match(/class="thTip"/g) || []).length, 12);
eq("v14 column header tooltip hover delay about 450 ms", /HOVER_DELAY = 450/.test(htmlSrc) ? 1 : 0, 1);
eq("v14 Persona tooltips are crisp one-liners (<= 100 chars each)", Object.values(T.PERSONA_MEANS).every(s => s.length <= 100 && !/\b(12W|CV|NAV|ROC|avg|vs\.)\b/.test(s)) ? 1 : 0, 1);
eq("v14 Price label used instead of Current Price in visible UI", !/Current Price/.test(htmlSrc.replace(/\/\/.*/g, "")) ? 1 : 0, 1);
eq("v14 dataNote states Updated every Friday after market close", /Updated every Friday after market close/.test(htmlSrc) ? 1 : 0, 1);
eq("v14 dynamic tierCount element present in toolbar", /id="tierCount"/.test(htmlSrc) ? 1 : 0, 1);
eq("v14 no vs. abbreviation in visible UI text", /\bvs\./.test(htmlSrc.replace(/<script[\s\S]*?<\/script>/g, "")) ? 1 : 0, 0);
eq("v14 quiet one-line footer", /<footer class="footNote">Data tool only — not financial advice\.<\/footer>/.test(htmlSrc) ? 1 : 0, 1);


// ---- PayRank v15: 12-week daily price series & performance chart ----
const dates = T.PAYRANK_DATES;
eq("v15 PAYRANK_DATES exists and has >= 50 trading days", Array.isArray(dates) && dates.length >= 50 ? 1 : 0, 1);
eq("v15 PAYRANK_DATES starts on windowStart and ends on windowEnd", dates[0] === meta.windowStart && dates[dates.length - 1] === meta.windowEnd ? 1 : 0, 1);
eq("v15 every fund has valid prices array matching PAYRANK_DATES length", vf.every(f => Array.isArray(f.prices) && f.prices.length === dates.length && f.prices.every(p => typeof p === "number" && isFinite(p) && p > 0)) ? 1 : 0, 1);
eq("v15 every fund prices[0] matches start and prices[last] matches price", vf.every(f => Math.abs(f.prices[0] - f.start) < 0.001 && Math.abs(f.prices[f.prices.length - 1] - f.price) < 0.001) ? 1 : 0, 1);
let perfMatchOk = true;
for (const f of vf) {
  const s = T.perfSeries(f, dates);
  if (!s || s.points.length !== dates.length) { perfMatchOk = false; break; }
  const first = s.points[0], last = s.points[s.points.length - 1];
  if (Math.abs(first.dollarTotal - 1000) > 0.01 || Math.abs(first.dollarPrice - 1000) > 0.01 || Math.abs(first.dollarPayouts) > 0.01) { perfMatchOk = false; break; }
  if (Math.abs(last.pctTotal - f.tr) > 0.05 || Math.abs(last.pctPrice - f.nav) > 0.05) { perfMatchOk = false; break; }
}
eq("v15 perfSeries end-of-window Total Return and Price Change match tr and nav within 0.05% across all funds", perfMatchOk ? 1 : 0, 1);
eq("v15 performance chart card and toggle present with zero abbreviations", /id="ssPerfSection"/.test(htmlSrc) && /\$1,000 Invested/.test(htmlSrc) && /Percent Change/.test(htmlSrc) && /Cumulative Payouts/.test(htmlSrc) ? 1 : 0, 1);


// ---- PayRank v16: simulated weekly payout reinvestment ----
// Synthetic rising-price fund: start $10 (100 shares), day 2 $10 with $1 payout -> buys 10 shares (110 sh), day 3 $12 -> $1,320 reinvested vs $1,300 cash
const synDates = ["2026-10-01", "2026-10-08", "2026-10-15"];
const synRise = T.perfSeries({ start: 10, prices: [10, 10, 12], hist: [["2026-10-08", 1]], winDates: ["2026-10-08"] }, synDates);
eq("v16 reinvested starts at $1,000, 0%, and 1000/startPrice shares", Math.abs(synRise.points[0].dollarReinvTotal - 1000) < 0.001 && Math.abs(synRise.points[0].pctReinvTotal) < 0.001 && Math.abs(synRise.points[0].reinvShares - 100) < 0.001 ? 1 : 0, 1);
eq("v16 rising-price exact share accumulation (100 -> 110 shares)", synRise.points[2].reinvShares, 110, 0.001);
eq("v16 rising-price reinvested total ($1,320) beats cash total ($1,300)", synRise.points[2].dollarReinvTotal > synRise.points[2].dollarTotal && Math.abs(synRise.points[2].dollarReinvTotal - 1320) < 0.01 ? 1 : 0, 1);
eq("v16 rising-price reinvested % (+32.0%) matches exact math", synRise.points[2].pctReinvTotal, 32, 0.01);

// Synthetic falling-price fund: start $10 (100 shares), day 2 $10 with $1 payout -> buys 10 shares (110 sh), day 3 $8 -> $880 reinvested vs $900 cash
const synFall = T.perfSeries({ start: 10, prices: [10, 10, 8], hist: [["2026-10-08", 1]], winDates: ["2026-10-08"] }, synDates);
eq("v16 falling-price reinvested total ($880) trails cash total ($900)", synFall.points[2].dollarReinvTotal < synFall.points[2].dollarTotal && Math.abs(synFall.points[2].dollarReinvTotal - 880) < 0.01 ? 1 : 0, 1);
eq("v16 falling-price reinvested % (-12.0%) matches exact math", synFall.points[2].pctReinvTotal, -12, 0.01);

// All live verified funds: reinvShares > startShares, all reinvested fields finite
let reinvAllOk = true;
for (const f of vf) {
  const s = T.perfSeries(f, dates);
  const first = s.points[0], last = s.points[s.points.length - 1];
  if (!(last.reinvShares > first.reinvShares)) { reinvAllOk = false; break; }
  if (![last.reinvShares, last.dollarReinvTotal, last.dollarReinvPayouts, last.pctReinvTotal, last.pctReinvPayouts].every(v => typeof v === "number" && isFinite(v))) { reinvAllOk = false; break; }
}
eq("v16 all verified funds accumulate shares and produce finite reinvested series", reinvAllOk ? 1 : 0, 1);
eq("v16 Reinvest Payouts toggle & simulation note present with zero DRIP abbreviation", /id="perfReinvBtn"/.test(htmlSrc) && /Reinvest Payouts/.test(htmlSrc) && /Simulated weekly reinvestment at each payment date's closing price \(payouts not yet paid by the end date stay as cash\); taxes and fees not included\./.test(htmlSrc) && !/\bDRIP\b/.test(htmlSrc) ? 1 : 0, 1);

// ---- PayRank v17: payment-date reinvestment ----
eq("v20 dataVersion format is <window end>-v<n>-<fund count>", /^\d{4}-\d{2}-\d{2}-v\d+-\d+$/.test(meta.dataVersion) && meta.dataVersion === meta.windowEnd + meta.dataVersion.slice(10).replace(/-\d+$/, "") + "-" + vf.length ? 1 : 0, 1);
eq("v20 dataVersion date matches the window end and count matches the fund count", meta.dataVersion.slice(0, 10) + "|" + meta.dataVersion.split("-").pop(), meta.windowEnd + "|" + vf.length);
eq("v20 source file as_of matches the window end", sourcesDocCheck(), 1);
function sourcesDocCheck() { try { return JSON.parse(fs.readFileSync(__dirname + "/data-sources.json", "utf8")).as_of === meta.windowEnd ? 1 : 0; } catch (e) { return 0; } }
const sourcesDoc = JSON.parse(fs.readFileSync(__dirname + "/data-sources.json", "utf8"));
let distN = 0, badPay = 0, srcMismatch = 0;
const dec17Pay18 = new Set();
const srcByTicker = new Map((sourcesDoc.funds || []).map(f => [f.ticker, f]));
for (const f of vf) {
  const src = srcByTicker.get(f.ticker);
  const srcHist = src && Array.isArray(src.hist) ? src.hist : null;
  const srcPays = src && Array.isArray(src.payouts) ? src.payouts : null;
  if (!srcHist || !srcPays || srcHist.length !== (f.hist || []).length || srcPays.length !== srcHist.length) srcMismatch++;
  (f.hist || []).forEach((h, i) => {
    distN++;
    const ex = h[0], pay = h[2];
    if (typeof pay !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(pay) || pay < ex) badPay++;
    if (ex === "2026-12-17" && pay === "2026-12-18") dec17Pay18.add(f.ticker);
    const sh = srcHist && srcHist[i];
    const sp = srcPays && srcPays[i];
    if (!sh || sh[0] !== ex || sh[1] !== h[1] || sh[2] !== pay) srcMismatch++;
    if (!sp || sp.d !== ex || sp.a !== h[1] || sp.pay !== pay) srcMismatch++;
  });
}
eq("v17 every distribution has a payment date on or after its ex-dividend date", badPay === 0 && distN > 0 ? 1 : 0, 1);
eq("v17 data-sources hist and payouts match embedded payment dates", srcMismatch, 0);
eq("v17 every fund lists recent distributions covering every window payout", vf.every(f => Array.isArray(f.hist) && f.hist.length >= 8 && Array.isArray(f.winDates) && f.winDates.every(d => f.hist.some(h => h[0] === d))) ? 1 : 0, 1);
eq("v17 distribution count equals the sum of fund histories and averages at least 10 per fund", distN === vf.reduce((n, f) => n + (f.hist || []).length, 0) && distN >= vf.length * 10 ? 1 : 0, 1);
const latestEx = vf.map(f => (f.hist || []).map(h => h[0]).sort().pop() || "");
const recentCut = new Date(Date.parse(meta.windowEnd + "T00:00:00Z") - 8 * 86400000).toISOString().slice(0, 10);
eq("v17 most funds (>= 80%) have a distribution with an ex-date in the last 8 days of the window", latestEx.filter(d => d >= recentCut && d <= meta.windowEnd).length >= vf.length * 0.8 ? 1 : 0, 1);
eq("v17 every distribution ex-date is on or before the window end", vf.every(f => (f.hist || []).every(h => h[0] <= meta.windowEnd)) ? 1 : 0, 1);

// Payment date after the ex-dividend date buys shares at the later close, so the share count diverges from ex-date reinvestment.
const payLag = T.perfSeries({ start: 10, prices: [10, 10, 12], hist: [["2026-10-08", 1, "2026-10-15"]], winDates: ["2026-10-08"] }, synDates);
eq("v17 payment-date reinvestment diverges from ex-date share count", Math.abs(payLag.points[1].reinvShares - 100) < 0.001 && Math.abs(synRise.points[1].reinvShares - 110) < 0.001 && Math.abs(payLag.points[2].reinvShares - (100 + 100 / 12)) < 0.001 && Math.abs(synRise.points[2].reinvShares - 110) < 0.001 ? 1 : 0, 1);
eq("v17 payment-date terminal value diverges from ex-date reinvestment", Math.abs(payLag.points[2].dollarReinvTotal - 1300) < 0.01 && Math.abs(synRise.points[2].dollarReinvTotal - 1320) < 0.01 ? 1 : 0, 1);

// Ex-date price drop is offset by cash still waiting for the payment date, so total value does not dip.
const dip = T.perfSeries({ start: 10, prices: [10, 9, 9], hist: [["2026-10-08", 1, "2026-10-15"]], winDates: ["2026-10-08"] }, synDates);
eq("v17 ex-date pending cash keeps value smooth", Math.abs(dip.points[1].pendingCash - 100) < 0.01 && Math.abs(dip.points[1].reinvShares - 100) < 0.001 && Math.abs(dip.points[1].dollarReinvTotal - 1000) < 0.01 ? 1 : 0, 1);

// A payment date after the last trading day stays as cash and does not buy shares.
const held = T.perfSeries({ start: 10, prices: [10, 10, 12], hist: [["2026-10-08", 1, "2026-10-20"]], winDates: ["2026-10-08"] }, synDates);
eq("v17 payout after window end stays as pending cash", Math.abs(held.points[2].reinvShares - 100) < 0.001 && Math.abs(held.points[2].pendingCash - 100) < 0.01 && Math.abs(held.points[2].dollarReinvTotal - 1300) < 0.01 && Math.abs(held.points[2].dollarReinvPayouts - 100) < 0.01 ? 1 : 0, 1);

// ---- PayRank v18: additional shares purchased while reinvesting ----
eq("v18 day 1 additional shares are +0.00", Math.abs(synRise.points[0].reinvAddedShares) < 0.001 && Math.abs(synRise.points[0].reinvAddedPct) < 0.001 && Math.abs(synRise.points[0].pendingCash) < 0.001 ? 1 : 0, 1);
eq("v18 rising-price additional shares are +10.00 (+10.0%)", Math.abs(synRise.points[2].reinvAddedShares - 10) < 0.001 && Math.abs(synRise.points[2].reinvAddedPct - 10) < 0.001 ? 1 : 0, 1);
eq("v18 payment-date delay keeps additional shares at zero until the payout is reinvested", Math.abs(payLag.points[1].reinvAddedShares) < 0.001 && Math.abs(payLag.points[2].reinvAddedShares - (100 / 12)) < 0.001 && Math.abs(payLag.points[2].reinvAddedPct - (100 / 12)) < 0.001 ? 1 : 0, 1);
eq("v18 unpaid payout adds no shares and keeps pending cash", Math.abs(held.points[2].reinvAddedShares) < 0.001 && Math.abs(held.points[2].pendingCash - 100) < 0.01 ? 1 : 0, 1);
let addedOk = true;
for (const f of vf) {
  const s = T.perfSeries(f, dates);
  if (!s) { addedOk = false; break; }
  for (let i = 0; i < s.points.length; i++) {
    const pt = s.points[i];
    const added = pt.reinvShares - s.startShares;
    const pct = (pt.reinvShares / s.startShares - 1) * 100;
    if (Math.abs(pt.reinvAddedShares - added) > 1e-6 || Math.abs(pt.reinvAddedPct - pct) > 1e-6 || !isFinite(pt.pendingCash)) { addedOk = false; break; }
    if (i === 0 && (Math.abs(pt.reinvAddedShares) > 1e-6 || Math.abs(pt.pendingCash) > 1e-6)) { addedOk = false; break; }
  }
  if (!addedOk) break;
}
eq("v18 every fund exposes additional shares, share increase, and pending cash", addedOk ? 1 : 0, 1);
eq("v18 share growth copy labels Starting Shares and Ending Shares", /Starting Shares:/.test(htmlSrc) && /Ending Shares:/.test(htmlSrc) && /Additional Shares:/.test(htmlSrc) && /id="perfShareGrowth"/.test(htmlSrc) && /pending payout cash/.test(htmlSrc) && !/\bvs\./.test(htmlSrc.replace(/<script[\s\S]*?<\/script>/g, "")) ? 1 : 0, 1);

const mapped = vf.filter(f => f.u);
const baskets = vf.filter(f => f.u == null);
const uKeys = Object.keys(T.PAYRANK_UNDERLYING || {});
const uniqMapped = [...new Set(mapped.map(f => f.u))].sort();
eq("v18 mapped funds plus basket funds equal the full universe", mapped.length + baskets.length, vf.length);
eq("v18 most funds (>= 60%) map to an underlying ticker", mapped.length >= vf.length * 0.6 ? 1 : 0, 1);
eq("v18 basket funds are a minority", baskets.length < vf.length / 2 ? 1 : 0, 1);
eq("v18 underlying price series keys are exactly the unique mapped underlying tickers", uKeys.slice().sort().join(","), uniqMapped.join(","));
eq("v18 known mappings", vf.find(f => f.ticker === "AMDW").u + "," + vf.find(f => f.ticker === "WNTR").u + "," + vf.find(f => f.ticker === "IWMY").u + "," + String(vf.find(f => f.ticker === "YMAX").u) + "," + String(vf.find(f => f.ticker === "ULTY").u), "AMD,MSTR,IWM,null,null");
let uOk = mapped.every(f => Array.isArray(T.PAYRANK_UNDERLYING[f.u]) && T.PAYRANK_UNDERLYING[f.u].length === dates.length && T.PAYRANK_UNDERLYING[f.u].every(p => typeof p === "number" && p > 0));
uOk = uOk && uKeys.every(k => T.PAYRANK_UNDERLYING[k].length === dates.length);
const srcU = sourcesDoc.underlyingPrices || {};
uOk = uOk && uKeys.every(k => JSON.stringify(srcU[k]) === JSON.stringify(T.PAYRANK_UNDERLYING[k]));
eq("v18 underlying prices match the " + dates.length + " trading days in both files", uOk ? 1 : 0, 1);
const uDivs = T.PAYRANK_UNDERLYING_DIVS || {};
const divUnderlyings = Object.keys(uDivs).filter(t => Array.isArray(uDivs[t]) && uDivs[t].length > 0);
eq("v19 underlying dividend keys all belong to mapped underlyings", Object.keys(uDivs).every(t => uKeys.includes(t)) ? 1 : 0, 1);
// Quarterly payers can go a whole trailing 12-week window without an ex-date (JPM: Oct 6, 2026, then Jan 6, 2027),
// so check each one's stored dividends against the Yahoo Finance ex-dates inside this window instead of assuming one exists.
const { execFileSync } = require("child_process");
const nyDay = ts => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts * 1000));
function yahooDividendExDates(ticker) {
  const url = "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(ticker) + "?range=6mo&interval=1d&events=div";
  let lastErr;
  for (let i = 0; i < 3; i++) {
    try {
      const text = execFileSync("curl", ["-fsSL", "-A", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", url], { encoding: "utf8", timeout: 30000 });
      const r = JSON.parse(text)?.chart?.result?.[0];
      if (!r) throw new Error("no chart result");
      return Object.values(r.events?.dividends || {}).filter(d => d && d.date != null && Number(d.amount) > 0).map(d => ({ ex: nyDay(d.date), amt: Number(d.amount) }));
    } catch (e) { lastErr = e; execFileSync("sleep", [String(2 * (i + 1))]); }
  }
  throw lastErr;
}
for (const t of ["XOM", "JPM", "AAPL", "NVDA", "COST", "TLT"]) {
  if (!uKeys.includes(t)) continue;
  let events = null;
  try { events = yahooDividendExDates(t); } catch (e) { events = null; }
  // The source must answer with this payer's recent history; an empty answer is a failed fetch, not a quarter without a dividend.
  eq("v19 " + t + " dividend source returned its recent ex-dates", events && events.length > 0 ? 1 : 0, 1);
  if (!events) continue;
  const want = [...new Set(events.filter(d => d.ex >= meta.windowStartNext && d.ex <= meta.windowEnd).map(d => d.ex))].sort();
  const got = (Array.isArray(uDivs[t]) ? uDivs[t] : []).map(h => h[0]).sort();
  eq("v19 " + t + " dividends inside the window match the source ex-dates (" + (want.join(" ") || "none") + ")", got.join(" "), want.join(" "));
}
let divBad = 0, divN = 0;
for (const rows of Object.values(uDivs)) {
  for (const h of rows) {
    divN++;
    if (!(h[0] >= meta.windowStartNext && h[0] <= meta.windowEnd && h[1] > 0 && typeof h[2] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(h[2]) && h[2] >= h[0])) divBad++;
  }
}
eq("v19 underlying dividends have payment dates on or after the ex-date", divBad === 0 && divN > 0 ? 1 : 0, 1);
eq("v19 sources match embedded underlying dividends", JSON.stringify(sourcesDoc.underlyingDividends) === JSON.stringify(uDivs) ? 1 : 0, 1);
eq("v19 every dividend-paying underlying's total return exceeds its price-only return", divUnderlyings.length > 0 && divUnderlyings.every(u => {
  const px = T.PAYRANK_UNDERLYING[u];
  const cash = T.underlyingTotalSeries(px, uDivs[u], dates, false);
  const price = T.normalizeUnderlying(px);
  return cash[cash.length - 1].dollar > price[price.length - 1].dollar;
}) ? 1 : 0, 1);
const uDates = ["2026-10-01", "2026-10-08", "2026-10-15"];
const uPx = [100, 100, 110];
const uSame = [["2026-10-08", 1, "2026-10-08"]];
const uCash = T.underlyingTotalSeries(uPx, uSame, uDates, false);
const uReinv = T.underlyingTotalSeries(uPx, uSame, uDates, true);
const uPrice = T.normalizeUnderlying(uPx);
eq("v19 cash underlying total return adds the dividend", Math.abs(uCash[2].dollar - 1110) < 0.01 && uCash[2].dollar > uPrice[2].dollar ? 1 : 0, 1);
eq("v19 same-day reinvestment buys shares before a later price rise", Math.abs(uReinv[2].shares - 10.1) < 0.001 && Math.abs(uReinv[2].dollar - 1111) < 0.01 && uReinv[2].dollar > uCash[2].dollar ? 1 : 0, 1);
const uLag = T.underlyingTotalSeries(uPx, [["2026-10-08", 1, "2026-10-15"]], uDates, true);
eq("v19 payment-date reinvestment holds underlying cash until the pay date", Math.abs(uLag[1].pendingCash - 10) < 0.01 && Math.abs(uLag[1].shares - 10) < 0.001 && Math.abs(uLag[1].dollar - 1010) < 0.01 ? 1 : 0, 1);
eq("v19 payment-date reinvestment settles on the pay date", Math.abs(uLag[2].pendingCash) < 0.01 && Math.abs(uLag[2].dollar - 1110) < 0.01 ? 1 : 0, 1);
const uHeld = T.underlyingTotalSeries(uPx, [["2026-10-08", 1, "2026-10-20"]], uDates, true);
eq("v19 unpaid underlying dividend stays pending cash", Math.abs(uHeld[2].shares - 10) < 0.001 && Math.abs(uHeld[2].pendingCash - 10) < 0.01 && Math.abs(uHeld[2].dollar - 1110) < 0.01 ? 1 : 0, 1);
eq("v19 comparison note counts dividends and drops the price-only disclaimer", /Underlying comparison includes dividends paid during the window \(cash or reinvested to match your toggle\)\./.test(htmlSrc) && !/Dividends paid by the underlying stock are not included/.test(htmlSrc) && /Total Return/.test(htmlSrc) ? 1 : 0, 1);
const norm = T.normalizeUnderlying([100, 80.599]);
eq("v18 underlying normalization starts at $1,000 and 0%", Math.abs(norm[0].dollar - 1000) < 0.001 && Math.abs(norm[0].pct) < 0.001 ? 1 : 0, 1);
eq("v18 underlying normalization scales price change", Math.abs(norm[1].dollar - 805.99) < 0.01 && Math.abs(norm[1].pct - (-19.401)) < 0.01 ? 1 : 0, 1);
const spreadEx = T.compareSpread(747.57, 805.99);
eq("v18 beat or trail spread", Math.abs(spreadEx.diff - (-58.42)) < 0.001 && Math.abs(spreadEx.pct - (-5.842)) < 0.001 ? 1 : 0, 1);
const trendHist = [["2026-01-01", 1], ["2026-01-08", 1], ["2026-01-15", 1], ["2026-01-22", 1], ["2026-01-29", 1.184], ["2026-02-05", 1.184], ["2026-02-12", 1.184], ["2026-02-19", 1.184]];
eq("v18 payout trend from first 4 to last 4", T.windowPayoutTrend(trendHist, null), 18.4, 0.001);
eq("v18 payout trend ignores payouts outside the window", T.windowPayoutTrend(trendHist.concat([["2026-03-01", 9]]), trendHist.map(h => h[0])), 18.4, 0.001);
eq("v18 payout trend is null with fewer than 8 payouts", T.windowPayoutTrend(trendHist.slice(0, 7), null) === null ? 1 : 0, 1);
eq("v18 payout trend is null when the first 4 average is 0", T.windowPayoutTrend([["2026-01-01", 0], ["2026-01-08", 0], ["2026-01-15", 0], ["2026-01-22", 0], ["2026-01-29", 1], ["2026-02-05", 1], ["2026-02-12", 1], ["2026-02-19", 1]], null) === null ? 1 : 0, 1);
eq("v18 payout trend labels", T.payoutTrendText(18.4) + "|" + T.payoutTrendText(-12.3) + "|" + T.payoutTrendText(1.2) + "|" + T.payoutTrendText(5) + "|" + T.payoutTrendText(-5), "+18.4% · Rising|-12.3% · Shrinking|+1.2% · Steady|+5.0% · Rising|-5.0% · Shrinking");
eq("v18 every verified fund has a payout trend", vf.every(f => { const p = T.windowPayoutTrend(f.hist, f.winDates); return typeof p === "number" && isFinite(p); }) ? 1 : 0, 1);

const uSet = [...new Set(vf.map(f => f.u).filter(Boolean))];
eq("v19 every mapped underlying has a company name", uSet.length > 0 && uSet.every(u => typeof T.UNDERLYING_NAMES[u] === "string" && T.UNDERLYING_NAMES[u].trim().length > 0) ? 1 : 0, 1);
const searchHit = (q) => vf.filter(f => T.fundMatchesQuery(f, q)).map(f => f.ticker);
eq("v19 search Roblox finds RBLY", searchHit("Roblox").includes("RBLY") ? 1 : 0, 1);
const costFunds = vf.filter(f => f.u === "COST").map(f => f.ticker);
if (costFunds.length) eq("v19 search Costco finds the COST-linked fund(s)", costFunds.every(t => searchHit("Costco").includes(t)) ? 1 : 0, 1);
else eq("v19 search by underlying company name finds its mapped funds", uSet.every(u => { const nm = T.UNDERLYING_NAMES[u]; const hits = searchHit(nm); return vf.filter(f => f.u === u).every(f => hits.includes(f.ticker)); }) ? 1 : 0, 1);
eq("v19 search Robinhood finds HOOW", searchHit("Robinhood").includes("HOOW") ? 1 : 0, 1);
eq("v19 search MicroStrategy finds WNTR", searchHit("MicroStrategy").includes("WNTR") ? 1 : 0, 1);
eq("v19 search RBLX finds RBLY", searchHit("RBLX").includes("RBLY") ? 1 : 0, 1);
eq("v19 search placeholder", /placeholder="Search ticker, company, or issuer…"/.test(htmlSrc) ? 1 : 0, 1);
eq("v19 search ignores browser autofill", /id="tierSearch"[^>]*autocomplete="off"/.test(htmlSrc) && /id="tierSearch"[^>]*autocorrect="off"/.test(htmlSrc) && /id="tierSearch"[^>]*autocapitalize="off"/.test(htmlSrc) && /id="tierSearch"[^>]*spellcheck="false"/.test(htmlSrc) ? 1 : 0, 1);
const keptU = T.validateBackup({ holdings: [], dists: [], tier: { dataVersion: T.DATA_VERSION, funds: [{ ticker: "RBLY", name: "Weekly pay fund", source: "verified", issuer: "Roundhill", u: "RBLX", tr: 1, nav: 1, cv: 1, yld: 1 }] } });
eq("validateBackup preserves u", keptU.tier.funds[0].u, "RBLX");
const strippedU = T.validateBackup({ holdings: [], dists: [], tier: { dataVersion: T.DATA_VERSION, funds: [{ ticker: "RBLY", name: "Weekly pay fund", source: "verified", issuer: "Roundhill", tr: 1, nav: 1, cv: 1, yld: 1 }] } });
eq("validateBackup leaves a missing underlying null", strippedU.tier.funds[0].u, null);
eq("search still matches Roblox when u was stripped", T.fundMatchesQuery(strippedU.tier.funds[0], "Roblox") ? 1 : 0, 1);
eq("search still matches RBLX when u was stripped", T.fundMatchesQuery(strippedU.tier.funds[0], "RBLX") ? 1 : 0, 1);
const profiles = T.PAYRANK_PROFILES || {};
const underlyings = [...new Set(vf.map(f => f.u).filter(Boolean))];
eq("v20 all " + underlyings.length + " underlyings have a profile", underlyings.length > 0 && underlyings.every(t => profiles[t] && (profiles[t].name || profiles[t].summary)) ? 1 : 0, 1);
eq("stat sheet has no news section", !T.PAYRANK_NEWS && !/function payrankNews|PAYRANK_NEWS|This Week's News|Weekly Brief|Drunk Uncle|Neighbor Karen|News Sentiment|id="ssNews"|fetchYahooSearchNews|fetchNews\(/.test(htmlSrc + "\n" + fs.readFileSync(__dirname + "/scripts/refresh-data.mjs", "utf8")) ? 1 : 0, 1);
eq("page has no external anchors", !/<a\b[^>]*href="https?:/.test(htmlSrc) ? 1 : 0, 1);
eq("v20 full month date", T.fullDate("2026-12-16"), "December 16, 2026");
eq("v20 profiles match the source file", JSON.stringify(sourcesDoc.underlyingProfiles) === JSON.stringify(profiles) ? 1 : 0, 1);
eq("source file does not store a news feed", sourcesDoc.underlyingNews == null ? 1 : 0, 1);


// ---- PayRank v16: On the Come Up turnaround spotlight ----
const cuDates = Array.from({ length: 45 }, (_, i) => "2026-10-" + String(i + 1).padStart(2, "0"));
const mkPrices = (pEarly, pMid, pEnd) => cuDates.map((_, i) => i <= 4 ? pEarly : i <= 24 ? pMid : pEnd);
const synCuRows = [
  // Rank 1 podium leader with huge turnaround -> must be excluded
  { ticker: "TOP1", rank: 1, tier: "S", prices: mkPrices(10, 5, 10), hist: [] },
  // Rank 10 negative recent 4w -> must be excluded even if accel > 0
  { ticker: "NEG4", rank: 10, tier: "C", prices: mkPrices(10, 5, 4.9), hist: [] },
  // Rank 15 non-turnaround accelerator: prior +10% (10->11), recent +50% (11->16.5) => accel +40, NOT a turnaround
  { ticker: "ACCL", rank: 15, tier: "A", prices: mkPrices(10, 11, 16.5), hist: [] },
  // Rank 20 true turnaround: prior -20% (10->8), recent +25% (8->10) => swing +45, IS a turnaround
  { ticker: "TRN1", rank: 20, tier: "B", prices: mkPrices(10, 8, 10), hist: [] },
  // Rank 25 true turnaround with smaller swing (+20) than ACCL (+40): prior -10% (10->9), recent +10% via payout => MUST rank ahead of ACCL!
  { ticker: "TRN2", rank: 25, tier: "B", prices: mkPrices(10, 9, 9), hist: [["2026-10-40", 0.9]] },
];
const synCu = T.comeUpFunds(synCuRows, cuDates);
eq("v16 comeUpFunds prioritizes true turnarounds (prior < 0 -> recent > 0) ahead of non-turnaround accelerators, then fills remaining slot", synCu.map(x => x.fund.ticker).join(","), "TRN1,TRN2,ACCL");
eq("v16 comeUpFunds flags isTurnaround accurately", synCu.map(x => x.isTurnaround ? "1" : "0").join(","), "1,1,0");
eq("v16 comeUpFunds exact swing math for TRN1 (+45.0) and TRN2 (+20.0)", Math.abs(synCu[0].accel - 45) < 0.01 && Math.abs(synCu[1].accel - 20) < 0.01 ? 1 : 0, 1);
const realCu = T.comeUpFunds(vlist, dates);
eq("v16 real universe On the Come Up returns 3 non-podium turnaround climbers (prior < 0, recent > 0)", realCu.length === 3 && realCu.every(x => x.fund.rank > 3 && x.isTurnaround && x.prior4wTr < 0 && x.recent4wTr > 0 && x.accel > 0) ? 1 : 0, 1);
eq("v16 On the Come Up section stripped cleanly from DOM and zero 4W/pts abbreviations", !/id="comeUpSection"/.test(htmlSrc) && !/id="comeUpGrid"/.test(htmlSrc) && !/\b(4W|pts)\b/.test(htmlSrc.replace(/<script[\s\S]*?<\/script>/g, "")) ? 1 : 0, 1);

// ---- PayRank v21: styles, scout notes, pillar cards ----
const coswRow = vlist.find(r => r.ticker === "COSW") || vlist.find(r => r.u && T.PAYRANK_UNDERLYING[r.u]) || vlist[0];
const ymaxRow = vlist.find(r => r.ticker === "YMAX");
const styleCounts = T.styleCounts(vlist);
eq("v21 every style has a mentor guide", T.STYLE_ORDER.length === Object.keys(T.PERSONAS).length && T.STYLE_ORDER.every(k => { const g = T.PERSONA_GUIDE[k]; return g && g.means && g.earns && g.watch && !/\b(vs\.|12W|NAV|CV|DRIP)\b/.test(g.means + g.earns + g.watch); }) ? 1 : 0, 1);
eq("v21 Hidden OP earn rule", T.PERSONA_GUIDE.hidden.earns, "Yearly Yield under 40%, Total Return of +10% or better, and positive Price Change over the last 12 weeks.");
eq("v21 style counts cover every fund", Object.values(styleCounts).reduce((a, b) => a + b, 0), vf.length);
eq("v21 every style filter returns exactly the funds whose persona is that style", T.STYLE_ORDER.every(k => vlist.filter(r => T.styleMatch(r, k)).map(r => r.ticker).sort().join(",") === vlist.filter(r => T.getPersona(r, r.score) === k).map(r => r.ticker).sort().join(",")) ? 1 : 0, 1);
const styleSample = vlist.find(r => r.u) || vlist[0];
const styleSampleKey = T.getPersona(styleSample, styleSample.score);
eq("v21 style filter stacks with a ticker match", vlist.filter(r => T.styleMatch(r, styleSampleKey) && T.fundMatchesQuery(r, styleSample.ticker)).some(r => r.ticker === styleSample.ticker) && vlist.filter(r => T.styleMatch(r, styleSampleKey) && T.fundMatchesQuery(r, styleSample.ticker)).every(r => T.getPersona(r, r.score) === styleSampleKey) ? 1 : 0, 1);
const coswNote = T.scoutNote(coswRow, coswRow);
const uCost = T.underlyingTotalSeries(T.PAYRANK_UNDERLYING[coswRow.u], T.PAYRANK_UNDERLYING_DIVS[coswRow.u] || [], T.PAYRANK_DATES, false);
const costGap = coswRow.tr - uCost[uCost.length - 1].pct;
const costSentence = Math.abs(costGap) < 0.005
  ? "Over these 12 weeks, " + coswRow.ticker + " finished even with holding " + coswRow.u + " (including dividends)."
  : costGap > 0
  ? "Over these 12 weeks, " + coswRow.ticker + " beat holding " + coswRow.u + " (including dividends) by +" + costGap.toFixed(2) + "%."
  : "Over these 12 weeks, simply holding " + coswRow.u + " beat " + coswRow.ticker + " (including dividends) by " + Math.abs(costGap).toFixed(2) + "%.";
eq("v21 " + coswRow.ticker + " scout note includes the underlying comparison", coswNote.length > 20 && coswNote.includes(costSentence) && !/\b(buy|sell|vs\.|12W|NAV|CV|DRIP)\b/.test(coswNote) ? 1 : 0, 1);
const ymaxNote = T.scoutNote(ymaxRow, ymaxRow);
eq("v21 unmapped fund scout note has no underlying comparison", !/including dividends|simply holding/.test(ymaxNote) && ymaxNote.length > 20 ? 1 : 0, 1);
const bareHidden = { ticker: "ZZZ", yld: 22, nav: 3, tr: 12, cv: 20, trend: "flat", score: 40 };
eq("v21 scout note without an underlying ticker", /paid weekly cash/.test(T.scoutNote(bareHidden)) && !/including dividends/.test(T.scoutNote(bareHidden)) ? 1 : 0, 1);
const pillars = T.pillarStats(coswRow, vlist, T.DEFAULT_W);
eq("v21 four pillar cards", pillars.cards.map(c => c.label).join("|"), "Total Return|Price Change|Payout Stability|Yearly Yield");
eq("v21 pillar weights are 40, 30, 20, and 10", pillars.cards.map(c => Math.round(c.maxPts)).join(","), "40,30,20,10");
eq("v21 pillar points sum to the PayRank score", Math.round(pillars.cards.reduce((s, c) => s + c.shown, 0) * 10) / 10, Math.round(coswRow.score * 10) / 10);
eq("v21 pillar ranks and medians stay on the 0 to 100 bar", pillars.cards.every(c => c.rank >= 1 && c.rank <= c.of && c.of === vf.length && c.median >= 0 && c.median <= 100 && (c.norm >= 70 ? c.band === "g70" : c.norm >= 50 ? c.band === "g50" : c.norm >= 30 ? c.band === "g30" : c.band === "g0")) ? 1 : 0, 1);
eq("v21 style filter, style page, and score header are in the page", /id="styleFilter"/.test(htmlSrc) && /id="styleView"/.test(htmlSrc) && !/id="fieldGuide"/.test(htmlSrc) && !/Field Guide/.test(htmlSrc) && /Total Score:/.test(htmlSrc) && /Median/.test(htmlSrc) ? 1 : 0, 1);

// ---- PayRank v23: Beat the Underlying ----
const cashEdges = vlist.map(r => T.fundEdge(r, false)).filter(Boolean);
const reinvEdges = vlist.map(r => T.fundEdge(r, true)).filter(Boolean);
const cashBeat = cashEdges.filter(e => e.edge > 0);
const reinvBeat = reinvEdges.filter(e => e.edge > 0);
eq("v23 cash edge covers every mapped fund", cashEdges.length, mapped.length);
eq("v23 reinvested edge covers every mapped fund", reinvEdges.length, mapped.length);
eq("v23 cash beaters are truly ahead of the underlying", cashBeat.every(e => e.fundPct > e.underlyingPct) ? 1 : 0, 1);
eq("v23 reinvested beaters are truly ahead of the underlying", reinvBeat.every(e => e.fundPct > e.underlyingPct) ? 1 : 0, 1);
eq("v23 baskets have no underlying edge", vlist.filter(r => !r.u).every(r => T.fundEdge(r, false) === null) ? 1 : 0, 1);
eq("v23 edge label uses versus", cashBeat.length && cashBeat.every(e => ("+" + e.edge.toFixed(1) + "% versus " + e.u).indexOf("versus ") > 0 && !/vs\./.test("+" + e.edge.toFixed(1) + "% versus " + e.u)) ? 1 : 0, 1);
eq("v23 screener markup is on the page", /id="beatBtn"/.test(htmlSrc) && /id="beatSummary"/.test(htmlSrc) && /beat-underlying/.test(htmlSrc) && /Edge versus Underlying/.test(htmlSrc) && !/id="lbReinvBtn"/.test(htmlSrc) && /id="perfReinvBtn"/.test(htmlSrc) ? 1 : 0, 1);
eq("v23 page has no external anchor tags", /<a\s[^>]*href\s*=\s*["']https?:/i.test(htmlSrc) ? 1 : 0, 0);
const stripSrc = vf.find(f => f.u && T.PAYRANK_UNDERLYING[f.u]);
const strippedCosw = T.validateBackup({ holdings: [], dists: [], tier: { dataVersion: T.DATA_VERSION, funds: [{ ticker: stripSrc.ticker, name: stripSrc.name, source: "verified", issuer: stripSrc.issuer, price: 40, tr: stripSrc.tr, nav: stripSrc.nav, cv: stripSrc.cv, yld: stripSrc.yld, u: stripSrc.u }] } });
eq("validateBackup drops saved price history", strippedCosw.tier.funds[0].prices == null && strippedCosw.tier.funds[0].hist == null ? 1 : 0, 1);
const recoveredEdge = T.fundEdge(strippedCosw.tier.funds[0], false);
const recoveredTrend = T.payoutTrendOf(strippedCosw.tier.funds[0]);
const liveEdge = T.fundEdge(vlist.find(r => r.ticker === stripSrc.ticker), false);
eq("fundEdge recovers a stripped verified fund", recoveredEdge && liveEdge && recoveredEdge.u === stripSrc.u && Math.abs(recoveredEdge.edge - liveEdge.edge) < 1e-9 ? 1 : 0, 1);
eq("payoutTrendOf recovers a stripped verified fund", recoveredTrend && typeof recoveredTrend.pct === "number" && recoveredTrend.text.indexOf("%") > 0 ? 1 : 0, 1);

// ---- PayRank v24: Rising Payouts screener ----
const risingRows = vlist.filter(r => { const p = T.payoutTrendOf(r); return p && p.rising; });
const steadyRows = vlist.filter(r => { const p = T.payoutTrendOf(r); return p && !p.rising; });
eq("v24 rising matches the stat-sheet Rising label", risingRows.length > 0 && risingRows.every(r => { const p = T.payoutTrendOf(r); return p.pct >= 5 && p.text.indexOf("Rising") > 0; }) ? 1 : 0, 1);
eq("v24 other payout trends are not Rising", steadyRows.every(r => T.payoutTrendOf(r).text.indexOf("Rising") < 0) ? 1 : 0, 1);
const cashBoth = vlist.filter(r => { const e = T.fundEdge(r, false); const p = T.payoutTrendOf(r); return e && e.edge > 0 && p && p.rising; });
const reinvBoth = vlist.filter(r => { const e = T.fundEdge(r, true); const p = T.payoutTrendOf(r); return e && e.edge > 0 && p && p.rising; });
eq("v24 combined cash beaters are rising and ahead", cashBoth.every(r => T.fundEdge(r, false).edge > 0 && T.payoutTrendOf(r).rising) ? 1 : 0, 1);
eq("v24 combined reinvested beaters are rising and ahead", reinvBoth.every(r => T.fundEdge(r, true).edge > 0 && T.payoutTrendOf(r).rising) ? 1 : 0, 1);
eq("v24 rising screener markup", /id="riseBtn"/.test(htmlSrc) && /rising-payouts/.test(htmlSrc) && /payout trend/.test(htmlSrc) ? 1 : 0, 1);

// ---- PayRank Edge Meter ----
const meterTable = T.edgeMeterTable();
const meterRows = meterTable.rows;
eq("edge meter covers every mapped fund", meterRows.length, mapped.length);
eq("edge meter baskets are null", vlist.filter(r => !r.u).every(r => T.edgeMeterOf(r) === null) ? 1 : 0, 1);
eq("edge meter scores stay inside 0 to 100", meterRows.every(r => r.score >= 0 && r.score <= 100 && r.band === T.edgeMeterBand(r.score)) ? 1 : 0, 1);
const meterTop = meterRows[0];
const meterCheck = Math.round((0.3 * meterTop.volN + 0.3 * meterTop.cushionN + 0.2 * meterTop.stabN + 0.2 * meterTop.edgeN) * 10) / 10;
eq("edge meter weighted sum matches the published score", meterTop.score, meterCheck);
eq("edge meter ranks are 1 through " + mapped.length, meterRows.every((r, i) => r.rank === i + 1 && r.of === mapped.length) ? 1 : 0, 1);
eq("edge meter strong setups are 65 or higher", meterRows.filter(r => r.score >= 65).every(r => r.band === "Loaded" || r.band === "Strong Setup") ? 1 : 0, 1);
eq("edge meter recovers a stripped fund", T.edgeMeterOf(strippedCosw.tier.funds[0]) && T.edgeMeterOf(strippedCosw.tier.funds[0]).ticker === stripSrc.ticker ? 1 : 0, 1);
eq("edge meter markup and disclaimer", /id="meterBtn"/.test(htmlSrc) && /edge-meter/.test(htmlSrc) && /Structural setup only — not a prediction or financial advice/.test(htmlSrc) && !/id="lbReinvBtn"/.test(htmlSrc) ? 1 : 0, 1);

// ---- PayRank Dead Man Walking: fund age, size, and trading volume ----
const crPos = v => typeof v === "number" && Number.isFinite(v) && v > 0;
const crAumOk = vf.filter(f => crPos(f.aum)).length, crAdvOk = vf.filter(f => crPos(f.avgDailyDollarVol)).length;
eq("dead man walking: Assets Under Management coverage >= 90% finite positive (" + crAumOk + "/" + vf.length + ")", vf.length > 0 && crAumOk >= vf.length * 0.9 ? 1 : 0, 1);
eq("dead man walking: Average Daily Volume coverage >= 90% finite positive (" + crAdvOk + "/" + vf.length + ")", vf.length > 0 && crAdvOk >= vf.length * 0.9 ? 1 : 0, 1);
const dmMeta = JSON.parse(htmlSrc.match(/function payrankMeta\(\) \{ return (\{.*?\}); \}/)[1]);
const dmAsOf = dmMeta.asOfDate;
const dmAge = f => /^\d{4}-\d{2}-\d{2}$/.test(f.inceptionDate || "") ? Math.round((Date.parse(dmAsOf + "T00:00:00Z") - Date.parse(f.inceptionDate + "T00:00:00Z")) / 86400000) : null;
const dmIsoOk = vf.filter(f => typeof f.inceptionDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(f.inceptionDate) && new Date(f.inceptionDate + "T00:00:00Z").toISOString().slice(0, 10) === f.inceptionDate && f.inceptionDate <= dmAsOf).length;
eq("dead man walking: inception date coverage >= 90% with valid ISO YYYY-MM-DD (" + dmIsoOk + "/" + vf.length + ")", vf.length > 0 && dmIsoOk >= vf.length * 0.9 ? 1 : 0, 1);
const dmAgeBad = vf.filter(f => f.fundAgeDays !== dmAge(f)).map(f => f.ticker);
eq("dead man walking: fundAgeDays equals days from inception to as-of " + dmAsOf + " for every fund", dmAgeBad.length === 0 ? 1 : 0, 1);
const dmRule = f => { const age = dmAge(f); return age !== null && age >= 180 && f.aum !== null && (f.aum < 5_000_000 || (f.aum < 10_000_000 && f.avgDailyDollarVol !== null && f.avgDailyDollarVol < 100_000)); };
const crBad = vf.filter(f => typeof f.closureRisk !== "boolean" || f.closureRisk !== dmRule(f)).map(f => f.ticker);
const crFlagged = vf.filter(f => f.closureRisk === true).length;
eq("dead man walking flag matches age >= 180 days AND (AUM < $5 million OR (AUM < $10 million AND volume < $100,000)) for every fund (" + crFlagged + " flagged)", crBad.length === 0 ? 1 : 0, 1);
if (crBad.length) console.log("  mismatched:", crBad.join(", "));
const dmSrc = JSON.parse(fs.readFileSync(__dirname + "/data-sources.json", "utf8"));
const dmSrcBad = dmSrc.funds.filter(f => f.closureRisk !== dmRule(f) || f.fundAgeDays !== dmAge(f)).map(f => f.ticker);
eq("dead man walking: data-sources.json flags and ages match the same rule", dmSrc.funds.length === vf.length && dmSrcBad.length === 0 && /Dead Man Walking/.test(dmSrc.definitions.closure_risk) && /180 days/.test(dmSrc.definitions.closure_risk) ? 1 : 0, 1);
const dmYoung = vf.filter(f => dmAge(f) !== null && dmAge(f) < 180);
const dmYoungDire = dmYoung.filter(f => f.aum !== null && (f.aum < 5_000_000 || (f.aum < 10_000_000 && f.avgDailyDollarVol !== null && f.avgDailyDollarVol < 100_000)));
eq("dead man walking: funds younger than 180 days are never flagged (" + dmYoung.length + " young, " + dmYoungDire.length + " of them small)", dmYoung.every(f => f.closureRisk === false) ? 1 : 0, 1);
eq("dead man walking: funds with unknown inception date are never flagged", vf.filter(f => dmAge(f) === null).every(f => f.closureRisk === false) ? 1 : 0, 1);
eq("dead man walking: RBLY, CHPY, MRNY, and AMDW are not flagged", ["RBLY", "CHPY", "MRNY", "AMDW"].every(t => { const f = vf.find(x => x.ticker === t); return f && f.closureRisk === false; }) ? 1 : 0, 1);
eq("dead man walking: tier rows carry aum, average daily volume, inception date, age, and the flag", vlist.length > 0 && vlist.filter(r => r.source === "verified").every(r => "aum" in r && "avgDailyDollarVol" in r && "inceptionDate" in r && "fundAgeDays" in r && typeof r.closureRisk === "boolean") ? 1 : 0, 1);
eq("character tags markup: badge, tooltip hook, tag filter, stat sheet facts, and rule note are in the page", /class="charTag /.test(htmlSrc) && /id="tagFilter"/.test(htmlSrc) && /\.charTag\[data-ptip\]/.test(htmlSrc) && /id="ssFundFacts"/.test(htmlSrc) && /"ssAum"/.test(htmlSrc) && /"ssAdv"/.test(htmlSrc) && /"ssInception"/.test(htmlSrc) && /stat\("Assets Under Management", fmtCompactUsd\(r\.aum\)/.test(htmlSrc) && /stat\("Average Daily Volume \(Last 20 Trading Days\)"/.test(htmlSrc) && /stat\("Inception Date", esc\(inceptionText\(r\)\)/.test(htmlSrc) && /"ssRiskCallout"/.test(htmlSrc) && /"ssCharCallout"/.test(htmlSrc) && /id="closureRiskNote"/.test(htmlSrc) ? 1 : 0, 1);
const dmNote = (htmlSrc.match(/<p class="muted" id="closureRiskNote">[\s\S]*?<\/p>/) || [""])[0];
eq("persona rule note documents all 9 personas and Dead Man Walking thresholds", /Dead Man Walking/.test(dmNote) && /Honeypot/.test(dmNote) && /Ronin/.test(dmNote) && /Highlander/.test(dmNote) && /Prodigy/.test(dmNote) && /Kaiju/.test(dmNote) && /Chrono/.test(dmNote) && /Cipher/.test(dmNote) && /Basalt/.test(dmNote) && !/Yield Trap<\/strong>|Rookie<\/strong>|Heavyweight<\/strong>|Cash Cow<\/strong>/.test(dmNote) && /180 days/.test(dmNote) && /under \$5 million/.test(dmNote) && /under \$10 million/.test(dmNote) && /under \$100,000 per day/.test(dmNote) ? 1 : 0, 1);
eq("dead man walking: old Closure Risk label is gone from visible page copy", /Closure Risk/.test(htmlSrc.replace(/\/\*[\s\S]*?\*\//g, "")) ? 1 : 0, 0);
eq("character tags use squared 2px corners and distinct dark/light colors", /\.charTag,\.riskTag\{[^}]*border-radius:2px[^}]*\}/.test(htmlSrc) && /\.charDmw\{[^}]*#f0c14b/.test(htmlSrc) && /:root\[data-theme="light"\]/.test(htmlSrc) ? 1 : 0, 1);

// ---- PayRank Character Tags, Sharp Labels, Theme Toggle, and Banned Copy ----
const tagCounts = T.characterTagCounts(vlist);
eq("personas: all 9 personas are represented across the live fund universe", T.CHARACTER_TAG_ORDER.length === 9 && T.CHARACTER_TAG_ORDER.every(k => tagCounts[k] > 0) ? 1 : 0, 1);
eq("personas: names are exactly the 9-persona roster", T.CHARACTER_TAG_ORDER.map(k => T.CHARACTER_TAGS[k]).join("|"), "Dead Man Walking|Honeypot|Ronin|Highlander|Prodigy|Kaiju|Chrono|Cipher|Basalt");
eq("personas: old persona names (Yield Trap, Rookie, Heavyweight, Cash Cow) are gone from the roster, filter, and rule note", !/(Yield Trap|Rookie|Heavyweight|Cash Cow)/.test(JSON.stringify(T.CHARACTER_TAGS) + dmNote) ? 1 : 0, 1);
eq("personas: Dead Man Walking count matches closureRiskOf exactly", tagCounts.dmw, vlist.filter(r => T.closureRiskOf(r)).length);
eq("personas: priority order DMW > Honeypot > Ronin > Highlander > Prodigy > Kaiju > Chrono > Cipher > Basalt", (() => {
  const synthDmw = { source: "verified", ticker: "WNTR", name: "Short Fund", fundAgeDays: 200, aum: 3e6, avgDailyDollarVol: 50000, yld: 95, nav: -40, tr: 10, cv: 10, tier: "S", trendChangePct: 30 };
  const synthHp = { source: "verified", ticker: "XXXX", name: "Inverse Fund", fundAgeDays: 200, aum: 8e8, avgDailyDollarVol: 1e7, yld: 75, nav: -30, tr: -20, cv: 20, tier: "C", trendChangePct: 0 };
  const synthRn = { source: "verified", ticker: "FIAT", name: "YieldMax Short COIN Option Income Strategy ETF", fundAgeDays: 300, aum: 6e7, avgDailyDollarVol: 1e6, yld: 60, nav: 5, tr: 20, cv: 10, tier: "S", trendChangePct: 0 };
  const synthRnName = { source: "verified", ticker: "ZZZZ", name: "Some Bear Income ETF", fundAgeDays: 300, aum: 6e7, avgDailyDollarVol: 1e6, yld: 20, nav: -5, tr: -3, cv: 40, tier: "C", trendChangePct: 0 };
  const synthHl = { source: "verified", ticker: "CVNY", name: "YieldMax CVNA Option Income Strategy ETF", fundAgeDays: 300, aum: 3e7, avgDailyDollarVol: 6e5, yld: 60, nav: 3, tr: 18, cv: 22, tier: "S", trendChangePct: 0 };
  const synthPr = { source: "verified", ticker: "YSPC", name: "YieldMax SPCX Option Income Strategy ETF", fundAgeDays: 90, aum: 6e8, avgDailyDollarVol: 8e6, yld: 30, nav: -5, tr: 1, cv: 40, tier: "A", trendChangePct: 0 };
  const synthKj = { source: "verified", ticker: "CHPY", name: "YieldMax Semiconductor Portfolio Option Income ETF", fundAgeDays: 300, aum: 6e8, avgDailyDollarVol: 8e6, yld: 30, nav: -12, tr: -6, cv: 40, tier: "B", trendChangePct: 25 };
  const synthCh = { source: "verified", ticker: "AVGW", name: "Roundhill AVGO WeeklyPay ETF", fundAgeDays: 300, aum: 8e7, avgDailyDollarVol: 1e6, yld: 30, nav: -4, tr: 4, cv: 40, tier: "A", trendChangePct: 25 };
  const synthCi = { source: "verified", ticker: "BRKC", name: "YieldMax BRK.B Option Income Strategy ETF", fundAgeDays: 300, aum: 3e7, avgDailyDollarVol: 5e5, yld: 20, nav: -3, tr: 8, cv: 40, tier: "A", trendChangePct: 0 };
  const synthBa = { source: "verified", ticker: "WEEK", name: "Roundhill Weekly T-Bill ETF", fundAgeDays: 300, aum: 8e7, avgDailyDollarVol: 1e6, yld: 4, nav: -1, tr: 1, cv: 18, tier: "S", trendChangePct: 0 };
  const synthNone = { source: "verified", ticker: "AAPW", name: "Roundhill AAPL WeeklyPay ETF", fundAgeDays: 300, aum: 8e7, avgDailyDollarVol: 1e6, yld: 30, nav: -8, tr: -2, cv: 35, tier: "B", trendChangePct: 5 };
  const got = [synthDmw, synthHp, synthRn, synthRnName, synthHl, synthPr, synthKj, synthCh, synthCi, synthBa, synthNone].map(f => String(T.getCharacterTag(f)));
  return got.join("|") === "dmw|honeypot|ronin|ronin|highlander|prodigy|kaiju|chrono|cipher|basalt|null" ? 1 : 0;
})(), 1);
{
  const personaCounts = T.characterTagCounts(vlist);
  const untagged = vlist.filter(r => !T.getCharacterTag(r)).length;
  eq("personas: distribution sums to every live fund", T.CHARACTER_TAG_ORDER.reduce((a, k) => a + personaCounts[k], 0) + untagged, vlist.length);
  eq("personas: Ronin is exactly the 6 inverse/short funds (WNTR FIAT DIPS SLTY YQQQ CRSH)", vlist.filter(r => T.getCharacterTag(r) === "ronin").map(r => r.ticker).sort().join(" "), "CRSH DIPS FIAT SLTY WNTR YQQQ");
  eq("personas: no Dead Man Walking fund carries another persona", vlist.filter(r => T.closureRiskOf(r)).every(r => T.getCharacterTag(r) === "dmw") ? 1 : 0, 1);
}
eq("character tags: every tagged fund has a non-empty plain-English tooltip without banned abbreviations", vlist.filter(r => T.getCharacterTag(r)).every(r => { const tip = T.characterTagTip(r); return tip.length > 20 && !/\b(Sep|Dec|12W|CV|NAV|ROC|sh|avg|Ann\.|n\/a|vs\.)\b|\bEst\./i.test(tip); }) ? 1 : 0, 1);
eq("boring labels eliminated: zero All-Rounder, Steady Anchor, Rising Contender, Cold Streak, or Middle of the Pack", !/(All-Rounder|Steady Anchor|Rising Contender|Cold Streak|Middle of the Pack)/.test(htmlSrc) ? 1 : 0, 1);
eq("banned copy and privacy strings absent from index.html", !/(Ty Yamaguchi|ty-yamaguchi|Kauai|Friday drinks|Making dividends REALLY pay|\bhose\b)/i.test(htmlSrc) ? 1 : 0, 1);
eq("data version matches the live window end and fund count", dmMeta.dataVersion === meta.windowEnd + "-v24-" + vf.length && meta.dataVersion === dmMeta.dataVersion ? 1 : 0, 1);

// ---- Smooth Scale & Liquidity Debuff ----
{
  const mk = (aum, vol, age) => ({ source: "verified", aum, avgDailyDollarVol: vol, fundAgeDays: age });
  const pen = (aum, vol, age) => T.scaleDebuffOf(mk(aum, vol, age)).debuffPts;
  eq("scale debuff: zero penalty at $25M AUM and $250K/day volume (mature)", pen(25e6, 25e4, 400), 0, 1e-9);
  eq("scale debuff: zero penalty well above $25M AUM and $250K/day volume", pen(1e9, 2e7, 900), 0, 1e-9);
  eq("scale debuff: zero penalty at full scale for a young fund", pen(25e6, 25e4, 30), 0, 1e-9);
  eq("scale debuff: every real fund at $25M+ AUM and $250K+/day has zero penalty", vlist.filter(r => r.aum >= 25e6 && r.avgDailyDollarVol >= 25e4).every(r => r.debuffPts === 0) ? 1 : 0, 1);
  const c1 = Math.abs(pen(4.99e6, 3e5, 400) - pen(5.01e6, 3e5, 400));
  const c2 = Math.abs(pen(5e6, 4.99e4, 400) - pen(5e6, 5.01e4, 400));
  const c3 = Math.abs(pen(1e6, 2e4, 179.9) - pen(1e6, 2e4, 180.1));
  const c4 = Math.abs(pen(1e6, 2e4, 89.9) - pen(1e6, 2e4, 90.1));
  const c5 = Math.abs(pen(9.99e6, 9.9e4, 400) - pen(10.01e6, 10.1e4, 400));
  console.log("  continuity diffs:", [c1, c2, c3, c4, c5].map(x => x.toFixed(4)).join(", "));
  eq("scale debuff: no cliff, $4.99M vs $5.01M AUM differs by < 0.1 pts", c1 < 0.1 ? 1 : 0, 1);
  eq("scale debuff: no cliff, $49.9K vs $50.1K/day volume differs by < 0.1 pts", c2 < 0.1 ? 1 : 0, 1);
  eq("scale debuff: no cliff, 179.9d vs 180.1d differs by < 0.1 pts", c3 < 0.1 ? 1 : 0, 1);
  eq("scale debuff: no cliff, 89.9d vs 90.1d differs by < 0.1 pts", c4 < 0.1 ? 1 : 0, 1);
  eq("scale debuff: no cliff around old $10M / $100K lines differs by < 0.1 pts", c5 < 0.1 ? 1 : 0, 1);
  eq("scale debuff: tiny mature fund at floors takes the full 25 pts", pen(5e5, 1e4, 400), 25, 1e-9);
  eq("scale debuff: tiny fund 90 days old or younger takes at most 12 pts", pen(5e5, 1e4, 60), 12, 1e-9);
  eq("scale debuff: penalty grows as AUM shrinks (monotonic)", pen(20e6, 3e5, 400) < pen(10e6, 3e5, 400) && pen(10e6, 3e5, 400) < pen(2e6, 3e5, 400) ? 1 : 0, 1);
  eq("scale debuff: every live fund is present on the tier list", vlist.length === vf.length && vlist.length === meta.fundCount && vlist.every(r => /^[SABCDF]$/.test(r.tier)) ? 1 : 0, 1);
  eq("scale debuff: zero Dead Man Walking funds in S-Tier or A-Tier", vlist.filter(r => T.closureRiskOf(r) && (r.tier === "S" || r.tier === "A")).length, 0);
  eq("scale debuff: effective score = raw score - debuff (clamped at 0)", vlist.every(r => Math.abs(r.score - Math.max(0, r.rawScore - r.debuffPts)) < 1e-9) ? 1 : 0, 1);
  const byRank = vlist.slice().sort((a, b) => a.rank - b.rank);
  eq("scale debuff: leaderboard rank follows effective score, tiers stay in order", byRank.every((r, i) => r.rank === i + 1 && (i === 0 || byRank[i - 1].score >= r.score - 1e-9)) && byRank.every((r, i) => i === 0 || "SABCDF".indexOf(byRank[i - 1].tier) <= "SABCDF".indexOf(r.tier)) ? 1 : 0, 1);
  eq("scale debuff: methodology keeps one understated sentence about the scale and liquidity adjustment", /<p class="muted" id="scaleDebuffNote">Smaller, thinly traded funds take a smooth scale and liquidity adjustment to their PayRank score\.<\/p>/.test(htmlSrc) ? 1 : 0, 1);
  eq("scale debuff: no debuff pill, cue, or callout markup remains in index.html", !/debuffCue|ssDebuffCallout|tierCapCallout|debuffCueHtml|debuffCallout/.test(htmlSrc) ? 1 : 0, 1);
}

// ---- Weekly snapshots, archive, sitemap, and deep-dive cross-links ----
{
  const snapRoot = __dirname + "/snapshots";
  const dates = fs.existsSync(snapRoot) ? fs.readdirSync(snapRoot).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort() : [];
  eq("snapshots: dated editions exist", dates.length > 0 ? 1 : 0, 1);
  eq("snapshots: archive and stylesheet exist", fs.existsSync(snapRoot + "/index.html") && fs.existsSync(snapRoot + "/snapshots.css") ? 1 : 0, 1);
  const archive = fs.existsSync(snapRoot + "/index.html") ? fs.readFileSync(snapRoot + "/index.html", "utf8") : "";
  const newestFirst = dates.slice().reverse();
  eq("snapshots: archive lists every edition newest first", newestFirst.every((d, i) => archive.indexOf('href="' + d + '/"') >= 0 && (i === 0 || archive.indexOf('href="' + newestFirst[i - 1] + '/"') < archive.indexOf('href="' + d + '/"'))) ? 1 : 0, 1);
  eq("snapshots: archive nav includes Rankings, Snapshots, and Deep Dives", /href="\.\.\/"[^>]*>Rankings</.test(archive) && /Snapshots/.test(archive) && /Deep Dives/.test(archive) ? 1 : 0, 1);
  const sitemap = fs.existsSync(__dirname + "/sitemap.xml") ? fs.readFileSync(__dirname + "/sitemap.xml", "utf8") : "";
  eq("sitemap: covers home, deep dives, snapshots, and every dated page", /https:\/\/maxhopium\.github\.io\/payrank\//.test(sitemap) && /\/deep-dives\//.test(sitemap) && /\/snapshots\//.test(sitemap) && dates.every(d => sitemap.indexOf("/snapshots/" + d + "/") >= 0) ? 1 : 0, 1);
  const deepDates = fs.existsSync(__dirname + "/deep-dives") ? fs.readdirSync(__dirname + "/deep-dives").filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && fs.existsSync(__dirname + "/deep-dives/" + d + "/index.html")) : [];
  eq("sitemap: every deep dive post is listed", deepDates.every(d => sitemap.indexOf("/deep-dives/" + d + "/") >= 0) ? 1 : 0, 1);
  const banned = /(Ty Yamaguchi|ty-yamaguchi|Kauai|Friday drinks|Making dividends REALLY pay|\bhose\b)/i;
  dates.forEach(date => {
    const htmlPath = snapRoot + "/" + date + "/index.html";
    const jsonPath = snapRoot + "/" + date + "/data.json";
    const html = fs.existsSync(htmlPath) ? fs.readFileSync(htmlPath, "utf8") : "";
    let data = null;
    try { data = JSON.parse(fs.readFileSync(jsonPath, "utf8")); } catch (e) { data = null; }
    eq("snapshot " + date + ": valid HTML structure", /<!DOCTYPE html>/i.test(html) && /<html[\s>]/.test(html) && /<h1[\s>]/.test(html) && /rel="canonical"/.test(html) && /name="description"/.test(html) && /payrank_theme/.test(html) && /id="themeToggle"/.test(html) && /Not financial advice/.test(html) ? 1 : 0, 1);
    let ld = null;
    const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    try { ld = ldMatch ? JSON.parse(ldMatch[1]) : null; } catch (e) { ld = null; }
    const graph = ld && (ld["@graph"] || [ld]);
    eq("snapshot " + date + ": JSON-LD Dataset and ItemList parse", !!(graph && graph.some(x => x["@type"] === "Dataset") && graph.some(x => x["@type"] === "ItemList" && Array.isArray(x.itemListElement) && x.itemListElement.length > 0)) ? 1 : 0, 1);
    eq("snapshot " + date + ": data.json matches rendered fund count", !!(data && data.fundCount > 0 && data.funds && data.funds.length === data.fundCount && html.indexOf(String(data.fundCount) + " funds") >= 0) ? 1 : 0, 1);
    const deepExists = fs.existsSync(__dirname + "/deep-dives/" + date + "/index.html");
    const hasDeep = html.indexOf("../../deep-dives/" + date + "/") >= 0;
    eq("snapshot " + date + ": deep-dive cross-link present only when the folder exists", deepExists === hasDeep ? 1 : 0, 1);
    eq("snapshot " + date + ": no banned copy or personal identifiers", !banned.test(html) && !(data && banned.test(JSON.stringify(data))) ? 1 : 0, 1);
    eq("snapshot " + date + ": no outbound anchor links", /<a\s[^>]*href\s*=\s*["']https?:/i.test(html) ? 1 : 0, 0);
  });
  eq("index.html header includes Snapshots next to Deep Dives", /id="snapshotsLink" href="snapshots\/">Snapshots</.test(htmlSrc) && /id="deepDivesLink"/.test(htmlSrc) ? 1 : 0, 1);
  const ddIndex = fs.readFileSync(__dirname + "/deep-dives/index.html", "utf8");
  eq("deep-dives index lists every published post newest first", deepDates.slice().reverse().every((d, i, arr) => ddIndex.indexOf('href="' + d + '/"') >= 0 && (i === 0 || ddIndex.indexOf('href="' + arr[i - 1] + '/"') < ddIndex.indexOf('href="' + d + '/"'))) ? 1 : 0, 1);
  deepDates.forEach(date => {
    const post = fs.readFileSync(__dirname + "/deep-dives/" + date + "/index.html", "utf8");
    eq("deep dive " + date + ": breadcrumb date matches the folder", post.indexOf("<span>" + date + "</span>") >= 0 ? 1 : 0, 1);
    eq("deep dive " + date + ": Snapshots nav is present", /snapshots\//.test(post) && />Snapshots</.test(post) ? 1 : 0, 1);
    if (dates.indexOf(date) >= 0) eq("deep dive " + date + ": links to its snapshot", post.indexOf("snapshots/" + date + "/") >= 0 ? 1 : 0, 1);
    eq("deep dive " + date + ": no banned copy or personal identifiers", !banned.test(post) ? 1 : 0, 1);
  });
}

// ---------- Special payouts: left out of Payout Stability only (scripts/special-payouts.cjs) ----------
{
  const SP = require("./scripts/special-payouts.cjs");
  const spCv = (amts) => { if (amts.length < 2) return null; const m = amts.reduce((s, x) => s + x, 0) / amts.length; return Math.sqrt(amts.reduce((s, x) => s + (x - m) ** 2, 0) / (amts.length - 1)) / m * 100; };
  const toDivs = (rows) => rows.map((r) => ({ ex: r[0], amt: r[1] }));
  const regularCv = (rows) => { const f = SP.detectSpecialPayouts(toDivs(rows)); return spCv(rows.slice(-12).filter((r) => !f.has(r[0])).map((r) => r[1])); };
  eq("special payout threshold is 3.5x", SP.SPECIAL_MULTIPLE, 3.5);
  eq("special payout lookback is 8 regular payouts", SP.SPECIAL_LOOKBACK, 8);
  eq("special payout needs 4 earlier regular payouts", SP.SPECIAL_MIN_PRIOR, 4);

  // Fixture: MRNY distributions from StockAnalysis (stockanalysis.com/etf/mrny/dividend/), fetched in the Jan 1, 2027 refresh for the
  // Oct 8 - Dec 31, 2026 window; price $33.00 on Dec 31, 2026 and $39.67 on Oct 8, 2026 (Yahoo Finance).
  const MRNY = [["2026-10-15",0.8112],["2026-10-22",0.8851],["2026-10-29",0.5394],["2026-11-05",0.7297],["2026-11-12",0.7273],["2026-11-19",0.5259],["2026-11-27",0.5551],["2026-12-03",1.2407],["2026-12-10",1.1697],["2026-12-17",1.0612],["2026-12-24",1.2451],["2026-12-31",4.7349]];
  const mf = SP.detectSpecialPayouts(toDivs(MRNY));
  eq("MRNY: exactly one special payout flagged", mf.size, 1);
  eq("MRNY: Dec 31, 2026 $4.7349 payout is the special", mf.has("2026-12-31") && mf.get("2026-12-31").amt === 4.7349 ? 1 : 0, 1);
  eq("MRNY: special is about 5.29x its trailing median", mf.get("2026-12-31").multiple, 5.29, 0.01);
  eq("MRNY: stability with the special left out (100 - CV)", 100 - regularCv(MRNY), 67.74, 0.01);
  eq("MRNY: old stability with the special included was 3.09", 100 - spCv(MRNY.map((r) => r[1])), 3.09, 0.01);
  const mLast4 = MRNY.slice(-4).reduce((s, r) => s + r[1], 0) / 4;
  eq("MRNY: yearly yield still counts the special at its actual amount", mLast4 * 52 / 33 * 100, 323.46, 0.01);
  const mWin = MRNY.reduce((s, r) => s + r[1], 0);
  eq("MRNY: total return still counts the special cash", ((33 + mWin) / 39.67 - 1) * 100, 19.05, 0.01);

  // Fixture: VAIC, the steadiest payer on Dec 31, 2026 (StockAnalysis): nothing flagged, stability unchanged.
  const VAIC = [["2026-10-15",0.045],["2026-10-22",0.044],["2026-10-29",0.044],["2026-11-05",0.043],["2026-11-12",0.043],["2026-11-19",0.042],["2026-11-27",0.042],["2026-12-03",0.044],["2026-12-10",0.044],["2026-12-17",0.043],["2026-12-24",0.043],["2026-12-31",0.043]];
  eq("VAIC (steady): nothing flagged", SP.detectSpecialPayouts(toDivs(VAIC)).size, 0);
  eq("VAIC (steady): stability identical to the plain 12-payout CV", regularCv(VAIC), spCv(VAIC.map((r) => r[1])), 1e-9);
  eq("VAIC (steady): stability 97.95", 100 - regularCv(VAIC), 97.95, 0.01);

  // Fixtures: the two most volatile regular payers on Dec 31, 2026 (StockAnalysis). Payouts swing up to 2.75x and 2.79x
  // their trailing median but are ordinary weekly payouts and must not be flagged.
  const DIPS = [["2026-10-15",0.2023],["2026-10-22",0.1891],["2026-10-29",0.212],["2026-11-05",0.2987],["2026-11-12",0.4314],["2026-11-19",0.5611],["2026-11-27",0.7021],["2026-12-03",0.5909],["2026-12-10",0.7784],["2026-12-17",0.728],["2026-12-24",0.3914],["2026-12-31",0.4132]];
  const WMTI = [["2026-10-14",0.07],["2026-10-20",0.0703],["2026-10-27",0.0947],["2026-11-03",0.1149],["2026-11-10",0.1096],["2026-11-17",0.1252],["2026-11-24",0.2852],["2026-12-01",0.1216],["2026-12-08",0.1177],["2026-12-15",0.1023],["2026-12-22",0.1053],["2026-12-29",0.0877]];
  eq("DIPS (volatile, regular): nothing flagged", SP.detectSpecialPayouts(toDivs(DIPS)).size, 0);
  eq("DIPS (volatile, regular): stability 53.74 unchanged", 100 - regularCv(DIPS), 53.74, 0.01);
  eq("WMTI (volatile, regular): nothing flagged", SP.detectSpecialPayouts(toDivs(WMTI)).size, 0);
  eq("WMTI (volatile, regular): stability 52.12 unchanged", 100 - regularCv(WMTI), 52.12, 0.01);

  // Edge: too few earlier payouts to judge. A jump after only 3 payouts is never flagged.
  const few = [["2026-12-03",0.10],["2026-12-10",0.10],["2026-12-17",0.10],["2026-12-24",1.00]];
  eq("too few payouts (3 earlier): not flagged", SP.detectSpecialPayouts(toDivs(few)).size, 0);
  const four = [["2026-11-26",0.10]].concat(few);
  eq("4 earlier payouts: a 10x payout is flagged", SP.detectSpecialPayouts(toDivs(four)).size, 1);
  eq("empty history: nothing flagged", SP.detectSpecialPayouts([]).size, 0);
  const atLine = [["2026-11-26",0.1],["2026-12-03",0.1],["2026-12-10",0.1],["2026-12-17",0.1],["2026-12-24",0.35]];
  eq("exactly 3.5x is not flagged (must be more than 3.5x)", SP.detectSpecialPayouts(toDivs(atLine)).size, 0);
  const chain = [["2026-11-05",0.1],["2026-11-12",0.1],["2026-11-19",0.1],["2026-11-26",0.1],["2026-12-03",1.0],["2026-12-10",1.0],["2026-12-17",0.1]];
  eq("flagged payouts never feed later medians", SP.detectSpecialPayouts(toDivs(chain)).size, 2);

  // Live data invariants for whatever week is embedded.
  const vfs = T.verifiedFunds();
  let cvOk = 0, yldOk = 0, trOk = 0, spOk = 0, spCount = 0;
  vfs.forEach((f) => {
    const sp = T.specialPayoutsOf(f), spd = sp.map((s) => s[0]);
    const last12 = f.hist.slice(-12);
    const want = spCv(last12.filter((h) => spd.indexOf(h[0]) < 0).map((h) => h[1]));
    if (Math.abs(f.cv - Math.round(want * 100) / 100) < 0.011) cvOk++;
    const l4 = last12.slice(-4).reduce((s, h) => s + h[1], 0) / 4;
    if (Math.abs(f.yld - l4 * 52 / f.price * 100) < 0.02) yldOk++;
    const ws = f.hist.filter((h) => f.winDates.indexOf(h[0]) >= 0).reduce((s, h) => s + h[1], 0);
    if (Math.abs(f.tr - ((f.price + ws) / f.start - 1) * 100) < 0.02) trOk++;
    sp.forEach((s) => { spCount++; if (s[3] > SP.SPECIAL_MULTIPLE && f.hist.some((h) => h[0] === s[0] && h[1] === s[1])) spOk++; });
  });
  eq("every fund: Payout Stability leaves out only its flagged special payouts", cvOk, vfs.length);
  eq("every fund: Yearly Yield keeps special payouts at their actual amount", yldOk, vfs.length);
  eq("every fund: Total Return keeps special payout cash", trOk, vfs.length);
  eq("every special payout is above 3.5x and matches a real payout in history", spOk, spCount);

  // Marker: small, labeled, and only on funds with a special payout.
  const withSp = vfs.find((f) => T.specialPayoutsOf(f).length), without = vfs.find((f) => !T.specialPayoutsOf(f).length);
  if (withSp) {
    const b = T.specialBadge(withSp);
    eq("special payout marker has an accessible label", /class="spMark"/.test(b) && /aria-label="Special payout: \$/.test(b) && /role="img"/.test(b) ? 1 : 0, 1);
    eq("special payout marker tooltip says it still counts in Total Return and Yearly Yield", /still counted in Total Return and Yearly Yield/.test(T.specialPayoutTip(withSp)) ? 1 : 0, 1);
  }
  if (without) eq("no marker on a fund without a special payout", T.specialBadge(without), "");
  eq("methodology explains the special payout rule", /id="specialPayoutNote"[^]*3\.5× the median of the 8 regular weekly payouts/.test(htmlSrc) ? 1 : 0, 1);

  // Frozen Jan 1, 2027 edition: MRNY recovers once its year-end special is left out of Payout Stability.
  try {
    const snap = JSON.parse(fs.readFileSync(__dirname + "/snapshots/2027-01-01/data.json", "utf8"));
    const m = snap.funds.find((x) => x.ticker === "MRNY");
    eq("Jan 1, 2027 edition: MRNY stability 67.74 with the special left out", m.payoutStabilityPct, 67.74, 0.01);
    eq("Jan 1, 2027 edition: MRNY yearly yield 323.46% still includes the special", m.annualizedYieldPct, 323.46, 0.01);
    eq("Jan 1, 2027 edition: MRNY back in the top 10", m.rank <= 10 ? 1 : 0, 1);
  } catch (e) { eq("Jan 1, 2027 edition snapshot readable: " + e.message, 0, 1); }
}

console.log("\n" + passes + " passed, " + fails + " failed");
process.exit(fails ? 1 : 0);
