"""
Stündlicher Kurs-Lauf während der Börsenzeiten: python -m analyzer.kurse

Schreibt nur docs/kurse.json (Kurse, Tagesveränderung, Kursband, Ausreißer). Aufgaben, Signale, Verlauf und
Trefferquote entstehen weiterhin ausschließlich im Abendlauf mit Schlusskursen.

"vorlaeufig" (Elliott) und "vorlaeufig_rs" (Rücksetzer) zeigen, welche Aufgabe es abends gäbe, wenn die Kurse so blieben. Gerechnet wird mit derselben
Logik wie abends, aber auf einer Kopie des Aufgaben-Gedächtnisses.

Mit --probe wird der letzte Börsentag nachgerechnet und nur ausgegeben, nichts gespeichert.
"""
from __future__ import annotations

import json
import shutil
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from analyzer import aufgaben as AUF
from analyzer import ruecksetzer as RS
from analyzer.elliott import analyze
from analyzer.market import INDIZES

DOCS = Path(__file__).resolve().parents[1] / "docs"
UNSINN = 60  # Tagesveränderung in %, ab der ein Kurs als Datenfehler gilt


def laden(symbole: list[str], zeitraum: str) -> dict[str, pd.DataFrame]:
    """Tageskerzen für viele Symbole auf einmal. Fehlende Symbole werden einmal nachgeladen."""
    import yfinance as yf

    aus: dict[str, pd.DataFrame] = {}
    for versuch in range(2):
        offen = [s for s in symbole if s not in aus]
        if not offen:
            break
        if versuch:
            time.sleep(8)
        for i in range(0, len(offen), 60):
            teil = offen[i:i + 60]
            try:
                roh = yf.download(teil, period=zeitraum, interval="1d", auto_adjust=False, group_by="ticker",
                                  threads=6, progress=False)
            except Exception as e:
                print(f"Paket ab {teil[0]}: {e}", file=sys.stderr)
                continue
            if roh is None or roh.empty:
                continue
            for s in teil:
                try:
                    d = roh[s] if isinstance(roh.columns, pd.MultiIndex) else roh
                    d = d.dropna(subset=["High", "Low", "Close"])
                    if d.empty:
                        continue
                    d.index = pd.DatetimeIndex(d.index).tz_localize(None).normalize()
                    d = d[~d.index.duplicated(keep="last")].sort_index()
                    aus[s] = d[[c for c in ("Open", "High", "Low", "Close", "Volume") if c in d.columns]]
                except KeyError:
                    pass
    return aus


def _pct(c: pd.Series, tage: int):
    return round((float(c.iloc[-1]) / float(c.iloc[-1 - tage]) - 1) * 100, 2) if len(c) > tage else None


def vorlaeufig(aktien: dict[str, dict], live: dict[str, pd.DataFrame], docs: Path) -> list[dict]:
    """Aufgaben, die es abends gäbe, wenn die Kurse so blieben. Verändert keine Datei in docs."""
    if not live or not (docs / "aufgaben_zustand.json").exists():
        return []
    results = []
    for sym, df in live.items():
        a = aktien[sym]
        try:
            r = analyze(df, sym, a["name"], a["currency"])
        except Exception as e:
            print(f"     {sym}: {e}", file=sys.stderr)
            continue
        results.append({"symbol": sym, "stand": r["stand"], "status": r["status"], "kurs": r["kurs"],
                        "stopp": (r.get("zone") or {}).get("invalidierung"),
                        "markt_filter": a.get("markt_filter"), "status_vorher": a.get("status")})
    by = {r["symbol"]: r for r in results}
    with tempfile.TemporaryDirectory() as tmp:
        for f in ("aufgaben_zustand.json", "signal_historie.csv"):
            if (docs / f).exists():
                shutil.copy(docs / f, tmp)
        auf = AUF.aktualisieren(Path(tmp) / "aufgaben_zustand.json", results, Path(tmp) / "signal_historie.csv")
    return [{**{k: a[k] for k in ("symbol", "typ", "tranche", "stufe", "blockiert", "status") if a.get(k) is not None},
             "kurs": by[a["symbol"]]["kurs"], "stopp": by[a["symbol"]]["stopp"]} for a in auf]


def rechnen(docs: Path = DOCS, probe: bool = False) -> dict | None:
    t0 = time.time()
    abend = json.loads((docs / "data.json").read_text(encoding="utf-8"))
    aktien = {a["symbol"]: a for a in abend["aktien"]}
    kurz = laden(list(aktien) + [s for s, _ in INDIZES], "1mo")

    kurse, neu = {}, []
    for sym, a in aktien.items():
        d = kurz.get(sym)
        if d is None or len(d) < 2:
            continue
        c, tag = d["Close"], d.index[-1].strftime("%Y-%m-%d")
        if tag < a["stand"] or (tag == a["stand"] and not probe):
            continue  # Börse heute noch nicht offen oder kein neuer Tag: Abendstand gilt weiter
        t = _pct(c, 1)
        if t is None or abs(t) > UNSINN:
            continue
        kurse[sym] = {"k": round(float(c.iloc[-1]), 4), "t": t, "w": _pct(c, 5), "d": tag}
        neu.append(sym)
    if not neu:
        return None

    # Für die vorläufigen Aufgaben braucht die Wellenzählung die volle Historie, aber nur für heute gehandelte Aktien
    lang = laden(neu, "10y")
    live = {}
    for sym, d in lang.items():
        d = pd.concat([d, kurz[sym]])
        live[sym] = d[~d.index.duplicated(keep="last")].sort_index()
    try:
        vor = vorlaeufig(aktien, live, docs)
    except Exception as e:
        print(f"Vorläufige Aufgaben: {e}", file=sys.stderr)
        vor = None
    try:
        vor_rs = RS.vorlaeufig(RS.lesen(docs / "ruecksetzer.json"), live, aktien)
    except Exception as e:
        print(f"Vorläufige Rücksetzer: {e}", file=sys.stderr)
        vor_rs = None

    idx = []
    for sym, name in INDIZES:
        d = kurz.get(sym)
        if d is not None and len(d) > 1:
            idx.append({"symbol": sym, "name": name, "kurs": round(float(d["Close"].iloc[-1]), 4), "tag_pct": _pct(d["Close"], 1)})
    beweg = sorted(neu, key=lambda s: abs(kurse[s]["t"]), reverse=True)
    ein = lambda s: {"symbol": s, "name": aktien[s]["name"], "tag": kurse[s]["t"]}
    return {"erstellt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "abend": abend["erstellt"],
            "dauer_s": round(time.time() - t0), "kurse": kurse, "indizes": idx,
            "ausreisser": [ein(s) for s in beweg if abs(kurse[s]["t"]) >= 10], "top_bewegungen": [ein(s) for s in beweg[:6]],
            "vorlaeufig": vor, "vorlaeufig_rs": vor_rs}


def main() -> int:
    probe = "--probe" in sys.argv
    j = rechnen(probe=probe)
    if j is None:
        print("Keine neuen Kurse (Börsen geschlossen) – nichts geändert.")
        return 0
    print(f"{len(j['kurse'])} Aktien mit neuem Kurs, {len(j['indizes'])} Indizes, {j['dauer_s']} s")
    print("Vorläufig:", json.dumps(j["vorlaeufig"], ensure_ascii=False))
    print("Vorläufig Rücksetzer:", json.dumps(j["vorlaeufig_rs"], ensure_ascii=False))
    if probe:
        abend = json.loads((DOCS / "data.json").read_text(encoding="utf-8"))
        s = lambda xs: sorted((x["symbol"], x["typ"], x.get("tranche") or x.get("stufe")) for x in xs or [])
        ab = {a["symbol"]: a["kurs"] for a in abend["aktien"]}
        weit = [k for k, v in j["kurse"].items() if abs(v["k"] / ab[k] - 1) > 0.002]
        print("PROBE gleich wie Abendlauf:", s(j["vorlaeufig"]) == s(abend["aufgaben"]), "| Abend:", s(abend["aufgaben"]))
        print("PROBE abweichende Kurse:", weit)
        return 0
    (DOCS / "kurse.json").write_text(json.dumps(j, ensure_ascii=False), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
