// Generic CSV <-> events. Columns (header names, any order, case-insensitive):
// type,date,symbol,shares,fmv,price,fees,withheldShares,sekRate,currency,costSek
// Delimiter: comma, semicolon or tab (auto). With ';' or tab, decimal commas are accepted.

export const COLUMNS = ['type', 'date', 'symbol', 'shares', 'fmv', 'price', 'fees', 'withheldShares', 'sekRate',
  'currency', 'costSek'];
const NUMERIC = new Set(['shares', 'fmv', 'price', 'fees', 'withheldShares', 'sekRate', 'costSek']);

function splitLine(line, d) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === d) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

export function parseCsv(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const head = lines[0];
  const d = head.includes('\t') ? '\t' : (head.split(';').length > head.split(',').length ? ';' : ',');
  const cols = splitLine(head, d).map((h) => {
    const k = COLUMNS.find((c) => c.toLowerCase() === h.toLowerCase().replace(/[\s_]/g, ''));
    return k ?? null;
  });
  if (!cols.includes('type') || !cols.includes('date')) throw new Error('CSV needs at least the columns type and date');
  return lines.slice(1).map((line, n) => {
    const cells = splitLine(line, d), ev = { id: n + 1 };
    cols.forEach((k, i) => {
      const v = cells[i];
      if (!k || v === undefined || v === '') return;
      if (NUMERIC.has(k)) {
        const s = d === ',' ? v.replace(/\s/g, '') : v.replace(/\s/g, '').replace(',', '.');
        ev[k] = Number(s);
        if (!Number.isFinite(ev[k])) throw new Error(`Row ${n + 2}: ${k} "${v}" is not a number`);
      } else ev[k] = k === 'type' ? v.toUpperCase() : v;
    });
    return ev;
  });
}

export function toCsv(events) {
  const esc = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [COLUMNS.join(','), ...events.map((e) => COLUMNS.map((c) => esc(e[c])).join(','))].join('\n') + '\n';
}
