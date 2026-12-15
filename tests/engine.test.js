import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compute, k4Rows } from '../src/engine.js';
import { createRates } from '../src/rates.js';
import { buildSru, normalizePnr, latin1 } from '../src/sru.js';

// Fixed test rates (SEK per USD). 2026-03-07/08 are a weekend (no fixing).
const rates = createRates({ rates: { USD: {
  '2026-01-15': 10, '2026-03-06': 9, '2026-03-09': 9.5, '2026-06-15': 11, '2026-09-15': 10.5, '2026-11-02': 10,
} } });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} != ${b}`);

test('RSU vest with sell-to-cover: benefit on all shares, small K4 result on the cover sale', () => {
  const r = compute([
    { type: 'VEST', date: '2026-01-15', symbol: 'goog', shares: 10, fmv: 100 },
    { type: 'SELL', date: '2026-01-15', symbol: 'GOOG', shares: 4, price: 99, fees: 1 },
  ], rates);
  assert.equal(r.benefits.length, 1);
  near(r.benefits[0].benefitSek, 10 * 100 * 10, 'benefit');
  const s = r.sales[0];
  near(s.proceedsSek, (4 * 99 - 1) * 10, 'proceeds'); // 3950
  near(s.costSek, 4 * 100 * 10, 'cost');               // 4000
  near(s.gainSek, -50, 'loss');
  near(r.positions[0].shares, 6, 'kept');
  near(r.positions[0].avgCostSek, 1000, 'avg cost');
});

test('net share settlement: withheld shares are taxed but never held', () => {
  const r = compute([{ type: 'VEST', date: '2026-01-15', symbol: 'MSFT', shares: 10, fmv: 400, withheldShares: 4 }], rates);
  near(r.benefits[0].benefitSek, 10 * 400 * 10, 'benefit on gross shares');
  near(r.positions[0].shares, 6, 'net shares');
  near(r.positions[0].costSek, 6 * 400 * 10, 'cost of net shares');
});

test('ESPP: benefit = discount, cost basis = market value', () => {
  const r = compute([
    { type: 'ESPP', date: '2026-06-15', symbol: 'AAPL', shares: 20, price: 85, fmv: 100 },
    { type: 'SELL', date: '2026-11-02', symbol: 'AAPL', shares: 20, price: 120 },
  ], rates);
  near(r.benefits[0].benefitSek, 15 * 20 * 11, 'benefit'); // 3300
  const s = r.sales[0];
  near(s.costSek, 20 * 100 * 11, 'cost');      // 22000
  near(s.proceedsSek, 20 * 120 * 10, 'proceeds'); // 24000
  near(s.gainSek, 2000, 'gain');
});

test('genomsnittsmetoden across vests, an opening holding and a weekend rate fallback', () => {
  const r = compute([
    { type: 'HOLDING', date: '2025-12-31', symbol: 'X', shares: 10, costSek: 5000 },
    { type: 'VEST', date: '2026-03-08', symbol: 'X', shares: 10, fmv: 100 }, // Sunday -> Friday 03-06 rate 9
    { type: 'SELL', date: '2026-09-15', symbol: 'X', shares: 5, price: 150 },
  ], rates);
  assert.equal(r.benefits[0].rateDate, '2026-03-06');
  // pool: 10 @ 5000 + 10 @ 9000 = 20 shares / 14000 SEK -> avg 700
  near(r.sales[0].avgCostSek, 700, 'avg');
  near(r.sales[0].costSek, 3500, 'cost');
  near(r.sales[0].proceedsSek, 5 * 150 * 10.5, 'proceeds');
  near(r.positions[0].costSek, 10500, 'remaining cost');
});

test('own exchange rate (converted within 30 days) overrides Riksbank', () => {
  const r = compute([
    { type: 'BUY', date: '2026-01-15', symbol: 'Y', shares: 1, price: 100 },
    { type: 'SELL', date: '2026-09-15', symbol: 'Y', shares: 1, price: 100, sekRate: 10.2 },
  ], rates);
  near(r.sales[0].proceedsSek, 1020, 'proceeds at own rate');
  assert.equal(r.sales[0].rateSource, 'own exchange');
});

test('same-day ordering puts the vest before the sale, and overselling is an error', () => {
  const ok = compute([
    { type: 'SELL', date: '2026-01-15', symbol: 'Z', shares: 2, price: 10 },
    { type: 'VEST', date: '2026-01-15', symbol: 'Z', shares: 2, fmv: 10 },
  ], rates);
  assert.equal(ok.sales.length, 1);
  assert.throws(() => compute([{ type: 'SELL', date: '2026-01-15', symbol: 'Z', shares: 1, price: 10 }], rates),
    /only 0 are held/);
});

test('missing or stale rates fail loudly', () => {
  assert.throws(() => rates.lookup('USD', '2025-01-01'), /No USD rate/);
  assert.throws(() => rates.lookup('USD', '2026-12-31'), /missing/);
  assert.throws(() => rates.lookup('NOK', '2026-01-15'), /No exchange rates for NOK/);
});

test('k4Rows rounds to whole kronor and keeps vinst/förlust consistent', () => {
  const r = compute([
    { type: 'VEST', date: '2026-01-15', symbol: 'GOOG', shares: 10.5, fmv: 100.333 },
    { type: 'SELL', date: '2026-09-15', symbol: 'GOOG', shares: 10.5, price: 90.1 },
  ], rates);
  const [row] = k4Rows(r.sales, 2026, { GOOG: 'Alphabet Inc. Class C' });
  assert.equal(row.antal, 11);
  assert.equal(row.beteckning, 'Alphabet Inc. Class C (GOOG)');
  assert.equal(row.forsaljningspris - row.omkostnadsbelopp, row.vinst - row.forlust);
  assert.equal(k4Rows(r.sales, 2025).length, 0);
  // Skatteverket: proceeds rounded down, cost rounded up
  assert.equal(row.forsaljningspris, Math.floor(r.sales[0].proceedsSek));
  assert.equal(row.omkostnadsbelopp, Math.ceil(r.sales[0].costSek));
  assert.equal(row.method, 'genomsnitt');
});

test('schablonmetoden is used per sale when 20 % of proceeds beats the average cost', () => {
  const r = compute([
    { type: 'BUY', date: '2026-01-15', symbol: 'X', shares: 10, price: 1 },
    { type: 'SELL', date: '2026-06-15', symbol: 'X', shares: 5, price: 100 },
    { type: 'SELL', date: '2026-06-16', symbol: 'X', shares: 5, price: 1 },
  ], rates);
  const [a, b] = k4Rows(r.sales, 2026);
  assert.equal(a.method, 'schablon');
  assert.equal(a.omkostnadsbelopp, Math.ceil(a.forsaljningspris * 0.2));
  assert.equal(b.method, 'genomsnitt'); // pool still reduced by the real average, not the schablon amount
  assert.equal(b.omkostnadsbelopp, Math.ceil(r.sales[1].costSek));
  const [c] = k4Rows(r.sales, 2026, {}, { schablon: false });
  assert.equal(c.method, 'genomsnitt');
});

test('personnummer normalisation and Luhn check', () => {
  assert.equal(normalizePnr('19811218-9876'), '198112189876');
  assert.equal(normalizePnr('811218-9876'), '198112189876');
  assert.throws(() => normalizePnr('811218-9875'), /check digit/);
});

test('SRU files: structure, field codes, several forms, sums', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ antal: 1, beteckning: `Åbolag ${i}`,
    forsaljningspris: 100, omkostnadsbelopp: i === 0 ? 150 : 80, vinst: i === 0 ? 0 : 20, forlust: i === 0 ? 50 : 0 }));
  const { info, blanketter, forms } = buildSru({ rows, year: 2026, pnr: '811218-9876', name: 'Test Testsson',
    postnr: '111 22', postort: 'Stockholm', now: new Date(2027, 2, 1, 9, 5, 7) });
  assert.equal(forms, 2);
  assert.match(info, /^#DATABESKRIVNING_START\r\n#PRODUKT SRU\r\n#FILNAMN BLANKETTER.SRU\r\n/);
  assert.match(info, /#ORGNR 198112189876\r\n#NAMN Test Testsson\r\n#POSTNR 11122\r\n#POSTORT Stockholm\r\n#MEDIELEV_SLUT\r\n$/);
  const blocks = blanketter.split('#BLANKETTSLUT');
  assert.equal(blocks.length, 3); // two forms + '#FIL_SLUT' tail
  assert.match(blocks[0], /#BLANKETT K4-2026P4\r\n#IDENTITET 198112189876 20270301 090507\r\n/);
  assert.match(blocks[0], /#UPPGIFT 7014 1\r\n/);
  assert.match(blocks[0], /#UPPGIFT 3101 Åbolag 0\r\n/);
  assert.match(blocks[0], /#UPPGIFT 3105 50\r\n/);
  assert.match(blocks[0], /#UPPGIFT 3184 20\r\n/);
  assert.match(blocks[0], /#UPPGIFT 3300 900\r\n#UPPGIFT 3301 790\r\n#UPPGIFT 3304 160\r\n#UPPGIFT 3305 50\r\n/);
  assert.match(blocks[1], /#UPPGIFT 7014 2\r\n#UPPGIFT 3100 1\r\n/);
  assert.ok(!/#UPPGIFT 3190/.test(blanketter), 'max 9 rows per form');
  assert.ok(blanketter.endsWith('#FIL_SLUT\r\n'));
  // each code at most once per form
  for (const b of blocks.slice(0, 2)) {
    const codes = [...b.matchAll(/#UPPGIFT (\d+) /g)].map((m) => m[1]);
    assert.equal(new Set(codes).size, codes.length);
  }
  assert.equal(latin1('Å')[0], 0xc5);
});

test('bundled Riksbank data loads and has recent USD rates', () => {
  const data = JSON.parse(readFileSync(new URL('../data/rates.json', import.meta.url)));
  const real = createRates(data);
  const { rate } = real.lookup('USD', '2026-03-06');
  assert.ok(rate > 5 && rate < 15);
});

test('CSV: auto delimiter, decimal comma, round trip', async () => {
  const { parseCsv, toCsv } = await import('../src/csv.js');
  const ev = parseCsv('type;date;symbol;shares;fmv;withheld shares\nvest;2026-01-15;GOOG;10;100,5;4\n');
  assert.deepEqual(ev[0], { id: 1, type: 'VEST', date: '2026-01-15', symbol: 'GOOG', shares: 10, fmv: 100.5, withheldShares: 4 });
  const back = parseCsv(toCsv(ev));
  assert.equal(back[0].fmv, 100.5);
  assert.throws(() => parseCsv('date,symbol\n2026-01-01,X\n'), /type and date/);
  assert.throws(() => parseCsv('type,date,shares\nSELL,2026-01-01,abc\n'), /not a number/);
});

test('ESPP with shares withheld for tax: benefit on all shares, only net shares pooled', () => {
  const r = compute([{ type: 'ESPP', date: '2026-06-15', symbol: 'ACME', shares: 20, price: 85, fmv: 100, withheldShares: 5 }], rates);
  near(r.benefits[0].benefitSek, 20 * 15 * 11, 'benefit');
  near(r.positions[0].shares, 15, 'net shares');
  near(r.positions[0].costSek, 15 * 100 * 11, 'cost');
});
