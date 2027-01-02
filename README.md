# PayRank

[https://maxhopium.github.io/payrank/](https://maxhopium.github.io/payrank/)

**Weekly-Pay ETFs, Ranked Every Friday.**

**PayRank is active.** Every Friday after the U.S. market close, a GitHub Actions workflow refreshes the data, so the rankings track the latest trailing 12 weeks. GitHub Pages serves `index.html` from the repository root at [https://maxhopium.github.io/payrank/](https://maxhopium.github.io/payrank/). The current window covers closing prices for October 1 – December 24, 2026 (60 trading days).

## What's on the site

The rankings currently include **144 verified weekly-pay ETFs**. `scripts/refresh-data.mjs` discovers candidates from the StockAnalysis weekly dividend ETF list (158 listed). A fund is included when StockAnalysis lists its payout frequency as weekly and it has 10 to 14 distributions with ex-dividend dates in the trailing 12-week window (after the window-start close through the window end), with a median gap of 4 to 10 days between those dates. Twice-weekly funds and funds that are too new — fewer than 10 distributions in the window, or a first trade after the window start — are left out. The current list excludes 14 funds. Every exclusion, with the reason, is logged in `data-sources.json`.

The home page shows:

- **Top 3 Leaders**, a podium of the three highest PayRank scores.
- **On the Come Up**, a three-fund turnaround spotlight. Funds outside the top 3 that flipped from a negative Total Return in the prior 4 weeks to a positive Total Return in the last 4 weeks are listed first, ranked by the size of that swing. If fewer than three funds made that flip, the remaining spots go to other funds whose last 4 weeks improved on the prior 4 weeks.
- Search by ticker, company, or issuer, a Style filter, and Tier filters from S through D, on a sortable Weekly Rankings table. The Style filter lists each active style with its live fund count and works together with search and tier.
- **Beat the Underlying**, a shareable screener at `#beat-underlying`. For each fund tied to one underlying ticker, PayRank subtracts that ticker's 12-week cash total return (dividends included) from the fund's cash total return, the same Total Return shown in the leaderboard column. The button shows how many funds came out ahead. Each row shows the edge as a percent versus the underlying ticker. Basket funds are left off this list.
- **Rising Payouts**, a shareable screener at `#rising-payouts`. It uses the same payout trend as the stat sheet: the last 4 payouts' average versus the first 4 in the 12-week window. A fund is Rising when that change is 5% or more. The screeners stack. Combined links look like `#beat-underlying+rising-payouts` and `#beat-underlying+edge-meter`.
- **Edge Meter**, a 0 to 100 setup score for each fund tied to one underlying ticker. It blends underlying volatility, yearly yield capped at 100%, payout stability, and recent edge versus the underlying. Scores of 65 or higher are Loaded or Strong Setup. The screener is `#edge-meter`. The stat sheet shows the score, band, rank, and the four ingredients. It describes how the fund is built. It is not a prediction.
- Persona badges. Each badge has a one-line hover tooltip that describes that fund's last 12 weeks. The labels are Glass Cannon, Heavy Hitter, High Voltage, Hidden OP, Steady Anchor, Rising Contender, All-Rounder, Cold Streak, and Middle of the Pack. Selecting a badge opens a shareable style page at `#style/<key>`.

Each style page lists every fund in that style by PayRank score, with category rank, overall rank, and the four metrics. A switcher jumps between styles. A short guide says what the style means, the exact rule a fund must meet, and one thing to watch.

Select any fund to open its stat sheet at `#fund/TICKER`. The sheet includes:

- A Scout's Note near the top of the sheet. It reads the fund's own 12-week numbers in plain language, and, when the fund tracks one underlying ticker, compares the fund's total return with that ticker's total return including dividends.
- An interactive 12-week performance chart (Share Price, Cumulative Payouts, and Total Return across the 60 trading days in the window).
- A **$1,000 Invested** / **Percent Change** toggle.
- A simulated weekly **Reinvest Payouts** toggle. Weekly payouts are reinvested at each payout's payment-date closing price. Payouts not yet paid by the end of the 12-week window are held as pending cash. Taxes and fees are not included.
- A share-growth line on the chart. It always shows **Starting Shares** and **Ending Shares** for a $1,000 investment. With Reinvest Payouts checked, it also shows **Additional Shares** bought over the 12 weeks (and pending payout cash when a payout has not been paid yet). The crosshair labels Starting Shares, the share count on the hovered day, and Additional Shares. On the final day that share count is labeled Ending Shares.
- A **Compare versus** toggle for funds tied to one underlying ticker, such as Compare versus AMD. It draws that ticker's 12-week total return, including dividends the underlying stock or ETF paid during the window, on the same $1,000 or percent scale. Cash dividends are counted when Reinvest Payouts is off, and they are reinvested on the payment date when it is on. A verdict says whether the fund beat or trailed the underlying. Basket funds do not show the toggle.
- A crosshair readout on hover, touch, and keyboard (left and right arrow keys).
- **Payout Trend (Last 12 Weeks)** in the key stats: the change from the average of the first 4 weekly payouts to the average of the last 4. It is labeled Rising, Steady, or Shrinking and does not affect the PayRank score.
- **About the company** for mapped funds, or **About the fund** for multi-asset funds: sector and industry when a source publishes them, and a short description. The sheet has no news section. Rankings stay on the fund's own numbers.
- A PayRank Score Breakdown: four color-coded pillar cards for Total Return (40% weight), Price Change (30%), Payout Stability (20%), and Yearly Yield (10%). Each card shows the fund's rank on that pillar, the points earned toward the total score, a 0 to 100 bar, and a median tick for the full leaderboard. The points on the four cards add up to the PayRank score.
- The 12-week Weekly Payouts bar chart and the Payout History table.

## PayRank scoring

Scores use the trailing 12-week window. Each metric is scaled from 0 to 100 across the listed funds (best = 100, worst = 0), then combined with these weights:

- 40% Total Return
- 30% Price Change
- 20% Payout Stability
- 10% Yearly Yield

Yearly Yield above 100% is treated as 100% before scaling. The table still shows the uncapped estimate. Payout Stability is 100 minus the variation of the last 12 weekly distributions (standard deviation divided by their average, as a percent), floored at 0. Higher means steadier payouts.

Special payouts: a one-off distribution more than 3.5x the median of the 8 regular weekly payouts before it (for example a year-end capital gain) is marked with a small ✦ and left out of Payout Stability, so one extra check does not read as an unsteady fund. It still counts at its actual amount in Total Return and Yearly Yield, because the cash was paid. At least 4 earlier regular payouts are needed to judge; with fewer, nothing is flagged, and a flagged payout never feeds a later median. StockAnalysis dividend history does not label special payouts, so the rule is based on size. The 3.5x line comes from the December 31, 2026 data for all 144 ranked funds: ordinary weekly payouts never topped 2.79x their trailing median (WMTI, November 24, 2026), while the five year-end payouts ran 5.03x (USOY) to 12.54x (QDTE). The rule lives in `scripts/special-payouts.cjs`.

Tiers run from S through D. By rank percentile: S is the top 10%, A the next 20%, B the next 30%, C the next 25%, and D the bottom 15%. Fixed score bands are also available on the page.

**4-Week Payout Trend** is shown on each fund's stat sheet and does not affect the score. It compares the average of the latest 4 weekly distributions with the average of the 4 before: Up if more than 5% higher, Down if more than 5% lower, otherwise Flat.

## Updates

Every Friday at 21:45 UTC, `.github/workflows/weekly-refresh.yml` runs `scripts/refresh-data.mjs`, re-runs `node test-tracker.js`, and commits the updated `data-sources.json` and `index.html` only if the tests pass and the data changed. The workflow can also be started by hand from the Actions tab. Refresh commits are authored by `github-actions[bot]`.

## Local development and testing

```bash
node scripts/refresh-data.mjs   # refresh the universe and rewrite the data files
node test-tracker.js            # unit and data verification tests
node smoke.js                   # headless Chrome desktop and mobile checks
```

`node smoke.js` checks the page in headless Chrome at desktop size (1280×800) and mobile size (390×844).

## Disclaimer

Data tool only — not financial advice.
