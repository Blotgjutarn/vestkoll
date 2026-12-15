import { compute, k4Rows } from './engine.js';
import { createRates } from './rates.js';
import { buildSru, latin1 } from './sru.js';
import { parseCsv, toCsv } from './csv.js';
import { parseSchwab, isSchwabJson, isSchwabCsv } from './schwab.js';

const T = {
  sv: {
    h1: 'K4 och förmånsvärde för RSU och ESPP – utan att ladda upp något',
    lead: 'För dig som bor i Sverige och får aktier från ett amerikanskt aktieprogram (Schwab, E*TRADE/Morgan Stanley at Work, Fidelity, Computershare). Lägg in vestningar, ESPP-köp och försäljningar så räknar Vestkoll ut förmånsvärdet, omkostnadsbeloppet med genomsnittsmetoden och K4-raderna i kronor – och skapar en SRU-fil för Skatteverkets filöverföring.',
    b1: 'Allt räknas i din webbläsare', b2: 'Riksbankens dagskurser', b3: 'Varje omräkning visas',
    evTitle: '1. Dina händelser',
    evHelp: 'VEST = RSU som vestat (antal brutto, marknadsvärde per aktie, ev. aktier som hållits inne för skatt). ESPP = köp i aktiesparplan (köpkurs och marknadsvärde på köpdagen). SELL = försäljning (även sell-to-cover). BUY = vanligt köp. HOLDING = aktier du redan hade, med känt omkostnadsbelopp i kronor (t.ex. från tidigare år eller samma aktie på en svensk depå utanför ISK). Belopp per aktie i USD om inget annat anges.',
    add: '+ Lägg till rad', example: 'Visa exempel', clear: 'Rensa', exportCsv: 'Spara som CSV',
    csvTitle: 'Klistra in eller läs in CSV', csvHelp: 'Kolumner: type,date,symbol,shares,fmv,price,fees,withheldShares,sekRate,currency,costSek. Komma, semikolon eller tabb fungerar.',
    importCsv: 'Läs in',
    impTitle: 'Läs in från din mäklare', impHelp: 'Schwab (Equity Award Center): exportera transaktionshistoriken som JSON eller CSV och välj filen här. Schwab exporterar högst 4 år åt gången – välj flera filer om du har längre historik, dubbletter tas bort. Filen läses bara i din webbläsare.',
    impMore: 'Fler mäklare (E*TRADE/Morgan Stanley at Work, Fidelity) kommer. Fram till dess: använd CSV-mallen nedan.',
    impOk: (n, from, to) => `Läste in ${n} händelser från Schwab${from ? ` (${from} – ${to})` : ''}. Tidigare Schwab-rader ersattes, dina övriga rader finns kvar.`,
    missing: 'Hade du aktier redan före den period exporten täcker? Lägg till en HOLDING-rad (datum före första händelsen) med antal och omkostnadsbelopp i kronor – t.ex. från förra årets K4 eller en äldre export.',
    N: { RSU_NET_ONLY: 'vestningar visar bara insatta (netto) aktier. Om aktier hölls inne för skatt vid vestningen är förmånsvärdet högre än vad som visas – jämför med lönebesked/kontrolluppgift. K4 påverkas inte.',
      DIVIDENDS: 'utdelningar hittades. De hör inte till K4 avsnitt A och deklareras separat (Vestkoll räknar inte på utdelningar ännu).',
      SHARES_TRANSFERRED: 'överföringar av aktier till ett annat konto. Aktierna räknas fortfarande in i ditt genomsnitt – lägg in försäljningar från det kontot själv.',
      OPTIONS_UNSUPPORTED: 'optionstransaktioner stöds inte och hoppades över.',
      SKIPPED_INCOMPLETE: 'rader saknade uppgifter och hoppades över.',
      UNKNOWN_DEPOSIT: 'insättningar av okänd typ hoppades över.',
      LAPSE_NO_DETAILS: 'RSU-vestningar saknade detaljer (marknadsvärde/antal) och hoppades över.',
      LAPSE_WITHOUT_DEPOSIT: 'RSU-vestningar hade ingen matchande insättning och lades in från vestningsraden.',
      ESPP_COUNTS_MISMATCH: 'ESPP-köp där antalen inte gick ihop – kontrollera dem.' },
    year: 'Inkomstår', names: 'Namn på aktien (valfritt, SYMBOL=Namn; ...)',
    cols: { type: 'Typ', date: 'Datum', symbol: 'Symbol', shares: 'Antal', fmv: 'Marknadsvärde/aktie', price: 'Kurs/aktie', fees: 'Avgift', withheldShares: 'Innehållna aktier', sekRate: 'Egen växelkurs', currency: 'Valuta', costSek: 'Omk.belopp SEK' },
    benTitle: '2. Förmånsvärde (inkomst av tjänst)', benHelp: 'Detta ska finnas med som lön/förmån i din deklaration. Kontrollera att din arbetsgivare har rapporterat det – annars lägger du själv till det.',
    k4Title: '3. Bilaga K4, avsnitt A', k4Help: 'En rad per försäljning, i hela kronor (försäljningspris efter avgifter avrundat nedåt, omkostnadsbelopp uppåt, som Skatteverket anger). Alla dina depåer räknas ihop till ett genomsnitt per aktie – lägg in samma aktie på svenska depåer (utanför ISK) som HOLDING/BUY/SELL. Rader märkta S använder schablonmetoden (20 % av försäljningspriset) eftersom den gav ett högre omkostnadsbelopp – precis som Skatteverkets e-tjänst gör.',
    posTitle: 'Kvar vid årets slut (för nästa år)', none: 'Inga händelser detta år.',
    tBen: 'Förmånsvärde totalt', tGain: 'Vinst', tLoss: 'Förlust', tNet: 'Netto',
    sruTitle: '4. Ladda ner SRU-filer', sruHelp: 'Skapar INFO.SRU och BLANKETTER.SRU. Enklast: i e-tjänsten Inkomstdeklaration 1, öppna bilaga K4 och välj Importera (BLANKETTER.SRU). Obs! Importen ersätter ALLA K4-uppgifter, även förifyllda försäljningar från svenska banker – lägg in dem här också, eller lägg till dem igen efter importen. Alternativt laddar du upp båda filerna i e-tjänsten Filöverföring. Uppgifterna används bara för att skriva filerna i din webbläsare och skickas ingenstans. Namnet måste stämma med Skatteverkets register.',
    pnr: 'Personnummer', name: 'Namn', postnr: 'Postnummer', postort: 'Postort', sruBtn: 'Ladda ner SRU-filer', print: 'Skriv ut / spara PDF',
    sruOk: (n) => `Klart: ${n} K4-blankett(er). Importera BLANKETTER.SRU i bilaga K4 (eller ladda upp båda filerna i Filöverföring) och granska innan du skickar in.`,
    disclaimer: 'Vestkoll är ett räknehjälpmedel, inte skatterådgivning. Du ansvarar själv för din deklaration – granska siffrorna och fråga Skatteverket eller en rådgivare om du är osäker.',
    rates: 'Valutakurser: Sveriges Riksbank (dagliga fixingkurser). Saknas kurs en dag används senast publicerade kurs.',
    th: { date: 'Datum', what: 'Vad', shares: 'Antal', value: 'Värde/aktie', rate: 'Kurs', sek: 'SEK', antal: 'Antal', bet: 'Beteckning', fp: 'Försäljningspris', ob: 'Omkostnadsbelopp', v: 'Vinst', f: 'Förlust', avg: 'Snittkostnad/aktie', cost: 'Omkostnadsbelopp' },
    rsu: 'RSU vest', espp: (p) => `ESPP (köpt för ${p})`,
    W: { FX_RECEIVABLE: 'Försäljningslikviden är omräknad med Riksbankens kurs på försäljningsdagen. Om du lät dollarna ligga kvar hos mäklaren i mer än 30 dagar blir den senare växlingen en egen valutavinst/-förlust (K4 avsnitt C). Växlade du inom 30 dagar kan du ange din egen växelkurs på raden.',
      ESPP_ABOVE_FMV: (r) => `${r}: köpkursen är högre än marknadsvärdet (ingen förmån).` },
  },
  en: {
    h1: 'K4 and taxable benefit for RSUs and ESPP – nothing gets uploaded',
    lead: 'For people living in Sweden who receive shares from a US stock plan (Schwab, E*TRADE/Morgan Stanley at Work, Fidelity, Computershare). Enter your vests, ESPP purchases and sales, and Vestkoll computes the taxable benefit, the cost basis with the Swedish average-cost method and your K4 rows in SEK – and writes an SRU file for Skatteverket\'s file upload.',
    b1: 'Runs entirely in your browser', b2: 'Riksbank daily rates', b3: 'Every conversion shown',
    evTitle: '1. Your events',
    evHelp: 'VEST = RSU release (gross shares, market value per share, shares withheld for tax if any). ESPP = plan purchase (purchase price and market value on the purchase day). SELL = sale (including sell-to-cover). BUY = ordinary purchase. HOLDING = shares you already had, with known cost basis in SEK (e.g. from earlier years, or the same share at a Swedish broker outside ISK). Amounts per share in USD unless stated.',
    add: '+ Add row', example: 'Show example', clear: 'Clear', exportCsv: 'Save as CSV',
    csvTitle: 'Paste or load CSV', csvHelp: 'Columns: type,date,symbol,shares,fmv,price,fees,withheldShares,sekRate,currency,costSek. Comma, semicolon or tab.',
    importCsv: 'Load',
    impTitle: 'Import from your broker', impHelp: 'Schwab (Equity Award Center): export your transaction history as JSON or CSV and pick the file here. Schwab exports at most 4 years at a time – pick several files if your history is longer; duplicates are removed. The file is only read in your browser.',
    impMore: 'More brokers (E*TRADE/Morgan Stanley at Work, Fidelity) are coming. Until then: use the CSV template below.',
    impOk: (n, from, to) => `Imported ${n} events from Schwab${from ? ` (${from} – ${to})` : ''}. Earlier Schwab rows were replaced; your other rows were kept.`,
    missing: 'Did you own shares before the period the export covers? Add a HOLDING row (dated before the first event) with the number of shares and their cost basis in SEK – e.g. from last year\'s K4 or an older export.',
    N: { RSU_NET_ONLY: 'vests show only the deposited (net) shares. If shares were withheld for tax at vest, the benefit is higher than shown – compare with your payslip. K4 is not affected.',
      DIVIDENDS: 'dividends found. They are not part of K4 section A and are declared separately (Vestkoll does not compute dividends yet).',
      SHARES_TRANSFERRED: 'share transfers to another account. The shares still count in your average – add sales from that account yourself.',
      OPTIONS_UNSUPPORTED: 'stock option transactions are not supported and were skipped.',
      SKIPPED_INCOMPLETE: 'rows were missing data and were skipped.',
      UNKNOWN_DEPOSIT: 'deposits of an unknown type were skipped.',
      LAPSE_NO_DETAILS: 'RSU vests had no details (market value/shares) and were skipped.',
      LAPSE_WITHOUT_DEPOSIT: 'RSU vests had no matching deposit and were added from the vest row.',
      ESPP_COUNTS_MISMATCH: 'ESPP purchases whose share counts did not add up – please check them.' },
    year: 'Income year', names: 'Security name (optional, SYMBOL=Name; ...)',
    cols: { type: 'Type', date: 'Date', symbol: 'Symbol', shares: 'Shares', fmv: 'Market value/share', price: 'Price/share', fees: 'Fees', withheldShares: 'Withheld shares', sekRate: 'Own FX rate', currency: 'Currency', costSek: 'Cost basis SEK' },
    benTitle: '2. Taxable benefit (employment income)', benHelp: 'This must be included as salary/benefit in your tax return. Check that your employer reported it – otherwise add it yourself.',
    k4Title: '3. Form K4, section A', k4Help: 'One row per sale, whole kronor (sale price after fees rounded down, cost rounded up, as Skatteverket requires). All your accounts share one average cost per share – add the same share held at Swedish brokers (outside ISK) as HOLDING/BUY/SELL. Rows marked S use the standard method (20 % of the sale price) because it gave a higher cost – just like Skatteverket\'s own e-service does.',
    posTitle: 'Held at year end (for next year)', none: 'No events this year.',
    tBen: 'Total benefit', tGain: 'Gains', tLoss: 'Losses', tNet: 'Net',
    sruTitle: '4. Download SRU files', sruHelp: 'Creates INFO.SRU and BLANKETTER.SRU. Easiest: in the Inkomstdeklaration 1 e-service, open form K4 and choose Importera (BLANKETTER.SRU). Note: the import REPLACES ALL K4 data, including pre-filled sales from Swedish banks – enter those here too, or add them again after importing. Alternatively upload both files in the Filöverföring e-service. These details are only used to write the files in your browser and are sent nowhere. The name must match Skatteverket\'s records.',
    pnr: 'Personal identity number', name: 'Name', postnr: 'Postal code', postort: 'City', sruBtn: 'Download SRU files', print: 'Print / save PDF',
    sruOk: (n) => `Done: ${n} K4 form(s). Import BLANKETTER.SRU in form K4 (or upload both files in Filöverföring) and review before submitting.`,
    disclaimer: 'Vestkoll is a calculation aid, not tax advice. You are responsible for your tax return – review the numbers and ask Skatteverket or an adviser if unsure.',
    rates: 'Exchange rates: Sveriges Riksbank (daily fixing). If a day has no rate, the latest published rate is used.',
    th: { date: 'Date', what: 'What', shares: 'Shares', value: 'Value/share', rate: 'Rate', sek: 'SEK', antal: 'Qty', bet: 'Security', fp: 'Sale price', ob: 'Cost basis', v: 'Gain', f: 'Loss', avg: 'Avg cost/share', cost: 'Cost basis' },
    rsu: 'RSU vest', espp: (p) => `ESPP (bought at ${p})`,
    W: { FX_RECEIVABLE: 'Sale proceeds are converted at the Riksbank rate of the sale day. If you left the USD at the broker for more than 30 days, the later exchange is a separate currency gain/loss (K4 section C). If you converted within 30 days, enter your own exchange rate on the row.',
      ESPP_ABOVE_FMV: (r) => `${r}: purchase price is above market value (no benefit).` },
  },
};

const FIELDS = ['type', 'date', 'symbol', 'shares', 'fmv', 'price', 'fees', 'withheldShares', 'sekRate'];
const NEEDS = { VEST: ['fmv', 'withheldShares'], ESPP: ['fmv', 'price', 'withheldShares'], SELL: ['price', 'fees', 'sekRate'],
  BUY: ['price', 'fees'], HOLDING: ['costSek'] };
const EXAMPLE = [
  { type: 'VEST', date: '2026-02-25', symbol: 'GOOG', shares: 12, fmv: 182.4 },
  { type: 'SELL', date: '2026-02-25', symbol: 'GOOG', shares: 5, price: 181.9, fees: 0.12 },
  { type: 'ESPP', date: '2026-06-30', symbol: 'GOOG', shares: 8, price: 150.1, fmv: 176.6 },
  { type: 'VEST', date: '2026-08-25', symbol: 'GOOG', shares: 12, fmv: 201.3, withheldShares: 5 },
  { type: 'SELL', date: '2026-11-03', symbol: 'GOOG', shares: 10, price: 214.75, fees: 4.95 },
];

let lang = 'sv', rates = null, events = [], lastRows = [];
const $ = (s) => document.querySelector(s);
const t = () => T[lang];
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const kr = (x) => Math.round(x).toLocaleString('sv-SE');
const n2 = (x, d = 2) => Number(x).toLocaleString(lang === 'sv' ? 'sv-SE' : 'en-US', { maximumFractionDigits: d });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function applyLang() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t()[el.dataset.i18n]; });
  document.querySelectorAll('.lang button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.lang === lang));
  renderEvents(); render();
}

function renderEvents() {
  const cols = [...FIELDS, 'costSek'];
  $('#events thead').innerHTML = `<tr>${cols.map((c) => `<th>${esc(t().cols[c])}</th>`).join('')}<th></th></tr>`;
  $('#events tbody').innerHTML = events.map((e, i) => `<tr>${cols.map((c) => {
    if (c === 'type') return `<td><select data-i="${i}" data-k="type">${Object.keys(NEEDS).map((o) => `<option${o === e.type ? ' selected' : ''}>${o}</option>`).join('')}</select></td>`;
    const used = ['date', 'symbol', 'shares'].includes(c) || (NEEDS[e.type] || []).includes(c);
    if (!used) return '<td></td>';
    const type = c === 'date' ? 'date' : c === 'symbol' ? 'text' : 'number';
    return `<td><input type="${type}" ${type === 'number' ? 'step="any"' : ''} data-i="${i}" data-k="${c}" value="${esc(e[c])}"></td>`;
  }).join('')}<td><button class="x" data-del="${i}" aria-label="remove">×</button></td></tr>`).join('');
}

function onEdit(ev) {
  const el = ev.target, i = el.dataset.i, k = el.dataset.k;
  if (i === undefined) return;
  const v = el.value;
  if (k === 'type' || k === 'date' || k === 'symbol') events[i][k] = k === 'symbol' ? v.toUpperCase() : v;
  else if (v === '') delete events[i][k];
  else events[i][k] = Number(v);
  if (k === 'type') renderEvents();
  save(); render();
}

function names() {
  const out = {};
  $('#names').value.split(';').forEach((p) => { const [k, ...v] = p.split('='); if (k && v.length) out[k.trim().toUpperCase()] = v.join('=').trim(); });
  return out;
}

function save() { store.set('vk.events', events); store.set('vk.names', $('#names').value); store.set('vk.year', $('#year').value); }

function render() {
  const out = $('#out');
  const year = Number($('#year').value);
  lastRows = [];
  if (!rates) { out.innerHTML = ''; return; }
  const filled = events.filter((e) => e.date && e.symbol && e.shares);
  if (!filled.length) { out.innerHTML = ''; return; }
  let r;
  try { r = compute(filled, rates); } catch (e) {
    const hint = /only .* are held/.test(e.message) ? `<p class="small">${esc(t().missing)}</p>` : '';
    out.innerHTML = `<section class="card"><div class="msg err">${esc(e.message)}</div>${hint}</section>`; return;
  }
  const ben = r.benefits.filter((b) => b.date.startsWith(`${year}-`));
  const rows = k4Rows(r.sales, year, names());
  lastRows = rows;
  const sales = r.sales.filter((s) => s.date.startsWith(`${year}-`));
  const th = t().th;
  const totBen = ben.reduce((a, b) => a + b.benefitSek, 0);
  const gain = rows.reduce((a, x) => a + x.vinst, 0), loss = rows.reduce((a, x) => a + x.forlust, 0);
  out.innerHTML = `
  <section class="card"><h2>${esc(t().benTitle)}</h2><p class="muted small">${esc(t().benHelp)}</p>
    ${ben.length ? `<div class="totals"><div>${esc(t().tBen)}<b>${kr(totBen)} kr</b></div></div>
    <div class="tablewrap"><table><tr><th>${th.date}</th><th>${th.what}</th><th class="n">${th.shares}</th><th class="n">${th.value}</th><th class="n">${th.rate}</th><th class="n">${th.sek}</th></tr>
    ${ben.map((b) => `<tr><td>${b.date}</td><td>${esc(b.symbol)} · ${b.kind === 'RSU' ? t().rsu : esc(t().espp(n2(b.pricePaid)))}</td><td class="n">${n2(b.shares, 4)}</td><td class="n">${n2(b.valuePerShare)} ${b.currency}</td><td class="n">${n2(b.rate, 4)}${b.rateDate !== b.date ? ` (${b.rateDate})` : ''}</td><td class="n">${kr(b.benefitSek)}</td></tr>`).join('')}
    </table></div>` : `<p class="muted">${esc(t().none)}</p>`}
  </section>
  <section class="card"><h2>${esc(t().k4Title)}</h2><p class="muted small">${esc(t().k4Help)}</p>
    ${rows.length ? `<div class="totals"><div>${esc(t().tGain)}<b>${kr(gain)} kr</b></div><div>${esc(t().tLoss)}<b>${kr(loss)} kr</b></div><div>${esc(t().tNet)}<b>${kr(gain - loss)} kr</b></div></div>
    <div class="tablewrap"><table><tr><th>${th.date}</th><th class="n">${th.antal}</th><th>${th.bet}</th><th class="n">${th.fp}</th><th class="n">${th.ob}</th><th class="n">${th.v}</th><th class="n">${th.f}</th><th class="n">${th.rate}</th></tr>
    ${rows.map((x, i) => `<tr><td>${x.date}</td><td class="n" title="${n2(x.sharesExact, 6)}">${x.antal}</td><td>${esc(x.beteckning)}</td><td class="n">${kr(x.forsaljningspris)}</td><td class="n">${kr(x.omkostnadsbelopp)}${x.method === 'schablon' ? ' S' : ''}</td><td class="n">${x.vinst ? kr(x.vinst) : ''}</td><td class="n">${x.forlust ? kr(x.forlust) : ''}</td><td class="n">${n2(sales[i].rate, 4)} ${sales[i].rateSource === 'Riksbank' ? '' : '*'}</td></tr>`).join('')}
    </table></div>` : `<p class="muted">${esc(t().none)}</p>`}
    ${r.warnings.map((w) => `<div class="msg warn small">${esc(typeof t().W[w.code] === 'function' ? t().W[w.code](w.ref) : t().W[w.code])}</div>`).join('')}
  </section>
  ${r.positions.length ? `<section class="card"><h2>${esc(t().posTitle)}</h2><div class="tablewrap"><table><tr><th>Symbol</th><th class="n">${th.shares}</th><th class="n">${th.cost}</th><th class="n">${th.avg}</th></tr>
    ${r.positions.map((p) => `<tr><td>${esc(p.symbol)}</td><td class="n">${n2(p.shares, 4)}</td><td class="n">${kr(p.costSek)}</td><td class="n">${n2(p.avgCostSek)}</td></tr>`).join('')}</table></div></section>` : ''}`;
}

const evKey = (e) => [e.type, e.date, e.symbol, e.shares, e.fmv, e.price, e.fees, e.withheldShares].join('|');

/** Read one or more broker files; Schwab files replace earlier Schwab rows, generic CSV replaces everything. */
async function importFiles(files) {
  const texts = await Promise.all([...files].map((f) => f.text()));
  const box = $('#impMsg');
  try {
    const schwab = texts.filter((x) => isSchwabJson(x) || isSchwabCsv(x));
    if (!schwab.length) {
      $('#csv').value = texts[0]; events = parseCsv(texts[0]);
      box.innerHTML = ''; save(); renderEvents(); render(); return;
    }
    const seen = new Set(), got = [], notes = new Map();
    let from = null, to = null;
    for (const x of schwab) {
      const r = parseSchwab(x);
      if (r.from && (!from || r.from < from)) from = r.from;
      if (r.to && (!to || r.to > to)) to = r.to;
      for (const e of r.events) { const k = evKey(e); if (!seen.has(k)) { seen.add(k); got.push(e); } }
      for (const n of r.notes) notes.set(n.code, (notes.get(n.code) || 0) + n.n);
    }
    events = [...events.filter((e) => e.src !== 'schwab'), ...got].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    box.innerHTML = `<div class="msg ok small">${esc(t().impOk(got.length, from, to))}</div>` +
      [...notes].map(([c, n]) => `<div class="msg warn small">${n} ${esc(t().N[c] || c)}</div>`).join('');
    save(); renderEvents(); render();
  } catch (e) { box.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
}

function download(name, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function init() {
  lang = store.get('vk.lang', navigator.language?.startsWith('sv') ? 'sv' : 'en');
  events = store.get('vk.events', []);
  const thisYear = new Date().getFullYear();
  for (let y = thisYear; y >= thisYear - 5; y--) $('#year').insertAdjacentHTML('beforeend', `<option>${y}</option>`);
  $('#year').value = store.get('vk.year', String(new Date().getMonth() < 6 ? thisYear - 1 : thisYear));
  $('#names').value = store.get('vk.names', '');

  document.querySelectorAll('.lang button').forEach((b) => b.addEventListener('click', () => { lang = b.dataset.lang; store.set('vk.lang', lang); applyLang(); }));
  $('#events').addEventListener('change', onEdit);
  $('#events').addEventListener('click', (e) => { const i = e.target.dataset.del; if (i !== undefined) { events.splice(i, 1); save(); renderEvents(); render(); } });
  $('#add').onclick = () => { const last = events[events.length - 1]; events.push({ type: 'VEST', date: '', symbol: last?.symbol || '' }); save(); renderEvents(); };
  $('#example').onclick = () => { events = EXAMPLE.map((e) => ({ ...e })); $('#year').value = '2026'; $('#names').value = 'GOOG=Alphabet Inc. Class C'; save(); renderEvents(); render(); };
  $('#clear').onclick = () => { events = []; save(); renderEvents(); render(); };
  $('#export').onclick = () => download('vestkoll-events.csv', toCsv(events), 'text/csv');
  $('#importCsv').onclick = () => { try { events = parseCsv($('#csv').value); save(); renderEvents(); render(); } catch (e) { alertBox(e.message); } };
  $('#csvFile').onchange = (e) => { if (e.target.files.length) importFiles(e.target.files); e.target.value = ''; };
  $('#brokerFile').onchange = (e) => { if (e.target.files.length) importFiles(e.target.files); e.target.value = ''; };
  $('#year').onchange = () => { save(); render(); };
  $('#names').oninput = () => { save(); render(); };
  $('#print').onclick = () => window.print();
  $('#sru').onclick = () => {
    const msg = $('#sruMsg');
    try {
      const { info, blanketter, forms } = buildSru({ rows: lastRows, year: Number($('#year').value), pnr: $('#pnr').value,
        name: $('#nm').value, postnr: $('#postnr').value, postort: $('#postort').value });
      download('INFO.SRU', latin1(info), 'application/octet-stream');
      setTimeout(() => download('BLANKETTER.SRU', latin1(blanketter), 'application/octet-stream'), 300);
      msg.innerHTML = `<div class="msg warn">${esc(t().sruOk(forms))}</div>`;
    } catch (e) { msg.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
  };
  applyLang();
  fetch('data/rates.json').then((r) => r.json()).then((d) => { rates = createRates(d); render(); })
    .catch(() => alertBox('Could not load exchange rates.'));
}
function alertBox(m) { $('#out').innerHTML = `<section class="card"><div class="msg err">${esc(m)}</div></section>`; }

init();
