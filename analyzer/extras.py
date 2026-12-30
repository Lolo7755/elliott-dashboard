"""Zusatzdaten pro Aktie aus Yahoo Finance: Sektor/Land, Termine, News."""
from __future__ import annotations

import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date, datetime, timezone
from email.utils import parsedate_to_datetime

SECTOR_DE = {
    "Technology": "Technologie", "Communication Services": "Kommunikation",
    "Consumer Cyclical": "Zyklischer Konsum", "Consumer Defensive": "Basiskonsum",
    "Financial Services": "Finanzen", "Healthcare": "Gesundheit", "Industrials": "Industrie",
    "Energy": "Energie", "Basic Materials": "Rohstoffe", "Utilities": "Versorger",
    "Real Estate": "Immobilien",
}
COUNTRY_DE = {
    "United States": "USA", "Germany": "Deutschland", "France": "Frankreich", "Switzerland": "Schweiz",
    "United Kingdom": "Großbritannien", "Netherlands": "Niederlande", "Denmark": "Dänemark",
    "Spain": "Spanien", "Italy": "Italien", "Ireland": "Irland", "Sweden": "Schweden",
    "Japan": "Japan", "South Korea": "Südkorea", "China": "China", "Hong Kong": "Hongkong",
    "Taiwan": "Taiwan", "India": "Indien", "Canada": "Kanada", "Australia": "Australien",
    "Brazil": "Brasilien", "Uruguay": "Uruguay", "Argentina": "Argentinien",
    "Cayman Islands": "Kaimaninseln", "Israel": "Israel", "Singapore": "Singapur", "Luxembourg": "Luxemburg",
    "Belgium": "Belgien", "Norway": "Norwegen", "Finland": "Finnland", "Austria": "Österreich", "Poland": "Polen",
    "Mexico": "Mexiko", "South Africa": "Südafrika",
}


def _info(ticker) -> dict:
    try:
        return ticker.info or {}
    except Exception:
        return {}


# Angaben für Aktien, bei denen Yahoo Land und Branche nicht mitliefert
META_ERSATZ = {"FISV": {"sektor": "Technologie", "land": "USA", "branche": "Information Technology Services"}}


def fetch_meta(ticker, symbol: str = "", vorher: dict | None = None) -> dict:
    """Land und Branche. Liefert Yahoo nichts, gilt die letzte bekannte Angabe, sonst META_ERSATZ."""
    info = _info(ticker)
    s, c = info.get("sector"), info.get("country")
    neu = {"sektor": SECTOR_DE.get(s, s), "land": COUNTRY_DE.get(c, c), "branche": info.get("industry")}
    ersatz = META_ERSATZ.get(symbol, {})
    return {k: v or (vorher or {}).get(k) or ersatz.get(k) for k, v in neu.items()}


def _to_date(x):
    if x is None:
        return None
    if isinstance(x, datetime):
        return x.date()
    if isinstance(x, date):
        return x
    try:
        return datetime.fromtimestamp(float(x), tz=timezone.utc).date()
    except Exception:
        pass
    try:
        return datetime.fromisoformat(str(x)[:10]).date()
    except Exception:
        return None


def fetch_termine(ticker) -> dict:
    """Nächster Earnings-Termin, Ex-Dividende, Dividenden-Zahltag (nur zukünftige)."""
    today = date.today()
    earnings = exdiv = divpay = None
    try:
        cal = ticker.calendar
        if isinstance(cal, dict):
            ed = cal.get("Earnings Date")
            eds = ed if isinstance(ed, (list, tuple)) else [ed]
            fut = sorted(d for d in (_to_date(e) for e in eds) if d and d >= today)
            earnings = fut[0] if fut else None
            exdiv = _to_date(cal.get("Ex-Dividend Date"))
            divpay = _to_date(cal.get("Dividend Date"))
    except Exception:
        pass
    if earnings is None:
        try:
            ed = ticker.get_earnings_dates(limit=8)
            if ed is not None and len(ed):
                fut = sorted(d.date() for d in ed.index if d.date() >= today)
                earnings = fut[0] if fut else None
        except Exception:
            pass

    def iso(d):
        return d.isoformat() if d and d >= today else None

    out = {"earnings": iso(earnings), "ex_dividende": iso(exdiv), "dividende_zahltag": iso(divpay)}
    out["earnings_in_tagen"] = (earnings - today).days if out["earnings"] else None
    return out


def fetch_google_news(name: str, n: int = 5) -> list[dict]:
    """Deutschsprachige Schlagzeilen über den Google-News-RSS-Feed (kostenlos, ohne Schlüssel)."""
    q = urllib.parse.quote(f'"{name}" Aktie')
    url = f"https://news.google.com/rss/search?q={q}&hl=de&gl=DE&ceid=DE:de"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=15) as r:
            root = ET.fromstring(r.read())
    except Exception:
        return []
    out = []
    for it in root.iter("item"):
        title, link = it.findtext("title"), it.findtext("link")
        src = it.findtext("source")
        if title and src and title.endswith(" - " + src):
            title = title[: -len(src) - 3]
        try:
            d = parsedate_to_datetime(it.findtext("pubDate")).date().isoformat()
        except Exception:
            d = None
        if title and link:
            out.append({"titel": title, "url": link, "datum": d, "quelle": src})
    out.sort(key=lambda x: x["datum"] or "", reverse=True)
    return out[:n]


def fetch_news(ticker, n: int = 5, name: str | None = None) -> list[dict]:
    if name:
        g = fetch_google_news(name, n)
        if g:
            return g
    try:
        items = ticker.news or []
    except Exception:
        return []
    out = []
    for it in items:
        c = it.get("content", it) if isinstance(it, dict) else {}
        title = c.get("title")
        url = ((c.get("canonicalUrl") or {}).get("url") or (c.get("clickThroughUrl") or {}).get("url")
               or c.get("link"))
        when = c.get("pubDate") or c.get("displayTime") or it.get("providerPublishTime")
        d = _to_date(when)
        src = (c.get("provider") or {}).get("displayName") or c.get("publisher")
        if title and url:
            out.append({"titel": title, "url": url, "datum": d.isoformat() if d else None, "quelle": src})
        if len(out) >= n:
            break
    return out


def fetch_quartale(ticker, n: int = 4) -> list[dict]:
    """Die letzten n gemeldeten Quartale: Gewinn je Aktie erwartet vs. gemeldet (Beat/Miss)."""
    try:
        ed = ticker.get_earnings_dates(limit=16)
    except Exception:
        return []
    if ed is None or not len(ed):
        return []
    out = []
    for d, row in ed.sort_index(ascending=False).iterrows():
        ist, soll = row.get("Reported EPS"), row.get("EPS Estimate")
        if ist is None or ist != ist:  # NaN = noch nicht gemeldet
            continue
        ueb = row.get("Surprise(%)")
        beat = None if soll is None or soll != soll else bool(ist >= soll)
        out.append({"datum": d.date().isoformat(), "ist": round(float(ist), 2),
                    "erwartet": None if soll is None or soll != soll else round(float(soll), 2),
                    "ueberraschung_pct": None if ueb is None or ueb != ueb else round(float(ueb), 1),
                    "beat": beat})
        if len(out) >= n:
            break
    return out[::-1]  # chronologisch
