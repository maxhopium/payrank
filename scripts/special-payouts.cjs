// Special payout detection for PayRank.
//
// A weekly-pay fund sometimes declares a one-off distribution (a year-end capital gain or a
// special/supplemental payout) on top of its normal weekly payout. StockAnalysis dividend history
// does not label these, so PayRank flags them by size: a distribution is a special payout when it is
// more than SPECIAL_MULTIPLE times the median of the SPECIAL_LOOKBACK regular distributions before it.
// At least SPECIAL_MIN_PRIOR earlier regular distributions are required; with fewer there is not
// enough history to judge, so nothing is flagged. Flagged payouts never feed later medians.
//
// Threshold choice (checked against the Dec 31, 2026 data for all 144 ranked funds, 1,181 payouts
// that had 4+ earlier payouts in the stored history): the largest payout-to-trailing-median ratio
// among ordinary weekly payouts was 2.79x (WMTI, Nov 24, 2026), and the most volatile regular
// payers (DIPS, PLTY, FBY) stayed at 2.75x or below. The five year-end payouts sat far above that,
// from 5.03x (USOY) to 12.54x (QDTE). 3.5x leaves about 25% headroom above the most volatile
// regular payout and sits well below the smallest year-end payout.
//
// Special payouts are left out of Payout Stability only. They still count at their actual amount in
// total return and in the yearly yield estimate, because the cash was paid.
"use strict";
const SPECIAL_MULTIPLE = 3.5;
const SPECIAL_LOOKBACK = 8;
const SPECIAL_MIN_PRIOR = 4;

function median(a) {
  const s = [...a].sort((x, y) => x - y), n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null;
}

// divs: [{ ex: "YYYY-MM-DD", amt: number, pay?: string }] in any order.
// Returns a Map keyed by ex-date for flagged payouts: { ex, amt, pay, median, multiple }.
function detectSpecialPayouts(divs) {
  const sorted = [...divs].filter((d) => d && isFinite(d.amt)).sort((a, b) => (a.ex < b.ex ? -1 : a.ex > b.ex ? 1 : 0));
  const regular = [];
  const flagged = new Map();
  for (const d of sorted) {
    const prior = regular.slice(-SPECIAL_LOOKBACK);
    if (prior.length >= SPECIAL_MIN_PRIOR) {
      const m = median(prior);
      if (m > 0 && d.amt > SPECIAL_MULTIPLE * m) {
        flagged.set(d.ex, { ex: d.ex, amt: d.amt, pay: d.pay || null, median: m, multiple: d.amt / m });
        continue;
      }
    }
    regular.push(d.amt);
  }
  return flagged;
}

module.exports = { SPECIAL_MULTIPLE, SPECIAL_LOOKBACK, SPECIAL_MIN_PRIOR, median, detectSpecialPayouts };
