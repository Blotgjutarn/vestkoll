"""Bundle Riksbank daily exchange rates (SEK per 1 unit) into data/rates.json.
Usage: python tools/fetch_rates.py [from-date]   (default 2015-01-01)"""
import json, sys, urllib.request, datetime, os
SERIES = {"USD": "SEKUSDPMI", "EUR": "SEKEURPMI", "GBP": "SEKGBPPMI"}
start = sys.argv[1] if len(sys.argv) > 1 else "2015-01-01"
end = datetime.date.today().isoformat()
out = {"source": "Sveriges Riksbank, SWEA API (daily fixing, SEK per unit)", "fetched": end, "rates": {}}
for cur, sid in SERIES.items():
    url = f"https://api.riksbank.se/swea/v1/Observations/{sid}/{start}/{end}"
    data = json.load(urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "k4-rsu/0.1"}), timeout=60))
    out["rates"][cur] = {d["date"]: d["value"] for d in data if d.get("value") is not None}
    print(cur, len(out["rates"][cur]), "days, last", max(out["rates"][cur]))
path = os.path.join(os.path.dirname(__file__), "..", "data", "rates.json")
json.dump(out, open(path, "w"), separators=(",", ":"))
print("wrote", os.path.getsize(path), "bytes")
