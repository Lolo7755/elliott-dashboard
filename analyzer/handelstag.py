"""
Nur abgeschlossene Handelstage verwenden.

Kurz nach 22 Uhr deutscher Zeit sind Asien, Europa und die USA geschlossen, alle Schlusskurse des Tages stehen fest.
Startet ein Lauf zu einer anderen Zeit (z. B. nachts, wenn in Tokio schon wieder gehandelt wird), darf der halbe
Handelstag nicht mitzählen: Sonst entstehen Signale aus Zwischenständen.

  nur_fertige()     entfernt den laufenden Handelstag
  nachtragen()      ergänzt einen fertigen Tag, für den Yahoo abends nur eine leere Zeile liefert, aus Stundenkursen
"""
from __future__ import annotations

from datetime import datetime, time, timezone
from zoneinfo import ZoneInfo

import pandas as pd

# Endung -> (Zeitzone, Uhrzeit vor Ort, ab der der Schlusskurs einschließlich Schlussauktion feststeht)
BOERSEN = {
    ".DE": ("Europe/Berlin", time(17, 40)), ".PA": ("Europe/Paris", time(17, 40)), ".AS": ("Europe/Amsterdam", time(17, 40)),
    ".BR": ("Europe/Brussels", time(17, 40)), ".MI": ("Europe/Rome", time(17, 45)), ".MC": ("Europe/Madrid", time(17, 45)),
    ".SW": ("Europe/Zurich", time(17, 45)), ".VI": ("Europe/Vienna", time(17, 45)), ".L": ("Europe/London", time(16, 45)),
    ".IR": ("Europe/Dublin", time(16, 45)), ".LS": ("Europe/Lisbon", time(16, 45)), ".ST": ("Europe/Stockholm", time(17, 40)),
    ".CO": ("Europe/Copenhagen", time(17, 10)), ".OL": ("Europe/Oslo", time(16, 40)), ".HE": ("Europe/Helsinki", time(18, 40)),
    ".WA": ("Europe/Warsaw", time(17, 15)),
    ".T": ("Asia/Tokyo", time(15, 40)), ".HK": ("Asia/Hong_Kong", time(16, 20)), ".KS": ("Asia/Seoul", time(15, 45)),
    ".SI": ("Asia/Singapore", time(17, 20)), ".AX": ("Australia/Sydney", time(16, 20)),
    ".NS": ("Asia/Kolkata", time(15, 45)), ".BO": ("Asia/Kolkata", time(15, 45)),
}
USA = ("America/New_York", time(16, 0))


def boerse(symbol: str) -> tuple[str, time]:
    s = symbol.upper()
    return BOERSEN.get("." + s.rsplit(".", 1)[1], USA) if "." in s else USA


def fertig_bis(symbol: str, jetzt: datetime | None = None) -> pd.Timestamp:
    """Jüngstes Datum, dessen Handelstag an der Heimatbörse sicher vorbei ist (Feiertage spielen keine Rolle)."""
    zone, schluss = boerse(symbol)
    ort = (jetzt or datetime.now(timezone.utc)).astimezone(ZoneInfo(zone))
    tag = pd.Timestamp(ort.date())
    return tag if ort.time() >= schluss else tag - pd.Timedelta(days=1)


def nur_fertige(df: pd.DataFrame, symbol: str, jetzt: datetime | None = None) -> pd.DataFrame:
    return df[df.index <= fertig_bis(symbol, jetzt)]


def nachtragen(df: pd.DataFrame, leer: list[pd.Timestamp], symbol: str, ticker, jetzt: datetime | None = None) -> pd.DataFrame:
    """df: gültige Tageskerzen, leer: Tage, für die Yahoo nur eine leere Zeile geliefert hat."""
    grenze = fertig_bis(symbol, jetzt)
    fehlt = sorted({t for t in leer if t <= grenze and t > df.index[-1]})
    if not fehlt:
        return df
    h = ticker.history(period="5d", interval="1h", auto_adjust=False)
    if h is None or h.empty:
        return df
    h = h.dropna(subset=["High", "Low", "Close"])
    tage = pd.DatetimeIndex(h.index).tz_localize(None).normalize()
    meta = getattr(ticker, "history_metadata", None) or {}
    neu = {}
    for t in fehlt:
        s = h[tage == t]
        if s.empty:
            continue  # Feiertag
        kurs = float(s["Close"].iloc[-1])
        try:  # amtlicher Schlusskurs, falls er zu genau diesem Tag gehört
            z, k = meta.get("regularMarketTime"), float(meta.get("regularMarketPrice"))
            z = pd.Timestamp(z, unit="s", tz="UTC") if isinstance(z, (int, float)) else pd.Timestamp(z)
            z = z if z.tzinfo else z.tz_localize("UTC")
            if z.tz_convert(boerse(symbol)[0]).date() == t.date() and abs(k / kurs - 1) < 0.05:
                kurs = k
        except Exception:
            pass
        neu[t] = {"Open": float(s["Open"].iloc[0]), "High": max(float(s["High"].max()), kurs),
                  "Low": min(float(s["Low"].min()), kurs), "Close": kurs, "Volume": float(s["Volume"].sum())}
    if not neu:
        return df
    z = pd.DataFrame.from_dict(neu, orient="index")
    return pd.concat([df, z[[c for c in z.columns if c in df.columns]]]).sort_index()
