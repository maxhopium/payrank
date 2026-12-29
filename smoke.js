// PayRank v14 headless smoke test via Chrome DevTools Protocol. Run: node smoke.js
const { spawn } = require("child_process");
const fs = require("fs");
const port = 9400 + Math.floor(Math.random() * 400);
const chrome = spawn("google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=" + port, "--user-data-dir=/tmp/payrank-smoke-" + port, "about:blank"], { stdio: "ignore" });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let targets;
  for (let i = 0; i < 40; i++) { try { targets = await (await fetch("http://127.0.0.1:" + port + "/json")).json(); break; } catch (e) { await sleep(250); } }
  const page = targets.find(t => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pending = {}; const errors = [];
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id && pending[d.id]) { pending[d.id](d); delete pending[d.id]; }
    if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errors.push(JSON.stringify(d.params.args));
    if (d.method === "Log.entryAdded" && d.params.entry.level === "error") errors.push(d.params.entry.text);
  };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pending[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  let navSeq = 0;
  const bust = (u) => u + (u.includes("?") ? "&" : "?") + "smoke=" + (++navSeq);
  const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
  await send("Runtime.enable"); await send("Page.enable"); await send("Log.enable");
  const url = "file://" + __dirname + "/index.html";
  const results = [];
  const check = (name, ok, extra) => results.push((ok ? "PASS " : "FAIL ") + name + (extra !== undefined ? " (" + extra + ")" : ""));
  const shot = async (file, full = false) => { const s = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: full }); fs.writeFileSync(__dirname + "/" + file, Buffer.from(s.result.data, "base64")); };
  const tickers = () => ev("[...document.querySelectorAll('#tierTable tbody tr:not(.moreRow)')].map(r => r.children[2].querySelector('.pcTick').textContent)");
  const TIP = "(() => { const p = document.getElementById('tipPop'); if (!p || p.hidden) return JSON.stringify({ shown: false }); const r = p.getBoundingClientRect(); return JSON.stringify({ shown: true, text: p.textContent.trim(), left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), vw: window.innerWidth, vh: window.innerHeight, inside: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight }); })()";
  const tipAbbr = t => !/\b(Sep|Dec|12W|CV|NAV|ROC|sh|avg|Ann\.|n\/a|vs\.)\b|\bEst\./i.test(t);
  const mouse = async (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1 });
  const center = async (sel) => JSON.parse(await ev("(() => { const e = document.querySelector(" + JSON.stringify(sel) + "); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2]); })()"));

  // ---------- Desktop 1280x800 ----------
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url }); await sleep(800);
  await ev("localStorage.clear()"); await send("Page.navigate", { url }); await sleep(900);

  const UNI = JSON.parse(await ev("(() => { const T = window.EtfTracker; const vf = T.verifiedFunds(); const vl = T.buildTierList({ holdings: [], dists: [], tier: { funds: vf } }, T.DEFAULT_W, 'pct'); const mapped = vf.filter(f => f.u).length; const styleRows = {}; T.STYLE_ORDER.forEach(k => { styleRows[k] = vl.filter(r => T.styleMatch(r, k) && r.score != null).sort((a, b) => b.score - a.score || (a.ticker < b.ticker ? -1 : 1)); }); const hidden = styleRows.hidden; const key = hidden.length ? 'hidden' : (T.STYLE_ORDER.find(k => styleRows[k].length) || 'hidden'); const styleList = styleRows[key] || []; const mappedOk = r => r.u && T.PAYRANK_UNDERLYING && T.PAYRANK_UNDERLYING[r.u]; const pick = hidden.find(mappedOk) || hidden[0] || styleList.find(mappedOk) || vl.find(mappedOk) || vl[0]; const filterFund = (hidden.length ? hidden : styleList).find(r => r.ticker === pick.ticker) || (hidden.length ? hidden : styleList)[0] || pick; const q = filterFund.ticker; const pool = hidden.length ? hidden : styleList; const searchExpect = vl.filter(r => pool.includes(r) && T.fundMatchesQuery(r, q)).map(r => r.ticker); return JSON.stringify({ n: vf.length, mapped, label: T.PAYRANK_META.windowLabel, hiddenCount: hidden.length, hiddenTicks: hidden.map(r => r.ticker), key, styleName: T.PERSONAS[key], styleTicks: styleList.map(r => r.ticker), styleTop: styleList.length ? styleList[0].ticker : null, pick: pick.ticker, pickU: pick.u || null, pickPersona: T.PERSONAS[T.getPersona(pick, pick.score)] || '', iwmyTrend: (() => { const v = vf.find(f => f.ticker === 'IWMY'); if (!v) return null; let p = v.trendChangePct != null && isFinite(v.trendChangePct) ? Number(v.trendChangePct) : null; if (p == null && v.hist && v.hist.length >= 8) { const a = v.hist.slice(-8).map(d => Number(d[1])); const prev = a.slice(0, 4).reduce((x, y) => x + y, 0) / 4, last = a.slice(4).reduce((x, y) => x + y, 0) / 4; p = prev > 0 ? (last / prev - 1) * 100 : null; } return p == null ? null : (p > 0 ? '+' : p < 0 ? '-' : '') + Math.abs(p).toFixed(1) + '% versus prior 4 weeks'; })(), filterKey: hidden.length ? 'hidden' : key, filterQuery: q, searchExpect }); })()"));
  check("title is PayRank", await ev("document.title") === "PayRank — Weekly-Pay ETF Rankings", await ev("document.title"));
  check("header brand is PayRank", await ev("document.querySelector('h1').textContent.trim()") === "PayRank");
  check("header tagline is Weekly-pay ETFs, ranked every Friday.", await ev("document.getElementById('tagline').textContent.trim()") === "Weekly-pay ETFs, ranked every Friday.");
  check("home page has zero external links", await ev("document.querySelectorAll('a[href^=\"http\"]').length === 0"));
  check("header date pill shows " + UNI.label + " without Last 12 Weeks", await ev("(() => { const h = document.querySelector('header').getBoundingClientRect(), p = document.getElementById('windowPill').getBoundingClientRect(), b = document.querySelector('.brandGroup').getBoundingClientRect(); const t = document.getElementById('windowPill').textContent.trim(); return p.top >= h.top && p.bottom <= h.bottom + 2 && p.left >= b.right - 2 && t === " + JSON.stringify(UNI.label) + " && !/Last 12 Weeks/.test(t); })()"));
  check("no top Why 12 weeks? link (kept in FAQ)", await ev("!document.getElementById('why12Link') && !!document.getElementById('why12w')"));
  check("no tab bar or roster view", await ev("!document.querySelector('.tabs') && !document.getElementById('tabTracker') && !document.getElementById('trackerView') && !/Your Roster/i.test(document.body.innerText)"));

  const tkAll = await tickers();
  const liveBtns = JSON.parse(await ev("(() => JSON.stringify({ beat: document.getElementById('beatBtn').textContent.trim(), rise: document.getElementById('riseBtn').textContent.trim() }))()"));
  check("full universe loaded (>=140 weekly-pay ETFs)", tkAll.length >= 140, tkAll.length);
  check("QLDY excluded from table", !tkAll.includes("QLDY"));
  check("core weekly payers present (IWMY, WDTE, XDTE, AMDW, NVDW)", ["IWMY","WDTE","XDTE","AMDW","NVDW"].every(t => tkAll.includes(t)));
  check("zero blank issuers in rendered table rows", await ev("[...document.querySelectorAll('#tierTable tbody tr')].every(r => (r.querySelector('.iss')?.textContent || '').trim().length > 0)"));
  check("tierCount shows total weekly-pay ETFs", await ev("document.getElementById('tierCount').textContent.trim()") === "Showing " + tkAll.length + " weekly-pay ETFs", await ev("document.getElementById('tierCount').textContent.trim()"));
  check("Top 3 Leaders and On the Come Up boxes are removed from DOM", await ev("!document.getElementById('podium') && !document.getElementById('podH') && !document.getElementById('comeUpSection') && !document.getElementById('comeUpGrid')"));
  check("dataNote says Updated every Friday after market close", await ev("/Updated every Friday after market close/.test(document.getElementById('dataNote').textContent)"));
  check("no Current Price anywhere in visible rankings text", await ev("!/Current Price/i.test(document.body.innerText)"));
  check("no abbreviations (vs., 12W, CV, NAV, ROC, avg) in visible rankings text", await ev("!/\b(vs\.|12W|CV|NAV|ROC|avg)\b/.test(document.body.innerText)"));
  check("1280px: zero horizontal overflow", await ev("document.documentElement.scrollWidth <= window.innerWidth"), await ev("document.documentElement.scrollWidth + '/' + window.innerWidth"));

  // Above-the-fold check at 1280x800: opens straight into clean tier list with search & filters
  const fold = JSON.parse(await ev("(() => { const tb = document.querySelector('.lbTools').getBoundingClientRect(); const rows = [...document.querySelectorAll('#tierTable tbody tr')].slice(0, 5).map(r => r.getBoundingClientRect().bottom); return JSON.stringify({ tbTop: Math.round(tb.top), tbBottom: Math.round(tb.bottom), row5Bottom: Math.round(rows[4] || 9999) }); })()"));
  check("1280x800: filter toolbar and top 5 ranked rows sit cleanly above the fold", fold.tbTop < 140 && fold.row5Bottom < 600, JSON.stringify(fold));

  await ev("document.getElementById('beatBtn').click()"); await sleep(250);
  const beatCash = JSON.parse(await ev("(() => { const rows = [...document.querySelectorAll('#tierTable tbody tr')]; const badges = rows.map(r => (r.querySelector('.edgeBadge') || {}).textContent || ''); const T = window.EtfTracker; const funds = T.buildTierList({ holdings: [], dists: [], tier: { funds: T.verifiedFunds() } }, T.DEFAULT_W, 'pct'); const byTicker = Object.fromEntries(funds.map(f => [f.ticker, f])); const ok = rows.every(r => { const tk = r.querySelector('.pcTick').textContent; const edge = T.fundEdge(byTicker[tk], false); return edge && edge.edge > 0 && badges.some(b => b.includes('versus ' + edge.u)); }); const summary = document.getElementById('beatSummary').textContent; return JSON.stringify({ hash: location.hash, n: rows.length, btn: document.getElementById('beatBtn').textContent.trim(), summary, ok, links: document.querySelectorAll('a[href^=\"http\"]').length, abbr: /\\bvs\\./.test(document.getElementById('tierTable').innerText + summary), overflow: document.documentElement.scrollWidth > window.innerWidth }); })()"));
  check("1280px Beat the Underlying lists only funds ahead on cash total return", beatCash.hash === "#beat-underlying" && beatCash.ok && beatCash.n > 0 && beatCash.btn === "Beat the Underlying · " + beatCash.n && beatCash.summary.includes(beatCash.n + " of " + UNI.mapped + " single-company funds") && beatCash.links === 0 && !beatCash.abbr && !beatCash.overflow, JSON.stringify(beatCash));
  await ev("document.getElementById('beatClear').click()"); await sleep(200);
  check("clearing Beat the Underlying restores the full list", await ev("location.hash === '' && document.querySelectorAll('#tierTable tbody tr').length === " + tkAll.length + " && document.getElementById('beatSummary').hidden"));
  await ev("document.getElementById('riseBtn').click()"); await sleep(250);
  const riseOnly = JSON.parse(await ev("(() => { const rows = [...document.querySelectorAll('#tierTable tbody tr')]; const T = window.EtfTracker; const funds = T.buildTierList({ holdings: [], dists: [], tier: { funds: T.verifiedFunds() } }, T.DEFAULT_W, 'pct'); const byTicker = Object.fromEntries(funds.map(f => [f.ticker, f])); const ok = rows.every(r => { const tk = r.querySelector('.pcTick').textContent; const p = T.payoutTrendOf(byTicker[tk]); const badge = (r.querySelector('.trendBadge') || {}).textContent || ''; return p && p.rising && p.text.includes('Rising') && badge === (p.pct > 0 ? '+' : '') + p.pct.toFixed(1) + '% payout trend'; }); return JSON.stringify({ hash: location.hash, n: rows.length, btn: document.getElementById('riseBtn').textContent.trim(), summary: document.getElementById('beatSummary').textContent, ok, links: document.querySelectorAll('a[href^=\"http\"]').length, abbr: /\\b(vs\\.|12W|NAV|CV)\\b/.test(document.getElementById('beatSummary').textContent + document.getElementById('riseBtn').textContent) }); })()"));
  check("1280px Rising Payouts lists only Rising payout trends", riseOnly.hash === "#rising-payouts" && riseOnly.ok && riseOnly.n > 0 && riseOnly.btn === "Rising Payouts · " + riseOnly.n && riseOnly.summary.includes("grew their weekly payouts") && riseOnly.links === 0 && !riseOnly.abbr, JSON.stringify(riseOnly));
  await ev("document.getElementById('beatBtn').click()"); await sleep(250);
  const riseBeat = JSON.parse(await ev("(() => { const rows = [...document.querySelectorAll('#tierTable tbody tr')]; const T = window.EtfTracker; const funds = T.buildTierList({ holdings: [], dists: [], tier: { funds: T.verifiedFunds() } }, T.DEFAULT_W, 'pct'); const byTicker = Object.fromEntries(funds.map(f => [f.ticker, f])); const ok = rows.every(r => { const tk = r.querySelector('.pcTick').textContent; const p = T.payoutTrendOf(byTicker[tk]); const e = T.fundEdge(byTicker[tk], false); return p && p.rising && e && e.edge > 0; }); return JSON.stringify({ hash: location.hash, n: rows.length, summary: document.getElementById('beatSummary').textContent, ok, links: document.querySelectorAll('a[href^=\"http\"]').length }); })()"));
  check("1280px Rising Payouts stacks with Beat the Underlying on cash total return", riseBeat.hash === "#beat-underlying+rising-payouts" && riseBeat.ok && riseBeat.summary.includes("beat their underlying and grew their weekly payouts") && riseBeat.links === 0, JSON.stringify(riseBeat));
  await ev("document.getElementById('beatClear').click()"); await sleep(200);
  check("clearing both screeners restores all funds", await ev("location.hash === '' && document.querySelectorAll('#tierTable tbody tr').length === " + tkAll.length + " && document.getElementById('beatSummary').hidden && document.getElementById('riseBtn').getAttribute('aria-pressed') === 'false'"));
  await ev("document.getElementById('meterBtn').click()"); await sleep(250);
  const meterOnly = JSON.parse(await ev("(() => { const rows = [...document.querySelectorAll('#tierTable tbody tr')]; const T = window.EtfTracker; const ok = rows.every(r => { const tk = r.querySelector('.pcTick').textContent; const m = T.edgeMeterOf({ ticker: tk }); const badge = (r.querySelector('.meterBadge') || {}).textContent || ''; return m && m.score >= 65 && badge === m.score.toFixed(1) + ' · ' + m.band; }); const scores = rows.map(r => parseFloat((r.querySelector('.meterBadge') || {}).textContent)); const sorted = scores.every((n, i) => i === 0 || scores[i - 1] >= n); return JSON.stringify({ hash: location.hash, n: rows.length, btn: document.getElementById('meterBtn').textContent.trim(), summary: document.getElementById('beatSummary').textContent, ok, sorted, links: document.querySelectorAll('a[href^=\"http\"]').length, abbr: /\\b(vs\\.|12W|NAV|CV)\\b/.test(document.getElementById('beatSummary').textContent) }); })()"));
  check("1280px Edge Meter lists setups of 65 or higher", meterOnly.hash === "#edge-meter" && meterOnly.ok && meterOnly.sorted && meterOnly.n > 0 && meterOnly.btn === "Edge Meter · " + meterOnly.n && meterOnly.summary.includes("Structural setup only") && meterOnly.links === 0 && !meterOnly.abbr, JSON.stringify(meterOnly));
  await ev("document.getElementById('beatBtn').click()"); await sleep(200);
  check("1280px Edge Meter stacks with Beat the Underlying", await ev("location.hash === '#beat-underlying+edge-meter' && document.querySelectorAll('#tierTable tbody tr').length > 0 && document.getElementById('beatSummary').textContent.includes('Edge Meter')"));
  const meterTicker = await ev("document.querySelector('#tierTable .pcTick').textContent");
  await ev("location.hash = '#fund/' + " + "document.querySelector('#tierTable .pcTick').textContent"); await sleep(350);
  const meterSheet = JSON.parse(await ev("(() => { const card = document.getElementById('edgeMeterCard'); const text = card ? card.innerText : ''; return JSON.stringify({ ok: !!card && /\\/ 100/.test(text) && new RegExp('of " + UNI.mapped + "').test(text) && text.includes('Underlying Volatility') && text.includes('Weekly Payout Cushion') && text.includes('Payout Stability') && text.includes('Recent Edge') && text.includes('versus') && text.includes('Structural setup only — not a prediction or financial advice.') && !/\\b(vs\\.|12W|CV|NAV)\\b/.test(text) && document.querySelectorAll('a[href^=\"http\"]').length === 0 && document.documentElement.scrollWidth <= window.innerWidth, text: text.slice(0, 240) }); })()"));
  check("1280px stat sheet shows the Edge Meter gauge", meterSheet.ok, meterSheet.text + " " + meterTicker);
  await ev("document.getElementById('ssBack').click()"); await sleep(200);
  await ev("document.getElementById('beatClear').click()"); await sleep(150);

  check("no trend arrows rendered on table", await ev("document.querySelectorAll('#tierTable .trPill').length === 0"));

  // Search & Tier filter + dynamic tierCount
  await ev("{ const s = document.getElementById('tierSearch'); s.value = 'Roundhill'; s.dispatchEvent(new Event('input')); }");
  await sleep(150);
  const rhCount = (await tickers()).length;
  check("search filters full universe (Roundhill) and updates tierCount", rhCount >= 20 && rhCount < tkAll.length && await ev("document.getElementById('tierCount').textContent.trim()") === "Showing " + rhCount + " of " + tkAll.length + " weekly-pay ETFs", rhCount);
  await ev("{ const s = document.getElementById('tierSearch'); s.value = ''; s.dispatchEvent(new Event('input')); const f = document.getElementById('tierFilter'); f.value = 'S'; f.dispatchEvent(new Event('change')); }");
  await sleep(150);
  const sCount = (await tickers()).length;
  check("tier S filter works and updates tierCount", sCount >= 10 && sCount < tkAll.length && await ev("document.getElementById('tierCount').textContent.trim()") === "Showing " + sCount + " of " + tkAll.length + " weekly-pay ETFs", sCount);
  await ev("{ const f = document.getElementById('tierFilter'); f.value = ''; f.dispatchEvent(new Event('change')); }");
  await sleep(150);
  await ev("{ const s = document.getElementById('tierSearch'); s.value = 'Roblox'; s.dispatchEvent(new Event('input')); }");
  await sleep(150);
  const robloxHits = await tickers();
  check("search Roblox shows RBLY", robloxHits.includes("RBLY") && robloxHits.length < tkAll.length && robloxHits.length > 0, robloxHits.join(","));
  await ev("{ const s = document.getElementById('tierSearch'); s.value = ''; s.dispatchEvent(new Event('input')); }");
  await sleep(150);
  check("clearing search restores the full universe", (await tickers()).length === tkAll.length, await ev("document.getElementById('tierCount').textContent.trim()"));
  await ev("(() => { const key = 'weeklyPayEtfTracker.v1'; const raw = JSON.parse(localStorage.getItem(key)); raw.tier.dataVersion = window.EtfTracker.DATA_VERSION; raw.tier.funds.forEach(f => { delete f.u; }); localStorage.setItem(key, JSON.stringify(raw)); })()");
  await send("Page.navigate", { url }); await sleep(900);
  await ev("{ const s = document.getElementById('tierSearch'); s.value = 'Roblox'; s.dispatchEvent(new Event('input')); }");
  await sleep(150);
  const staleRoblox = await tickers();
  check("reloaded stale localStorage without u still finds RBLY for Roblox", staleRoblox.includes("RBLY") && staleRoblox.length > 0 && staleRoblox.length < tkAll.length, staleRoblox.join(","));
  await ev("localStorage.clear()");
  await send("Page.navigate", { url }); await sleep(900);
  await send("Page.navigate", { url }); await sleep(900);
  const returnVisit = JSON.parse(await ev("(() => JSON.stringify({ beat: document.getElementById('beatBtn').textContent.trim(), rise: document.getElementById('riseBtn').textContent.trim() }))()"));
  await ev("{ const s = document.getElementById('tierSearch'); s.value = 'Roblox'; s.dispatchEvent(new Event('input')); }");
  await sleep(150);
  const returnRoblox = await tickers();
  check("returning visit keeps Beat the Underlying at " + liveBtns.beat.split("· ")[1] + ", Rising Payouts at " + liveBtns.rise.split("· ")[1] + ", and Roblox search", returnVisit.beat === liveBtns.beat && returnVisit.rise === liveBtns.rise && /· \d+$/.test(returnVisit.beat) && /· \d+$/.test(returnVisit.rise) && returnRoblox.includes("RBLY"), JSON.stringify(returnVisit) + " " + returnRoblox.join(","));
  await ev("{ const s = document.getElementById('tierSearch'); s.value = ''; s.dispatchEvent(new Event('input')); }");
  await sleep(100);

  // Column header tooltips: zero ? icons, ~450ms hover delay, crisp one-liners
  check("column header tooltip labels with zero ? icons", await ev("[...document.querySelectorAll('#tierTable thead .thTip')].length === 12 && !document.querySelector('#tierTable thead').innerText.includes('?')"));
  let c = await center("#tierTable thead .thTip[data-tip=tr]");
  await mouse("mouseMoved", c[0], c[1]);
  await sleep(150);
  let tipEarly = JSON.parse(await ev(TIP));
  check("header tooltip does NOT pop immediately at 150ms", !tipEarly.shown);
  await sleep(420);
  let tip = JSON.parse(await ev(TIP));
  check("header tooltip opens after ~450ms delay, inside viewport, crisp one-liner", tip.shown && tip.inside && tip.text.length <= 70 && tipAbbr(tip.text), JSON.stringify(tip));
  await mouse("mouseMoved", 10, 10);
  await sleep(150);
  check("header tooltip hides on mouse leave", !JSON.parse(await ev(TIP)).shown);

  // Persona badge tooltip: crisp one-liner
  c = await center("#tierTable tbody .persona[data-ptip]");
  await mouse("mouseMoved", c[0], c[1]);
  await sleep(150);
  tip = JSON.parse(await ev(TIP));
  check("persona badge tooltip is a crisp one-liner inside viewport", tip.shown && tip.inside && tip.text.length <= 70 && tipAbbr(tip.text), JSON.stringify(tip));
  await mouse("mouseMoved", 10, 10);
  await sleep(100);

  // Stat sheet checks (#fund/IWMY)
  await ev("location.hash = '#fund/IWMY'"); await sleep(350);
  check("stat sheet opens for #fund/IWMY", await ev("!document.getElementById('fundView').hidden && document.getElementById('ssTicker').textContent.trim() === 'IWMY'"));
    check("stat sheet uses Price label (never Current Price)", await ev("!/Current Price/i.test(document.getElementById('fundView').innerText) && document.querySelector('.ssPrice').textContent.trim().startsWith('Price $')"));
    check("stat sheet shows 4-Week Payout Trend with exact % versus prior 4 weeks", await ev("document.getElementById('fundView').textContent.includes('4-Week Payout Trend') && document.getElementById('fundView').textContent.includes(" + JSON.stringify(UNI.iwmyTrend || '~') + ")"));
  check("stat sheet renders SVG payout chart and 12-row payout history table", await ev("document.querySelectorAll('#fundView svg.ssChart rect').length >= 12 && document.querySelectorAll('#ssHist tbody tr').length === 12"));
  check("1280px stat sheet: zero horizontal overflow", await ev("document.documentElement.scrollWidth <= window.innerWidth"));
  // v15: 12-Week Performance SVG chart on #fund/IWMY (1280px)
  check("1280px IWMY: performance chart renders 3 series (2 polylines + stepped payout path + baseline + shaded band)", await ev("document.querySelectorAll('#perfSvg polyline').length === 2 && document.querySelectorAll('#perfSvg path').length === 2 && document.querySelectorAll('#perfSvg polygon').length === 1"));
  check("1280px IWMY: default mode is $1,000 Invested with readout & legend and zero abbreviations", await ev("(() => { const t = document.getElementById('ssPerfSection').innerText; return document.querySelector('.perfBtn[data-perf-mode=dollar]').classList.contains('active') && t.includes('Share Value') && t.includes('Cumulative Payouts') && t.includes('Total Value') && t.includes('$1,000 Baseline') && !/\b(Sep|Oct|Nov|Dec|12W|NAV|CV|vs\.)\b/.test(t); })()"));
  await shot("preview-stat-sheet.png", false);
  // Test hover readout moves to an earlier date. The Edge Meter gauge sits above the chart, so scroll it into the viewport first.
  await ev("document.getElementById('perfSvg').scrollIntoView({ block: 'center' })");
  await sleep(80);
  const svgBox = JSON.parse(await ev("(() => { const r = document.getElementById('perfSvg').getBoundingClientRect(); return JSON.stringify({ left: r.left, top: r.top, width: r.width, height: r.height }); })()"));
  const beforeDate = await ev("document.querySelector('#perfReadout .perfDate').textContent.trim()");
  await mouse("mouseMoved", svgBox.left + svgBox.width * 0.25, svgBox.top + svgBox.height * 0.5);
  await sleep(100);
  const hoverDate = await ev("document.querySelector('#perfReadout .perfDate').textContent.trim()");
  check("1280px IWMY: hovering chart updates crosshair readout to earlier date", hoverDate !== beforeDate && hoverDate.length > 5, beforeDate + " -> " + hoverDate);
  await mouse("mouseMoved", 5, 5);
  await sleep(100);
  // Switch to Percent Change toggle
  await ev("document.querySelector('.perfBtn[data-perf-mode=pct]').click()");
  await sleep(150);
  check("1280px IWMY: Percent Change toggle switches readout, Y-axis, and legend", await ev("(() => { const t = document.getElementById('ssPerfSection').innerText; return document.querySelector('.perfBtn[data-perf-mode=pct]').classList.contains('active') && t.includes('Price Change') && t.includes('Total Return') && t.includes('0% Baseline') && !/\b(Sep|Oct|Nov|Dec)\b/.test(t); })()"));
  // Switch back to $1,000 Invested and verify #fund/WNTR too
  await ev("document.querySelector('.perfBtn[data-perf-mode=dollar]').click()");
  await sleep(100);
  await ev("location.hash = '#fund/WNTR'"); await sleep(350);
  check("1280px WNTR: performance chart renders cleanly with zero overflow", await ev("document.querySelectorAll('#perfSvg polyline').length === 2 && document.querySelector('#perfReadout').innerText.includes('Total Value') && document.documentElement.scrollWidth <= window.innerWidth"));
  // v16: Reinvest Payouts toggle on #fund/WNTR (rising price) at 1280px
  check("1280px WNTR: Reinvest Payouts off shows Starting Shares equal to Ending Shares", await ev("(() => { const t = document.getElementById('perfShareGrowth').textContent.replace(/\\s+/g, ' ').trim(); const m = t.match(/Starting Shares: ([0-9.]+) · Ending Shares: ([0-9.]+)/); return document.getElementById('perfReinvBtn').getAttribute('aria-pressed') === 'false' && !document.getElementById('perfReinvNote') && !document.getElementById('perfAddedShares') && m && m[1] === m[2] && !/Additional Shares/.test(t); })()"));
  await ev("document.getElementById('perfReinvBtn').click()");
  await sleep(150);
    const wntrReinvInfo = JSON.parse(await ev("(() => { const n = document.getElementById('perfReinvNote'); const note = n ? n.textContent : ''; const t = document.getElementById('ssPerfSection').innerText; return JSON.stringify({ pressed: document.getElementById('perfReinvBtn').getAttribute('aria-pressed'), hasTot: t.includes('Total Value (Reinvested)'), hasPay: t.includes('Reinvested Payouts'), hasSh: t.includes('Shares'), hasNote: !!n, hasPayDate: note.includes(\"payment date's closing price\"), hasCash: note.includes('stay as cash'), hasDrip: /\\bDRIP\\b/.test(note), abbr: /\\b(vs\\.|12W|NAV|CV|ROC|avg)\\b/.test(note) }); })()"));
  check("1280px WNTR: Reinvest Payouts ON updates readout, legend, shares, and simulation note", wntrReinvInfo.pressed === "true" && wntrReinvInfo.hasTot && wntrReinvInfo.hasPay && wntrReinvInfo.hasSh && wntrReinvInfo.hasNote && !wntrReinvInfo.hasDrip, JSON.stringify(wntrReinvInfo));
  check("v17 reinvest note uses payment date closing price, unpaid payouts stay as cash, and zero abbreviations", wntrReinvInfo.hasPayDate && wntrReinvInfo.hasCash && !wntrReinvInfo.hasDrip && !wntrReinvInfo.abbr, JSON.stringify(wntrReinvInfo));
  const shareGrowth = JSON.parse(await ev("(() => { const norm = s => (s || '').replace(/\\s+/g, ' ').trim(); const growth = document.getElementById('perfShareGrowth'); const added = document.getElementById('perfAddedShares'); const endEl = document.getElementById('perfEndShares'); const startEl = document.getElementById('perfStartShares'); const f = window.EtfTracker.verifiedFunds().find(x => x.ticker === 'WNTR'); const s = window.EtfTracker.perfSeries(f, window.EtfTracker.PAYRANK_DATES); const end = s.points[s.points.length - 1]; const fmtSh = n => (n < 0 ? '-' : '+') + Math.abs(n).toFixed(2); const fmtPct = n => (n < 0 ? '-' : '+') + Math.abs(n).toFixed(1) + '%'; const fmtCash = n => (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); let expect = 'Starting Shares: ' + s.startShares.toFixed(2) + ' · Additional Shares: ' + fmtSh(end.reinvAddedShares) + ' (' + fmtPct(end.reinvAddedPct) + ') · Ending Shares: ' + end.reinvShares.toFixed(2); if (end.pendingCash > 0.005) expect += ' · ' + fmtCash(end.pendingCash) + ' pending payout cash'; const addedExpect = 'Additional Shares: ' + fmtSh(end.reinvAddedShares) + ' (' + fmtPct(end.reinvAddedPct) + ')'; const text = norm(growth && growth.textContent) + ' ' + norm(added && added.textContent) + ' ' + norm(startEl && startEl.textContent) + ' ' + norm(endEl && endEl.textContent); return JSON.stringify({ growth: norm(growth && growth.textContent), expect, match: norm(growth && growth.textContent) === expect, added: norm(added && added.textContent), addedExpect, addedMatch: norm(added && added.textContent) === addedExpect, start: norm(startEl && startEl.textContent), end: norm(endEl && endEl.textContent), startMatch: norm(startEl && startEl.textContent) === 'Starting Shares: ' + s.startShares.toFixed(2), endMatch: norm(endEl && endEl.textContent) === 'Ending Shares: ' + end.reinvShares.toFixed(2), abbr: /\\b(vs\\.|12W|NAV|CV|ROC|DRIP|avg|sh)\\b/.test(text), overflow: document.documentElement.scrollWidth > window.innerWidth }); })()"));
  check("1280px WNTR: Starting Shares, Additional Shares, and Ending Shares are labeled", shareGrowth.match && shareGrowth.addedMatch && shareGrowth.startMatch && shareGrowth.endMatch && !shareGrowth.abbr && !shareGrowth.overflow, JSON.stringify(shareGrowth));
  const endAdded = shareGrowth.added;
  await ev("document.getElementById('perfSvg').scrollIntoView({ block: 'center' })");
  const growthBox = JSON.parse(await ev("(() => { const r = document.getElementById('perfSvg').getBoundingClientRect(); return JSON.stringify({ left: r.left, top: r.top, width: r.width, height: r.height }); })()"));
  await mouse("mouseMoved", growthBox.left + 2, growthBox.top + growthBox.height * 0.5);
  await sleep(100);
  const earlyAdded = await ev("document.getElementById('perfAddedShares').textContent.replace(/\\s+/g, ' ').trim()");
  const earlyShare = await ev("(() => { const norm = s => (s || '').replace(/\\s+/g, ' ').trim(); return JSON.stringify({ added: norm(document.getElementById('perfAddedShares') && document.getElementById('perfAddedShares').textContent), cur: norm(document.getElementById('perfShares') && document.getElementById('perfShares').textContent), end: !!document.getElementById('perfEndShares'), start: norm(document.getElementById('perfStartShares') && document.getElementById('perfStartShares').textContent) }); })()");
  const earlyInfo = JSON.parse(earlyShare);
  check("1280px WNTR: hovering an earlier date shows Shares and Additional Shares +0.00", earlyInfo.added !== endAdded && earlyInfo.added === "Additional Shares: +0.00 (+0.0%)" && /^Shares: /.test(earlyInfo.cur) && !earlyInfo.end && earlyInfo.start === shareGrowth.start, JSON.stringify(earlyInfo));
  await mouse("mouseMoved", 5, 5);
  await sleep(80);
  await shot("preview-stat-sheet-reinvest.png", false);
  // Switch to Percent Change while Reinvest Payouts stays ON
  await ev("document.querySelector('.perfBtn[data-perf-mode=pct]').click()");
  await sleep(150);
  check("1280px WNTR: Percent Change keeps Reinvest Payouts ON and shows Total Return (Reinvested)", await ev("(() => { const t = document.getElementById('ssPerfSection').innerText; return document.getElementById('perfReinvBtn').getAttribute('aria-pressed') === 'true' && t.includes('Total Return (Reinvested)') && t.includes('Reinvested Payouts') && t.includes('0% Baseline') && !!document.getElementById('perfReinvNote'); })()"));
  // Switch back to $1,000 Invested, test IWMY with Reinvest Payouts ON, then reset OFF
  await ev("document.querySelector('.perfBtn[data-perf-mode=dollar]').click()");
  await sleep(100);
  await ev("location.hash = '#fund/IWMY'"); await sleep(300);
  check("1280px IWMY: Reinvest Payouts stays ON across fund view and shows reinvested values", await ev("document.getElementById('perfReinvBtn').getAttribute('aria-pressed') === 'true' && document.getElementById('ssPerfSection').innerText.includes('Total Value (Reinvested)') && !!document.getElementById('perfReinvNote')"));
  await ev("document.getElementById('perfReinvBtn').click()");
  await sleep(100);
  check("1280px IWMY: unchecking Reinvest Payouts keeps Starting Shares equal to Ending Shares", await ev("(() => { const t = document.getElementById('perfShareGrowth').textContent.replace(/\\s+/g, ' ').trim(); const m = t.match(/Starting Shares: ([0-9.]+) · Ending Shares: ([0-9.]+)/); return document.getElementById('perfReinvBtn').getAttribute('aria-pressed') === 'false' && !document.getElementById('perfAddedShares') && !document.getElementById('perfReinvNote') && m && m[1] === m[2]; })()"));
  await ev("location.hash = '#fund/IWMY'"); await sleep(250);

  // Clicking Back returns to Weekly Rankings
  await ev("document.getElementById('ssBack').click()"); await sleep(300);
  check("Back button returns to Weekly Rankings", await ev("!document.getElementById('tierView').hidden && document.getElementById('fundView').hidden"));

  // Clicking row 2 in the table opens its stat sheet
  const row2Tk = tkAll[1];
  await ev("document.querySelectorAll('#tierTable tbody tr')[1].click()"); await sleep(300);
  check("clicking table row opens its stat sheet", await ev("location.hash === '#fund/" + row2Tk + "' && document.getElementById('ssTicker').textContent.trim() === '" + row2Tk + "'"), await ev("location.hash"));

  // Unknown ticker clean message
  await ev("location.hash = '#fund/NOPE'"); await sleep(250);
  check("unknown #fund ticker shows clean message", await ev("!document.getElementById('fundView').hidden && /No fund named NOPE/.test(document.getElementById('fundView').innerText)"));

  // ---------- v18 underlying comparison and payout trend ----------
  await ev("location.hash = '#fund/AMDW'"); await sleep(350);
  check("1280px AMDW: Compare versus AMD is off and hidden line is absent", await ev("document.getElementById('perfCompareBtn').textContent.trim() === 'Compare versus AMD' && document.getElementById('perfCompareBtn').getAttribute('aria-pressed') === 'false' && !document.getElementById('perfLineU') && !document.getElementById('perfVerdict')"));
  check("1280px AMDW: Payout Trend stat is labeled with a one-line tooltip", await ev("(() => { const el = document.getElementById('ssPayoutTrend'); const tip = el.querySelector('.ssTip').getAttribute('data-ptip'); const val = el.querySelector('b').textContent.trim(); return /Payout Trend \\(Last 12 Weeks\\)/.test(el.textContent) && tip === \"Change from the first 4 payouts' average to the last 4 payouts' average.\" && /^[+-]?\\d+\\.\\d% · (Rising|Shrinking|Steady)$/.test(val) && !/\\b(vs\\.|12W|NAV|CV|DRIP|avg)\\b/.test(el.innerText); })()"));
  await ev("document.getElementById('perfCompareBtn').click()"); await sleep(150);
  const amdwCompare = JSON.parse(await ev("(() => { const v = document.getElementById('perfVerdict').innerText.replace(/\\s+/g, ' ').trim(); const line = !!document.getElementById('perfLineU'); const legend = document.querySelector('.perfLegend').innerText; return JSON.stringify({ pressed: document.getElementById('perfCompareBtn').getAttribute('aria-pressed'), line, legendHas: legend.includes('AMD Total Return'), note: v.includes('includes dividends paid during the window'), oldNote: v.includes('not included'), verdict: v, versus: v.includes('versus') && v.includes('$1,000 in AMDW') && v.includes('in AMD') && (v.includes(' trailed AMD by ') || v.includes(' beat AMD by ')), abbr: /\\bvs\\./.test(v), overflow: document.documentElement.scrollWidth > window.innerWidth }); })()"));
  check("1280px AMDW: Compare versus AMD draws the line, legend, and verdict", amdwCompare.pressed === "true" && amdwCompare.line && amdwCompare.legendHas && amdwCompare.versus && amdwCompare.note && !amdwCompare.oldNote && !amdwCompare.abbr && !amdwCompare.overflow, JSON.stringify(amdwCompare));
  const amdwPrice = await ev("document.getElementById('perfUnderlying').textContent.replace(/\\s+/g, ' ').trim()");
  await ev("document.getElementById('perfSvg').scrollIntoView({ block: 'center' })");
  const amdwBox = JSON.parse(await ev("(() => { const r = document.getElementById('perfSvg').getBoundingClientRect(); return JSON.stringify({ left: r.left, top: r.top, width: r.width, height: r.height }); })()"));
  await mouse("mouseMoved", amdwBox.left + 2, amdwBox.top + amdwBox.height * 0.5);
  await sleep(100);
  const amdwEarly = await ev("document.getElementById('perfUnderlying').textContent.replace(/\\s+/g, ' ').trim()");
  check("1280px AMDW: hovering updates the AMD Total Return readout", amdwEarly !== amdwPrice && /^AMD Total Return /.test(amdwEarly), amdwPrice + " -> " + amdwEarly);
  await mouse("mouseMoved", 5, 5); await sleep(80);
  const verdictBefore = await ev("document.getElementById('perfVerdict').innerText");
  await ev("document.getElementById('perfReinvBtn').click()"); await sleep(150);
  const verdictAfter = await ev("document.getElementById('perfVerdict').innerText");
  check("1280px AMDW: Reinvest Payouts updates the comparison verdict", verdictAfter !== verdictBefore && /versus/.test(verdictAfter) && !/\bvs\./.test(verdictAfter), verdictAfter.slice(0, 180));
  await ev("document.getElementById('perfCompareBtn').click()"); await sleep(80);
  await ev("document.getElementById('perfReinvBtn').click()"); await sleep(80);
  await ev("location.hash = '#fund/YMAX'"); await sleep(300);
  check("1280px YMAX: Compare button is hidden for a basket fund", await ev("!document.getElementById('perfCompareBtn') && !document.getElementById('perfLineU') && document.getElementById('ssTicker').textContent.trim() === 'YMAX'"));
  await ev("location.hash = '#fund/RBLY'"); await sleep(350);
  const rblyAbout = JSON.parse(await ev("(() => { const about = document.getElementById('ssAbout'); const text = about ? about.innerText : ''; const body = document.body.innerText; const newsGone = !document.getElementById('ssNews') && !document.getElementById('newsBrief') && !document.getElementById('newsWeek') && !/This Week's News|Weekly Brief|Drunk Uncle|Neighbor Karen|News Sentiment/.test(body); return JSON.stringify({ heading: document.getElementById('ssAboutH') ? document.getElementById('ssAboutH').textContent.trim() : '', sum: !!(document.getElementById('ssAboutSum') && document.getElementById('ssAboutSum').textContent.trim()), scout: !!document.getElementById('scoutNote'), meter: !!document.getElementById('edgeMeterCard'), perf: document.querySelectorAll('#perfSvg polyline').length === 2, cards: document.querySelectorAll('#pillarGrid .pillarCard').length, hist: document.querySelectorAll('#ssHist tbody tr').length, newsGone, links: document.querySelectorAll('a[href^=\"http\"]').length, abbr: /\\b(vs\\.|Dec|12W|NAV|CV|DRIP)\\b/.test(text), overflow: document.documentElement.scrollWidth > window.innerWidth }); })()"));
  check("1280px RBLY: company profile, Edge Meter, and no news section", rblyAbout.heading.includes("About") && rblyAbout.heading.includes("Roblox") && rblyAbout.heading.includes("RBLX") && rblyAbout.sum && rblyAbout.scout && rblyAbout.meter && rblyAbout.perf && rblyAbout.cards === 4 && rblyAbout.hist === 12 && rblyAbout.newsGone && rblyAbout.links === 0 && !rblyAbout.abbr && !rblyAbout.overflow, JSON.stringify(rblyAbout));
  await ev("location.hash = '#fund/" + UNI.pick + "'"); await sleep(350);
  const coswPersona = JSON.parse(await ev("(() => { const badge = document.querySelector('#fundView .persona'); const text = document.body.innerText; return JSON.stringify({ persona: badge ? badge.textContent.trim() : '', underdog: /Underdog/.test(text), overflow: document.documentElement.scrollWidth > window.innerWidth }); })()"));
  check("1280px " + UNI.pick + " shows its " + UNI.pickPersona + " persona and Underdog is gone", coswPersona.persona === UNI.pickPersona && (!UNI.hiddenCount || coswPersona.persona === "Hidden OP") && !coswPersona.underdog && !coswPersona.overflow, JSON.stringify(coswPersona));
  const coswScout = JSON.parse(await ev("(() => { const UNI_PICKU = " + JSON.stringify(UNI.pickU) + "; const t = (document.getElementById('scoutNote') || {}).innerText || ''; return JSON.stringify({ ok: /scout.s note/i.test(t) && (UNI_PICKU ? t.includes(UNI_PICKU) && /including dividends|finished even with holding/.test(t) : /paid weekly cash/.test(t) && !/including dividends/.test(t)) && !/\\b(buy|sell|vs\\.|12W|NAV|CV|DRIP)\\b/.test(t), t: t.replace(/\\s+/g, ' ').trim() }); })()"));
  check("1280px " + UNI.pick + " Scout's Note reads the numbers and the underlying comparison", coswScout.ok, coswScout.t);
  const pillars = JSON.parse(await ev("(() => { const cards = [...document.querySelectorAll('#pillarGrid .pillarCard')]; const text = (document.getElementById('ssBreak') || {}).innerText || ''; const pts = cards.map(c => parseFloat(c.querySelector('.pillarPts').textContent)); const total = document.getElementById('breakTotal').textContent.trim(); const want = parseFloat(total.replace(/[^0-9.]/g, '')); const cols = getComputedStyle(document.getElementById('pillarGrid')).gridTemplateColumns.split(' ').filter(Boolean).length; return JSON.stringify({ n: cards.length, names: cards.map(c => c.querySelector('.pillarName').textContent.trim()).join('|'), weights: cards.map(c => c.querySelector('.pillarWt').textContent.trim()).join('|'), ranks: cards.every(c => new RegExp('^#\\\\d+ of " + UNI.n + "$').test(c.querySelector('.pillarRank').textContent.trim())), med: cards.filter(c => c.querySelector('.pillarTick') && /Median/.test(c.innerText)).length, fills: cards.filter(c => c.querySelector('.pillarFill')).length, sum: Math.round(pts.reduce((a, b) => a + b, 0) * 10) / 10, want, total, cols, abbr: /\\b(vs\\.|12W|NAV|CV|DRIP)\\b/.test(text), overflow: document.documentElement.scrollWidth > window.innerWidth }); })()"));
  check("1280px " + UNI.pick + " score breakdown is 4 pillar cards whose points sum to the score", pillars.n === 4 && pillars.names === "Total Return|Price Change|Payout Stability|Yearly Yield" && pillars.weights === "40% weight|30% weight|20% weight|10% weight" && pillars.ranks && pillars.med === 4 && pillars.fills === 4 && pillars.cols === 2 && Math.abs(pillars.sum - pillars.want) < 0.05 && /^Total Score: /.test(pillars.total) && !pillars.abbr && !pillars.overflow, JSON.stringify(pillars));
  await ev("location.hash = ''"); await sleep(300);
  check("home page has no Field Guide", await ev("!document.getElementById('fieldGuide') && !/Field Guide/.test(document.body.innerText)"));
  const styleOpts = await ev("[...document.getElementById('styleFilter').options].map(o => o.textContent.trim())");
  check("style filter lists All Styles and Hidden OP (" + UNI.hiddenCount + ") only when Hidden OP has funds", styleOpts[0] === "All Styles" && (UNI.hiddenCount ? styleOpts.includes("Hidden OP (" + UNI.hiddenCount + ")") : !styleOpts.some(o => /^Hidden OP/.test(o))), styleOpts.join(" | "));
  await ev("{ const s = document.getElementById('styleFilter'); s.value = " + JSON.stringify(UNI.filterKey) + "; s.dispatchEvent(new Event('change')); const q = document.getElementById('tierSearch'); q.value = " + JSON.stringify(UNI.filterQuery) + "; q.dispatchEvent(new Event('input')); }");
  await sleep(80);
  check("style filter and search together leave " + UNI.searchExpect.join(","), await ev("[...document.querySelectorAll('#tierTable tbody tr:not(.moreRow) .pcTick')].map(e => e.textContent).join(',')") === UNI.searchExpect.join(","), await ev("[...document.querySelectorAll('#tierTable .pcTick')].map(e => e.textContent).join(',')"));
  await ev("{ const q = document.getElementById('tierSearch'); q.value = ''; q.dispatchEvent(new Event('input')); const s = document.getElementById('styleFilter'); s.value = ''; s.dispatchEvent(new Event('change')); }");
  await sleep(80);
  if (UNI.hiddenCount) await ev("document.querySelector('#tierTable a.persona[data-style=hidden]').click()"); else await ev("location.hash = '#style/hidden'");
  await sleep(350);
  const stylePage = JSON.parse(await ev("(() => { const ticks = [...document.querySelectorAll('#styleTable .pcTick')].map(e => e.textContent.trim()); const text = document.getElementById('styleView').innerText; const current = document.querySelector('#styleSwitch a[aria-current=page]'); return JSON.stringify({ hash: location.hash, hidden: document.getElementById('tierView').hidden, back: document.getElementById('styleBack').textContent.trim(), ticks: ticks.join(','), empty: !!document.getElementById('styleEmpty'), earns: document.getElementById('styleEarns').textContent.trim(), current: current ? current.textContent.trim() : '', pills: document.querySelectorAll('#styleSwitch a').length, abbr: /\\b(vs\\.|12W|NAV|CV|DRIP)\\b/.test(text), overflow: document.documentElement.scrollWidth > window.innerWidth }); })()"));
  check("1280px #style/hidden ranks " + (UNI.hiddenCount ? UNI.hiddenTicks.join(", ") : "no funds (empty state)") + " with the guide and switcher", stylePage.hash === "#style/hidden" && stylePage.hidden && stylePage.back === "← Back to Leaderboard" && stylePage.ticks === UNI.hiddenTicks.join(",") && (UNI.hiddenCount ? !stylePage.empty : stylePage.empty && stylePage.ticks === "") && stylePage.earns.includes("Yearly Yield under 40%") && stylePage.current.includes("Hidden OP") && stylePage.pills === 9 && !stylePage.abbr && !stylePage.overflow, JSON.stringify(stylePage));
  if (!UNI.hiddenCount) { await ev("location.hash = '#style/" + UNI.key + "';"); await sleep(350); const fbTicks = await ev("[...document.querySelectorAll('#styleTable .pcTick')].map(e => e.textContent.trim()).join(',');"); const fbHash = await ev("location.hash"); check("1280px #style/" + UNI.key + " ranks " + UNI.styleTicks.join(', ') + " while Hidden OP is empty", fbTicks === UNI.styleTicks.join(',') && fbHash === '#style/' + UNI.key, fbHash + ' ' + fbTicks); }
  await ev("document.querySelector('#styleTable tr.styleRow').click()"); await sleep(300);
  check("style row opens the fund stat sheet", await ev("location.hash === '#fund/" + UNI.styleTop + "' && document.getElementById('ssTicker').textContent.trim() === " + JSON.stringify(UNI.styleTop) + ""), await ev("location.hash"));
  await ev("document.getElementById('styleBack') && document.getElementById('ssBack').click()"); await sleep(200);

  // ---------- Mobile 390px ----------
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await ev("location.hash = ''"); await sleep(400);
  check("390px rankings: zero horizontal overflow", await ev("document.documentElement.scrollWidth <= window.innerWidth"), await ev("document.documentElement.scrollWidth + '/' + window.innerWidth"));
  await ev("location.hash = '#beat-underlying'"); await sleep(300);
  check("390px Beat the Underlying fits with zero overflow and zero external links", await ev("location.hash === '#beat-underlying' && !document.getElementById('beatSummary').hidden && document.querySelectorAll('a[href^=\"http\"]').length === 0 && document.documentElement.scrollWidth <= window.innerWidth"));
  await ev("document.getElementById('beatClear').click()"); await sleep(200);
  check("390px: zero horizontal overflow in table wrapper and document", await ev("(() => { const w = document.querySelector('.tbl'); const t = document.getElementById('tierTable'); return document.documentElement.scrollWidth <= document.documentElement.clientWidth && w.scrollWidth <= w.clientWidth && t.scrollWidth <= w.clientWidth; })()"));
  check("390px: header tagline and windowPill visible inside viewport", await ev("(() => { const p = document.getElementById('windowPill').getBoundingClientRect(); const t = document.getElementById('tagline').getBoundingClientRect(); return p.right <= window.innerWidth + 1 && t.right <= window.innerWidth + 1; })()"));
  await ev("location.hash = '#fund/IWMY'"); await sleep(350);
  check("390px stat sheet: zero horizontal overflow", await ev("document.documentElement.scrollWidth <= window.innerWidth"), await ev("document.documentElement.scrollWidth + '/' + window.innerWidth"));
  check("390px IWMY: performance chart renders with toggle & zero overflow", await ev("document.querySelectorAll('#perfSvg polyline').length === 2 && document.getElementById('ssPerfSection').getBoundingClientRect().right <= window.innerWidth + 1"));
  await ev("document.getElementById('perfReinvBtn').click()");
  await sleep(150);
  const mobileReinv = JSON.parse(await ev("(() => { const norm = s => (s || '').replace(/\\s+/g, ' ').trim(); const g = document.getElementById('perfShareGrowth'); const a = document.getElementById('perfAddedShares'); const t = norm(g && g.textContent) + ' ' + norm(a && a.textContent) + ' ' + norm(document.getElementById('perfStartShares') && document.getElementById('perfStartShares').textContent) + ' ' + norm((document.getElementById('perfEndShares') || document.getElementById('perfShares')) && (document.getElementById('perfEndShares') || document.getElementById('perfShares')).textContent); const r = g ? g.getBoundingClientRect() : { right: 9999 }; const ok = document.getElementById('perfReinvBtn').getAttribute('aria-pressed') === 'true' && !!document.getElementById('perfReinvNote') && !!g && !!a && /Starting Shares: \\d+\\.\\d{2}/.test(t) && /Ending Shares: \\d+\\.\\d{2}/.test(t) && /Additional Shares: \\+\\d+\\.\\d{2} \\(\\+\\d+\\.\\d%\\)/.test(t) && !/\\b(vs\\.|12W|NAV|CV|ROC|DRIP|avg|sh)\\b/.test(t) && r.right <= window.innerWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth; return JSON.stringify({ ok, t, right: Math.round(r.right), scroll: document.documentElement.scrollWidth, inner: window.innerWidth }); })()"));
  check("390px IWMY: Reinvest Payouts ON shows share growth with zero abbreviations and zero horizontal overflow", mobileReinv.ok, JSON.stringify(mobileReinv));
  await ev("location.hash = '#fund/AMDW'"); await sleep(300);
  await ev("document.getElementById('perfCompareBtn').click()"); await sleep(120);
  const mobileAmdw = JSON.parse(await ev("(() => { const t = document.getElementById('ssPerfSection').innerText + ' ' + document.getElementById('ssPayoutTrend').innerText; const g = document.getElementById('perfShareGrowth').getBoundingClientRect(); const btn = (document.getElementById('perfCompareBtn').textContent || '').replace(/\\s+/g, ' ').trim(); return JSON.stringify({ ok: btn === 'Compare versus AMD' && !!document.getElementById('perfLineU') && /Starting Shares:/.test(t) && /Ending Shares:/.test(t) && /payout trend/i.test(t) && !/\\bvs\\./.test(t) && g.right <= window.innerWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth, btn, line: !!document.getElementById('perfLineU'), right: Math.round(g.right), scroll: document.documentElement.scrollWidth, inner: window.innerWidth }); })()"));
  check("390px AMDW: comparison, payout trend, and share labels fit with zero overflow", mobileAmdw.ok, JSON.stringify(mobileAmdw));
  await ev("location.hash = '#fund/RBLY'"); await sleep(350);
  const mobileRbly = JSON.parse(await ev("(() => { const about = document.getElementById('ssAbout'); const text = (about && about.innerText) || ''; const box = about ? about.getBoundingClientRect() : { right: 9999 }; const body = document.body.innerText; const ok = !!about && !document.getElementById('ssNews') && /about/i.test(text) && /roblox/i.test(text) && /RBLX/.test(text) && !!document.getElementById('edgeMeterCard') && !/This Week's News|Drunk Uncle|Neighbor Karen|News Sentiment/.test(body) && document.querySelectorAll('a[href^=\"http\"]').length === 0 && !/\\b(vs\\.|Dec|12W|NAV|CV)\\b/.test(text) && box.right <= window.innerWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth; return JSON.stringify({ ok, scroll: document.documentElement.scrollWidth, inner: window.innerWidth, right: Math.round(box.right) }); })()"));
  check("390px RBLY: company profile and Edge Meter fit, with no news section and zero overflow", mobileRbly.ok, JSON.stringify(mobileRbly));
  await ev("location.hash = '#fund/" + UNI.pick + "'"); await sleep(350);
  const mobileCosw = JSON.parse(await ev("(() => { const badge = document.querySelector('#fundView .persona'); const text = document.body.innerText; return JSON.stringify({ ok: badge && badge.textContent.trim() === " + JSON.stringify(UNI.pickPersona) + " && !/Underdog/.test(text) && document.documentElement.scrollWidth <= window.innerWidth, persona: badge ? badge.textContent.trim() : '', scroll: document.documentElement.scrollWidth, inner: window.innerWidth }); })()"));
  check("390px " + UNI.pick + " shows " + UNI.pickPersona + " with zero overflow", mobileCosw.ok, JSON.stringify(mobileCosw));
  const mobilePillars = JSON.parse(await ev("(() => { const UNI_PICKU = " + JSON.stringify(UNI.pickU) + "; const grid = document.getElementById('pillarGrid'); const cols = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0; const note = document.getElementById('scoutNote'); return JSON.stringify({ ok: cols === 1 && document.querySelectorAll('.pillarCard').length === 4 && !!note && (UNI_PICKU ? note.innerText.includes(UNI_PICKU) : note.innerText.trim().length > 0) && document.documentElement.scrollWidth <= window.innerWidth, cols, scroll: document.documentElement.scrollWidth, inner: window.innerWidth }); })()"));
  check("390px " + UNI.pick + " pillar cards stack in one column with the Scout's Note and zero overflow", mobilePillars.ok, JSON.stringify(mobilePillars));
  await ev("location.hash = '#style/hidden'"); await sleep(350);
  const mobileStyle = JSON.parse(await ev("(() => { const ticks = [...document.querySelectorAll('#styleTable .pcTick')].map(e => e.textContent.trim()); return JSON.stringify({ ok: location.hash === '#style/hidden' && ticks.join(',') === " + JSON.stringify(UNI.hiddenTicks.join(",")) + " && (" + UNI.hiddenCount + " > 0 || !!document.getElementById('styleEmpty')) && !!document.getElementById('styleGuide') && document.documentElement.scrollWidth <= window.innerWidth, ticks: ticks.join(','), scroll: document.documentElement.scrollWidth, inner: window.innerWidth }); })()"));
  check("390px #style/hidden fits with " + (UNI.hiddenCount ? UNI.hiddenTicks.join(", ") : "the empty Hidden OP state") + " and zero overflow", mobileStyle.ok, JSON.stringify(mobileStyle));

  // ---------- Dead Man Walking badge, fund size, trading volume, and inception ----------
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await ev("location.hash = ''"); await send("Page.navigate", { url }); await sleep(900);
  const crData = JSON.parse(await ev("(() => { const vf = window.EtfTracker.verifiedFunds(); const pos = v => typeof v === 'number' && isFinite(v) && v > 0; const metaAsOf = window.EtfTracker.PAYRANK_META.asOfDate; const age = f => /^\\d{4}-\\d{2}-\\d{2}$/.test(f.inceptionDate || '') ? Math.round((Date.parse(metaAsOf + 'T00:00:00Z') - Date.parse(f.inceptionDate + 'T00:00:00Z')) / 86400000) : null; const dire = f => f.aum !== null && (f.aum < 5000000 || (f.aum < 10000000 && f.avgDailyDollarVol !== null && f.avgDailyDollarVol < 100000)); const rule = f => { const a = age(f); return a !== null && a >= 180 && dire(f); }; const young = vf.filter(f => age(f) !== null && age(f) < 180); return JSON.stringify({ n: vf.length, asOf: metaAsOf, aum: vf.filter(f => pos(f.aum)).length, adv: vf.filter(f => pos(f.avgDailyDollarVol)).length, inception: vf.filter(f => /^\\d{4}-\\d{2}-\\d{2}$/.test(f.inceptionDate || '') && f.inceptionDate <= metaAsOf).length, ageBad: vf.filter(f => f.fundAgeDays !== age(f)).map(f => f.ticker), young: young.map(f => f.ticker), youngDire: young.filter(dire).map(f => f.ticker), youngFlagged: young.filter(f => f.closureRisk === true).map(f => f.ticker), flagged: vf.filter(f => f.closureRisk === true).map(f => f.ticker), mismatch: vf.filter(f => f.closureRisk !== rule(f)).map(f => f.ticker) }); })()"));
  check("dead man walking: inception date coverage >= 90% valid ISO (" + crData.inception + "/" + crData.n + ")", crData.n > 0 && crData.inception >= crData.n * 0.9 && crData.ageBad.length === 0, crData.ageBad.join(","));
  check("closure risk: Assets Under Management coverage >= 90% (" + crData.aum + "/" + crData.n + ")", crData.n > 0 && crData.aum >= crData.n * 0.9);
  check("closure risk: Average Daily Volume coverage >= 90% (" + crData.adv + "/" + crData.n + ")", crData.n > 0 && crData.adv >= crData.n * 0.9);
  check("dead man walking flag matches age >= 180 days AND (AUM < $5 million OR (AUM < $10 million AND volume < $100,000)) for every fund (" + crData.flagged.length + " flagged)", crData.mismatch.length === 0 && crData.flagged.length > 0, crData.mismatch.join(","));
  check("dead man walking: funds younger than 180 days are not flagged (" + crData.young.length + " young: " + crData.young.join(",") + "; small ones: " + (crData.youngDire.join(",") || "none") + ")", crData.youngFlagged.length === 0, crData.youngFlagged.join(","));
  const crTable = JSON.parse(await ev("(() => { const flagged = " + JSON.stringify(crData.flagged) + "; const rows = [...document.querySelectorAll('#tierTable tbody tr[data-pc]')]; let good = 0, bad = [], style = null; rows.forEach(r => { const t = r.querySelector('.pcTick').textContent.trim(); const tag = r.querySelector('.riskTag'); const want = flagged.includes(t); if (!!tag === want && (!tag || tag.textContent.trim() === 'Dead Man Walking')) good++; else bad.push(t); if (tag && !style) { const cs = getComputedStyle(tag); style = { radius: cs.borderTopLeftRadius, color: cs.color, font: cs.fontFamily, tip: (tag.getAttribute('data-ptip') || '').slice(0, 400) }; } }); return JSON.stringify({ rows: rows.length, good, bad: bad.slice(0, 8), style, overflow: document.documentElement.scrollWidth > window.innerWidth }); })()"));
  check("dead man walking: table renders the Dead Man Walking badge on exactly the flagged funds", crTable.rows === crData.n && crTable.good === crTable.rows && !crTable.overflow, JSON.stringify({ rows: crTable.rows, good: crTable.good, bad: crTable.bad, overflow: crTable.overflow }));
  check("dead man walking: badge is amber-crimson, chamfered, monospace, monospace, with a hover tooltip", !!crTable.style && crTable.style.radius === "0px" && crTable.style.color === "rgb(255, 178, 122)" && /mono|Menlo|Consolas|monospace/i.test(crTable.style.font) && /^Dead Man Walking: inception [A-Z][a-z]+ \d{1,2}, \d{4}/.test(crTable.style.tip) && /6 months/.test(crTable.style.tip), JSON.stringify(crTable.style));
  const crFlag = crData.flagged[0];
  const [crX, crY] = await center('#tierTable tr[data-pc] .riskTag');
  await mouse("mouseMoved", 5, 5); await sleep(80);
  await mouse("mouseMoved", crX, crY); await sleep(800);
  const crTip = JSON.parse(await ev(TIP));
  check("dead man walking: hovering the badge shows its tooltip", crTip.shown && /^Dead Man Walking:/.test(crTip.text) && /(under \$5 million|under \$10 million and average daily volume under \$100,000)/.test(crTip.text) && crTip.inside, JSON.stringify(crTip).slice(0, 300));
  await mouse("mouseMoved", 5, 5); await sleep(100);
  await ev("location.hash = '#fund/' + " + JSON.stringify(crFlag)); await sleep(400);
  const crSheet = JSON.parse(await ev("(() => { const fv = document.getElementById('fundView'); const facts = document.getElementById('ssFundFacts'); const txt = facts ? facts.innerText : ''; const call = document.getElementById('ssRiskCallout'); return JSON.stringify({ ticker: document.getElementById('ssTicker').textContent.trim(), facts: !!facts, aum: /assets under management/i.test(txt), adv: /average daily volume/i.test(txt), values: facts ? [...facts.querySelectorAll('#ssAum b, #ssAdv b')].map(b => b.textContent.trim()) : [], inception: (() => { const e = document.getElementById('ssInception'); return e ? e.innerText.replace(/\\s+/g, ' ').trim() : ''; })(), badge: !!fv.querySelector('.ssMeta .riskTag'), callout: call ? call.innerText.replace(/\\s+/g, ' ').trim() : '', overflow: document.documentElement.scrollWidth > window.innerWidth }); })()"));
  check("dead man walking: flagged fund " + crFlag + " stat sheet shows Assets Under Management, Average Daily Volume, Inception Date with age, the badge, and the warning note", crSheet.ticker === crFlag && crSheet.facts && crSheet.aum && crSheet.adv && crSheet.values.length === 2 && crSheet.values.every(v => /^\$[\d.,]+[KMB]?(\/day)?$/.test(v)) && /inception date/i.test(crSheet.inception) && /[A-Z][a-z]+ \d{1,2}, \d{4} · [\d.]+ (months|years)/.test(crSheet.inception) && crSheet.badge && /^dead man walking\s*flagged for /i.test(crSheet.callout) && /at least 6 months old/.test(crSheet.callout) && !crSheet.overflow, JSON.stringify(crSheet));
  const crClean = await ev("(() => { const vf = window.EtfTracker.verifiedFunds(); const f = vf.find(x => x.closureRisk === false && x.fundAgeDays >= 180); return f ? f.ticker : null; })()");
  await ev("location.hash = '#fund/' + " + JSON.stringify(crClean)); await sleep(400);
  const crCleanSheet = JSON.parse(await ev("(() => { const facts = document.getElementById('ssFundFacts'); const txt = facts ? facts.innerText : ''; return JSON.stringify({ facts: !!facts, aum: /assets under management/i.test(txt), adv: /average daily volume/i.test(txt), inception: (() => { const e = document.getElementById('ssInception'); return e ? e.innerText.replace(/\\s+/g, ' ').trim() : ''; })(), callout: !!document.getElementById('ssRiskCallout'), badge: !!document.querySelector('#fundView .riskTag') }); })()"));
  check("dead man walking: unflagged fund " + crClean + " stat sheet shows fund size, volume, and inception without the warning note", crCleanSheet.facts && crCleanSheet.aum && crCleanSheet.adv && /[A-Z][a-z]+ \d{1,2}, \d{4} · [\d.]+ (months|years)/.test(crCleanSheet.inception) && !crCleanSheet.callout && !crCleanSheet.badge, JSON.stringify(crCleanSheet));
  const crYoung = crData.youngDire[0] || crData.young[0] || null;
  await ev("location.hash = '#fund/' + " + JSON.stringify(crYoung)); await sleep(400);
  const crYoungSheet = JSON.parse(await ev("(() => { const inc = document.getElementById('ssInception'); return JSON.stringify({ ticker: document.getElementById('ssTicker').textContent.trim(), inception: inc ? inc.innerText.replace(/\\s+/g, ' ').trim() : '', callout: !!document.getElementById('ssRiskCallout'), badge: !!document.querySelector('#fundView .riskTag') }); })()"));
  await ev("location.hash = ''"); await sleep(300);
  const crYoungRow = await ev("(() => { const r = [...document.querySelectorAll('#tierTable tbody tr[data-pc]')].find(r => r.querySelector('.pcTick').textContent.trim() === " + JSON.stringify(crYoung) + "); return !!r && !r.querySelector('.riskTag'); })()");
  check("dead man walking: young fund " + crYoung + " (under 180 days) shows no Dead Man Walking badge or warning note", !!crYoung && crYoungSheet.ticker === crYoung && !crYoungSheet.callout && !crYoungSheet.badge && crYoungRow && / · [\d.]+ months$/.test(crYoungSheet.inception), JSON.stringify({ sheet: crYoungSheet, rowClear: crYoungRow }));
  check("personas: rule note documents all 9 personas and Dead Man Walking thresholds", await ev("(() => { const n = document.getElementById('closureRiskNote'); return !!n && /Dead Man Walking/.test(n.textContent) && /Honeypot/.test(n.textContent) && /Ronin/.test(n.textContent) && /Highlander/.test(n.textContent) && /Prodigy/.test(n.textContent) && /Kaiju/.test(n.textContent) && /Chrono/.test(n.textContent) && /Cipher/.test(n.textContent) && /Basalt/.test(n.textContent) && !/Yield Trap|Rookie|Heavyweight|Cash Cow/.test(n.textContent) && /180 days/.test(n.textContent) && /under \\$5 million/.test(n.textContent) && /under \\$10 million/.test(n.textContent) && /under \\$100,000 per day/.test(n.textContent) && !/Closure Risk/.test(document.body.innerText); })()"));
  await ev("location.hash = ''"); await sleep(200);
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await ev("location.hash = '#fund/' + " + JSON.stringify(crFlag)); await sleep(400);
  check("390px dead man walking stat sheet: zero horizontal overflow", await ev("document.documentElement.scrollWidth <= window.innerWidth && !!document.getElementById('ssRiskCallout')"), await ev("document.documentElement.scrollWidth + '/' + window.innerWidth"));
  await ev("location.hash = ''"); await sleep(300);
  check("390px dead man walking table: zero horizontal overflow", await ev("document.documentElement.scrollWidth <= window.innerWidth"), await ev("document.documentElement.scrollWidth + '/' + window.innerWidth"));
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(200);

  // ---------- PayRank Overhaul: Zero horizontal scrolling across 390, 768, 1024, 1280 ----------
  await ev("location.hash = ''"); await sleep(200);
  for (const vp of [{ w: 390, h: 844, mob: true }, { w: 768, h: 1024, mob: false }, { w: 1024, h: 768, mob: false }, { w: 1280, h: 800, mob: false }]) {
    await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: vp.mob });
    await sleep(250);
    const ov = JSON.parse(await ev("(() => { const de = document.documentElement; const w = document.querySelector('.tbl'); const t = document.getElementById('tierTable'); return JSON.stringify({ docSw: de.scrollWidth, docCw: de.clientWidth, wrapSw: w.scrollWidth, wrapCw: w.clientWidth, tblSw: t.scrollWidth }); })()"));
    check(vp.w + "px: zero horizontal scroll on document AND table wrapper", ov.docSw <= ov.docCw && ov.wrapSw <= ov.wrapCw && ov.tblSw <= ov.wrapCw, JSON.stringify(ov));
  }

  // ---------- PayRank Overhaul: Light / Dark mode toggle & persistence ----------
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
  const darkInit = JSON.parse(await ev("(() => JSON.stringify({ theme: document.documentElement.getAttribute('data-theme'), bg: getComputedStyle(document.body).backgroundColor, btn: document.getElementById('themeToggle').textContent.trim() }))()"));
  check("theme defaults to dark mode (#06080f obsidian)", darkInit.theme === "dark" && darkInit.bg === "rgb(6, 8, 15)" && darkInit.btn === "Light", JSON.stringify(darkInit));
  await ev("document.getElementById('themeToggle').click()"); await sleep(150);
  const lightState = JSON.parse(await ev("(() => JSON.stringify({ theme: document.documentElement.getAttribute('data-theme'), bg: getComputedStyle(document.body).backgroundColor, btn: document.getElementById('themeToggle').textContent.trim(), ls: localStorage.getItem('payrank_theme') }))()"));
  check("clicking themeToggle switches to light mode (#f7f8fa) and saves to localStorage", lightState.theme === "light" && lightState.bg === "rgb(245, 244, 240)" && lightState.btn === "Dark" && lightState.ls === "light", JSON.stringify(lightState));
  await send("Page.navigate", { url }); await sleep(700);
  const persistedLight = JSON.parse(await ev("(() => JSON.stringify({ theme: document.documentElement.getAttribute('data-theme'), bg: getComputedStyle(document.body).backgroundColor }))()"));
  check("light mode persists across full page reload", persistedLight.theme === "light" && persistedLight.bg === "rgb(245, 244, 240)", JSON.stringify(persistedLight));
  await ev("document.getElementById('themeToggle').click()"); await sleep(150);
  check("clicking themeToggle switches cleanly back to dark mode", await ev("document.documentElement.getAttribute('data-theme') === 'dark' && localStorage.getItem('payrank_theme') === 'dark'"));

  // ---------- PayRank Overhaul: Character Tags filter, max-1-tag, tooltips, and sharp labels ----------
  const charCheck = JSON.parse(await ev("(() => { const T = window.EtfTracker; const rows = [...document.querySelectorAll('#tierTable tbody tr[data-pc]')]; const maxTags = Math.max(...rows.map(r => r.querySelectorAll('.charTag').length)); const seen = {}; rows.forEach(r => { const el = r.querySelector('.charTag'); if (el) { const k = el.getAttribute('data-char'); seen[k] = (seen[k] || 0) + 1; } }); return JSON.stringify({ maxTags, seen, allFive: T.CHARACTER_TAG_ORDER.every(k => seen[k] > 0) }); })()"));
  check("personas: at most 1 persona per row and all 9 personas render in main table", charCheck.maxTags === 1 && charCheck.allFive, JSON.stringify(charCheck));
  await ev("{ const f = document.getElementById('tagFilter'); f.value = 'honeypot'; f.dispatchEvent(new Event('change')); }"); await sleep(150);
  const ytFilter = JSON.parse(await ev("(() => { const rows = [...document.querySelectorAll('#tierTable tbody tr')]; return JSON.stringify({ n: rows.length, allYt: rows.every(r => r.querySelector('.charTag')?.getAttribute('data-char') === 'honeypot') }); })()"));
  check("tagFilter filters table cleanly to Honeypot funds", ytFilter.n > 0 && ytFilter.allYt, JSON.stringify(ytFilter));
  await ev("{ const f = document.getElementById('tagFilter'); f.value = ''; f.dispatchEvent(new Event('change')); }"); await sleep(150);
  check("zero boring labels (All-Rounder, Steady Anchor, Rising Contender, Cold Streak, Middle of the Pack) or banned strings in visible text", await ev("!(/(All-Rounder|Steady Anchor|Rising Contender|Cold Streak|Middle of the Pack|Ty Yamaguchi|ty-yamaguchi|Kauai|Friday drinks|Making dividends REALLY pay|\bhose\b)/i.test(document.body.innerText))"));


  // ---------- Weekly Deep Dives blog section ----------
  const ddHref = await ev("document.getElementById('deepDivesLink')?.getAttribute('href') || ''");
  check("index.html header has Deep Dives nav link pointing to deep-dives/", ddHref === "deep-dives/", ddHref);
  const snapHref = await ev("document.getElementById('snapshotsLink')?.getAttribute('href') || ''");
  check("index.html header has Snapshots nav link pointing to snapshots/", snapHref === "snapshots/", snapHref);

  const deepDates = fs.readdirSync(__dirname + "/deep-dives").filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && fs.existsSync(__dirname + "/deep-dives/" + d + "/index.html")).sort();
  const snapDates = fs.existsSync(__dirname + "/snapshots") ? fs.readdirSync(__dirname + "/snapshots").filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && fs.existsSync(__dirname + "/snapshots/" + d + "/index.html")).sort() : [];
  const ddPages = [
    { label: "deep-dives index", u: "file://" + __dirname + "/deep-dives/index.html" },
    ...deepDates.map(d => ({ label: "deep-dives " + d, u: "file://" + __dirname + "/deep-dives/" + d + "/index.html", date: d }))
  ];
  const ddViewports = [
    { w: 375, h: 812, mob: true },
    { w: 390, h: 844, mob: true },
    { w: 768, h: 1024, mob: true },
    { w: 1024, h: 768, mob: false },
    { w: 1280, h: 800, mob: false }
  ];

  for (const p of ddPages) {
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url: p.u }); await sleep(450);

    const extLinks = await ev("[...document.querySelectorAll('a[href]')].filter(a => { const h = a.getAttribute('href') || ''; return h.startsWith('http://') || h.startsWith('https://') || h.startsWith('//'); }).length");
    check(p.label + ": zero external outbound links", extLinks === 0, extLinks);

    const bannedHit = await ev("/(Ty Yamaguchi|ty-yamaguchi|Kauai|Friday drinks|Making dividends REALLY pay|\bhose\b)/i.test(document.body.innerText)");
    check(p.label + ": zero banned copy, privacy leaks, or personal identifiers", !bannedHit);

    // Light/dark mode toggle check
    await send("Page.navigate", { url: bust(p.u) }); await sleep(350);
    for (let i = 0; i < 25; i++) {
      let ready = false;
      try { ready = await ev("document.readyState === 'complete'"); } catch (e) { ready = false; }
      if (ready) break;
      await sleep(120);
    }
    await ev("localStorage.setItem('payrank_theme', 'dark')");
    await send("Page.navigate", { url: bust(p.u) }); await sleep(350);
    for (let i = 0; i < 25; i++) {
      let ready = false;
      try { ready = await ev("document.readyState === 'complete' && document.documentElement.getAttribute('data-theme') === 'dark'"); } catch (e) { ready = false; }
      if (ready) break;
      await sleep(120);
    }
    const darkBg = await ev("getComputedStyle(document.body).backgroundColor");
    await ev("document.getElementById('themeToggle').click()"); await sleep(150);
    const lightState = JSON.parse(await ev("JSON.stringify({ theme: document.documentElement.getAttribute('data-theme'), saved: localStorage.getItem('payrank_theme'), bg: getComputedStyle(document.body).backgroundColor })"));
    check(p.label + ": light/dark toggle switches cleanly and persists payrank_theme", darkBg === "rgb(6, 8, 15)" && lightState.theme === "light" && lightState.saved === "light" && lightState.bg === "rgb(245, 244, 240)", darkBg + " -> " + JSON.stringify(lightState));
    await ev("document.getElementById('themeToggle').click()"); await sleep(150);

    // Zero horizontal scrolling at 390, 768, 1024, 1280
    for (const vp of ddViewports) {
      await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: vp.mob });
      await sleep(150);
      const dims = JSON.parse(await ev("JSON.stringify({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })"));
      check(p.label + ": zero horizontal scroll at " + vp.w + "px", dims.sw <= dims.cw, JSON.stringify(dims));
    }

    if (p.date && fs.existsSync(__dirname + "/snapshots/" + p.date + "/index.html")) {
      const snapHref = await ev("[...document.querySelectorAll('a[href]')].some(a => (a.getAttribute('href') || '').indexOf('snapshots/" + p.date + "/') >= 0)");
      check(p.label + ": links to its matching snapshot", snapHref);
    }
    if (p.date) {
      await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await sleep(200);
      const s = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      try { fs.writeFileSync("/workspace/payrank-deep-dive.png", Buffer.from(s.result.data, "base64")); } catch (e) {}
    }
  }

  // ---------- Frozen weekly snapshots ----------
  const snapPages = [
    { label: "snapshots index", u: "file://" + __dirname + "/snapshots/index.html" },
    ...snapDates.map(d => ({ label: "snapshots " + d, u: "file://" + __dirname + "/snapshots/" + d + "/index.html", date: d }))
  ];
  for (const p of snapPages) {
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url: p.u }); await sleep(450);
    const struct = JSON.parse(await ev("(() => { const ld = document.querySelector('script[type=\"application/ld+json\"]'); let parsed = null; try { parsed = ld ? JSON.parse(ld.textContent) : null; } catch (e) { parsed = null; } const graph = parsed && (parsed['@graph'] || [parsed]); const navText = [...document.querySelectorAll('.navLink')].map(a => a.textContent.trim().toLowerCase()).join('|'); return JSON.stringify({ title: document.title, h1: (document.querySelector('h1') || {}).textContent || '', canonical: !!document.querySelector('link[rel=canonical]'), desc: !!document.querySelector('meta[name=description]'), theme: !!document.getElementById('themeToggle'), ld: !!(graph && graph.length), ext: [...document.querySelectorAll('a[href]')].filter(a => { const h = a.getAttribute('href') || ''; return h.startsWith('http://') || h.startsWith('https://') || h.startsWith('//'); }).length, banned: /(Ty Yamaguchi|ty-yamaguchi|Kauai|Friday drinks|Making dividends REALLY pay|\\bhose\\b)/i.test(document.body.innerText), advice: /Not financial advice/.test(document.body.innerText), nav: navText.indexOf('rankings') >= 0 && navText.indexOf('snapshots') >= 0 && navText.indexOf('deep dives') >= 0 }); })()"));
    check(p.label + ": valid HTML structure, theme toggle, and internal nav", struct.h1.length > 0 && struct.theme && struct.nav && struct.advice, JSON.stringify(struct));
    check(p.label + ": zero external outbound links", struct.ext === 0, struct.ext);
    check(p.label + ": zero banned copy or personal identifiers", !struct.banned);
    if (p.date) {
      check(p.label + ": canonical, meta description, and JSON-LD parse", struct.canonical && struct.desc && struct.ld, JSON.stringify(struct));
      if (fs.existsSync(__dirname + "/deep-dives/" + p.date + "/index.html")) {
        const hasDeep = await ev("[...document.querySelectorAll('a[href]')].some(a => (a.getAttribute('href') || '').indexOf('deep-dives/" + p.date + "/') >= 0)");
        check(p.label + ": deep-dive cross-link present when the folder exists", hasDeep);
      }
    }
    await send("Page.navigate", { url: bust(p.u) }); await sleep(350);
    for (let i = 0; i < 25; i++) {
      let ready = false;
      try { ready = await ev("document.readyState === 'complete'"); } catch (e) { ready = false; }
      if (ready) break;
      await sleep(120);
    }
    await ev("localStorage.setItem('payrank_theme', 'dark')");
    await send("Page.navigate", { url: bust(p.u) }); await sleep(350);
    for (let i = 0; i < 25; i++) {
      let ready = false;
      try { ready = await ev("document.readyState === 'complete' && document.documentElement.getAttribute('data-theme') === 'dark'"); } catch (e) { ready = false; }
      if (ready) break;
      await sleep(120);
    }
    const darkBg = await ev("getComputedStyle(document.body).backgroundColor");
    await ev("document.getElementById('themeToggle').click()"); await sleep(150);
    const lightState = JSON.parse(await ev("JSON.stringify({ theme: document.documentElement.getAttribute('data-theme'), saved: localStorage.getItem('payrank_theme'), bg: getComputedStyle(document.body).backgroundColor })"));
    check(p.label + ": light/dark toggle switches cleanly and persists payrank_theme", darkBg === "rgb(6, 8, 15)" && lightState.theme === "light" && lightState.saved === "light" && lightState.bg === "rgb(245, 244, 240)", darkBg + " -> " + JSON.stringify(lightState));
    await ev("document.getElementById('themeToggle').click()"); await sleep(150);
    for (const theme of ["dark", "light"]) {
      await ev("localStorage.setItem('payrank_theme', " + JSON.stringify(theme) + "); document.documentElement.setAttribute('data-theme', " + JSON.stringify(theme) + ")");
      for (const vp of [{ w: 375, h: 812, mob: true }, { w: 768, h: 1024, mob: true }, { w: 1280, h: 800, mob: false }]) {
        await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: vp.mob });
        await sleep(150);
        const dims = JSON.parse(await ev("JSON.stringify({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, theme: document.documentElement.getAttribute('data-theme') })"));
        check(p.label + " " + theme + ": zero horizontal overflow at " + vp.w + "px", dims.sw <= dims.iw && dims.theme === theme, JSON.stringify(dims));
      }
    }
  }
  // ---------- Smooth Scale & Liquidity Debuff (kept under the hood, no UI clutter) ----------
  for (const theme of ["dark", "light"]) {
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await ev("localStorage.setItem('payrank_theme', " + JSON.stringify(theme) + ")");
    await send("Page.navigate", { url }); await sleep(600);
    const sd = JSON.parse(await ev("(() => { const T = window.EtfTracker; const vf = T.verifiedFunds(); const tl = T.buildTierList({ holdings: [], dists: [], tier: { funds: vf } }, T.DEFAULT_W, 'pct'); const rows = [...document.querySelectorAll('#tierTable tbody tr[data-pc]')]; const mk = (a, v, g) => ({ source: 'verified', aum: a, avgDailyDollarVol: v, fundAgeDays: g }); const pen = (a, v, g) => T.scaleDebuffOf(mk(a, v, g)).debuffPts; const note = document.getElementById('scaleDebuffNote'); return JSON.stringify({ n: rows.length, uniq: new Set(rows.map(r => r.querySelector('.pcTick').textContent.trim())).size, full: pen(25e6, 25e4, 400), fullReal: tl.filter(f => f.aum >= 25e6 && f.avgDailyDollarVol >= 25e4 && f.debuffPts !== 0).length, dAum: Math.abs(pen(4.99e6, 3e5, 400) - pen(5.01e6, 3e5, 400)), dAge: Math.abs(pen(1e6, 2e4, 179.9) - pen(1e6, 2e4, 180.1)), dmwTop: tl.filter(f => T.closureRiskOf(f) && (f.tier === 'S' || f.tier === 'A')).map(f => f.ticker), debuffed: tl.filter(f => f.isDebuffed).length, pills: document.querySelectorAll('#tierTable .debuffCue, #tierTable .tierCue, #tierTable [class*=debuff i]').length, tierCellClean: rows.every(r => /^[SABCDF-]$/.test(r.querySelector('td.col-tier').textContent.trim())), listDebuffText: /debuff|raw score/i.test(document.getElementById('tierTable').innerText), note: note ? note.innerText.trim() : '' }); })()"));
    check(theme + " scale debuff: every live fund is present on the tier list", sd.n === UNI.n && sd.uniq === UNI.n, sd.n + " rows");
    check(theme + " scale debuff: zero penalty at $25M+ AUM and $250K+/day volume", sd.full === 0 && sd.fullReal === 0, "synthetic " + sd.full + ", real violations " + sd.fullReal);
    check(theme + " scale debuff: continuity, $4.99M vs $5.01M and 179.9d vs 180.1d differ by < 0.1 pts", sd.dAum < 0.1 && sd.dAge < 0.1, sd.dAum.toFixed(4) + " / " + sd.dAge.toFixed(4));
    check(theme + " scale debuff: zero Dead Man Walking funds in S-Tier or A-Tier", sd.dmwTop.length === 0, sd.dmwTop.join(","));
    check(theme + " scale debuff: debuff math still active under the hood", sd.debuffed > 0, sd.debuffed + " debuffed funds");
    check(theme + " scale debuff: no debuff pill or debuff text in the leaderboard list", sd.pills === 0 && sd.tierCellClean && !sd.listDebuffText, JSON.stringify({ pills: sd.pills, tierCellClean: sd.tierCellClean, listDebuffText: sd.listDebuffText }));
    check(theme + " scale debuff: methodology has one understated sentence", sd.note === "Smaller, thinly traded funds take a smooth scale and liquidity adjustment to their PayRank score.", sd.note);
    for (const t of ["AZYY", "VAIC"]) {
      await ev("location.hash = '#fund/" + t + "'"); await sleep(450);
      const sh = JSON.parse(await ev("(() => { const fv = document.getElementById('fundView'); return JSON.stringify({ callout: !!document.getElementById('ssDebuffCallout') || !!fv.querySelector('.tierCapCallout, [class*=debuff i], [id*=debuff i]'), txt: /debuff|raw score|raw [SABCDF]-tier/i.test(fv.innerText), dmw: !!fv.querySelector('.charDmw, .riskTag') }); })()"));
      check(theme + " scale debuff: " + t + " stat sheet has no debuff banner or raw-vs-debuffed display", !sh.callout && !sh.txt, JSON.stringify(sh));
      if (t === "AZYY") check(theme + " scale debuff: AZYY stat sheet still shows the Dead Man Walking tag", sh.dmw);
    }
    await ev("location.hash = ''"); await sleep(300);
    for (const hash of ["", "#fund/AZYY"]) {
      await ev("location.hash = " + JSON.stringify(hash)); await sleep(350);
      for (const vp of [{ w: 390, h: 844, mob: true }, { w: 768, h: 1024, mob: false }, { w: 1024, h: 768, mob: false }, { w: 1280, h: 900, mob: false }]) {
        await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: vp.mob });
        await sleep(200);
        const ov = JSON.parse(await ev("(() => { const de = document.documentElement; const w = document.querySelector('.tbl'); return JSON.stringify({ docSw: de.scrollWidth, docCw: de.clientWidth, wrapSw: w.scrollWidth, wrapCw: w.clientWidth }); })()"));
        check(theme + " scale debuff " + (hash || "rankings") + " at " + vp.w + "px: zero horizontal scroll", ov.docSw <= ov.docCw && (hash !== "" || ov.wrapSw <= ov.wrapCw), JSON.stringify(ov));
      }
    }
  }
  await ev("localStorage.setItem('payrank_theme', 'dark')");


  // ---------- Mobile Payout History: no truncated headers/cells in the stat sheet at 375px / 390px ----------
  await ev("localStorage.setItem('payrank_theme', 'dark')");
  for (const w of [375, 390]) {
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: 844, deviceScaleFactor: 2, mobile: true });
    for (const tk of ["CHPY", "WNTR", "IWMY"]) {
      await send("Page.navigate", { url: url + "#fund/" + tk }); await sleep(500);
      const ph = JSON.parse(await ev("(() => { const h = document.getElementById('ssHist'); const bad = []; let n = 0; document.querySelectorAll('#fundView table th, #fundView table td').forEach(c => { if (getComputedStyle(c).display === 'none' || !c.getClientRects().length) return; n++; if (c.scrollWidth > c.clientWidth) bad.push(c.textContent.trim()); }); const heads = h ? [...h.querySelectorAll('thead th')].map(x => x.textContent.trim()) : []; const numW = h ? h.querySelector('thead th').getBoundingClientRect().width : 0; const dates = h ? [...h.querySelectorAll('tbody td:nth-child(2)')].map(x => x.textContent.trim()) : []; const foot = h && h.querySelector('tfoot td:last-child'); const amt = h && h.querySelector('tbody tr:last-child td:last-child'); const aligned = !!foot && !!amt && Math.abs(foot.getBoundingClientRect().left - amt.getBoundingClientRect().left) < 1 && Math.abs(foot.getBoundingClientRect().right - amt.getBoundingClientRect().right) < 1; const de = document.documentElement; return JSON.stringify({ rows: dates.length, heads, numW: Math.round(numW), datesOk: dates.length > 0 && dates.every(d => /^[A-Z][a-z]{2} \\d{1,2}, \\d{4}$/.test(d)), cells: n, bad, aligned, noScroll: de.scrollWidth <= de.clientWidth, dims: de.scrollWidth + '/' + de.clientWidth }); })()"));
      const expectRows = await ev("(() => { const f = window.EtfTracker.verifiedFunds().find(x => x.ticker === " + JSON.stringify(tk) + "); return f && Array.isArray(f.hist) ? f.hist.length : 0; })()");
      check(w + "px " + tk + " stat sheet: Payout History headers (#, Ex-Date, Amount) and every table header/cell fully visible, concise dates, tight # column, aligned Total row, zero horizontal scroll", ph.rows === expectRows && expectRows >= 8 && ph.heads.join("|") === "#|Ex-Date|Amount" && ph.numW <= 40 && ph.datesOk && ph.bad.length === 0 && ph.aligned && ph.noScroll, JSON.stringify(ph));
    }
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await ev("location.hash = ''"); await sleep(200);

  // ---------- Neo-Tokyo cypherpunk overhaul: personas, zero side-scroll, and WCAG AA contrast in dark + light ----------
  {
    const contrastFn = "(() => {\n  const parse = (c) => { let m = (c||\"\").match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };\n  const over = (fg, bg) => { const a = fg[3]; return [fg[0]*a+bg[0]*(1-a), fg[1]*a+bg[1]*(1-a), fg[2]*a+bg[2]*(1-a), 1]; };\n  const lum = (c) => { const f = v => { v/=255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); }; return 0.2126*f(c[0])+0.7152*f(c[1])+0.0722*f(c[2]); };\n  const ratio = (a,b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05); };\n  const light = document.documentElement.getAttribute('data-theme') === 'light';\n  const bgOf = (el) => { let stack = []; let e = el; while (e && e.nodeType === 1) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c[3] > 0) { stack.push(c); if (c[3] >= 1) break; } e = e.parentElement; } let bg = light ? [245,244,240,1] : [6,8,15,1]; for (let i = stack.length - 1; i >= 0; i--) bg = over(stack[i], bg); return bg; };\n  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) return false; let e = el; while (e && e.nodeType === 1) { const cs = getComputedStyle(e); if (cs.visibility === \"hidden\" || cs.display === \"none\" || +cs.opacity === 0) return false; e = e.parentElement; } return true; };\n  const sel = (el) => { let s = el.tagName.toLowerCase(); if (el.id) s += \"#\"+el.id; if (typeof el.className === \"string\" && el.className) s += \".\" + el.className.trim().split(/\\s+/).join(\".\"); return s; };\n  const bad = []; let n = 0, min = 99;\n  for (const el of document.querySelectorAll(\"body *\")) {\n    if (!vis(el)) continue;\n    const cs = getComputedStyle(el);\n    const txt = [...el.childNodes].filter(x => x.nodeType === 3).map(x => x.textContent.trim()).join(\" \").trim();\n    const isSvg = el.tagName === \"text\" || el.tagName === \"tspan\";\n    if (!txt && !isSvg) continue;\n    let col = parse(isSvg ? cs.fill : cs.color); if (!col) continue;\n    const bg = isSvg ? bgOf(el.ownerSVGElement.parentElement || el.ownerSVGElement) : bgOf(el);\n    col = over(col, bg); const r = ratio(col, bg); n++; if (r < min) min = r;\n    if (r < 4.5) bad.push(sel(el) + \" \" + r.toFixed(2) + ' \"' + (txt || el.textContent).slice(0, 24) + '\"');\n  }\n  for (const el of document.querySelectorAll(\"input[placeholder]\")) { if (!vis(el)) continue; const pc = getComputedStyle(el, \"::placeholder\"); let col = parse(pc.color); if (!col) continue; const bg = bgOf(el); const r = ratio(over(col, bg), bg); n++; if (r < min) min = r; if (r < 4.5) bad.push(\"placeholder \" + r.toFixed(2)); }\n  return JSON.stringify({ n, min: +min.toFixed(2), bad: bad.slice(0, 8) });\n})()";
    const pages = [
      { label: "rankings", u: url, hashes: ["", "#fund/WNTR", "#fund/MST", "#fund/AZYY", "#fund/AVGW", "#fund/BRKC", "#fund/CHPY", "#fund/YSPC", "#fund/WEEK"] },
      { label: "deep-dives index", u: "file://" + __dirname + "/deep-dives/index.html", hashes: [""] },
      ...((fs.readdirSync(__dirname + "/deep-dives").filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && fs.existsSync(__dirname + "/deep-dives/" + d + "/index.html")).sort()).map(d => ({ label: "deep-dives " + d, u: "file://" + __dirname + "/deep-dives/" + d + "/index.html", hashes: [""] }))),
      { label: "snapshots index", u: "file://" + __dirname + "/snapshots/index.html", hashes: [""] },
      ...((fs.existsSync(__dirname + "/snapshots") ? fs.readdirSync(__dirname + "/snapshots").filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)) : []).sort().map(d => ({ label: "snapshots " + d, u: "file://" + __dirname + "/snapshots/" + d + "/index.html", hashes: [""] })))
    ];
    const vps = [{ w: 390, h: 844, mob: true }, { w: 768, h: 1024, mob: false }, { w: 1024, h: 768, mob: false }, { w: 1280, h: 900, mob: false }];
    for (const theme of ["dark", "light"]) {
      for (const p of pages) {
        await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        await send("Page.navigate", { url: bust(p.u) }); await sleep(500);
        await ev("localStorage.setItem('payrank_theme', " + JSON.stringify(theme) + ")");
        for (const hash of p.hashes) {
          await send("Page.navigate", { url: bust(p.u) + "&v=" + theme + hash }); await sleep(550);
          await ev("localStorage.setItem('payrank_theme', " + JSON.stringify(theme) + "); document.documentElement.setAttribute('data-theme', " + JSON.stringify(theme) + ")");
          await send("Page.navigate", { url: bust(p.u) + "&v=" + theme + "b" + hash }); await sleep(550);
          for (let attempt = 0; attempt < 3; attempt++) {
            let matched = false;
            for (let i = 0; i < 25; i++) {
              try { matched = await ev("document.readyState === 'complete' && document.documentElement.getAttribute('data-theme') === " + JSON.stringify(theme) + " && localStorage.getItem('payrank_theme') === " + JSON.stringify(theme)); } catch (e) { matched = false; }
              if (matched) break;
              await sleep(120);
            }
            if (matched) break;
            try { await ev("localStorage.setItem('payrank_theme', " + JSON.stringify(theme) + ")"); } catch (e) {}
            await send("Page.navigate", { url: bust(p.u) + "&v=" + theme + "r" + attempt + hash });
            await sleep(400);
          }
          const where = theme + " " + p.label + (hash ? " " + hash : "");
          for (const vp of vps) {
            await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: vp.mob });
            await sleep(220);
            const ov = JSON.parse(await ev("(() => { const de = document.documentElement; const w = document.querySelector('#tierView:not([hidden]) .tbl') || document.querySelector('.tbl'); return JSON.stringify({ docSw: de.scrollWidth, docCw: de.clientWidth, wrapSw: w ? w.scrollWidth : 0, wrapCw: w ? w.clientWidth : 0, theme: de.getAttribute('data-theme') }); })()"));
            check(where + " at " + vp.w + "px: zero horizontal scroll (document + table wrapper)", ov.theme === theme && ov.docSw <= ov.docCw && ov.wrapSw <= ov.wrapCw, JSON.stringify(ov));
          }
          for (const vp of [{ w: 1280 }, { w: 390 }]) {
            await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: 900, deviceScaleFactor: 1, mobile: vp.w < 600 });
            await sleep(220);
            const ct = JSON.parse(await ev(contrastFn));
            check(where + " at " + vp.w + "px: every text element, badge, and placeholder has >= 4.5:1 contrast", ct.bad.length === 0 && ct.n > 10, ct.n + " checked, min " + ct.min + (ct.bad.length ? ", bad: " + ct.bad.join(" | ") : ""));
          }
          if (p.label === "rankings" && hash === "") {
            await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(150);
            const pc = JSON.parse(await ev("(() => { const opts = [...document.querySelectorAll('#tagFilter option')].map(o => o.value + ':' + o.textContent.trim()); const tags = [...document.querySelectorAll('#tierTable .charTag')]; const clipped = tags.filter(t => t.scrollWidth > t.clientWidth + 1).map(t => t.textContent.trim()); return JSON.stringify({ opts, clipped }); })()"));
            check(theme + " personas: #tagFilter lists All Tags plus the 9 personas in priority order", pc.opts.map(o => o.split(":")[0]).join(",") === ",dmw,honeypot,ronin,highlander,prodigy,kaiju,chrono,cipher,basalt" && /Dead Man Walking/.test(pc.opts[1]) && /Basalt/.test(pc.opts[9]), pc.opts.join(" | "));
            await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await sleep(200);
            const mc = JSON.parse(await ev("(() => { const tags = [...document.querySelectorAll('#tierTable .charTag')]; return JSON.stringify({ clipped: tags.filter(t => t.scrollWidth > t.clientWidth + 1).map(t => t.textContent.trim()) }); })()"));
            check(theme + " personas: persona pills are fully visible (not clipped) in the 390px table", pc.clipped.length === 0 && mc.clipped.length === 0, pc.clipped.concat(mc.clipped).join(","));
          }
        }
      }
    }
    await ev("localStorage.setItem('payrank_theme', 'dark')");

  // ---------- "New here?" beginner explainer modal ----------
  {
    const nhState = "(() => { const m = document.getElementById('newHereModal'); const b = document.getElementById('newHereBtn'); const de = document.documentElement; const d = m && m.querySelector('.nhDialog'); const body = m && m.querySelector('.nhBody'); return JSON.stringify({ exists: !!m && !!b, open: !!m && !m.hidden, expanded: b ? b.getAttribute('aria-expanded') : null, lock: de.classList.contains('nhLock'), bodyOverflow: getComputedStyle(document.body).overflowY, docSw: de.scrollWidth, docCw: de.clientWidth, dlgSw: d ? d.scrollWidth : 0, dlgCw: d ? d.clientWidth : 0, bodySw: body ? body.scrollWidth : 0, bodyCw: body ? body.clientWidth : 0, focus: document.activeElement ? (document.activeElement.id || document.activeElement.className) : null, scrollY: window.scrollY }); })()";
    const key = async (k, code, vk) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); await sleep(120); };
    const clickSel = async (sel) => { const [x, y] = await center(sel); await mouse("mousePressed", x, y); await mouse("mouseReleased", x, y); await sleep(180); };
    for (const theme of ["dark", "light"]) {
      for (const vp of [{ w: 390, h: 844, mob: true }, { w: 1280, h: 860, mob: false }]) {
        const tag = theme + " New here? " + vp.w + "px";
        await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: vp.mob });
        await send("Page.navigate", { url: url + "?nh=" + theme + vp.w }); await sleep(300);
        await ev("localStorage.setItem('payrank_theme', " + JSON.stringify(theme) + ")");
        await send("Page.navigate", { url: url + "?nh2=" + theme + vp.w }); await sleep(800);
        const hdr = JSON.parse(await ev("(() => { const b = document.getElementById('newHereBtn'); if (!b) return JSON.stringify({ missing: true }); const r = b.getBoundingClientRect(), dd = document.getElementById('deepDivesLink').getBoundingClientRect(), tt = document.getElementById('themeToggle').getBoundingClientRect(), h = document.querySelector('body>main>header').getBoundingClientRect(); return JSON.stringify({ text: b.textContent.trim(), visible: r.width > 0 && r.height > 0, inHeader: r.top >= h.top && r.bottom <= h.bottom + 1 && r.left >= 0 && r.right <= window.innerWidth, afterDeepDives: r.left >= dd.right - 1 || r.top >= dd.bottom - 1, sameRowAsDeepDives: Math.abs(r.top - dd.top) < 3, beforeToggle: r.right <= tt.left + 1 || r.bottom <= tt.top + 1, h: Math.round(r.height) }); })()"));
        check(tag + ": compact 'New here?' button sits in the header beside Deep Dives / theme toggle", !hdr.missing && hdr.text === "New here?" && hdr.visible && hdr.inHeader && hdr.afterDeepDives && hdr.beforeToggle, JSON.stringify(hdr));
        let st = JSON.parse(await ev(nhState));
        check(tag + ": modal is closed on page load", st.exists && !st.open && !st.lock, JSON.stringify(st));
        await clickSel("#newHereBtn");
        st = JSON.parse(await ev(nhState));
        check(tag + ": clicking 'New here?' opens the modal and locks background scroll", st.open && st.expanded === "true" && st.lock && st.bodyOverflow === "hidden", JSON.stringify(st));
        const copy = await ev("document.getElementById('newHereModal').innerText");
        const want = ["What's a weekly-pay ETF?", "any normal stock brokerage app", "What's the catch?", "Big weekly payouts don't automatically mean profit", "How to read the tier list", "all " + UNI.n + " weekly-pay funds", "S-Tier", "D-Tier", "What the tags mean", "Highlander", "Kaiju", "Honeypot", "Dead Man Walking", "Data-driven rankings, updated every Friday. Not financial advice.", "Got it"];
        const missing = want.filter(t => !copy.toLowerCase().includes(t.toLowerCase()));
        check(tag + ": modal has the plain-English explainer sections, tag badges, footer note, and Got it", missing.length === 0 && await ev("document.querySelectorAll('#newHereModal a').length === 0"), missing.join(" | "));
        check(tag + ": zero horizontal scroll with the modal open (document + dialog + dialog body)", st.docSw <= st.docCw && st.dlgSw <= st.dlgCw && st.bodySw <= st.bodyCw, JSON.stringify({ doc: st.docSw + "/" + st.docCw, dlg: st.dlgSw + "/" + st.dlgCw, body: st.bodySw + "/" + st.bodyCw }));
        const before = st.scrollY;
        await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 4, y: Math.round(vp.h / 2), deltaX: 0, deltaY: 400 }); await sleep(200);
        const afterWheel = JSON.parse(await ev(nhState));
        check(tag + ": background page does not scroll while the modal is open", afterWheel.scrollY === before && afterWheel.open, before + " -> " + afterWheel.scrollY);
        const ct = JSON.parse(await ev(contrastFn));
        check(tag + ": every text element in the open modal and page has >= 4.5:1 contrast", ct.bad.length === 0 && ct.n > 10, ct.n + " checked, min " + ct.min + (ct.bad.length ? ", bad: " + ct.bad.join(" | ") : ""));
        if (vp.w === 390 && theme === "dark") { await shot("payrank-new-here-mobile.png"); }
        // close via Escape
        await key("Escape", "Escape", 27);
        st = JSON.parse(await ev(nhState));
        check(tag + ": Escape closes the modal, unlocks scroll, and returns focus to the button", !st.open && !st.lock && st.bodyOverflow !== "hidden" && st.expanded === "false" && st.focus === "newHereBtn", JSON.stringify(st));
        // close via Got it
        await clickSel("#newHereBtn");
        await clickSel("#newHereGot");
        st = JSON.parse(await ev(nhState));
        check(tag + ": 'Got it' closes the modal and unlocks scroll", !st.open && !st.lock, JSON.stringify(st));
        // close via x
        await clickSel("#newHereBtn");
        await clickSel("#newHereX");
        st = JSON.parse(await ev(nhState));
        check(tag + ": the x button closes the modal and unlocks scroll", !st.open && !st.lock, JSON.stringify(st));
        // close via backdrop
        await clickSel("#newHereBtn");
        const bp = JSON.parse(await ev("(() => { const r = document.querySelector('#newHereModal .nhDialog').getBoundingClientRect(); return JSON.stringify([Math.max(2, Math.round(r.left / 2)), Math.max(2, Math.round(r.top / 2))]); })()"));
        await mouse("mousePressed", bp[0], bp[1]); await mouse("mouseReleased", bp[0], bp[1]); await sleep(180);
        st = JSON.parse(await ev(nhState));
        check(tag + ": clicking the backdrop closes the modal and unlocks scroll", !st.open && !st.lock, JSON.stringify({ bp, st }));
        // clicking inside the dialog does not close it
        await clickSel("#newHereBtn");
        await clickSel("#newHereTitle");
        st = JSON.parse(await ev(nhState));
        check(tag + ": clicking inside the dialog keeps it open", st.open, JSON.stringify(st));
        await key("Tab", "Tab", 9);
        const f1 = await ev("document.activeElement.id");
        await key("Tab", "Tab", 9);
        const f2 = await ev("document.activeElement.id");
        check(tag + ": Tab keeps keyboard focus inside the open dialog", ["newHereX", "newHereGot"].includes(f1) && ["newHereX", "newHereGot"].includes(f2) && f1 !== f2, f1 + " -> " + f2);
        await key("Escape", "Escape", 27);
      }
    }
    check("New here? button label contains no banned copy", await ev("!/(hose|friday drinks|yamaguchi|kauai)/i.test(document.getElementById('newHereBtn').textContent + document.getElementById('newHereModal').textContent)"));
    await ev("localStorage.setItem('payrank_theme', 'dark')");
  }
  }

  // ---------- Sticky search dock: pinned at top while scrolling, scroll-to-results, clear button, "/" shortcut ----------
  {
    const key = async (k, code, vk, text) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, text }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }); };
    const typeText = async (t) => { for (const ch of t) await key(ch, "Key" + ch, ch.charCodeAt(0), ch); await sleep(250); };
    const pairContrast = "(fg, bg) => { const p = c => (c.match(/[\\d.]+/g) || []).map(Number); const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); }; const a = p(fg), b = p(bg); const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); }";
    for (const theme of ["dark", "light"]) {
      for (const vp of [{ w: 390, h: 844, mob: true }, { w: 1280, h: 800, mob: false }]) {
        const tag = "sticky search " + vp.w + "px " + theme;
        await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: vp.mob });
        await send("Page.navigate", { url: url + "?sticky=" + theme + vp.w }); await sleep(800);
        await ev("localStorage.setItem('payrank_theme', " + JSON.stringify(theme) + "); document.documentElement.setAttribute('data-theme', " + JSON.stringify(theme) + ")"); await sleep(150);
        const base = JSON.parse(await ev("(() => { const d = document.getElementById('searchDock'); const lb = document.querySelector('.lbTools'); return JSON.stringify({ rows: document.querySelectorAll('#tierTable tbody tr:not(.moreRow)').length, dockH: d.getBoundingClientRect().height, pos: getComputedStyle(d).position, z: +getComputedStyle(d).zIndex, lbInDock: d.contains(lb), clearHidden: document.getElementById('tierSearchClear').hidden, theme: document.documentElement.getAttribute('data-theme') }); })()"));
        check(tag + ": only the compact search row is sticky (46-54px), filters stay outside it, clear button hidden when empty", base.rows === UNI.n && base.pos === "sticky" && base.dockH >= 46 && base.dockH <= 54 && !base.lbInDock && base.clearHidden && base.z > 3 && base.z < 50 && base.theme === theme, JSON.stringify(base));
        await ev("window.scrollTo(0, 1500)"); await sleep(300);
        const pin = JSON.parse(await ev("(() => { const r = document.getElementById('tierSearch').getBoundingClientRect(); const d = document.getElementById('searchDock').getBoundingClientRect(); const lb = document.querySelector('.lbTools').getBoundingClientRect(); const th = document.querySelector('#tierTable thead th'); const thr = th.getBoundingClientRect(); return JSON.stringify({ y: window.scrollY, top: r.top, bottom: r.bottom, dockTop: d.top, dockBottom: d.bottom, lbBottom: lb.bottom, thTop: thr.top, thStickyViewport: getComputedStyle(th).position === 'sticky' && getComputedStyle(th.closest('.tbl')).overflowX === 'visible' }); })()"));
        check(tag + ": after scrolling down 1500px the search input stays pinned at the top (top >= 0 && bottom <= 80)", pin.y >= 1400 && pin.top >= 0 && pin.bottom <= 80, JSON.stringify(pin));
        check(tag + ": filter controls scroll away naturally and the sticky table header never overlaps the search dock", pin.lbBottom < pin.dockTop && (!pin.thStickyViewport || pin.thTop >= pin.dockBottom - 1), JSON.stringify(pin));
        await ev("document.getElementById('tierSearch').focus()");
        await typeText("MRNY");
        const typed = JSON.parse(await ev("(() => { const rows = [...document.querySelectorAll('#tierTable tbody tr:not(.moreRow)')]; const r = rows[0]; const b = r.getBoundingClientRect(); const d = document.getElementById('searchDock').getBoundingClientRect(); const hit = document.elementFromPoint(b.left + Math.min(60, b.width / 2), b.top + b.height / 2); return JSON.stringify({ value: document.getElementById('tierSearch').value, rows: rows.length, tick: r ? (r.querySelector('.pcTick') || {}).textContent : null, rowTop: b.top, rowBottom: b.bottom, dockBottom: d.bottom, vh: window.innerHeight, visible: b.top >= d.bottom - 1 && b.bottom <= window.innerHeight && !!hit && r.contains(hit), clearShown: !document.getElementById('tierSearchClear').hidden }); })()"));
        check(tag + ": typing a ticker while scrolled down immediately shows that row in the viewport below the sticky search", typed.value === "MRNY" && typed.tick === "MRNY" && typed.visible && typed.clearShown, JSON.stringify(typed));
        const cc = JSON.parse(await ev("(() => { const b = document.getElementById('tierSearchClear').getBoundingClientRect(); return JSON.stringify([b.left + b.width / 2, b.top + b.height / 2]); })()"));
        await mouse("mousePressed", cc[0], cc[1]); await mouse("mouseReleased", cc[0], cc[1]); await sleep(300);
        const cleared = JSON.parse(await ev("JSON.stringify({ value: document.getElementById('tierSearch').value, rows: document.querySelectorAll('#tierTable tbody tr:not(.moreRow)').length, clearHidden: document.getElementById('tierSearchClear').hidden, active: document.activeElement.id })"));
        check(tag + ": clicking the clear x button clears the input and restores every live fund row", cleared.value === "" && cleared.rows === UNI.n && cleared.clearHidden, JSON.stringify(cleared));
        await ev("document.activeElement.blur(); window.scrollTo(0, 1500)"); await sleep(200);
        await key("/", "Slash", 191, "/"); await sleep(150);
        const slash = JSON.parse(await ev("JSON.stringify({ active: document.activeElement.id, value: document.getElementById('tierSearch').value })"));
        check(tag + ": pressing / focuses the search input without typing a slash", slash.active === "tierSearch" && slash.value === "", JSON.stringify(slash));
        if (vp.w === 1280) {
          await ev("document.activeElement.blur(); document.getElementById('styleFilter').focus()");
          await key("/", "Slash", 191, "/"); await sleep(100);
          const inSel = await ev("document.activeElement.id");
          await ev("document.getElementById('styleFilter').blur(); document.getElementById('newHereBtn').click()"); await sleep(250);
          await key("/", "Slash", 191, "/"); await sleep(100);
          const inModal = await ev("document.activeElement.id");
          await key("Escape", "Escape", 27); await sleep(200);
          check(tag + ": / does not hijack focus from another field or an open modal", inSel === "styleFilter" && inModal !== "tierSearch", inSel + " / " + inModal);
        }
        const fin = JSON.parse(await ev("(() => { const de = document.documentElement; const inp = document.getElementById('tierSearch'); const pc = " + pairContrast + "; return JSON.stringify({ sw: de.scrollWidth, cw: de.clientWidth, inputText: pc(getComputedStyle(inp).color, getComputedStyle(inp).backgroundColor), placeholder: pc(getComputedStyle(inp, '::placeholder').color, getComputedStyle(inp).backgroundColor) }); })()"));
        check(tag + ": zero horizontal scroll and search text/placeholder >= 4.5:1 contrast", fin.sw <= fin.cw && fin.inputText >= 4.5 && fin.placeholder >= 4.5, JSON.stringify(fin));
      }
    }
    await ev("localStorage.setItem('payrank_theme', 'dark')");
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  }
  // ---------- Stat Sheet sticky instant-jump ticker search ----------
  {
    const key = async (k, code, vk, text) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, text }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }); };
    const typeText = async (t) => { for (const ch of t) await key(ch, "Key" + ch, ch.charCodeAt(0), ch); await sleep(250); };
    const clickAt = async (x, y) => { await mouse("mousePressed", x, y); await mouse("mouseReleased", x, y); await sleep(300); };
    const pc = "(fg, bg) => { const p = c => { const v = (c.match(/[\\d.]+/g) || []).map(Number); return v.length > 3 ? v : v.concat([1]); }; const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); }; const a = p(fg), b = p(bg); const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); }";
    const stateExpr = "(() => { const i = document.getElementById('ssJumpInput'); const l = document.getElementById('ssJumpList'); const top = document.querySelector('#fundView .ssTop'); const ir = i ? i.getBoundingClientRect() : null; const de = document.documentElement; return JSON.stringify({ fvHidden: document.getElementById('fundView').hidden, tick: (document.getElementById('ssTicker') || {}).textContent || null, hash: location.hash, y: window.scrollY, hasInput: !!i, inTop: !!(i && top && top.contains(i)), placeholder: i ? i.placeholder : null, sticky: top ? getComputedStyle(top).position : null, top: ir ? ir.top : null, bottom: ir ? ir.bottom : null, val: i ? i.value : null, listOpen: !!l && !l.hidden, opts: l ? [...l.querySelectorAll('li[data-jump]')].map(x => x.getAttribute('data-jump') + ':' + !!x.querySelector('.tier') + ':' + !!x.querySelector('.ssJumpNm')) : [], clearShown: !!document.getElementById('ssJumpClear') && !document.getElementById('ssJumpClear').hidden, active: document.activeElement.id, sw: de.scrollWidth, cw: de.clientWidth }); })()";
    for (const theme of ["dark", "light"]) {
      for (const vp of [{ w: 390, h: 844, mob: true }, { w: 1280, h: 800, mob: false }]) {
        const tag = "stat sheet jump " + vp.w + "px " + theme;
        await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: vp.mob });
        await send("Page.navigate", { url: url + "?ssjump=" + theme + vp.w + "#fund/CHPY" }); await sleep(850);
        await ev("localStorage.setItem('payrank_theme', " + JSON.stringify(theme) + "); document.documentElement.setAttribute('data-theme', " + JSON.stringify(theme) + ")"); await sleep(150);
        let s = JSON.parse(await ev(stateExpr));
        check(tag + ": opening CHPY's Stat Sheet shows the 'Search' search box inside the sticky top bar", !s.fvHidden && s.tick === "CHPY" && s.hasInput && s.inTop && s.sticky === "sticky" && s.placeholder === "Search" && !s.clearShown, JSON.stringify(s));
        await ev("window.scrollTo(0, 1200)"); await sleep(300);
        s = JSON.parse(await ev(stateExpr));
        check(tag + ": after scrolling down inside the Stat Sheet the search stays pinned at the top", s.y >= 600 && s.top >= 0 && s.bottom <= 80, JSON.stringify(s));
        await ev("document.activeElement && document.activeElement.blur()");
        await key("/", "Slash", 191, "/"); await sleep(120);
        s = JSON.parse(await ev(stateExpr));
        check(tag + ": pressing / while the Stat Sheet is open focuses the Stat Sheet search", s.active === "ssJumpInput" && s.val === "", JSON.stringify(s));
        await typeText("CVNY");
        s = JSON.parse(await ev(stateExpr));
        check(tag + ": typing CVNY while viewing CHPY opens the autocomplete dropdown with Tier plate, ticker, and name", s.listOpen && s.opts.length >= 1 && s.opts.length <= 8 && s.opts[0] === "CVNY:true:true" && s.clearShown && s.tick === "CHPY", JSON.stringify(s));
        const ct = JSON.parse(await ev("(() => { const pc = " + pc + "; const i = document.getElementById('ssJumpInput'); const ib = getComputedStyle(i).backgroundColor; const base = document.documentElement.getAttribute('data-theme') === 'light' ? [255,254,251] : [10,14,26]; const pr = c => { const v = (c.match(/[0-9.]+/g) || []).map(Number); return v.length > 3 ? v : v.concat([1]); }; const blend = (c, b) => { const a = c.length > 3 ? c[3] : 1; return 'rgb(' + [0,1,2].map(k => c[k]*a + b[k]*(1-a)).join(',') + ')'; }; const lb = blend(pr(getComputedStyle(document.getElementById('ssJumpList')).backgroundColor), base); const rowBg = li => blend(pr(getComputedStyle(li).backgroundColor), pr(lb)); const rows = [...document.querySelectorAll('#ssJumpList li[data-jump]')]; const rc = rows.map(li => pc(getComputedStyle(li.querySelector('.ssJumpTk')).color, rowBg(li))); const nc = rows.map(li => pc(getComputedStyle(li.querySelector('.ssJumpNm')).color, rowBg(li))); const sel = document.querySelector('#ssJumpList li[aria-selected=true]'); const sb = sel ? rowBg(sel) : lb; const de = document.documentElement; return JSON.stringify({ sw: de.scrollWidth, cw: de.clientWidth, input: pc(getComputedStyle(i).color, blend(pr(ib), base)), placeholder: pc(getComputedStyle(i, '::placeholder').color, blend(pr(ib), base)), rowMin: Math.min(...rc), nameMin: Math.min(...nc), selTk: sel ? pc(getComputedStyle(sel.querySelector('.ssJumpTk')).color, sb) : null, selNm: sel ? pc(getComputedStyle(sel.querySelector('.ssJumpNm')).color, sb) : null, clear: pc(getComputedStyle(document.getElementById('ssJumpClear')).color, blend(pr(ib), base)) }); })()"));
        const mins = [ct.input, ct.placeholder, ct.rowMin, ct.nameMin, ct.selTk, ct.selNm, ct.clear];
        check(tag + ": dropdown visible: zero horizontal scroll and >= 4.5:1 contrast on input, placeholder, clear, and dropdown rows", ct.sw <= ct.cw && mins.every(v => v >= 4.5), JSON.stringify(ct));
        if (vp.w === 390) {
          const oc = JSON.parse(await ev("(() => { const o = document.querySelector('#ssJumpList li[data-jump=CVNY]').getBoundingClientRect(); return JSON.stringify([o.left + o.width / 2, o.top + o.height / 2]); })()"));
          await clickAt(oc[0], oc[1]);
        } else {
          await key("Enter", "Enter", 13, "\r"); await sleep(350);
        }
        s = JSON.parse(await ev(stateExpr));
        check(tag + ": " + (vp.w === 390 ? "clicking the CVNY match" : "pressing Enter on the top match") + " switches the Stat Sheet to CVNY, clears the search, closes the dropdown, and scrolls to the top", s.tick === "CVNY" && s.hash === "#fund/CVNY" && s.val === "" && !s.listOpen && s.y === 0 && !s.clearShown, JSON.stringify(s));
        // Escape closes the dropdown first, then the Stat Sheet on a second press
        await ev("document.getElementById('ssJumpInput').focus()");
        await typeText("TSL");
        await key("Escape", "Escape", 27); await sleep(150);
        const e1 = JSON.parse(await ev(stateExpr));
        await key("Escape", "Escape", 27); await sleep(300);
        const e2 = JSON.parse(await ev(stateExpr));
        check(tag + ": first Escape closes the dropdown, second Escape leaves the Stat Sheet", !e1.listOpen && !e1.fvHidden && e2.fvHidden, JSON.stringify({ e1: { listOpen: e1.listOpen, fvHidden: e1.fvHidden }, e2: { fvHidden: e2.fvHidden } }));
        // outside click closes dropdown; clear button clears text
        await send("Page.navigate", { url: url + "?ssjump2=" + theme + vp.w + "#fund/CHPY" }); await sleep(850);
        await ev("localStorage.setItem('payrank_theme', " + JSON.stringify(theme) + "); document.documentElement.setAttribute('data-theme', " + JSON.stringify(theme) + ")");
        await ev("document.getElementById('ssJumpInput').focus()");
        await typeText("yield");
        const before = JSON.parse(await ev(stateExpr));
        await clickAt(Math.round(vp.w / 2), vp.h - 30);
        const outside = JSON.parse(await ev(stateExpr));
        await ev("document.getElementById('ssJumpInput').focus()"); await sleep(150);
        const xc = JSON.parse(await ev("(() => { const b = document.getElementById('ssJumpClear').getBoundingClientRect(); return JSON.stringify([b.left + b.width / 2, b.top + b.height / 2]); })()"));
        await clickAt(xc[0], xc[1]);
        const cleared = JSON.parse(await ev(stateExpr));
        check(tag + ": up to 8 matches for a broad query, outside click closes the dropdown, and the x clears the text", before.listOpen && before.opts.length > 1 && before.opts.length <= 8 && !outside.listOpen && !outside.fvHidden && cleared.val === "" && !cleared.clearShown && !cleared.listOpen, JSON.stringify({ before: before.opts.length, outsideOpen: outside.listOpen, cleared: cleared.val }));
      }
    }
    await ev("localStorage.setItem('payrank_theme', 'dark')");
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url }); await sleep(700);
  }
  // ---------- iOS focus auto-zoom fix: form controls >= 16px on mobile; Stat Sheet placeholder reads "Search" ----------
  {
    for (const theme of ["dark", "light"]) {
      await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await send("Page.navigate", { url: url + "?fs16=" + theme }); await sleep(800);
      await ev("localStorage.setItem('payrank_theme', " + JSON.stringify(theme) + "); document.documentElement.setAttribute('data-theme', " + JSON.stringify(theme) + ")"); await sleep(150);
      const main = JSON.parse(await ev("(() => { const px = e => parseFloat(getComputedStyle(e).fontSize); const ctl = [...document.querySelectorAll('input,select,textarea')].filter(e => !['range','checkbox','radio'].includes(e.type)).map(e => [e.id || e.tagName, px(e)]); return JSON.stringify({ search: px(document.getElementById('tierSearch')), ctl, small: ctl.filter(c => c[1] < 16), vp: document.querySelector('meta[name=viewport]').content, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }); })()"));
      check("iOS zoom fix 390px " + theme + ": Weekly Rankings search input computed font-size >= 16px", main.search >= 16, main.search + "px");
      check("iOS zoom fix 390px " + theme + ": every input/select on Weekly Rankings computed font-size >= 16px", main.ctl.length >= 4 && main.small.length === 0, JSON.stringify(main.ctl));
      check("iOS zoom fix 390px " + theme + ": viewport meta unchanged (no maximum-scale or user-scalable)", main.vp === "width=device-width, initial-scale=1", main.vp);
      await send("Page.navigate", { url: url + "?fs16b=" + theme + "#fund/CHPY" }); await sleep(850);
      await ev("localStorage.setItem('payrank_theme', " + JSON.stringify(theme) + "); document.documentElement.setAttribute('data-theme', " + JSON.stringify(theme) + ")"); await sleep(150);
      const sheet = JSON.parse(await ev("(() => { const i = document.getElementById('ssJumpInput'); return JSON.stringify({ fs: parseFloat(getComputedStyle(i).fontSize), ph: i.placeholder, h: Math.round(i.getBoundingClientRect().height), sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, jumpText: /jump to ticker/i.test(document.getElementById('fundView').innerHTML) }); })()"));
      check("iOS zoom fix 390px " + theme + ": Stat Sheet search input computed font-size >= 16px", sheet.fs >= 16, sheet.fs + "px");
      check("Stat Sheet 390px " + theme + ": search placeholder is \"Search\" with no 'Jump to ticker' text", sheet.ph === "Search" && !sheet.jumpText, JSON.stringify(sheet));
    }
    await ev("localStorage.setItem('payrank_theme', 'dark')");
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url }); await sleep(700);
  }
  check("zero console errors / exceptions", errors.length === 0, errors.join(" ; "));

  for (const r of results) console.log(r);
  const fails = results.filter(r => r.startsWith("FAIL")).length;
  console.log("\n" + (results.length - fails) + " passed, " + fails + " failed");
  ws.close();
  chrome.kill();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); chrome.kill(); process.exit(1); });
