// SRU files for Skatteverket's file import (bilaga K4, section A).
// Spec: Skatteverket SKV 269 + field list K4_SKV2104-29-02-26-01 (income year 2026, form id K4-2026P4).

const ROWS_PER_FORM = 9;

/** Personnummer -> 12 digits (YYYYMMDDNNNN). Accepts 10 or 12 digits with optional '-' / '+'. */
export function normalizePnr(pnr) {
  const raw = String(pnr || '').trim();
  const digits = raw.replace(/[-+\s]/g, '');
  if (!/^\d{10}$|^\d{12}$/.test(digits)) throw new Error('Personnummer must have 10 or 12 digits');
  let full = digits;
  if (digits.length === 10) {
    const yy = Number(digits.slice(0, 2));
    const nowYY = new Date().getFullYear() % 100;
    const century = raw.includes('+') ? (yy <= nowYY ? 19 : 18) : (yy <= nowYY ? 20 : 19);
    full = `${century}${digits}`;
  }
  // Luhn check on the last 10 digits
  const ten = full.slice(2);
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let d = Number(ten[i]) * (i % 2 === 0 ? 2 : 1);
    sum += d > 9 ? d - 9 : d;
  }
  if ((10 - (sum % 10)) % 10 !== Number(ten[9])) throw new Error('Personnummer check digit is wrong');
  return full;
}

function clean(s, max) {
  // SRU values are single-line; keep within ISO-8859-1 (non-Latin-1 chars -> '?').
  return String(s).replace(/[\r\n\t]+/g, ' ').replace(/[^\x20-\x7E\xA0-\xFF]/g, '?').trim().slice(0, max);
}

function stamp(now) {
  const p = (n) => String(n).padStart(2, '0');
  return [`${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}`,
    `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`];
}

/**
 * @param {object} opts
 * @param {object[]} opts.rows k4Rows() output
 * @param {number} opts.year income year
 * @param {string} opts.pnr personnummer
 * @param {string} opts.name full name (must match Skatteverket's records)
 * @param {string} opts.postnr
 * @param {string} opts.postort
 * @param {Date} [opts.now]
 * @returns {{info: string, blanketter: string, forms: number}} file texts (encode as ISO-8859-1 when saving)
 */
export function buildSru({ rows, year, pnr, name, postnr, postort, now = new Date() }) {
  if (!rows.length) throw new Error('No sales in this year: there is no K4 to file.');
  const id = normalizePnr(pnr);
  const pn = String(postnr || '').replace(/\s/g, '');
  if (!/^\d{5}$/.test(pn)) throw new Error('Postnummer must have 5 digits');
  if (!String(name || '').trim()) throw new Error('Name is required');
  if (!String(postort || '').trim()) throw new Error('Postort is required');
  const [d, t] = stamp(now);

  const info = [
    '#DATABESKRIVNING_START',
    '#PRODUKT SRU',
    '#FILNAMN BLANKETTER.SRU',
    '#DATABESKRIVNING_SLUT',
    '#MEDIELEV_START',
    `#ORGNR ${id}`,
    `#NAMN ${clean(name, 250)}`,
    `#POSTNR ${pn}`,
    `#POSTORT ${clean(postort, 250)}`,
    '#MEDIELEV_SLUT',
  ].join('\r\n') + '\r\n';

  const out = [];
  const forms = Math.ceil(rows.length / ROWS_PER_FORM);
  for (let f = 0; f < forms; f++) {
    const chunk = rows.slice(f * ROWS_PER_FORM, (f + 1) * ROWS_PER_FORM);
    out.push(`#BLANKETT K4-${year}P4`, `#IDENTITET ${id} ${d} ${t}`, `#NAMN ${clean(name, 250)}`);
    if (forms > 1) out.push(`#UPPGIFT 7014 ${f + 1}`);
    const sum = { p: 0, o: 0, v: 0, f: 0 };
    chunk.forEach((r, i) => {
      const base = 3100 + i * 10;
      out.push(`#UPPGIFT ${base} ${r.antal}`, `#UPPGIFT ${base + 1} ${clean(r.beteckning, 80)}`,
        `#UPPGIFT ${base + 2} ${r.forsaljningspris}`, `#UPPGIFT ${base + 3} ${r.omkostnadsbelopp}`);
      if (r.vinst) out.push(`#UPPGIFT ${base + 4} ${r.vinst}`);
      if (r.forlust) out.push(`#UPPGIFT ${base + 5} ${r.forlust}`);
      sum.p += r.forsaljningspris; sum.o += r.omkostnadsbelopp; sum.v += r.vinst; sum.f += r.forlust;
    });
    out.push(`#UPPGIFT 3300 ${sum.p}`, `#UPPGIFT 3301 ${sum.o}`);
    if (sum.v) out.push(`#UPPGIFT 3304 ${sum.v}`);
    if (sum.f) out.push(`#UPPGIFT 3305 ${sum.f}`);
    out.push('#BLANKETTSLUT');
  }
  out.push('#FIL_SLUT');
  return { info, blanketter: out.join('\r\n') + '\r\n', forms };
}

/** Encode text as ISO-8859-1 bytes (the SRU encoding). */
export function latin1(text) {
  const b = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    b[i] = c <= 0xff ? c : 0x3f;
  }
  return b;
}
