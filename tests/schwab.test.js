import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSchwab, isSchwabJson, isSchwabCsv } from '../src/schwab.js';
import { compute } from '../src/engine.js';
import { createRates } from '../src/rates.js';

// Synthetic export in Schwab's Equity Award Center JSON shape (field names as in real exports).
const JSON_EXPORT = JSON.stringify({
  FromDate: '01/01/2026', ToDate: '12/31/2026',
  Transactions: [
    { Date: '11/03/2026', Action: 'Sale', Symbol: 'ACME', Quantity: '10', Description: 'Share Sale',
      FeesAndCommissions: '$0.50', Amount: '$1,999.50', TransactionDetails: [
        { Details: { Type: 'RS', Shares: '6', SalePrice: '$200.00', VestDate: '02/10/2026', VestFairMarketValue: '$100.00', GrossProceeds: '$1,200.00' } },
        { Details: { Type: 'ESPP', Shares: '4', SalePrice: '$200.00', PurchaseDate: '06/30/2026', PurchasePrice: '$85.00', PurchaseFairMarketValue: '$100.00', GrossProceeds: '$800.00' } }] },
    { Date: '10/22/2026', Action: 'Dividend', Symbol: 'ACME', Quantity: null, Description: 'Credit', Amount: '$12.00', TransactionDetails: [] },
    { Date: '10/22/2026', Action: 'Deposit', Symbol: 'ACME', Quantity: '0.05', Description: 'Div Reinv', TransactionDetails: [{ Details: { PurchasePrice: '$180.00' } }] },
    { Date: '07/02/2026', Action: 'Deposit', Symbol: 'ACME', Quantity: '20', Description: 'ESPP', TransactionDetails: [
      { Details: { PurchaseDate: '06/30/2026', PurchasePrice: '$85.00', PurchaseFairMarketValue: '$100.00', NetSharesDeposited: '15', SharesWithheld: '5', SharesSold: '' } }] },
    { Date: '02/12/2026', Action: 'Deposit', Symbol: 'ACME', Quantity: '6', Description: 'RS', TransactionDetails: [
      { Details: { AwardDate: '01/01/2025', AwardId: 'A1', VestDate: '02/10/2026', VestFairMarketValue: '$100.00' } }] },
    { Date: '02/10/2026', Action: 'Lapse', Symbol: 'ACME', Quantity: '10', Description: 'Restricted Stock Lapse', TransactionDetails: [
      { Details: { AwardDate: '01/01/2025', AwardId: 'A1', FairMarketValuePrice: '$100.00', SalePrice: '', SharesSoldWithheldForTaxes: '4', NetSharesDeposited: '6', Taxes: '' } }] },
    { Date: '01/20/2026', Action: 'Wire Transfer', Symbol: 'ACME', Quantity: null, Description: 'Cash Disbursement', Amount: '-$500.00', TransactionDetails: [] },
  ],
});

test('Schwab JSON: lapse+deposit merge, ESPP withheld shares, div reinvest, sale price from the money', () => {
  assert.ok(isSchwabJson(JSON_EXPORT));
  const r = parseSchwab(JSON_EXPORT);
  assert.equal(r.from, '2026-01-01');
  assert.deepEqual(r.events.map((e) => e.type), ['VEST', 'ESPP', 'BUY', 'SELL']);
  const [vest, espp, buy, sell] = r.events;
  assert.deepEqual([vest.date, vest.shares, vest.withheldShares, vest.fmv], ['2026-02-10', 10, 4, 100]);
  assert.deepEqual([espp.date, espp.shares, espp.withheldShares, espp.price, espp.fmv], ['2026-06-30', 20, 5, 85, 100]);
  assert.deepEqual([buy.shares, buy.price], [0.05, 180]);
  assert.deepEqual([sell.date, sell.shares, sell.price, sell.fees], ['2026-11-03', 10, 200, 0.5]);
  assert.ok(r.notes.some((n) => n.code === 'DIVIDENDS'));
  assert.ok(!r.notes.some((n) => n.code === 'RSU_NET_ONLY'));

  const rates = createRates({ rates: { USD: { '2026-02-10': 10, '2026-06-30': 10, '2026-10-22': 10, '2026-11-03': 10 } } });
  const c = compute(r.events, rates);
  // benefits: RSU on 10 gross shares, ESPP discount on all 20 bought
  assert.equal(Math.round(c.benefits[0].benefitSek), 10 * 100 * 10);
  assert.equal(Math.round(c.benefits[1].benefitSek), 20 * 15 * 10);
  // pool before sale: 6 + 15 + 0.05 shares
  assert.equal(Math.round(c.positions[0].shares * 100) / 100, 11.05);
});

test('Schwab JSON: deposit without lapse is taken as net shares and flagged', () => {
  const x = JSON.stringify({ FromDate: '01/01/2026', ToDate: '12/31/2026', Transactions: [
    { Date: '02/12/2026', Action: 'Deposit', Symbol: 'ACME', Quantity: '6', Description: 'RS', TransactionDetails: [
      { Details: { AwardId: 'A1', VestDate: '02/10/2026', VestFairMarketValue: '$100.00' } }] }] });
  const r = parseSchwab(x);
  assert.deepEqual([r.events[0].shares, r.events[0].withheldShares], [6, undefined]);
  assert.equal(r.notes[0].code, 'RSU_NET_ONLY');
});

test('Schwab CSV: transaction rows followed by detail rows', () => {
  const csv = [
    '"Date","Action","Symbol","Description","Quantity","FeesAndCommissions","DisbursementElection","Amount","AwardDate","AwardId","FairMarketValuePrice","SalePrice","SharesSoldWithheldForTaxes","NetSharesDeposited","Taxes","Type","Shares","PurchaseDate","PurchasePrice","PurchaseFairMarketValue","VestDate","VestFairMarketValue"',
    '"11/03/2026","Sale","ACME","Share Sale","3","$0.10","","$599.90","","","","","","","","","","","","","",""',
    '"","","","","","","","","","","","$200.00","","","","RS","3","","","","02/10/2026","$100.00"',
    '"02/10/2026","Lapse","ACME","Restricted Stock Lapse","10","","","","","","","","","","","","","","","","",""',
    '"","","","","","","","","01/01/2025","A1","$100.00","","4","6","$400.00","","","","","","",""',
  ].join('\n');
  assert.ok(isSchwabCsv(csv));
  const r = parseSchwab(csv);
  assert.deepEqual(r.events.map((e) => [e.type, e.date, e.shares]), [['VEST', '2026-02-10', 10], ['SELL', '2026-11-03', 3]]);
  assert.equal(r.events[0].withheldShares, 4);
  assert.equal(r.events[1].price, 200);
  assert.ok(r.notes.some((n) => n.code === 'LAPSE_WITHOUT_DEPOSIT'));
});

test('not a Schwab file', () => {
  assert.throws(() => parseSchwab('type,date\nVEST,2026-01-01'), /Not a Schwab/);
});
