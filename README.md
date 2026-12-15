# Vestkoll – K4 för RSU och ESPP

**[Öppna Vestkoll →](https://blotgjutarn.github.io/vestkoll/)**

Räknar ut förmånsvärde och bilaga K4 för dig som bor i Sverige och får aktier från ett amerikanskt
aktieprogram (RSU och ESPP via t.ex. Schwab, E\*TRADE/Morgan Stanley at Work, Fidelity eller Computershare),
och skapar SRU-filer för Skatteverkets e-tjänst Filöverföring.

- **Inget laddas upp.** Allt räknas i din webbläsare. Dina händelser sparas bara lokalt (localStorage).
  Sidan gör inga anrop med dina uppgifter – koden här är exakt det som körs.
- **Riksbankens dagskurser** (inbakade i `data/rates.json`), senast publicerade kurs om dagen saknar kurs.
- **Genomsnittsmetoden** per aktie, i kronor – ett genomsnitt för alla depåer. Schablonmetoden (20 %) väljs per
  försäljning när den ger högre omkostnadsbelopp, som i Skatteverkets e-tjänst.
- **RSU:** förmån = marknadsvärdet för alla vestade aktier (även de som hålls inne för skatt);
  omkostnadsbelopp = det förmånsbeskattade värdet. Sell-to-cover redovisas som en vanlig försäljning.
- **ESPP:** förmån = marknadsvärde − köpkurs på köpdagen; omkostnadsbelopp = marknadsvärdet.
- **Import från Schwab** (Equity Award Center, JSON eller CSV): vestningar (brutto/innehållna aktier), ESPP-köp,
  återinvesterade utdelningar och försäljningar läses in direkt i webbläsaren. Flera filer slås ihop utan dubbletter.
- **SRU-filer** (INFO.SRU + BLANKETTER.SRU, ISO-8859-1) enligt Skatteverkets fältlista för K4 (inkomstår 2026, `K4-2026P4`).
  Importera BLANKETTER.SRU direkt i bilaga K4 i Inkomstdeklaration 1 (ersätter alla K4-uppgifter) eller via Filöverföring.

> Vestkoll är ett räknehjälpmedel, inte skatterådgivning. Du ansvarar själv för din deklaration – granska
> siffrorna och fråga Skatteverket eller en rådgivare om du är osäker.

## English

Vestkoll computes the taxable benefit and the Swedish capital gains form K4 for people in Sweden with US
employee stock plans (RSU, ESPP), and writes SRU files for Skatteverket's file upload. Everything runs in your
browser; nothing is uploaded. Swedish and English UI. Imports Schwab Equity Award Center exports (JSON/CSV).

## Utveckling / Development

Inga beroenden, inget byggsteg. / No dependencies, no build step.

```sh
python -m http.server 8765        # open http://127.0.0.1:8765
node --test tests/*.test.js       # tests
python tools/fetch_rates.py       # refresh Riksbank rates
```

CSV-kolumner / CSV columns: `type,date,symbol,shares,fmv,price,fees,withheldShares,sekRate,currency,costSek`
(type = VEST, ESPP, SELL, BUY, HOLDING).

Licens / License: MIT.
