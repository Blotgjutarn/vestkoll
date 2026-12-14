// Riksbank daily rates (SEK per 1 unit of currency). Skatteverket: if you have not exchanged, use the
// Riksbank rate of the transaction day, or the latest published rate before it if there is none that day.

/** @param {{rates: Record<string, Record<string, number>>}} data contents of data/rates.json */
export function createRates(data) {
  const sorted = {};
  for (const [cur, byDate] of Object.entries(data.rates)) {
    sorted[cur] = Object.keys(byDate).sort();
  }
  return {
    /** @returns {{rate: number, date: string}} rate and the date it was published */
    lookup(currency, date) {
      if (currency === 'SEK') return { rate: 1, date };
      const dates = sorted[currency];
      if (!dates) throw new Error(`No exchange rates for ${currency}`);
      // binary search: last published date <= date
      let lo = 0, hi = dates.length - 1, hit = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (dates[mid] <= date) { hit = mid; lo = mid + 1; } else { hi = mid - 1; }
      }
      if (hit < 0) throw new Error(`No ${currency} rate on or before ${date}`);
      const d = dates[hit];
      // A gap of more than 7 days means the bundled data is missing or stale, not a holiday.
      if ((Date.parse(date) - Date.parse(d)) / 864e5 > 7) {
        throw new Error(`${currency} rate for ${date} is missing (latest bundled: ${d})`);
      }
      return { rate: data.rates[currency][d], date: d };
    },
  };
}
