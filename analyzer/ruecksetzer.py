"""
Rücksetzer-Prinzip: eigene Kauf- und Verkaufsregel, getrennt von den Elliott-Aufgaben.

Kaufen, wenn beide Punkte stimmen (Schlusskurse):
  1. In einer Woche (5 Börsentage) mindestens 7 % gefallen.
  2. Der Kurs steht trotzdem noch über der 200-Tage-Linie, der Aufwärtstrend ist also nicht gebrochen.
Danach ist die Aktie 20 Börsentage gesperrt, damit derselbe Rutsch nur einmal zählt.

Noch im Kaufbereich: bis zu 10 Börsentage nach dem Signal, solange der Kurs nicht über dem Signalkurs und
noch über der 200-Tage-Linie liegt.

Verkaufen, sobald der Kurs 50 % über dem Kaufkurs schließt, spätestens nach 250 Börsentagen (12 Monaten).

docs/ruecksetzer.json  alle Käufe und Verkäufe seit Beginn der Kurshistorie (Verlauf und Statistik)
docs/rs_heute.json     was am letzten Börsentag anstand (klein, wird beim Start der Seite geladen)

Einmal festgehaltene Signale bleiben stehen: Jeder Lauf ergänzt nur neue Börsentage.
Einzeln neu rechnen (ändert keine Elliott-Aufgaben):  python -m analyzer.ruecksetzer
"""
from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

REGEL = 2            # Version der Regel: Bei einer Änderung wird die Historie einmal neu aufgebaut
FALL = -0.07         # Kursverlust in einer Woche
WOCHE = 5            # Börsentage
LINIE = 200          # Trendlinie in Tagen
SPERRE = 20          # Börsentage bis zum nächsten Signal derselben Aktie
OFFEN = 10           # so lange bleibt ein Signal höchstens "noch im Kaufbereich"
ZIEL = 0.50          # Verkauf ab diesem Gewinn
HALTEN = 250         # Verkauf spätestens nach so vielen Börsentagen
FEHLER = 0.60        # größere Sprünge sind fast immer Datenfehler
SEIT = "2026-12-29"  # ab hier läuft die Regel live, alles davor ist Rückblick
# Dieselbe Regel mit rund 120 großen US- und DAX-Werten von 2016 statt der heutigen Watchlist (Test vom 29.12.2026).
# Die Watchlist enthält die Gewinner von heute, darum ist diese Gegenprobe die realistischere Zahl.
GEGENPROBE = {"n": 883, "plus_pct": 62, "mittel": 12.1, "sp_mittel": 12.3}
VERGLEICH = "2026-10-01"  # ab hier liegen S&P-500-Stände für den Vergleich im Verlauf bei


def _arr(df: pd.DataFrame):
    c = df["Close"].to_numpy(float)
    linie = pd.Series(c).rolling(LINIE).mean().to_numpy()
    woche = np.full(len(c), np.nan)
    woche[WOCHE:] = c[WOCHE:] / c[:-WOCHE] - 1
    return c, linie, woche, [d.strftime("%Y-%m-%d") for d in df.index]


def faelle(df: pd.DataFrame, alt: list[dict] | None = None, alt_stand: str = "") -> list[dict]:
    """Alle Signale einer Aktie. Signale vor alt_stand werden übernommen, ab alt_stand wird gerechnet."""
    c, linie, woche, tage = _arr(df)
    n, pos = len(c), {t: i for i, t in enumerate(tage)}
    aus = [dict(f) for f in (alt or []) if f["d"] < alt_stand]
    letzte = max((pos[f["d"]] for f in aus if f["d"] in pos), default=-SPERRE)
    for i in range(LINIE, n):
        if tage[i] < alt_stand or i < letzte + SPERRE:
            continue
        if -FEHLER < woche[i] <= FALL and c[i] > linie[i]:
            aus.append({"d": tage[i], "w": round(float(woche[i]) * 100, 1)})
            letzte = i
    # Neuere Signale behalten, wenn Yahoo diesmal ältere Kurse liefert als beim letzten Lauf
    if n and tage[-1] < alt_stand:
        da = {f["d"] for f in aus}
        aus += [dict(f) for f in (alt or []) if f["d"] > tage[-1] and f["d"] not in da]
    # Kaufkurs und Verkauf immer aus der aktuellen Kursreihe, damit Aktiensplits nichts verfälschen
    for f in aus:
        i = pos.get(f["d"])
        if i is None:
            continue
        f["k"] = round(float(c[i]), 4)
        for x in ("v", "vk", "g"):
            f.pop(x, None)
        for j in range(i + 1, min(i + HALTEN, n - 1) + 1):
            ziel = c[j] >= c[i] * (1 + ZIEL) and abs(c[j] / c[j - 1] - 1) < FEHLER
            if ziel or j - i >= HALTEN:
                f.update(v=tage[j], vk=round(float(c[j]), 4), g="ziel" if ziel else "zeit")
                break
    return sorted(aus, key=lambda f: f["d"])


def _index(spx: pd.Series | None, tag: str) -> float | None:
    if spx is None:
        return None
    i = spx.index.searchsorted(pd.Timestamp(tag), side="right") - 1
    return None if i < 0 else float(spx.iloc[i])


def _statistik(aktien: dict, spx: pd.Series | None) -> dict | None:
    """Abgeschlossene Käufe (Verkauf durch die Regel) und der S&P 500 in genau denselben Zeiträumen."""
    r, m, t = [], [], []
    for sym, x in aktien.items():
        for f in x["faelle"]:
            if f.get("vk") and f.get("k"):
                a, b = _index(spx, f["d"]), _index(spx, f["v"])
                r.append(f["vk"] / f["k"] - 1)
                m.append(b / a - 1 if a and b else np.nan)
                t.append(f["g"] == "ziel")
    if not r:
        return None
    r, m = np.array(r) * 100, np.array(m) * 100
    return {"n": len(r), "plus_pct": round(float((r > 0).mean()) * 100), "mittel": round(float(r.mean()), 1),
            "ziel_pct": round(float(np.mean(t)) * 100), "schlecht10": round(float(np.percentile(r, 10)), 1),
            "sp_mittel": None if np.isnan(m).all() else round(float(np.nanmean(m)), 1),
            "seit": min(f["d"] for x in aktien.values() for f in x["faelle"] if f.get("vk"))}


def berechnen(kurse: dict[str, pd.DataFrame], info: dict[str, dict], alt: dict | None = None,
              spx: pd.Series | None = None) -> dict:
    """info: {symbol: {name, currency}}. alt = bisheriger Inhalt von ruecksetzer.json."""
    alt_a = ((alt or {}).get("aktien") or {}) if (alt or {}).get("regel") == REGEL else {}
    aktien = {}
    for sym, df in kurse.items():
        a = alt_a.get(sym) or {}
        try:
            df = df.dropna(subset=["Close"])
            stand = df.index[-1].strftime("%Y-%m-%d")
            fs = faelle(df, a.get("faelle"), a.get("stand", ""))
        except Exception as e:
            print(f"     {sym}: Rücksetzer-Fehler {e}", file=sys.stderr)
            if a:
                aktien[sym] = a
            continue
        aktien[sym] = {"name": info[sym]["name"], "cur": info[sym].get("currency") or a.get("cur", ""),
                       "stand": max(stand, a.get("stand", "")), "faelle": fs}
    sp = {} if spx is None else {d.strftime("%Y-%m-%d"): round(float(v), 2) for d, v in spx[spx.index >= VERGLEICH].items()}
    for x in aktien.values() if spx is not None else ():
        for f in x["faelle"]:  # S&P 500 im selben Zeitraum: fertig gerechnet bei Verkauf, sonst der Startwert
            f.pop("sp", None), f.pop("s0", None)
            s0, s1 = _index(spx, f["d"]), _index(spx, f["v"]) if f.get("v") else None
            if s0 and s1:
                f["sp"] = round((s1 / s0 - 1) * 100, 1)
            elif s0:
                f["s0"] = round(s0, 2)
    if not sp and (alt or {}).get("sp500"):
        sp = alt["sp500"]
    return {"erstellt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "regel": REGEL, "seit": SEIT,
            "statistik": _statistik(aktien, spx) or (alt or {}).get("statistik"), "gegenprobe": GEGENPROBE, "sp500": sp, "aktien": aktien}


def heute(j: dict, kurse: dict[str, pd.DataFrame]) -> dict:
    """Was am letzten Börsentag anstand. Verkäufe nur für Käufe, die live gemeldet wurden."""
    haupt = pd.Series([x["stand"] for x in j["aktien"].values()]).mode().max()
    kauf, offen, verkauf = [], [], []
    for sym, x in j["aktien"].items():
        df = kurse.get(sym)
        if df is None or x["stand"] < haupt or not x["faelle"]:
            continue
        c, linie, _, tage = _arr(df.dropna(subset=["Close"]))
        if tage[-1] != x["stand"]:
            continue
        f = x["faelle"][-1]
        if f["d"] == x["stand"]:
            kauf.append({"symbol": sym, "datum": f["d"], "woche_pct": f["w"], "kurs": f["k"], "ziel": round(f["k"] * (1 + ZIEL), 4)})
        elif f["d"] in tage and not f.get("v") and len(c) - 1 - tage.index(f["d"]) <= OFFEN and c[-1] <= f["k"] and c[-1] > linie[-1]:
            offen.append({"symbol": sym, "datum": f["d"], "kurs": f["k"], "jetzt": round(float(c[-1]), 4),
                          "rest": OFFEN - (len(c) - 1 - tage.index(f["d"]))})
        for f in x["faelle"]:
            if f.get("v") == x["stand"] and f["d"] >= SEIT:
                verkauf.append({"symbol": sym, "datum": f["v"], "kauf": f["d"], "kauf_kurs": f["k"], "kurs": f["vk"],
                                "pct": round((f["vk"] / f["k"] - 1) * 100, 1), "grund": f["g"]})
    return {"stand": haupt, "seit": SEIT, "kauf": sorted(kauf, key=lambda k: k["woche_pct"]),
            "offen": sorted(offen, key=lambda o: o["jetzt"] / o["kurs"]), "verkauf": sorted(verkauf, key=lambda v: -v["pct"])}


def vorlaeufig(alt: dict | None, live: dict[str, pd.DataFrame], aktien: dict[str, dict]) -> list[dict]:
    """Stundenlauf: Käufe und Verkäufe, die es abends gäbe, wenn die Kurse so blieben. Speichert nichts."""
    if not alt or alt.get("regel") != REGEL:
        return []
    j = berechnen(live, {s: aktien[s] for s in live}, alt)
    aus = []
    for sym, x in j["aktien"].items():
        tag = live[sym].index[-1].strftime("%Y-%m-%d")
        for f in x["faelle"]:
            if f["d"] == tag:
                aus.append({"symbol": sym, "typ": "kauf", "woche_pct": f["w"], "kurs": f["k"]})
            elif f.get("v") == tag and f["d"] >= SEIT:
                aus.append({"symbol": sym, "typ": "verkauf", "grund": f["g"], "kurs": f["vk"], "pct": round((f["vk"] / f["k"] - 1) * 100, 1)})
    return sorted(aus, key=lambda a: (a["typ"], a.get("woche_pct", 0)))


def lesen(pfad: Path) -> dict | None:
    try:
        return json.loads(pfad.read_text(encoding="utf-8"))
    except Exception:
        return None


def speichern(docs: Path, kurse: dict[str, pd.DataFrame], info: dict[str, dict], spx: pd.Series | None) -> dict:
    j = berechnen(kurse, info, lesen(docs / "ruecksetzer.json"), spx)
    h = heute(j, kurse)
    (docs / "ruecksetzer.json").write_text(json.dumps(j, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (docs / "rs_heute.json").write_text(json.dumps(h, ensure_ascii=False), encoding="utf-8")
    print(f"Rücksetzer {h['stand']}: Käufe {[x['symbol'] for x in h['kauf']]}, noch im Kaufbereich {[x['symbol'] for x in h['offen']]}, "
          f"Verkäufe {[x['symbol'] for x in h['verkauf']]}")
    print("Rücksetzer-Statistik:", json.dumps(j["statistik"], ensure_ascii=False))
    return h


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
    try:
        spx = fetch("^GSPC")[0]["Close"]
        spx = spx[spx.index < grenze]
    except Exception as e:
        spx = None
        print(f"S&P 500 nicht verfügbar: {e}", file=sys.stderr)
    if not kurse:
        return 1
    speichern(DOCS, kurse, info, spx)
    print(f"{len(kurse)} Aktien, Fehler {fehl}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
