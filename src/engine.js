// Pure calculation engine: employee stock plan events -> Swedish K4 sales (genomsnittsmetoden, SEK)
// and the employment-income benefits (RSU vest value, ESPP discount) that belong in the tax return.
//
// Event shapes (dates are 'YYYY-MM-DD', amounts per share in `currency`, default USD):
//   VEST    {symbol, shares, fmv, withheldShares?}  RSU release. Benefit = shares * fmv (all gross shares, also
//           those withheld for tax). Shares kept = shares - withheldShares. Cost basis = fmv (the taxed value).
//   ESPP    {symbol, shares, price, fmv, withheldShares?} ESPP purchase. Benefit = (fmv - price) * shares (all
//           shares bought). Shares withheld for tax (Schwab since 2025) never reach the pool.
//           Cost basis = fmv (price paid + taxed benefit).
//   BUY     {symbol, shares, price, fees?}          Ordinary purchase. Cost = shares * price + fees.
//   SELL    {symbol, shares, price, fees?, sekRate?} Sale. Proceeds = shares * price - fees. sekRate = the actual
//           exchange rate if the money was converted to SEK within 30 days (Skatteverket rule); else Riksbank.
//   HOLDING {symbol, shares, costSek}               Opening position (earlier years, or the same share held at a
//           Swedish broker outside ISK) with its known SEK cost basis.
// Every event may carry `currency` (default 'USD') and `id` (echoed back in errors and rows).

const ACQUIRE = new Set(['HOLDING', 'VEST', 'ESPP', 'BUY']);
const EPS = 1e-9;

function num(v, what, ev) {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new Error(`${label(ev)}: ${what} is not a number`);
  return n;
}
function label(ev) {
  return `${ev.type ?? '?'} ${ev.symbol ?? ''} ${ev.date ?? ''}${ev.id != null ? ` (#${ev.id})` : ''}`.trim();
}

/**
 * @param {Array<object>} events
 * @param {{lookup(currency: string, date: string): {rate: number, date: string}}} rates
 * @returns {{sales: object[], benefits: object[], positions: object[], warnings: {code: string, ref?: string}[]}}
 */
export function compute(events, rates) {
  const warnings = [];
  const evs = events.map((e, i) => ({ ...e, _i: i }));
  for (const e of evs) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date ?? '')) throw new Error(`${label(e)}: date must be YYYY-MM-DD`);
    if (!e.symbol) throw new Error(`${label(e)}: symbol missing`);
    if (!ACQUIRE.has(e.type) && e.type !== 'SELL') throw new Error(`${label(e)}: unknown type`);
    e.symbol = String(e.symbol).trim().toUpperCase();
    e.currency = (e.currency || 'USD').toUpperCase();
  }
  // Same day: acquisitions before sales (a sell-to-cover sells shares vested that day). Otherwise input order.
  evs.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 :
    (ACQUIRE.has(a.type) ? 0 : 1) - (ACQUIRE.has(b.type) ? 0 : 1) || a._i - b._i));

  const pos = new Map(); // symbol -> {shares, costSek}
  const get = (s) => pos.get(s) ?? (pos.set(s, { shares: 0, costSek: 0 }), pos.get(s));
  const sales = [], benefits = [];

  for (const e of evs) {
    const p = get(e.symbol);
    const shares = num(e.shares, 'shares', e);
    if (shares <= 0) throw new Error(`${label(e)}: shares must be positive`);

    if (e.type === 'HOLDING') {
      p.shares += shares;
      p.costSek += num(e.costSek, 'costSek', e);
      continue;
    }
    const fx = rates.lookup(e.currency, e.date);

    if (e.type === 'VEST') {
      const fmv = num(e.fmv, 'fmv', e);
      const withheld = e.withheldShares ? num(e.withheldShares, 'withheldShares', e) : 0;
      if (withheld < 0 || withheld > shares + EPS) throw new Error(`${label(e)}: withheldShares out of range`);
      const kept = shares - withheld;
      const benefitSek = shares * fmv * fx.rate;
      benefits.push({ kind: 'RSU', date: e.date, symbol: e.symbol, shares, valuePerShare: fmv, currency: e.currency,
        rate: fx.rate, rateDate: fx.date, benefitSek, id: e.id });
      p.shares += kept;
      p.costSek += kept * fmv * fx.rate;
    } else if (e.type === 'ESPP') {
      const fmv = num(e.fmv, 'fmv', e), price = num(e.price, 'price', e);
      if (price > fmv + EPS) warnings.push({ code: 'ESPP_ABOVE_FMV', ref: label(e) });
      const withheld = e.withheldShares ? num(e.withheldShares, 'withheldShares', e) : 0;
      if (withheld < 0 || withheld > shares + EPS) throw new Error(`${label(e)}: withheldShares out of range`);
      const kept = shares - withheld;
      const benefitSek = Math.max(0, fmv - price) * shares * fx.rate;
      benefits.push({ kind: 'ESPP', date: e.date, symbol: e.symbol, shares, valuePerShare: fmv, pricePaid: price,
        currency: e.currency, rate: fx.rate, rateDate: fx.date, benefitSek, id: e.id });
      p.shares += kept;
      p.costSek += kept * Math.max(fmv, price) * fx.rate;
    } else if (e.type === 'BUY') {
      const price = num(e.price, 'price', e), fees = e.fees ? num(e.fees, 'fees', e) : 0;
      p.shares += shares;
      p.costSek += (shares * price + fees) * fx.rate;
    } else { // SELL
      if (shares > p.shares + EPS) {
        throw new Error(`${label(e)}: selling ${shares} shares but only ${round6(p.shares)} are held. ` +
          'Add the missing vests/purchases or an opening HOLDING.');
      }
      const price = num(e.price, 'price', e), fees = e.fees ? num(e.fees, 'fees', e) : 0;
      const rate = e.sekRate ? num(e.sekRate, 'sekRate', e) : fx.rate;
      const proceedsSek = (shares * price - fees) * rate;
      const avg = p.shares > EPS ? p.costSek / p.shares : 0;
      const costSek = avg * shares;
      p.shares -= shares;
      p.costSek -= costSek;
      if (p.shares < EPS) { p.shares = 0; p.costSek = 0; }
      sales.push({ date: e.date, symbol: e.symbol, shares, price, fees, currency: e.currency, rate,
        rateDate: e.sekRate ? e.date : fx.date, rateSource: e.sekRate ? 'own exchange' : 'Riksbank',
        proceedsSek, avgCostSek: avg, costSek, gainSek: proceedsSek - costSek, id: e.id });
    }
  }
  if (sales.some((s) => s.currency !== 'SEK' && s.rateSource === 'Riksbank')) {
    warnings.push({ code: 'FX_RECEIVABLE' });
  }
  const positions = [...pos.entries()].filter(([, p]) => p.shares > EPS)
    .map(([symbol, p]) => ({ symbol, shares: p.shares, costSek: p.costSek, avgCostSek: p.costSek / p.shares }));
  return { sales, benefits, positions, warnings };
}

function round6(x) { return Math.round(x * 1e6) / 1e6; }

/**
 * K4 section A rows for one income year: one row per sale, whole kronor.
 * Skatteverket (help text for K4 in Inkomstdeklaration 1): försäljningspris is rounded DOWN, omkostnadsbelopp UP,
 * antal to the nearest whole number. For listed shares the cost may instead be 20 % of the proceeds
 * (schablonmetoden); like Skatteverket's own e-service we pick the better of the two per sale (opts.schablon).
 * This only changes the K4 row; the average-cost pool in compute() is reduced by the real average cost either way.
 * Vinst/förlust are computed from the rounded amounts so each row adds up exactly.
 * @param {object[]} sales from compute()
 * @param {number} year income year
 * @param {Record<string,string>} names symbol -> security name (beteckning)
 * @param {{schablon?: boolean}} opts
 */
export function k4Rows(sales, year, names = {}, { schablon = true } = {}) {
  return sales.filter((s) => s.date.startsWith(`${year}-`)).map((s) => {
    const proceeds = Math.floor(s.proceedsSek + 1e-6);
    const avgCost = Math.ceil(s.costSek - 1e-6);
    const schablonCost = Math.ceil(Math.max(0, proceeds) * 0.2 - 1e-6);
    const useSchablon = schablon && schablonCost > avgCost;
    const cost = useSchablon ? schablonCost : avgCost;
    const diff = proceeds - cost;
    return {
      antal: Math.max(1, Math.round(s.shares)),
      beteckning: (names[s.symbol] ? `${names[s.symbol]} (${s.symbol})` : s.symbol).slice(0, 80),
      forsaljningspris: proceeds,
      omkostnadsbelopp: cost,
      vinst: diff > 0 ? diff : 0,
      forlust: diff < 0 ? -diff : 0,
      method: useSchablon ? 'schablon' : 'genomsnitt',
      date: s.date,
      sharesExact: s.shares,
    };
  });
}
