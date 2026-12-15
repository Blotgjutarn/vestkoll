// Schwab Equity Award Center (EAC) transaction history -> Vestkoll events.
// Accepts the JSON export ("EquityAwardsCenter_Transactions_*.json", keys Transactions/FromDate/ToDate, older files
// use camelCase) and the CSV export of the same history (a transaction row with a Date, followed by detail rows
// with an empty Date).
//
// Mapping (format learned from the open-source parsers otroan/ESPP2, cgt-calc and capital-gains-uk-101):
//   Deposit "RS"        RSU shares deposited (NET of shares withheld for tax). Date = VestDate, fmv = VestFairMarketValue.
//   Lapse               RSU vest with gross Quantity; details per award: FairMarketValuePrice, NetSharesDeposited,
//                       SharesSoldWithheldForTaxes. Matched to the Deposit by (vest date, AwardId) so the benefit is on
//                       gross shares and only the net shares enter the pool. A Lapse with no Deposit becomes a VEST itself.
//   Deposit "ESPP"      Purchase. Date = PurchaseDate, price = PurchasePrice, fmv = PurchaseFairMarketValue. Since 2025
//                       tax may be settled in shares: NetSharesDeposited + SharesWithheld + SharesSold = Quantity.
//   Deposit "Div Reinv" Dividend reinvestment -> BUY at PurchasePrice.
//   Sale / Quick Sale / Forced Quick Sell -> SELL. Amount is net of fees; price is rebuilt from the money so a sale
//                       spanning lots at different prices is still exact.
//   Transfer / Journal with shares: moved to another account; the shares are still owned, so the Swedish average is
//                       unchanged (noted). Cash rows (Dividend, Tax Withholding, Wire, Adjustment...) are not K4 events.

const DESC_RS = 'rs', DESC_ESPP = 'espp', DESC_DIVREINV = 'div reinv';

/** Lower-case all object keys (recursively) so 'Transactions' and 'transactions' read the same. */
function lowerKeys(v) {
  if (Array.isArray(v)) return v.map(lowerKeys);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k.toLowerCase(), lowerKeys(x)]));
  }
  return v;
}

function money(v) {
  if (v == null) return null;
  const s = String(v).replace(/[$,\s]/g, '');
  if (s === '') return null;
  const neg = /^\(.*\)$/.test(s);
  const n = Number(s.replace(/[()]/g, ''));
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}
function qty(v) { return money(v); }

/** 'MM/DD/YYYY' (Schwab) or ISO -> 'YYYY-MM-DD' */
function isoDate(v) {
  if (!v) return null;
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

/** Details of one TransactionDetails entry: JSON wraps them as {Details: {...}}, CSV rows are flat. */
function details(t) {
  return (t.transactiondetails || []).map((d) => d.details ?? d);
}

export function isSchwabJson(text) {
  try {
    const d = JSON.parse(text);
    return !!(d && typeof d === 'object' && (d.Transactions || d.transactions) && (d.FromDate || d.fromDate || d.ToDate || d.toDate));
  } catch { return false; }
}

export function isSchwabCsv(text) {
  const head = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0].toLowerCase();
  return head.includes('action') && head.includes('feesandcommissions');
}

// ---- CSV -> the JSON shape -------------------------------------------------------------------------------------------

function splitCsvLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function csvToTransactions(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  // Some exports start with a title line ("Transactions for ..."); the header is the line that names Action.
  const hi = lines.findIndex((l) => /(^|,)"?action"?(,|$)/i.test(l));
  if (hi < 0) throw new Error('Schwab CSV: header row with "Action" not found');
  const head = splitCsvLine(lines[hi]).map((h) => h.replace(/\s/g, '').toLowerCase());
  const txs = [];
  for (const line of lines.slice(hi + 1)) {
    const cells = splitCsvLine(line);
    const row = {};
    head.forEach((h, i) => { if (h && cells[i] !== undefined && cells[i] !== '') row[h] = cells[i]; });
    if (!Object.keys(row).length) continue;
    if (row.date && isoDate(row.date)) txs.push({ ...row, transactiondetails: [] });
    else if (row.date) continue; // footer such as "Total"
    else if (txs.length) txs[txs.length - 1].transactiondetails.push(row);
  }
  return txs;
}

// ---- main -----------------------------------------------------------------------------------------------------------

/**
 * @param {string} text file contents (JSON or CSV)
 * @returns {{events: object[], notes: {code: string, ref?: string, n?: number}[], from?: string, to?: string}}
 */
export function parseSchwab(text) {
  let txs, from, to;
  if (isSchwabJson(text)) {
    const d = lowerKeys(JSON.parse(text));
    txs = d.transactions; from = isoDate(d.fromdate); to = isoDate(d.todate);
  } else if (isSchwabCsv(text)) {
    txs = csvToTransactions(text);
  } else {
    throw new Error('Not a Schwab Equity Award Center export (JSON or CSV)');
  }
  if (!Array.isArray(txs)) throw new Error('Schwab file: no transactions found');

  const events = [], notes = [];
  const note = (code, ref) => {
    const hit = notes.find((n) => n.code === code);
    if (hit) { hit.n++; if (ref && hit.refs.length < 5) hit.refs.push(ref); } else notes.push({ code, n: 1, refs: ref ? [ref] : [] });
  };

  // 1. Lapses, per (vest date, award id): gross/withheld/net + fmv.
  const lapses = new Map();
  for (const t of txs) {
    if ((t.action || '').toLowerCase() !== 'lapse') continue;
    const date = isoDate(t.date), symbol = t.symbol;
    const ds = details(t);
    if (!ds.length) { note('LAPSE_NO_DETAILS', `${date} ${symbol}`); continue; }
    for (const d of ds) {
      const net = qty(d.netsharesdeposited) ?? 0, withheld = qty(d.sharessoldwithheldfortaxes) ?? 0;
      const fmv = money(d.fairmarketvalueprice) ?? money(d.vestfairmarketvalue);
      const key = `${date}|${d.awardid ?? ''}`;
      lapses.set(key, { date, symbol, award: d.awardid ?? '', net, withheld, fmv, used: false });
    }
  }

  for (const t of txs) {
    const action = (t.action || '').toLowerCase();
    const desc = (t.description || '').toLowerCase();
    const symbol = t.symbol;
    const date = isoDate(t.date);
    const ref = `${date} ${t.action} ${symbol ?? ''}`.trim();
    const ds = details(t);
    const d0 = ds[0] || {};

    if (action === 'deposit' && desc === DESC_RS) {
      const vestDate = isoDate(d0.vestdate) || date;
      const shares = qty(t.quantity);
      const fmv = money(d0.vestfairmarketvalue);
      if (!shares || fmv == null) { note('SKIPPED_INCOMPLETE', ref); continue; }
      const lapse = lapses.get(`${vestDate}|${d0.awardid ?? ''}`);
      if (lapse && Math.abs(lapse.net - shares) < 1e-6) {
        lapse.used = true;
        events.push({ type: 'VEST', date: vestDate, symbol, shares: shares + lapse.withheld, fmv,
          ...(lapse.withheld ? { withheldShares: lapse.withheld } : {}), src: 'schwab' });
      } else {
        events.push({ type: 'VEST', date: vestDate, symbol, shares, fmv, src: 'schwab' });
        note('RSU_NET_ONLY', `${vestDate} ${symbol}`);
      }
    } else if (action === 'deposit' && desc === DESC_ESPP) {
      const pdate = isoDate(d0.purchasedate) || date;
      const shares = qty(t.quantity);
      const price = money(d0.purchaseprice), fmv = money(d0.purchasefairmarketvalue);
      if (!shares || price == null || fmv == null) { note('SKIPPED_INCOMPLETE', ref); continue; }
      const dep = qty(d0.netsharesdeposited), wh = qty(d0.shareswithheld), sold = qty(d0.sharessold);
      const ev = { type: 'ESPP', date: pdate, symbol, shares, price, fmv, src: 'schwab' };
      if (dep != null || wh != null || sold != null) {
        const net = dep ?? 0, out = (wh ?? 0) + (sold ?? 0);
        if (Math.abs(net + out - shares) < 1e-6) { if (out) ev.withheldShares = out; }
        else if (Math.abs(net - shares) > 1e-6) note('ESPP_COUNTS_MISMATCH', `${pdate} ${symbol}`);
      }
      events.push(ev);
    } else if (action === 'deposit' && desc === DESC_DIVREINV) {
      const shares = qty(t.quantity), price = money(d0.purchaseprice);
      if (!shares || price == null) { note('SKIPPED_INCOMPLETE', ref); continue; }
      events.push({ type: 'BUY', date, symbol, shares, price, src: 'schwab' });
    } else if (action === 'deposit') {
      note('UNKNOWN_DEPOSIT', `${ref} (${t.description})`);
    } else if (action === 'sale' || action === 'quick sale' || action === 'forced quick sell') {
      const shares = qty(t.quantity), amount = money(t.amount);
      const fees = Math.abs(money(t.feesandcommissions) ?? 0);
      let price;
      if (amount != null && shares) price = (amount + fees) / shares;
      else price = money(d0.saleprice);
      if (!shares || price == null) { note('SKIPPED_INCOMPLETE', ref); continue; }
      events.push({ type: 'SELL', date, symbol, shares, price: round(price, 6), ...(fees ? { fees } : {}), src: 'schwab' });
    } else if ((action === 'transfer' || action === 'journal') && qty(t.quantity)) {
      note('SHARES_TRANSFERRED', `${date} ${qty(t.quantity)} ${symbol}`);
    } else if (action === 'exercise and sell' || action === 'exercise and hold' || action.includes('option')) {
      note('OPTIONS_UNSUPPORTED', ref);
    } else if (action === 'dividend') {
      note('DIVIDENDS', date);
    }
    // lapse: handled above; cash rows: not K4 events
  }

  for (const l of lapses.values()) {
    if (l.used) continue;
    if (l.fmv == null || l.net + l.withheld <= 0) { note('LAPSE_NO_DETAILS', `${l.date} ${l.symbol}`); continue; }
    events.push({ type: 'VEST', date: l.date, symbol: l.symbol, shares: l.net + l.withheld, fmv: l.fmv,
      ...(l.withheld ? { withheldShares: l.withheld } : {}), src: 'schwab' });
    note('LAPSE_WITHOUT_DEPOSIT', `${l.date} ${l.symbol}`);
  }

  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { events, notes, from, to };
}

function round(x, d) { const f = 10 ** d; return Math.round(x * f) / f; }
