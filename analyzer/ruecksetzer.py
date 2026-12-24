"""
Rücksetzer im Aufwärtstrend: eigene Gruppe neben den normalen Kaufaufgaben.

Eine Aktie erscheint, wenn alle drei Punkte stimmen (nur mit Kursen, die an dem Tag bekannt waren):
  1. In einer Woche (5 Börsentage) mindestens 10 % gefallen.
  2. Vor dem Rutsch im Aufwärtstrend: Kurs über der 200-Tage-Linie, und die Linie steigt.
  3. Der Kurs liegt noch über dem Stopp der langfristigen Wellenzählung (kein Abwärtstrend).
Danach ist die Aktie für diese Gruppe 20 Börsentage gesperrt, damit derselbe Rutsch nur einmal zählt.

docs/ruecksetzer.json enthält alle Fälle seit Beginn der Kurshistorie. Für vergangene Tage wird die
Wellenzählung mit den Kursen bis zu diesem Tag neu gerechnet, also ohne Wissen aus der Zukunft.
Einzeln neu rechnen (ändert keine Aufgaben):  python -m analyzer.ruecksetzer
"""
from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from analyzer.elliott import analyze

FALL = -0.10       # Kursverlust in einer Woche
WOCHE = 5          # Börsentage
LINIE = 200        # Trendlinie in Tagen
SPERRE = 20        # Börsentage bis zum nächsten Fall derselben Aktie
HALTEN = 60        # Auswertung nach 12 Wochen
FEHLER = -0.60     # größere Wochenverluste sind fast immer Datenfehler
SEIT = "2026-12-24"  # ab hier läuft die Regel live, alles davor ist Rückblick


def _trend(c: np.ndarray) -> np.ndarray:
    linie = pd.Series(c).rolling(LINIE).mean().to_numpy()
    vor = np.concatenate([np.full(WOCHE, np.nan), linie[:-WOCHE]])
    with np.errstate(invalid="ignore"):
        return (c > linie) & (linie > vor)


def faelle(df: pd.DataFrame, sym: str, alt: list[dict] | None = None) -> tuple[list[dict], list[tuple[float, float]]]:
    """Alle Fälle einer Aktie und je Fall (Ergebnis nach 12 Wochen, übliches Ergebnis dieser Aktie im Aufwärtstrend)."""
    c = df["Close"].to_numpy(float)
    n = len(c)
    if n < LINIE + 2 * WOCHE:
        return [], []
    auf = _trend(c)
    bekannt = {f["d"]: f for f in (alt or [])}
    tage = [d.strftime("%Y-%m-%d") for d in df.index]
    spaeter = np.full(n, np.nan)
    spaeter[:n - HALTEN] = c[HALTEN:] / c[:n - HALTEN] - 1
    basis = spaeter[auf & ~np.isnan(spaeter)]
    aus, paare, frei_ab = [], [], 0
    for i in range(LINIE + WOCHE, n):
        w = c[i] / c[i - WOCHE] - 1
        if i < frei_ab or not (FEHLER < w <= FALL) or not auf[i - WOCHE]:
            continue
        frei_ab = i + SPERRE
        b = bekannt.get(tage[i])
        if b and abs(b["k"] / c[i] - 1) < 0.002:
            stopp, ok = b.get("s"), b["ok"]
        else:
            try:
                v = analyze(df.iloc[:i + 1], sym)
                stopp = (v.get("zone") or {}).get("invalidierung")
                ok = bool(stopp and c[i] > stopp and v["status"] != "Abwärtstrend")
            except Exception:
                stopp, ok = None, False
        f = {"d": tage[i], "k": round(float(c[i]), 4), "w": round(w * 100, 1), "s": stopp, "ok": ok}
        if ok:
            if not np.isnan(spaeter[i]):
                f["r12"] = round(float(spaeter[i]) * 100, 1)
                if len(basis) >= 60:
                    paare.append((float(spaeter[i]), float(basis.mean())))
            unter = np.nonzero(c[i + 1:] < stopp)[0]
            if len(unter):
                f["sd"] = tage[i + 1 + int(unter[0])]
        aus.append(f)
    return aus, paare


def berechnen(kurse: dict[str, pd.DataFrame], info: dict[str, dict], alt: dict | None = None) -> dict:
    """info: {symbol: {name, currency}}. alt = bisheriger Inhalt von ruecksetzer.json (spart Rechenzeit)."""
    alt_a = (alt or {}).get("aktien") or {}
    aktien, paare, nb, sb, pb = {}, [], 0, 0.0, 0
    for sym, df in kurse.items():
        a = alt_a.get(sym)
        try:
            stand = df.index[-1].strftime("%Y-%m-%d")
            fs, ps = faelle(df, sym, (a or {}).get("faelle"))
            c = df["Close"].to_numpy(float)
            if len(c) > LINIE + HALTEN:
                sp = c[HALTEN:] / c[:-HALTEN] - 1
                sp = sp[_trend(c)[:-HALTEN]]
                nb, sb, pb = nb + len(sp), sb + float(sp.sum()), pb + int((sp > 0).sum())
        except Exception as e:
            print(f"     {sym}: Rücksetzer-Fehler {e}", file=sys.stderr)
            if a:
                aktien[sym] = a
            continue
        paare += ps
        if a and a.get("stand", "") > stand:  # Yahoo liefert ältere Kurse als zuletzt: neuere Fälle behalten
            da = {f["d"] for f in fs}
            fs += [f for f in a["faelle"] if f["d"] > stand and f["d"] not in da]
            stand = a["stand"]
        aktien[sym] = {"name": info[sym]["name"], "cur": info[sym].get("currency") or (a or {}).get("cur", ""), "stand": stand, "faelle": fs}
    r = np.array([p[0] for p in paare]) * 100
    b = np.array([p[1] for p in paare]) * 100
    stat = None
    if len(r):
        stat = {"n": len(r), "plus_pct": round(float((r > 0).mean()) * 100), "mittel": round(float(r.mean()), 1),
                "median": round(float(np.median(r)), 1), "schlecht10": round(float(np.percentile(r, 10)), 1),
                "mehr": round(float((r - b).mean()), 1), "aktien": sum(any("r12" in f for f in x["faelle"]) for x in aktien.values()),
                "seit": min(f["d"] for x in aktien.values() for f in x["faelle"] if "r12" in f),
                "normal_plus_pct": round(pb / nb * 100) if nb else None, "normal_mittel": round(sb / nb * 100, 1) if nb else None}
    return {"erstellt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "seit": SEIT, "statistik": stat, "aktien": aktien}


def heute(j: dict, results: list[dict], aufgaben: list[dict] | None) -> list[dict]:
    """Fälle vom letzten Börsentag der Aktie. Steht für die Aktie am selben Tag ein Verkauf an, entfällt der Hinweis."""
    verkauf = {a["symbol"] for a in (aufgaben or []) if a["typ"] == "verkauf"}
    haupt = pd.Series([r["stand"] for r in results]).mode().max()
    aus = []
    for r in results:
        x = j["aktien"].get(r["symbol"])
        if not x or r["symbol"] in verkauf or r["stand"] < haupt:
            continue
        f = next((f for f in x["faelle"] if f["ok"] and f["d"] == r["stand"]), None)
        if f:
            aus.append({"symbol": r["symbol"], "datum": f["d"], "woche_pct": f["w"], "stopp": f["s"]})
    return sorted(aus, key=lambda x: x["woche_pct"])


def lesen(pfad: Path) -> dict | None:
    try:
        return json.loads(pfad.read_text(encoding="utf-8"))
    except Exception:
        return None


def main() -> int:
    from analyzer.run import DOCS, fetch, load_watchlist
    grenze = pd.Timestamp(datetime.now(timezone.utc).date())  # laufenden Börsentag weglassen
    kurse, info, fehl = {}, {}, []
    for item in load_watchlist():
        sym = item["symbol"]
        try:
            df, cur, _ = fetch(sym)
            kurse[sym] = df[df.index < grenze]
            info[sym] = {"name": item["name"], "currency": cur}
        except Exception as e:
            fehl.append(sym)
            print(f"FEHL {sym} {e}", file=sys.stderr)
        time.sleep(0.2)
    t = time.time()
    pfad = DOCS / "ruecksetzer.json"
    j = berechnen(kurse, info, lesen(pfad))
    pfad.write_text(json.dumps(j, ensure_ascii=False), encoding="utf-8")
    print(f"{len(j['aktien'])} Aktien, {sum(len(x['faelle']) for x in j['aktien'].values())} Fälle, {time.time() - t:.0f} s, Fehler {fehl}")
    print("Statistik:", json.dumps(j["statistik"], ensure_ascii=False))
    return 0 if kurse else 1


if __name__ == "__main__":
    sys.exit(main())
