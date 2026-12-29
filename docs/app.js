"use strict";
const AMPEL_ORDER = {gruen: 0, orange: 1, rot: 2};
let DATA = [], MAKRO = [], MARKT = null, AUS = [], TOPMV = [], RAW = {};
let filter = "alle", sortKey = "ampel", sortDir = 1, chart = null, calTab = "makro", secTab = "tag";
let openSym = null, horizon = "lang";
const DETAIL = {};

// ---------- Theme (Hell / Dunkel / Auto) ----------
function applyTheme(pref){
  try { localStorage.setItem("theme", pref); } catch(e) {}
  const dark = pref === "dark" || (pref === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.pref = pref;
  document.querySelectorAll("[data-theme-set]").forEach(b => b.classList.toggle("on", b.dataset.themeSet === pref));
  if (openSym) showDetail(openSym, horizon);
}
document.querySelectorAll("[data-theme-set]").forEach(b => b.onclick = () => { applyTheme(b.dataset.themeSet); renderHeatmap(); });
document.querySelectorAll("[data-theme-set]").forEach(b => b.classList.toggle("on", b.dataset.themeSet === document.documentElement.dataset.pref));
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

// GitHub-Links aus der Pages-Adresse ableiten (user.github.io/repo)
(function(){
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  const repo = location.pathname.split("/").filter(Boolean)[0];
  const base = (m && repo) ? `https://github.com/${m[1]}/${repo}` : "https://github.com";
  document.getElementById("editWl").href = (m && repo) ? `${base}/edit/main/watchlist.csv` : base;
  document.getElementById("runNow").href = (m && repo) ? `${base}/actions/workflows/analyse.yml` : base;
  window.REPO_BASE = (m && repo) ? base : "https://github.com/Lolo7755/elliott-dashboard";
})();

// ---------- Formatierung ----------
const fmt = (x, c = "") => x == null ? "–" : x.toLocaleString("de-DE", {minimumFractionDigits: 2, maximumFractionDigits: 2}) + (c ? ` ${c}` : "");
const pct = (a, b) => (a / b - 1) * 100;
const num1 = v => (v >= 0 ? "+" : "") + v.toFixed(1).replace(".", ",") + " %";
const pctTxt = v => v == null || !isFinite(v) ? "–" : `<span class="${v >= 0 ? "pos" : "neg"}">${num1(v)}</span>`;
const WT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
function daysTo(iso){ return Math.round((new Date(iso) - new Date(new Date().toDateString())) / 864e5); }
function dateDe(iso){ const [y, m, d] = iso.split("-"); return `${d}.${m}.${y.slice(2)}`; }
function dateWd(iso){ return `${WT[new Date(iso).getDay()]} ${dateDe(iso)}`; }
// Tage, an denen die deutschen Börsen geschlossen sind: Neujahr, Karfreitag, Ostermontag, 1. Mai, Weihnachten
function boersenFeiertag(d){
  if (["1-1", "5-1", "12-25", "12-26"].includes(`${d.getMonth() + 1}-${d.getDate()}`)) return true;
  const y = d.getFullYear(), a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30,
    l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), t = h + l - 7 * m + 114;
  const ostern = new Date(y, Math.floor(t / 31) - 1, t % 31 + 1, 12), diff = Math.round((d - ostern) / 864e5);
  return diff === -2 || diff === 1;
}
function naechsterHandelstag(iso){
  const d = new Date(iso + "T12:00:00"); do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6 || boersenFeiertag(d));
  return d.toISOString().slice(0, 10);
}
function wdKurz(iso){ const d = new Date(iso + "T12:00:00"); return `${WT[d.getDay()]} ${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.`; }
let STAND = null, EMPF = [];
const wann = typ => !STAND ? "" : typ === "kauf" ? `🌙 Kaufen am ${wdKurz(STAND)} abends` : `☀️ Verkaufen am ${wdKurz(naechsterHandelstag(STAND))} morgens`;
// Top-Empfehlungen: beste Kaufkandidaten nach Score, Chance/Risiko und ob das Signal heute neu ist
function empfehlungen(){
  if (Array.isArray(RAW.empfehlungen)) return RAW.empfehlungen.map(s => DATA.find(a => a.symbol === s)).filter(Boolean);
  const neu = new Set(aufgaben().map(a => a.symbol));
  return DATA.filter(a => kategorie(a) === "kauf" && !(a.markt_filter && a.markt_filter.blockiert) && a.check && a.check.score >= 55 && a.crv >= 1)
    .map(a => ({a, r: a.check.score + (a.crv >= 2 ? 5 : 0) + (neu.has(a.symbol) ? 5 : 0)}))
    .sort((x, y) => y.r - x.r || y.a.crv - x.a.crv).slice(0, 3).map(x => x.a);
}
const isEmpf = a => EMPF.some(e => e.symbol === a.symbol);
const empfTag = '<span class="tag star">⭐ Empfohlen</span>';
function earnWarn(a){
  const t = a.termine; if (!t || t.earnings_in_tagen == null || t.earnings_in_tagen > 7) return "";
  return ` <span class="tag warn">⚠️ Earnings ${t.earnings_in_tagen === 0 ? "heute" : "in " + t.earnings_in_tagen + " T."}</span>`;
}

// Farben: grün/rot je nach Vorzeichen, kräftiger je größer die Bewegung
function mix(c1, c2, t){
  const h = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
  const a = h(c1), b = h(c2);
  return "#" + a.map((x, i) => Math.round(x + (b[i] - x) * t).toString(16).padStart(2, "0")).join("");
}
function heatCol(v, scale){
  if (v == null) return "#6b7280";
  const t = Math.min(1, Math.abs(v) / scale);
  return v >= 0 ? mix("#64748b", "#15803d", .25 + .75 * t) : mix("#64748b", "#b91c1c", .25 + .75 * t);
}
function scoreCol(s){ return s >= 75 ? "#16a34a" : s >= 60 ? "#65a30d" : s >= 45 ? "#ca8a04" : s >= 30 ? "#ea580c" : "#dc2626"; }
const scoreBadge = c => c ? `<span class="score" style="background:${scoreCol(c.score)}" title="${c.label}">${c.score}</span>` : '<span class="mute">–</span>';

// ---------- Tagesaufgaben ----------
// Aufgaben entstehen nur, wenn sich der Status seit dem letzten Börsentag geändert hat.
const HALTEN = ["In Zone", "In Zone (unten)", "Nachkaufbereich", "Welle 5 läuft", "Ziel 1 erreicht", "Ziel 2 erreicht", "Impuls vollendet", "Neues Hoch / Trend läuft"];
const AKTION = {
  "In Zone":          ["kauf",    "Kaufen",      a => `Teilkauf 1 (ca. 1/3) bei ${fmt(a.kurs, a.currency)}`],
  "In Zone (unten)":  ["kauf",    "Nachkaufen",  a => `Teilkauf 2 (ca. 1/3) bei ${fmt(a.kurs, a.currency)}`],
  "Nachkaufbereich":  ["kauf",    "Nachkaufen",  a => `Teilkauf 3 (Rest) – Invalidierung ${fmt(a.zone.invalidierung)}`],
  "Impuls vollendet": ["verkauf", "Teilverkauf", a => `ca. 1/3 sichern – 5 Wellen vollendet, Korrektur bis ${fmt(a.zone.oben)} erwartet`],
  "Ziel 1 erreicht":  ["verkauf", "Teilverkauf", a => `ca. 1/3 verkaufen bei ${fmt(a.kurs, a.currency)}`],
  "Ziel 2 erreicht":  ["verkauf", "Teilverkauf", a => `weiteres Drittel verkaufen, Rest bis ${fmt(a.ziele.t3)}`],
  "Abwärtstrend":     ["verkauf", "Verkaufen",   a => `Szenario invalidiert – Restposition auflösen`],
};
// Aufgaben kommen aus dem Analyse-Lauf (mit Gedächtnis: jeder Teilkauf/-verkauf nur einmal pro Zyklus)
// Hinweis an der Aufgabe, wenn in den nächsten 14 Tagen Quartalszahlen kommen (reiner Hinweis, kein Filter)
function zahlenHinweis(a, typ){
  const d = a.termine && a.termine.earnings; if (!d) return "";
  const n = new Date(), tage = Math.round((new Date(d + "T00:00:00") - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 864e5);
  if (tage < 0 || tage > 14) return "";
  return `<div class="zhinw">⚠️ Quartalszahlen ${tage === 0 ? "heute" : tage === 1 ? "morgen" : `in ${tage} Tagen`} (${wdKurz(d)})${typ === "kauf" ? " – der Kurs kann dann stark springen" : ""}</div>`;
}
function aktionVon(a){
  const t = a._auf;
  if (!t) return AKTION[a.status];
  if (t.typ === "kauf") return ["kauf", t.tranche === 1 ? "Kaufen" : "Nachkaufen",
    x => t.tranche < 3 ? `Teilkauf ${t.tranche} von 3 (ca. 1/3) bei ${fmt(x.kurs, x.currency)} · ${x.status}`
                       : `Teilkauf 3 von 3 (Rest) bei ${fmt(x.kurs, x.currency)} – Invalidierung ${fmt(x.zone.invalidierung)}`];
  return ["verkauf", t.stufe === 4 ? "Verkaufen" : "Teilverkauf", {
    1: x => `Ziel 1 erreicht – ca. 1/3 verkaufen bei ${fmt(x.kurs, x.currency)}`,
    2: x => `Ziel 2 erreicht – weiteres Drittel verkaufen, Rest bis ${fmt(x.ziele.t3)}`,
    3: x => `5 Wellen vollendet – Rest verkaufen oder eng absichern`,
    4: x => `Szenario invalidiert – Restposition auflösen`}[t.stufe]];
}
function aufgaben(){
  if (Array.isArray(RAW.aufgaben)) return RAW.aufgaben.map(t => { const a = DATA.find(x => x.symbol === t.symbol);
    return a ? Object.assign(Object.create(a), {_auf: t, markt_filter: t.blockiert ? (a.markt_filter || {blockiert: true, hinweise: ["Kaufzone erreicht – pausiert durch Marktfilter"]}) : a.markt_filter}) : null; }).filter(Boolean);
  return DATA.filter(a => {
    if (!a.status_vorher || a.status === a.status_vorher || !AKTION[a.status]) return false;
    if (a.status === "Abwärtstrend") return HALTEN.includes(a.status_vorher);
    return true;
  });
}
// Rücksetzer-Prinzip: eigene Kauf- und Verkaufsregel (rs_heute.json), getrennt von den Elliott-Aufgaben
let RSH = null;
const rsMit = k => ((RSH && RSH[k]) || []).map(t => ({t, a: DATA.find(x => x.symbol === t.symbol)})).filter(x => x.a);
const elliottVerkauf = sym => (RAW.aufgaben || []).some(t => t.symbol === sym && t.typ === "verkauf");
function rsGruppe(){
  const link = '<button type="button" class="vbtn" data-rs>Bilanz</button>', ks = rsMit("kauf"), vs = rsMit("verkauf"), os = rsMit("offen"), n = ks.length + vs.length;
  const kopf = `<div class="grp rsgrp"><span>Rücksetzer-Prinzip${n ? ` · ${n}` : ""}</span>${link}</div>`;
  if (!RSH) return kopf + '<p class="small mute rsleer">Wird ab dem nächsten Lauf täglich geprüft.</p>';
  const kauf = ({t, a}) => `<div class="task rs" data-sym="${a.symbol}"><span class="pill rs">Kaufen</span><div><b>${escH(a.name)}</b> ${scoreBadge(a.check)}<br>
    <span class="small mute"><b class="when">${wann("kauf")}</b><br>${num1(t.woche_pct)} in einer Woche, weiter über der 200-Tage-Linie<br>Kurs ${fmt(t.kurs, a.currency)} · Verkaufen ab ${fmt(t.ziel, a.currency)} (+50 %), spätestens nach 12 Monaten</span>
    ${elliottVerkauf(a.symbol) ? '<div class="zhinw">Das Elliott-Prinzip meldet hier heute einen Verkauf</div>' : ""}${zahlenHinweis(a, "kauf")}</div></div>`;
  const verkauf = ({t, a}) => `<div class="task" data-sym="${a.symbol}"><span class="pill verkauf">Verkaufen</span><div><b>${escH(a.name)}</b> ${scoreBadge(a.check)}<br>
    <span class="small mute"><b class="when">${wann("verkauf")}</b><br>${t.grund === "ziel" ? "Ziel von +50 % erreicht" : "12 Monate sind vorbei"}: ${num1(t.pct)} seit dem Signal<br>Gilt für den Kauf vom ${dateDe(t.kauf)} bei ${fmt(t.kauf_kurs, a.currency)}</span></div></div>`;
  const offen = ({t, a}) => { const j = jetztKurs(a), drueber = j > t.kurs;
    return `<div class="rsoff" data-sym="${a.symbol}" role="button" tabindex="0"><div><b>${escH(a.name)}</b><div class="small mute">Signal am ${wdKurz(t.datum)} bei ${fmt(t.kurs, a.currency)}</div></div>
      <div class="rsoffk"><b>${fmt(j, a.currency)}</b><div class="small mute">${drueber ? "heute darüber" : `noch ${t.rest === 1 ? "1 Tag" : t.rest + " Tage"}`}</div></div></div>`; };
  const mehr = ks.length > 6 ? `<details class="rsmehr"><summary class="small">${ks.length - 6} weitere Käufe anzeigen</summary>${ks.slice(6).map(kauf).join("")}</details>` : "";
  return kopf + (n ? "" : '<p class="small mute rsleer">Heute kein neues Signal.</p>') + vs.map(verkauf).join("") + ks.slice(0, 6).map(kauf).join("") + mehr
    + (os.length ? `<div class="rsoffk0 small">Noch im Kaufbereich <span class="mute">· Kurs nicht über dem Signal der letzten 10 Tage</span></div>${os.filter(x => x.t.rest > 0).map(offen).join("")}` : "");
}
function renderTodo(stand){
  const list = aufgaben(), el = document.getElementById("todo");
  const klicks = () => { el.querySelectorAll("[data-sym]").forEach(t => t.onclick = () => showDetail(t.dataset.sym)); el.querySelectorAll("[data-rs]").forEach(b => b.onclick = () => { vTab = "rs"; verlaufOeffnen(); }); };
  document.getElementById("todoDate").textContent = stand ? `Stand ${wdKurz(stand)}` : "";
  const top = EMPF.length ? `<div class="grp">⭐ Top-Empfehlungen für heute Abend</div>` + EMPF.map((a, i) =>
    `<div class="pick" data-sym="${a.symbol}"><span class="rank">${i + 1}</span><div style="min-width:0"><b>${a.name}</b> ${scoreBadge(a.check)} <span class="score" style="background:${crvCol(a.crv)}">${crvTxt(a.crv)}</span>
      <div class="small">${wann("kauf")} · ${(t => t ? `Teilkauf ${t.tranche} von 3 (ca. 1/3)` : a.signal.split(" – ")[0])((RAW.aufgaben || []).find(t => t.symbol === a.symbol && t.typ === "kauf"))}</div>
      ${a.uebernacht || a.ev != null ? `<div class="small mute">${a.ev != null ? `Erwartungswert ${evTxt(a.ev)}` : ""}${a.uebernacht ? `${a.ev != null ? " · " : ""}Über Nacht ${a.uebernacht.pos_pct} % positiv, Ø ${sgn2(a.uebernacht.mittel_pct)} %` : ""}</div>` : ""}
      <div class="small mute">${(a.check.pro || []).slice(0, 2).join(" · ")}</div>${zahlenHinweis(a, "kauf")}</div></div>`).join("") : "";
  if (!list.length) { const rsN = rsMit("kauf").length + rsMit("verkauf").length;
    el.innerHTML = top + (rsN ? '<div class="grp">Elliott-Prinzip</div><p class="small mute rsleer">Heute kein neues Signal.</p>' : '<div class="empty" style="margin-top:8px">Heute nichts zu tun.<br><span class="small">Keine neuen Käufe oder Verkäufe – bestehende Positionen einfach halten.</span></div>') + rsGruppe() + vorGruppe();
    klicks(); return; }
  const mfOf = a => a.markt_filter || {};
  const grp = (typ, title, filt) => { const xs = list.filter(a => aktionVon(a)[0] === typ && filt(a))
      .sort((x, y) => (y.check ? y.check.score : 0) - (x.check ? x.check.score : 0)); if (!xs.length) return "";
    return `<div class="grp">${title} · ${xs.length}</div>` + xs.map(a => { let [t, lbl, txt] = aktionVon(a);
      let sub = `<b class="when">${wann(typ)}</b><br>` + txt(a);
      if (mfOf(a).blockiert) { t = "warten"; lbl = "Pausiert"; sub = mfOf(a).hinweise[0]; }
      else if (mfOf(a).reduziert) sub = `<b class="when">${wann(typ)}</b><br>Nur Teilkauf 1 (ca. 1/3) – Markt angeschlagen`;
      return `<div class="task" data-sym="${a.symbol}"><span class="pill ${t}">${lbl}</span><div><b>${a.name}</b> ${scoreBadge(a.check)}${isEmpf(a) ? " " + empfTag : ""}<br><span class="small mute">${sub}</span>${zahlenHinweis(a, typ)}</div></div>`; }).join(""); };
  el.innerHTML = top + grp("kauf", "Elliott: Kaufen (nach Score)", a => !mfOf(a).blockiert)
    + grp("kauf", "Elliott: Kaufzone erreicht – pausiert durch Marktfilter", a => mfOf(a).blockiert)
    + grp("verkauf", "Elliott: Verkaufen / Gewinne sichern", () => true) + rsGruppe() + vorGruppe();
  klicks();
}

// ---------- Marktstimmung & Ticker ----------
function gauge(v){
  const ang = Math.PI * (1 - v / 100), r = 52, cx = 60, cy = 60;
  const x = cx + r * Math.cos(ang), y = cy - r * Math.sin(ang);
  const seg = (a0, a1, col) => { const p = t => [cx + r * Math.cos(Math.PI * (1 - t)), cy - r * Math.sin(Math.PI * (1 - t))];
    const [x0, y0] = p(a0), [x1, y1] = p(a1); return `<path d="M${x0},${y0} A${r},${r} 0 0 1 ${x1},${y1}" stroke="${col}" stroke-width="10" fill="none"/>`; };
  return `<svg width="124" height="72" viewBox="0 0 120 70">${seg(0, .25, "#ef4444")}${seg(.25, .45, "#f97316")}${seg(.45, .55, "#eab308")}${seg(.55, .75, "#84cc16")}${seg(.75, 1, "#22c55e")}
    <line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="4" fill="currentColor"/></svg>`;
}
function renderMood(m){
  const el = document.getElementById("mood");
  if (!m || !m.stimmung) { el.innerHTML = '<div class="k">Marktstimmung</div><div class="empty">Wird beim nächsten Lauf berechnet.</div>'; return; }
  const s = m.stimmung;
  const hist = [["Vortag", s.vortag], ["Vorwoche", s.woche], ["Vormonat", s.monat]].filter(x => x[1] != null)
    .map(([n, v]) => `${n} <b>${v}</b>`).join(", ");
  const chips = (s.teile_cnn || []).map(t => `<span class="fgc" style="background:${moodCol(t.wert)}" title="${t.name}: ${t.wert} (${t.label})">${t.name} ${t.wert}</span>`).join("");
  el.innerHTML = `<div class="k" title="${s.erklaerung}">Marktstimmung (Angst & Gier) ⓘ</div><div class="mood">${gauge(s.wert)}
    <div style="min-width:0"><div class="big" style="color:${moodCol(s.wert)}">${s.wert} · ${s.label}</div>
    <div class="exp">${hist}</div><div class="exp">${s.quelle || ""}</div></div></div>
    ${chips ? `<div class="fgchips">${chips}</div>` : `<div class="exp" style="margin-top:8px">${(s.teile || []).join(" · ")}</div>`}`;
}
function moodCol(v){ return v < 25 ? "#b91c1c" : v < 45 ? "#ea580c" : v <= 55 ? "#a16207" : v <= 75 ? "#4d7c0f" : "#15803d"; }
function renderTicker(m){
  if (!m || !m.indizes) return;
  const jetzt = i => (LIVE && LIVE.indizes || []).find(x => x.symbol === i.symbol) || i;
  document.getElementById("ticker").innerHTML = m.indizes.map(jetzt).map(i =>
    `<span class="tk"><b>${i.name}</b>${i.kurs.toLocaleString("de-DE", {maximumFractionDigits: i.kurs < 10 ? 4 : 0})} ${pctTxt(i.tag_pct)}</span>`).join("");
}

// ---------- Marktfilter ----------
const LAGE_COL = {gesund: "#16a34a", schwach: "#ea580c", abverkauf: "#dc2626"};
const LAGE_SATZ = {gesund: "gesund", schwach: "angeschlagen", abverkauf: "im Abverkauf"};
function renderFilter(mf){
  const el = document.getElementById("mf"), hl = document.getElementById("heroLage");
  if (!mf || !mf.nach_markt) {
    el.innerHTML = '<div class="empty">Wird beim nächsten Analyse-Lauf berechnet.</div>';
    hl.innerHTML = '<div class="k">Marktlage</div><div class="empty">Wird beim nächsten Lauf berechnet.</div>'; return;
  }
  const L = mf.lage, bef = mf.befund || {};
  const nPaus = DATA.filter(a => a.markt_filter && a.markt_filter.blockiert).length, nRed = DATA.filter(a => a.markt_filter && a.markt_filter.reduziert).length;
  const aktiv = Object.values(mf.aktiv || {}).some(Boolean);
  hl.innerHTML = L ? `<div class="k">Marktlage · S&P 500</div><div class="lage"><div class="big" style="color:${LAGE_COL[L.regime]}"><i style="background:${LAGE_COL[L.regime]}"></i>${L.label}</div></div>
    <div class="lagefacts">
      <div><b class="${L.spx_5t_pct >= 0 ? "pos" : "neg"}">${num1(L.spx_5t_pct)}</b><span>in 5 Tagen</span></div>
      <div><b class="${L.spx_vs_200_pct >= 0 ? "pos" : "neg"}">${num1(L.spx_vs_200_pct)}</b><span>ggü. 200-Tage-Linie</span></div>
      <div><b>${String(L.vix).replace(".", ",")}</b><span>VIX (${L.vix_vs_50_pct >= 0 ? "+" : ""}${L.vix_vs_50_pct} % ggü. Schnitt)</span></div>
    </div>
    <div class="exp" style="margin-top:8px">Marktfilter ${aktiv ? "aktiv" : "nur als Hinweis – laut Backtest kein Nachteil"}${nPaus ? ` · ${nPaus} Kaufsignale pausiert` : ""}${nRed ? ` · ${nRed} reduziert` : ""}</div>`
    : '<div class="k">Marktlage</div><div class="empty">Marktdaten fehlen</div>';
  const befTxt = k => ({nachteil: '<span class="chip r">Filter aktiv</span>', kein_nachteil: '<span class="chip g">kein Nachteil – nur Hinweis</span>',
    zu_wenig: '<span class="chip o">zu wenige Daten – nur Hinweis</span>'})[bef[k]] || "";
  const row = (name, x, col, extra) => { const q = x.quote_pct;
    return `<div class="mfrow"><span>${name}</span><span class="meter" style="margin:0"><i style="width:${q || 0}%;background:${col}"></i></span>
      <b>${q != null ? q + " %" : "–"}</b><span class="mute small">${x.n} Signale${x.rendite_schnitt_pct != null ? ", Ø " + (x.rendite_schnitt_pct >= 0 ? "+" : "") + String(x.rendite_schnitt_pct).replace(".", ",") + " %" : ""}</span>${extra || ""}</div>`; };
  const m = mf.nach_markt, r = mf.nach_rs;
  el.innerHTML = `<div class="mfgrid">
      <div><div class="k">Trefferquote der Kaufsignale je Marktlage</div>
        ${row("Gesund", m.gesund, LAGE_COL.gesund)}${row("Angeschlagen", m.schwach, LAGE_COL.schwach, befTxt("schwach"))}${row("Abverkauf", m.abverkauf, LAGE_COL.abverkauf, befTxt("abverkauf"))}</div>
      <div><div class="k">Aktie im Vergleich zu ihrem Index (20 Tage)</div>
        ${row("Mit dem Markt", r.markt, "#16a34a")}${row("Eigene Schwäche", r.eigen, "#dc2626", befTxt("eigen"))}</div>
    </div>
    <p class="mute small" style="margin:10px 0 0">Der Filter pausiert oder reduziert Kaufsignale nur, wenn eine Lage im Backtest mindestens ${mf.regeln.min_abstand_pp} Prozentpunkte schlechter abschneidet (ab ${mf.regeln.min_signale} Signalen). Er prüft sich jeden Abend neu.</p>`;
}

// ---------- Sektoren-Heatmap ----------
const SEC_SCALE = {tag: 2.5, woche: 5, monat: 10, ytd: 30};
function renderSectors(){
  const el = document.getElementById("heat"), xs = (MARKT && MARKT.sektoren) || [];
  if (!xs.length) { el.innerHTML = '<div class="empty" style="grid-column:1/-1">Sektordaten kommen mit dem nächsten Analyse-Lauf.</div>'; return; }
  const rows = xs.filter(s => s[secTab] != null).sort((a, b) => b[secTab] - a[secTab]);
  el.innerHTML = rows.map(s => {
    const v = s[secTab];
    return `<div class="hc" style="background:${heatCol(v, SEC_SCALE[secTab])}" title="${s.name} (${s.symbol}): Tag ${num1(s.tag || 0)} · Woche ${num1(s.woche || 0)} · Monat ${num1(s.monat || 0)} · seit 1.1. ${num1(s.ytd || 0)}">
      <div class="n">${s.name}</div><div class="p">${num1(v)}</div><span class="s">${s.symbol}</span></div>`; }).join("");
}

// ---------- Watchlist-Heatmap (Kacheln nach Branche) ----------
const HM_SCALE = {tag: 3, woche: 7, monat: 14, ytd: 40};
const escH = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const aufgabeVon = sym => (RAW.aufgaben || []).find(t => t.symbol === sym);
const KURZNAME = {"0939.HK": "CCB", "1288.HK": "Agri Bank", "1398.HK": "ICBC", "3988.HK": "BoC", "3328.HK": "BoCom", "3968.HK": "CMB", "0857.HK": "PetroCh.", "0941.HK": "Ch. Mobile", "1088.HK": "Shenhua",
  "2318.HK": "Ping An", "2628.HK": "China Life", "0883.HK": "CNOOC", "8306.T": "MUFG", "8316.T": "SMFG", "8058.T": "Mitsub.", "9983.T": "Uniqlo", "8035.T": "Tokyo El.", "000660.KS": "SK Hynix", "D05.SI": "DBS"};
function kachelText(a){ if (KURZNAME[a.symbol]) return KURZNAME[a.symbol]; // Zahlenkürzel (Asien) sagen niemandem etwas – dort den Namen nehmen
  const s = a.symbol.replace(/\.[A-Z]{1,3}$/, ""); return /^\d/.test(s) ? a.name.split(" ")[0] : s; }
function hexRgb(h){ h = h.trim().replace("#", ""); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); }
function hmFarbe(v, skala, f){
  if (v == null) return ["transparent", "var(--mute)"];
  const t = Math.min(1, Math.abs(v) / skala), m = .14 + t * .76, z = v >= 0 ? f.g : f.r;
  const c = f.p.map((p, i) => Math.round(p + (z[i] - p) * m));
  const L = c.map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }).reduce((s, x, i) => s + x * [.2126, .7152, .0722][i], 0);
  return [`rgb(${c})`, 1.05 / (L + .05) > (L + .05) / .0555 ? "#fff" : "#10141b"]; // jeweils besser lesbare Schrift
}
function squarify(items, x, y, w, h){
  const total = items.reduce((s, i) => s + i.wert, 0), aus = []; if (!total || w <= 0 || h <= 0) return aus;
  const k = w * h / total; let zeile = [];
  const sum = z => z.reduce((s, i) => s + i.wert * k, 0);
  const schlecht = (z, seite) => { const s = sum(z), fl = z.map(i => i.wert * k);
    return Math.max(seite * seite * Math.max(...fl) / (s * s), s * s / (seite * seite * Math.min(...fl))); };
  const legen = () => { const s = sum(zeile);
    if (w >= h) { const b = s / h; let yy = y; zeile.forEach(i => { const ih = i.wert * k / b; aus.push({...i, x, y: yy, w: b, h: ih}); yy += ih; }); x += b; w -= b; }
    else { const b = s / w; let xx = x; zeile.forEach(i => { const iw = i.wert * k / b; aus.push({...i, x: xx, y, w: iw, h: b}); xx += iw; }); y += b; h -= b; }
    zeile = []; };
  items.forEach(i => { const seite = Math.min(w, h);
    if (zeile.length && schlecht(zeile.concat(i), seite) > schlecht(zeile, seite)) legen();
    zeile.push(i); });
  if (zeile.length) legen();
  return aus;
}
function renderHeatmap(){
  const el = document.getElementById("hmMap"), W = el.clientWidth; if (!W || !DATA.length) return;
  const H = Math.round((W < 600 ? 860 : Math.max(440, Math.min(580, W * .42))) * Math.max(1, Math.sqrt(DATA.length / 139))), wert = a => a.live && secTab === "tag" ? a.live.t : a.live && secTab === "woche" ? a.live.w : a.perf ? a.perf[secTab] : null;
  el.style.height = H + "px";
  const cs = getComputedStyle(document.documentElement), f = {g: hexRgb(cs.getPropertyValue("--green")), r: hexRgb(cs.getPropertyValue("--red")), p: hexRgb(cs.getPropertyValue("--panel2"))};
  const gr = {}; DATA.forEach(a => { const s = (a.meta && a.meta.sektor) || "Sonstige"; (gr[s] = gr[s] || []).push(a); });
  Object.keys(gr).filter(n => n !== "Weitere" && gr[n].length < 3).forEach(n => { (gr.Weitere = gr.Weitere || []).push(...gr[n]); delete gr[n]; }); // Mini-Branchen zusammenfassen
  const sek = Object.entries(gr).map(([n, xs]) => ({n, xs, wert: xs.length})).sort((a, b) => b.wert - a.wert);
  el.innerHTML = squarify(sek, 0, 0, W, H).map(b => {
    const mit = b.xs.filter(a => wert(a) != null), o = mit.length ? mit.reduce((s, a) => s + wert(a), 0) / mit.length : null;
    const ts = [...b.xs].sort((u, v) => (wert(v) ?? -999) - (wert(u) ?? -999)).map(a => ({a, wert: 1}));
    return `<div class="hm-sek" style="left:${b.x}px;top:${b.y}px;width:${b.w}px" title="${escH(b.n)}: ${b.xs.length} Aktien, im Schnitt ${o == null ? "–" : num1(o)}"><span>${escH(b.n)}</span>${o != null && b.w > 130 ? `<b class="${o >= 0 ? "pos" : "neg"}">${num1(o)}</b>` : ""}</div>`
      + squarify(ts, b.x + 1, b.y + 20, b.w - 4, b.h - 24).map(t => { const a = t.a, v = wert(a), [bg, fg] = hmFarbe(v, HM_SCALE[secTab], f), auf = aufgabeVon(a.symbol);
        return `<button type="button" class="hm-t${t.w < 60 || W < 600 ? " klein" : ""}" data-sym="${escH(a.symbol)}" title="${escH(a.name)} · ${v == null ? "–" : num1(v)} · ${escH(a.status)}" aria-label="${escH(a.name)}, ${v == null ? "kein Wert" : num1(v)}"
          style="left:${t.x}px;top:${t.y}px;width:${Math.max(0, t.w - 2)}px;height:${Math.max(0, t.h - 2)}px;background:${bg};color:${fg}">${t.w > 26 && t.h > 18 ? `<b>${escH(kachelText(a))}</b>` : ""}${t.w > 42 && t.h > 34 && v != null ? `<span>${num1(v)}</span>` : ""}${auf ? `<i class="wdot ${auf.typ}"></i>` : ""}</button>`; }).join("");
  }).join("");
  el.querySelectorAll("[data-sym]").forEach(b => b.onclick = () => showDetail(b.dataset.sym));
  document.getElementById("hmMin").textContent = num1(-HM_SCALE[secTab]); document.getElementById("hmMax").textContent = num1(HM_SCALE[secTab]);
  document.getElementById("hmSub").textContent = `${DATA.filter(a => wert(a) > 0).length} von ${DATA.length} im Plus`;
}

// ---------- Wellen-Fokus: großer Chart zur Aufgabe des Tages ----------
// Zeigt bewusst Wochenchart, Zone und Stopp der langfristigen Zählung – darauf beruhen auch die Aufgaben.
let fokus = null;
function fokusListe(){
  const auf = RAW.aufgaben || [], syms = [...auf.filter(t => t.typ === "kauf"), ...auf.filter(t => t.typ !== "kauf")].map(t => t.symbol);
  EMPF.forEach(e => syms.push(typeof e === "string" ? e : e.symbol || (e.a && e.a.symbol)));
  [...DATA].sort((a, b) => b.score - a.score).slice(0, 7).forEach(a => syms.push(a.symbol));
  return [...new Set(syms)].map(s => DATA.find(a => a.symbol === s)).filter(Boolean).slice(0, Math.max(7, Math.min(12, auf.length)));
}
async function renderFokus(){
  const liste = fokusListe(), sec = document.getElementById("wfok"); sec.hidden = !liste.length; if (!liste.length) return;
  if (!liste.some(a => a.symbol === fokus)) fokus = liste[0].symbol;
  const a = liste.find(x => x.symbol === fokus), t = aufgabeVon(fokus), z = a.zone || {}, tag = a.perf && a.perf.tag;
  document.getElementById("wfChips").innerHTML = liste.map(x => { const y = aufgabeVon(x.symbol);
    return `<button type="button" aria-pressed="${x === a}" data-sym="${escH(x.symbol)}">${escH(x.name)}${y ? `<i class="wdot ${y.typ}"></i>` : ""}</button>`; }).join("");
  document.querySelectorAll("#wfChips button").forEach(b => b.onclick = () => { fokus = b.dataset.sym; renderFokus(); });
  document.getElementById("wfKicker").textContent = t ? "Heute zu tun" : `Hoher Score: ${a.score} von 100`;
  document.getElementById("wfName").textContent = a.name;
  const zi = a.ziele || {}, nr = [1, 2, 3].find(n => zi["t" + n] != null && zi["t" + n] > a.kurs);
  document.getElementById("wfInfo").innerHTML = `
    <div class="wf-kurs">${fmt(a.kurs, a.currency)} <span class="${tag >= 0 ? "pos" : "neg"}">${tag == null ? "" : num1(tag)}</span></div>${a.live ? `<div class="wf-live"><span class="live"><i></i>${liveZeit()}</span> ${fmt(a.live.k, a.currency)} ${pctTxt(a.live.t)}</div>` : ""}
    <div class="wf-stat">${t ? `<b class="${t.typ === "kauf" ? "pos" : "neg"}">${vText(t)}</b><br>` : ""}${escH(a.status)}</div>${zahlenHinweis(a, t && t.typ)}
    <dl class="wf-dl"><div><dt>Kaufzone</dt><dd>${fmt(z.unten)} – ${fmt(z.oben)}</dd></div><div><dt>Nachkauf</dt><dd>${fmt(z.nachkauf)}</dd></div>
      <div><dt>Stopp</dt><dd class="neg">${fmt(z.invalidierung)}</dd></div><div><dt>${nr ? "Ziel " + nr : "Ziele"}</dt><dd class="pos">${nr ? fmt(zi["t" + nr]) : "alle erreicht"}</dd></div></dl>
    <button type="button" class="btn">Details öffnen</button>`;
  document.querySelector("#wfInfo .btn").onclick = () => showDetail(a.symbol);
  const voll = await getFull(a); if (fokus !== a.symbol) return;
  zeichneFokus(voll, nr ? {nr, v: zi["t" + nr]} : null);
}
function zeichneFokus(a, ziel){
  const el = document.getElementById("wfChart"), alle = a.chart || [], lb = (a.welle && a.welle.labels) || [];
  if (alle.length < 5) { el.innerHTML = '<div class="empty">Für diese Aktie gibt es noch keinen Chart.</div>'; return; }
  let ab = lb.length ? alle.findIndex(c => c.time >= lb[0].date) : 0; if (ab < 0) ab = 0;
  ab = Math.max(0, Math.min(ab - Math.ceil((alle.length - ab) * .1), alle.length - 52));
  const k = alle.slice(ab), n = k.length - 1, z = a.zone || {}, W = Math.max(300, el.clientWidth), H = W < 600 ? 270 : 390, P = {l: 12, r: 82, t: 30, b: 42};
  const lab = lb.filter(l => l.date >= k[0].time).map(l => { let i = k.findIndex(c => c.time >= l.date); return {...l, i: i < 0 ? n : i}; });
  const letzt = a.kurs, w = k.map(c => c.close).concat(letzt, lab.map(l => l.price), [z.oben, z.unten, z.nachkauf, z.invalidierung].filter(v => v != null));
  let lo = Math.min(...w), hi = Math.max(...w); if (ziel && ziel.v < hi + (hi - lo) * .35) hi = Math.max(hi, ziel.v);
  const pad = (hi - lo) * .05; lo -= pad; hi += pad;
  const x = i => +(P.l + i / n * (W - P.l - P.r)).toFixed(1), y = v => +(P.t + (hi - v) / (hi - lo) * (H - P.t - P.b)).toFixed(1), re = W - P.r;
  const pfad = k.map((c, i) => `${i ? "L" : "M"}${x(i)},${y(i === n ? letzt : c.close)}`).join("");
  // Beschriftung rechts: Kurs hat Vorrang, die übrigen weichen aus
  const ach = [{v: letzt, c: "preis", t: fmt(letzt)}, {v: z.invalidierung, c: "stopp", t: "Stopp"}, {v: z.nachkauf, c: "nach", t: "Nachkauf"}, ziel && ziel.v <= hi && {v: ziel.v, c: "ziel", t: "Ziel " + ziel.nr}].filter(l => l && l.v != null);
  const belegt = []; ach.forEach(l => { let p = y(l.v) + 4, weg = 0; while (belegt.some(b => Math.abs(b - p) < 14) && weg < 12) { weg++; p = y(l.v) + 4 + (l.v <= letzt ? 1 : -1) * weg * 5; } belegt.push(p); l.p = p; });
  const wl = lab.length > 1 ? `<polyline class="wf-w" points="${lab.map(l => x(l.i) + "," + y(l.price)).join(" ")}"/>` + lab.map((l, j) => {
    const hoch = j ? l.price >= lab[j - 1].price : l.price > lab[1].price, rand = x(l.i) > re - 46, links = x(l.i) < 34;
    return `<circle class="wf-p" cx="${x(l.i)}" cy="${y(l.price)}" r="4.5"/><text class="wf-l" x="${x(l.i)}" y="${y(l.price) + (hoch ? -11 : 21)}" style="text-anchor:${rand ? "end" : links ? "start" : "middle"}">${escH(l.label)}</text>`; }).join("") : "";
  const ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Wochenchart ${escH(a.name)} mit Wellenzählung, Kaufzone und Stopp">
    <defs><linearGradient id="wfFl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#14b8a6" stop-opacity=".28"/><stop offset="1" stop-color="#14b8a6" stop-opacity="0"/></linearGradient>
      <linearGradient id="wfLn" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${re}" y2="0"><stop offset="0" stop-color="#14b8a6"/><stop offset=".65" stop-color="#3b82f6"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient>
      <filter id="wfGl" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
    ${z.oben != null && z.unten != null ? `<rect class="wf-z" x="${P.l}" width="${re - P.l}" y="${y(z.oben)}" height="${Math.max(2, y(z.unten) - y(z.oben))}"/><text class="wf-zt" x="${P.l + 8}" y="${y(z.oben) - 6}">Kaufzone</text>` : ""}
    ${(() => { const p = volAn ? volProfil(k, 40) : null; if (!p) return "";
      return `<g aria-hidden="true">${p.sum.map((s, i) => { const b = s / p.max * (re - P.l) * .18, yo = y(p.lo + (i + 1) * p.st); return b < .5 ? "" : `<rect class="wf-v${i === p.poc ? " poc" : i >= p.va[0] && i <= p.va[1] ? " va" : ""}" x="${(re - b).toFixed(1)}" width="${b.toFixed(1)}" y="${yo}" height="${Math.max(1, y(p.lo + i * p.st) - yo - 1).toFixed(1)}"/>`; }).join("")}</g>`; })()}
    ${ach.slice(1).map(l => `<line class="wf-h ${l.c}" x1="${P.l}" x2="${re}" y1="${y(l.v)}" y2="${y(l.v)}"/>`).join("")}
    <path d="${pfad}L${x(n)},${H - P.b}L${P.l},${H - P.b}Z" fill="url(#wfFl)"/>
    <path class="wf-k" d="${pfad}" stroke="url(#wfLn)" filter="url(#wfGl)" pathLength="1"${ruhig || zeichneFokus.zuletzt === a.symbol ? "" : ' data-neu=""'}/>
    ${wl}<circle class="wf-j" cx="${x(n)}" cy="${y(letzt)}" r="5.5"/>
    ${ach.map(l => `<text class="wf-a ${l.c}" x="${re + 9}" y="${l.p}">${l.t}</text>`).join("")}
    <text class="wf-a" x="${P.l}" y="${H - 7}">${dateDe(k[0].time)}</text><text class="wf-a" x="${re}" y="${H - 7}" style="text-anchor:end">${dateDe(a.stand)}</text></svg>`;
  zeichneFokus.zuletzt = a.symbol;
}
let fokusRz; addEventListener("resize", () => { clearTimeout(fokusRz); fokusRz = setTimeout(() => { renderHeatmap(); if (DATA.length) renderFokus(); }, 180); });

// ---------- Ausreißer heute ----------
function hinweis(a, tag){
  if (!a) return ["", ""];
  const k = kategorie(a), sc = a.check ? a.check.score : 50;
  const an = a.analysten && a.analysten.ampel === "gruen";
  if (a.markt_filter && a.markt_filter.blockiert) return ["o", "Marktfilter: erst Stabilisierung abwarten"];
  if (tag < 0) {
    if (a.status === "Abwärtstrend") return ["r", "Fallendes Messer – Abwärtstrend, nicht kaufen"];
    if (k === "kauf" || (an && sc >= 55)) return ["g", "Kaufpotenzial – Übertreibung, Teilkauf prüfen"];
    if (a.earnings_heute) return ["o", "Reaktion auf Quartalszahlen – erst Stabilisierung abwarten"];
    return ["o", "Abwarten – erst Boden abwarten, dann Zone prüfen"];
  }
  if (a.status === "Abwärtstrend") return ["o", "Gegenbewegung im Abwärtstrend – nicht hinterherlaufen"];
  if (["Impuls vollendet", "Ziel 1 erreicht", "Ziel 2 erreicht"].includes(a.status) || sc < 40) return ["o", "Gewinnmitnahme prüfen – Teil sichern"];
  return ["g", "Starker Ausbruch – halten, nicht hinterherkaufen"];
}
function renderOutliers(){
  const el = document.getElementById("outl");
  const bySym = s => DATA.find(a => a.symbol === s);
  let html = "";
  if (AUS.length) {
    html = AUS.slice().sort((a, b) => Math.abs(b.tag) - Math.abs(a.tag)).map(o => {
      const a = bySym(o.symbol), [c, txt] = hinweis(a, o.tag);
      return `<div class="ol" data-sym="${o.symbol}"><span class="big ${o.tag >= 0 ? "pos" : "neg"}">${o.tag >= 0 ? "🚀" : "📉"} ${num1(o.tag)}</span>
        <div><b>${o.name}</b> <span class="mute small">${o.symbol}</span></div>${a ? scoreBadge(a.check) : ""}
        <div class="hint">${txt ? `<span class="chip ${c}">${txt}</span>` : ""}</div></div>`; }).join("");
  } else {
    html = '<div class="empty" style="margin-bottom:8px">Heute keine Bewegung über ±10 %.</div>';
  }
  const mv = TOPMV.filter(t => !AUS.some(o => o.symbol === t.symbol));
  if (mv.length) {
    const mx = Math.max(...mv.map(t => Math.abs(t.tag)), 1);
    html += `<div class="grp">Größte Bewegungen heute</div>` + mv.map(t => {
      const w = Math.abs(t.tag) / mx * 50;
      return `<div class="mv" data-sym="${t.symbol}"><span><b>${t.name}</b></span>
        <span class="pr"><span class="axis" style="display:block"><i style="${t.tag >= 0 ? "left:50%" : `left:${50 - w}%`};width:${w}%;background:${heatCol(t.tag, 5)}"></i></span></span>
        <b class="${t.tag >= 0 ? "pos" : "neg"}" style="text-align:right">${num1(t.tag)}</b></div>`; }).join("");
  }
  el.innerHTML = html;
  el.querySelectorAll("[data-sym]").forEach(x => x.onclick = () => showDetail(x.dataset.sym));
}

// ---------- Termine ----------
function renderCal(){
  const items = [];
  if (calTab === "earn") {
    DATA.forEach(a => { const t = a.termine || {};
      if (t.earnings && t.earnings_in_tagen != null && t.earnings_in_tagen <= 60) items.push([t.earnings, `<span class="dot ${a.ampel}"></span> <b>${a.name}</b> <span class="mute small">${a.status}</span>`]); });
    document.getElementById("calInfo").textContent = "Quartalszahlen der Watchlist-Aktien in den nächsten 60 Tagen.";
  } else if (calTab === "div") {
    DATA.forEach(a => { const t = a.termine || {};
      if (t.ex_dividende && daysTo(t.ex_dividende) >= -1 && daysTo(t.ex_dividende) <= 90) items.push([t.ex_dividende, `<b>${a.name}</b> <span class="mute small">Ex-Dividende</span>`]);
      if (t.dividende_zahltag && daysTo(t.dividende_zahltag) >= -1 && daysTo(t.dividende_zahltag) <= 90) items.push([t.dividende_zahltag, `<b>${a.name}</b> <span class="mute small">Zahltag</span>`]); });
    document.getElementById("calInfo").textContent = "Dividendentermine der nächsten 90 Tage.";
  } else {
    MAKRO.forEach(t => { if (daysTo(t.datum) >= -1 && daysTo(t.datum) <= 220)
      items.push([t.datum, `<span class="flag" title="${LAND_NAME[landOf(t)]}">${FLAG[landOf(t)]}</span> <b>${t.titel}</b><span class="kat">${t.kategorie}</span>${t.info ? `<div class="mute small" style="margin-left:74px">${t.info}</div>` : ""}`]); });
    document.getElementById("calInfo").textContent = "Notenbanken, Konjunkturdaten, Politik und Börsentermine für USA, Deutschland, Eurozone und China (Quellen: Fed, EZB, BLS, BEA, Destatis, Eurostat, ifo, ZEW, NBS).";
  }
  items.sort((x, y) => x[0] < y[0] ? -1 : 1);
  document.getElementById("cal").innerHTML = items.length ? items.map(([d, html]) => {
    const n = daysTo(d);
    return `<li><span class="date">${dateWd(d)}</span> ${html}${n === 0 ? ' <span class="tag warn">heute</span>' : ""}</li>`; }).join("")
    : '<li class="mute">Keine Termine im Zeitraum.</li>';
}

// ---------- Tabellen-Helfer ----------
function anTxt(a){
  const x = a.analysten;
  if (!x || !x.rating) return '<span class="mute">–</span>';
  const pot = x.potenzial_pct != null ? ` ${pctTxt(x.potenzial_pct)}` : "";
  return `<span class="dot ${x.ampel || ""}"></span> ${x.rating}${pot}${x.anzahl ? ` <span class="mute">(${x.anzahl})</span>` : ""}`;
}
function qTxt(a){
  const b = a.backtest;
  if (!b || b.quote_pct == null) return '<span class="mute">–</span>';
  const c = b.quote_pct >= 60 ? "pos" : b.quote_pct < 45 ? "neg" : "";
  return `<span class="${c}">${b.quote_pct} %</span> <span class="mute">(${b.treffer}/${b.treffer + b.fehler})</span>`;
}
function wTxt(v){
  if (v == null) return '<span class="mute">–</span>';
  const w = Math.min(50, Math.abs(v) / 8 * 50);
  return `<span class="wbar"><b class="${v >= 0 ? "pos" : "neg"}">${num1(v)}</b><span class="tr"><i style="${v >= 0 ? "left:50%" : `left:${50 - w}%`};width:${w}%;background:${v >= 0 ? "var(--green)" : "var(--red)"}"></i></span></span>`;
}
function kategorie(a){
  const s = (a.signal || "").toLowerCase();
  if (a.status === "Abwärtstrend") return "rot";
  if (s.startsWith("teilverkauf")) return "verkauf";
  if (s.startsWith("teilkauf") || s.startsWith("letzter nachkauf") || s.startsWith("kleine position")) return "kauf";
  return "warten";
}

// ---------- Chance / Risiko ----------
// CRV = (Kursziel − Kurs) / (Kurs − Stopp). Stopp = Invalidierung der Elliott-Zählung, Ziel = nächstes Kursziel über dem Kurs.
function crvCalc(v, kurs){
  if (!v || !v.zone || !v.ziele) return null;
  const stop = v.zone.invalidierung;
  const ziel = [v.ziele.t1, v.ziele.t2, v.ziele.t3].find(z => z != null && z > kurs * 1.01);
  if (stop == null || stop >= kurs || ziel == null) return {ok: false, stop, ziel};
  const chance = (ziel / kurs - 1) * 100, risiko = (1 - stop / kurs) * 100;
  const crv = Math.round(chance / risiko * 10) / 10;
  return {ok: true, stop, ziel, chance, risiko, crv, noetig: 100 / (1 + chance / risiko)};
}
const crvCol = c => c >= 2 ? "#16a34a" : c >= 1 ? "#ca8a04" : "#dc2626";
const crvTxt = c => c.toFixed(1).replace(".", ",") + " : 1";
function crvBadge(a){
  const r = crvCalc(a, a.kurs);
  if (!r || !r.ok) return '<span class="mute" title="Kurs unter der Invalidierung bzw. kein Ziel über dem Kurs">–</span>';
  return `<span class="score" style="background:${crvCol(r.crv)};min-width:54px" title="Chance +${r.chance.toFixed(0)} % bis ${fmt(r.ziel)} · Risiko −${r.risiko.toFixed(0)} % bis ${fmt(r.stop)}">${crvTxt(r.crv)}</span>`;
}
function riskBox(a, v){
  const r = crvCalc(v, a.kurs), vol = a.parameter && a.parameter.vol_jahr_pct;
  const volKl = vol == null ? null : vol < 25 ? ["niedrig", "#16a34a"] : vol < 40 ? ["mittel", "#ca8a04"] : ["hoch", "#dc2626"];
  const volHtml = vol == null ? "" : `<div class="rk"><span>Schwankung (Volatilität p. a.)</span><b style="color:${volKl[1]}">${vol.toLocaleString("de-DE")} % · ${volKl[0]}</b></div>`;
  if (!r || !r.ok) return `<div class="mute">Kein sinnvolles Chance-Risiko-Verhältnis: ${r && r.stop != null && r.stop >= a.kurs ? "der Kurs liegt bereits unter der Invalidierung (Abwärtstrend) – kein Long-Einstieg." : "kein Kursziel über dem aktuellen Kurs."}</div>${volHtml}`;
  const tot = r.chance + r.risiko, q = a.backtest && a.backtest.quote_pct;
  return `<div class="crvhead"><span class="score" style="background:${crvCol(r.crv)};font-size:16px;height:30px;min-width:72px">${crvTxt(r.crv)}</span>
      <span class="small mute">${r.crv >= 2 ? "Gutes Verhältnis – die Chance ist mindestens doppelt so groß wie das Risiko." : r.crv >= 1 ? "Ausgeglichen – Chance und Risiko etwa gleich groß." : "Ungünstig – das Risiko ist größer als die Chance."}</span></div>
    <div class="crvbar"><i style="width:${r.risiko / tot * 100}%;background:#dc2626"></i><i style="width:${r.chance / tot * 100}%;background:#16a34a"></i></div>
    <div class="rk"><span>🔴 Risiko bis Stopp ${fmt(r.stop)}</span><b class="neg">−${r.risiko.toFixed(1).replace(".", ",")} %</b></div>
    <div class="rk"><span>🟢 Chance bis Ziel ${fmt(r.ziel)}</span><b class="pos">+${r.chance.toFixed(1).replace(".", ",")} %</b></div>
    <div class="rk"><span>Nötige Trefferquote</span><b>${Math.round(r.noetig)} %</b></div>
    ${a.ev != null && v === a ? `<div class="rk"><span title="p × CRV − (1 − p), p = geschätzte Trefferquote ${a.ev_p_pct} %">Erwartungswert pro Trade</span><b style="color:${evCol(a.ev)}">${evTxt(a.ev)}</b></div>` : ""}
    ${q != null ? `<div class="rk"><span>Trefferquote dieser Aktie (Backtest)</span><b style="color:${q >= r.noetig ? "#16a34a" : "#dc2626"}">${q} % ${q >= r.noetig ? "✓" : "✗"}</b></div>` : ""}
    ${volHtml}
    <div class="mute small" style="margin-top:6px">CRV = Chance ÷ Risiko. Stopp = Invalidierung der Wellenzählung, Ziel = nächstes Kursziel über dem Kurs.</div>`;
}

// ---------- Live-Kurse: stündlich tagsüber (kurse.json). Nur Anzeige – Aufgaben, Verlauf und Trefferquote bleiben beim Abendstand ----------
let LIVE = null;
async function liveLaden(){
  try { const r = await fetch("kurse.json?ts=" + Date.now(), {cache: "no-store"}); return r.ok ? await r.json() : null; } catch(e) { return null; }
}
const uhr = iso => new Date(iso).toLocaleTimeString("de-DE", {hour: "2-digit", minute: "2-digit"});
const liveZeit = () => LIVE ? (new Date(LIVE.erstellt).toDateString() === new Date().toDateString() ? "" : wdKurz(isoD(new Date(LIVE.erstellt))) + " ") + uhr(LIVE.erstellt) + " Uhr" : "";
const jetztKurs = a => a.live ? a.live.k : a.kurs, jetztTag = a => a.live ? a.live.t : a.perf && a.perf.tag, jetztWoche = a => a.live ? a.live.w : a.perf && a.perf.woche;
function liveSetzen(j){ // gilt nur, solange kein neuerer Abendlauf da ist
  LIVE = j && j.erstellt > RAW.erstellt ? j : null;
  DATA.forEach(a => { const l = LIVE && LIVE.kurse[a.symbol]; a.live = l && l.d > a.stand ? l : null; const w = jetztWoche(a); a.w1 = w != null ? w : -999; });
  AUS = LIVE ? LIVE.ausreisser : RAW.ausreisser || []; TOPMV = LIVE ? LIVE.top_bewegungen : RAW.top_bewegungen || [];
}
function liveStand(){
  const kursStand = Object.entries(DATA.reduce((m, a) => (m[a.stand] = (m[a.stand] || 0) + 1, m), {})).sort((x, y) => y[1] - x[1])[0], n = DATA.filter(a => a.live).length;
  document.getElementById("stand").innerHTML = "Analyse " + new Date(RAW.erstellt).toLocaleString("de-DE", {dateStyle: "medium", timeStyle: "short"})
    + (LIVE ? ` · <span class="live" title="${n} von ${DATA.length} Aktien haben heute schon gehandelt. Yahoo-Kurse können etwa 15 Minuten verzögert sein."><i></i>Kurse ${liveZeit()}</span>` : kursStand ? ` · Kurse vom ${dateDe(kursStand[0])}` : "");
}
// Welche Aufgabe es heute Abend gäbe, wenn die Kurse so blieben
function vorGruppe(){
  if (!LIVE || !Array.isArray(LIVE.vorlaeufig)) return "";
  const xs = [...LIVE.vorlaeufig, ...(LIVE.vorlaeufig_rs || []).map(t => ({...t, rs: true}))].map(t => ({t, a: DATA.find(x => x.symbol === t.symbol)})).filter(x => x.a);
  const kopf = `<div class="grp vorgrp">Vorläufig für heute Abend${xs.length ? ` · ${xs.length}` : ""}<span>Stand ${liveZeit()}</span></div>`;
  if (!xs.length) return kopf + '<p class="small mute rsleer">Bisher zeichnet sich keine neue Aufgabe ab.</p>';
  const text = (t, a) => !t.rs ? `Elliott: ${vText(t)}<br>Kurs jetzt ${fmt(t.kurs, a.currency)}${t.typ === "kauf" && t.stopp ? ` · Stopp ${fmt(t.stopp)}` : ""}`
    : t.typ === "kauf" ? `Rücksetzer: ${num1(t.woche_pct)} in einer Woche<br>Kurs jetzt ${fmt(t.kurs, a.currency)}` : `Rücksetzer: ${t.grund === "ziel" ? "Ziel von +50 % erreicht" : "12 Monate sind vorbei"} (${num1(t.pct)})<br>Kurs jetzt ${fmt(t.kurs, a.currency)}`;
  return kopf + '<p class="small mute rsleer">Noch keine Aufgabe: Es zählt erst der Schlusskurs am Abend.</p>' + xs.map(({t, a}) =>
    `<div class="task vor" data-sym="${a.symbol}"><span class="pill vor ${t.typ}">${t.blockiert ? "Pausiert" : t.typ === "kauf" ? "Kauf" : "Verkauf"}?</span><div><b>${escH(a.name)}</b> ${scoreBadge(a.check)}<br>
      <span class="small mute">${text(t, a)}</span>${zahlenHinweis(a, t.typ)}</div></div>`).join("");
}
function liveZeigen(){
  liveStand(); renderTicker(MARKT); renderTodo(STAND); renderOutliers(); renderHeatmap(); render();
}

// ---------- Laden ----------
async function load(){
  const [d, mk, lv, rh] = await Promise.all([
    fetch("data.json?ts=" + Date.now()).then(r => r.json()),
    fetch("makro.json?ts=" + Date.now()).then(r => r.ok ? r.json() : {termine: []}).catch(() => ({termine: []})), liveLaden(),
    fetch("rs_heute.json?ts=" + Date.now()).then(r => r.ok ? r.json() : null).catch(() => null)]);
  RSH = rh; RAW = d; MAKRO = mk.termine || []; MARKT = d.markt; AUS = d.ausreisser || []; TOPMV = d.top_bewegungen || [];
  DATA = d.aktien.map(a => ({...a, dist: pct(a.kurs, a.zone.oben),
    anScore: (a.analysten && a.analysten.score) || 9,
    quote: (a.backtest && a.backtest.quote_pct != null) ? a.backtest.quote_pct : -1,
    earn: (a.termine && a.termine.earnings) || "9999",
    earnings_heute: !!(a.termine && a.termine.earnings_in_tagen != null && a.termine.earnings_in_tagen <= 1),
    w1: a.perf && a.perf.woche != null ? a.perf.woche : -999,
    score: a.check ? a.check.score : -1,
    kstat: a.kurz ? AMPEL_ORDER[a.kurz.ampel] : 9,
    crv: (() => { const r = crvCalc(a, a.kurs); return r && r.ok ? r.crv : -1; })(),
    ev: a.ev != null ? a.ev : -99}));
  liveSetzen(lv);
  const fill = (id, key) => { const el = document.getElementById(id);
    [...new Set(DATA.map(a => a.meta && a.meta[key]).filter(Boolean))].sort().forEach(v => el.add(new Option(v, v))); };
  fill("fLand", "land"); fill("fSektor", "sektor");
  renderMood(MARKT); renderTicker(MARKT); renderSectors(); renderCal(); renderFilter(d.marktfilter);
  const kursStand0 = Object.entries(DATA.reduce((m, a) => (m[a.stand] = (m[a.stand] || 0) + 1, m), {})).sort((x, y) => y[1] - x[1])[0];
  STAND = kursStand0 ? kursStand0[0] : null;
  EMPF = empfehlungen();
  renderTodo(STAND); renderOutliers(); renderFokus(); renderHeatmap();
  renderMarkt(); renderNews(); renderChancen(); renderLive(); renderWoche();
  const tq = d.trefferquote || {};
  liveStand(); const kursStand = kursStand0;
  const cnt = k => DATA.filter(a => a.ampel === k).length, n = DATA.length || 1;
  const nL = new Set(DATA.map(a => a.meta && a.meta.land).filter(Boolean)).size;
  const parts = [["gruen", "Kaufen / Halten", "var(--green)"], ["orange", "Abwarten / Sichern", "var(--orange)"], ["rot", "Abwärtstrend", "var(--red)"]];
  document.getElementById("heroWl").innerHTML = `<div class="k">Watchlist · ${DATA.length} Aktien${nL ? ` aus ${nL} Ländern` : ""}</div>
    <div class="wlbar">${parts.map(([k, , c]) => `<i style="width:${cnt(k) / n * 100}%;background:${c}" title="${cnt(k)}"></i>`).join("")}</div>
    <div class="wllegend">${parts.map(([k, l]) => `<span><span class="dot ${k}"></span><b>${cnt(k)}</b> ${l}</span>`).join("")}</div>
    <div class="wlstats">
      <div title="Zonen-Kaufsignale im Backtest über alle Aktien"><b>${tq.quote_pct != null ? tq.quote_pct + " %" : "–"}</b><span>Trefferquote Kauf${tq.treffer != null ? ` (${tq.treffer}/${tq.treffer + tq.fehler})` : ""}</span></div>
      <div title="„Impuls vollendet“ im Backtest"><b>${tq.verkauf && tq.verkauf.quote_pct != null ? tq.verkauf.quote_pct + " %" : "–"}</b><span>Trefferquote Verkauf</span></div>
    </div>`;
  // Kopfzeile des Abendbriefings
  const tage = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
  if (kursStand) { const dt = new Date(kursStand[0]);
    document.getElementById("heroDate").textContent = `${tage[dt.getDay()]}, ${dt.getDate()}. ${dt.toLocaleString("de-DE", {month: "long"})}`; }
  const auf = aufgaben(), nk = auf.filter(a => aktionVon(a)[0] === "kauf" && !(a.markt_filter && a.markt_filter.blockiert)).length + rsMit("kauf").length,
    nv = auf.filter(a => aktionVon(a)[0] === "verkauf").length + rsMit("verkauf").length, L = d.marktfilter && d.marktfilter.lage, S = MARKT && MARKT.stimmung;
  const satz = [];
  if (L) satz.push(`Der Markt ist <b>${LAGE_SATZ[L.regime]}</b>`);
  if (S) satz.push(`${L ? "die" : "Die"} Stimmung steht bei <b>${S.wert} (${S.label})</b>`);
  document.getElementById("heroSum").innerHTML = (satz.length ? satz.join(", ") + ". " : "")
    + (EMPF.length ? `Empfohlen für heute Abend: <b>${EMPF.map(a => a.name).join(", ")}</b>. ` : "")
    + (nk || nv ? `Heute gibt es <b>${nk} ${nk === 1 ? "neues Kaufsignal" : "neue Kaufsignale"}</b> und <b>${nv} ${nv === 1 ? "Verkaufssignal" : "Verkaufssignale"}</b>.` : "Heute gibt es keine neuen Signale – bestehende Positionen halten.");
  render();
}

function render(){
  const q = document.getElementById("q").value.toLowerCase();
  const fl = document.getElementById("fLand").value, fs = document.getElementById("fSektor").value;
  let rows = DATA.filter(a => (filter === "alle" || kategorie(a) === filter) && (a.name + a.symbol).toLowerCase().includes(q)
    && (!fl || (a.meta && a.meta.land === fl)) && (!fs || (a.meta && a.meta.sektor === fs)));
  rows.sort((a, b) => {
    let x = a[sortKey], y = b[sortKey];
    if (sortKey === "ampel") { x = AMPEL_ORDER[x]; y = AMPEL_ORDER[y]; if (x === y) { x = -a.score; y = -b.score; } }
    return (x > y ? 1 : x < y ? -1 : 0) * sortDir;
  });
  document.getElementById("cnt").textContent = `${rows.length} von ${DATA.length}`;
  document.getElementById("tb").innerHTML = rows.map(a => `
    <tr class="row" data-sym="${a.symbol}">
      <td><span class="dot ${a.ampel}"></span></td>
      <td><span class="nm">${a.name}</span> <span class="mute small">${a.symbol}</span>${isEmpf(a) ? " " + empfTag : ""}${a.meta ? `<div class="sub">${[a.meta.land, a.meta.sektor].filter(Boolean).join(", ")}</div>` : ""}</td>
      <td class="num">${fmt(jetztKurs(a), a.currency)}</td>
      <td class="num">${wTxt(jetztWoche(a))}</td>
      <td class="num">${scoreBadge(a.check)}</td>
      <td class="num hide-m">${crvBadge(a)}</td>
      <td class="num hide-m">${evBadge(a)}</td>
      <td title="${a.signal.replace(/"/g, "'")}">${a.status}${a.markt_filter && (a.markt_filter.blockiert || a.markt_filter.reduziert) ? ' <span class="tag warn">Filter</span>' : ""}${(Array.isArray(RAW.aufgaben) ? RAW.aufgaben.some(t => t.symbol === a.symbol) || [...((RSH && RSH.kauf) || []), ...((RSH && RSH.verkauf) || [])].some(t => t.symbol === a.symbol) : a.status_vorher && a.status_vorher !== a.status) ? '<span class="tag new" title="Heute steht für diese Aktie eine Aufgabe an">neu</span>' : ""}</td>
      <td class="hide-m">${a.kurz ? `<span class="kz"><span class="dot ${a.kurz.ampel}"></span>${a.kurz.status}</span>` : '<span class="mute">–</span>'}</td>
      <td class="sig hide-l hide-m">${a.signal}${a.markt_filter && (a.markt_filter.blockiert || a.markt_filter.reduziert) ? ' <span class="tag warn" title="' + a.markt_filter.hinweise.join(" · ") + '">Marktfilter</span>' : ""}</td>
      <td class="hide-m">${anTxt(a)}</td>
      <td class="num hide-l hide-m">${qTxt(a)}</td>
      <td class="hide-m">${a.termine && a.termine.earnings ? dateDe(a.termine.earnings) + earnWarn(a) : '<span class="mute">–</span>'}</td>
    </tr>`).join("");
  document.querySelectorAll("tr.row").forEach(tr => tr.onclick = () => showDetail(tr.dataset.sym));
}

// ---------- Detail-Boxen ----------
function ringSvg(score){
  const r = 34, c = 2 * Math.PI * r, col = scoreCol(score);
  return `<svg width="88" height="88" viewBox="0 0 88 88"><circle cx="44" cy="44" r="${r}" stroke="var(--panel2)" stroke-width="9" fill="none"/>
    <circle cx="44" cy="44" r="${r}" stroke="${col}" stroke-width="9" fill="none" stroke-linecap="round" stroke-dasharray="${c * score / 100} ${c}" transform="rotate(-90 44 44)"/>
    <text x="44" y="50" text-anchor="middle" font-size="22" font-weight="800" fill="currentColor">${score}</text></svg>`;
}
function checkBox(a){
  const c = a.check; if (!c) return '<span class="mute">Wird beim nächsten Lauf berechnet.</span>';
  const parts = Object.entries(c.teile).map(([n, t]) => { const f = t.max ? t.punkte / t.max : 0;
    return `<div class="part"><span>${n}</span><span class="bar"><i style="width:${f * 100}%;background:${scoreCol(f * 100)}"></i></span><b style="text-align:right">${t.punkte}/${t.max}</b></div>`; }).join("");
  return `<div class="ring">${ringSvg(c.score)}<div><div class="lbl" style="color:${scoreCol(c.score)}">${c.label}</div>
      <div class="mute small">von 100 Punkten · Elliott, Analysten, Trend, Trefferquote & Quartale</div></div></div>
    <div class="parts">${parts}</div>
    <div class="pc"><div><b class="pos">Dafür</b><ul class="pro">${c.pro.map(x => `<li>${x}</li>`).join("") || '<li class="mute">–</li>'}</ul></div>
      <div><b class="neg">Dagegen</b><ul class="con">${c.contra.map(x => `<li>${x}</li>`).join("") || '<li class="mute">–</li>'}</ul></div></div>`;
}
function perfBox(a){
  const p = a.perf; if (!p) return '<span class="mute">Wird beim nächsten Lauf berechnet.</span>';
  const rows = [["Tag", p.tag, 3], ["Woche", p.woche, 8], ["Monat", p.monat, 15], ["Seit 1.1.", p.ytd, 40], ["1 Jahr", p.jahr, 50]];
  return `<div class="perf">${rows.map(([n, v, sc]) => { if (v == null) return "";
    const w = Math.min(50, Math.abs(v) / sc * 50);
    return `<div class="pr"><span>${n}</span><span class="axis"><i style="${v >= 0 ? "left:50%" : `left:${50 - w}%`};width:${Math.max(w, .8)}%;background:${heatCol(v, sc)}"></i></span><b class="${v >= 0 ? "pos" : "neg"}">${num1(v)}</b></div>`; }).join("")}</div>`;
}
function quartBox(a){
  const q = a.quartale || [];
  if (!q.length) return '<span class="mute">Keine Quartalsdaten verfügbar.</span>';
  const beats = q.filter(x => x.beat).length, bew = q.filter(x => x.beat != null).length;
  return `<div class="qs">${q.map(x => `<div class="q" style="background:${x.beat == null ? "#64748b" : x.beat ? "#15803d" : "#b91c1c"}">
      <div class="t">${dateDe(x.datum)}</div><div class="b">${x.beat == null ? "–" : x.beat ? "✓ Beat" : "✗ Miss"}</div>
      <div class="e">${x.ueberraschung_pct != null ? num1(x.ueberraschung_pct) : ""}</div>
      <div class="e">EPS ${fmt(x.ist)} / ${fmt(x.erwartet)}</div></div>`).join("")}</div>
    <div class="mute small" style="margin-top:6px">${beats} von ${bew} Quartalen über den Erwartungen (Gewinn je Aktie, Ist / erwartet).</div>`;
}
function anBox(a){
  const x = a.analysten, c = a.currency;
  if (!x) return '<span class="mute">Keine Analystendaten verfügbar.</span>';
  const v = x.verteilung;
  let st = "";
  if (v) {
    const parts = [["Strong Buy", v.strongBuy, "#15803d"], ["Buy", v.buy, "#4ade80"], ["Hold", v.hold, "#eab308"], ["Sell", v.sell, "#f87171"], ["Strong Sell", v.strongSell, "#b91c1c"]];
    const tot = parts.reduce((s, p) => s + (p[1] || 0), 0) || 1;
    st = `<div class="stack">${parts.map(p => p[1] ? `<i style="width:${p[1] / tot * 100}%;background:${p[2]}" title="${p[0]}: ${p[1]}"></i>` : "").join("")}</div>
      <div class="slg">${parts.map(p => `<span style="--c:${p[2]}">${p[0]} ${p[1] || 0}</span>`).join("")}</div>`;
  }
  let zb = "";
  if (x.ziel_mittel && a.kurs) {
    const lo = Math.min(x.ziel_tief || x.ziel_mittel, a.kurs) * .95, hi = Math.max(x.ziel_hoch || x.ziel_mittel, a.kurs) * 1.05;
    const pos = v => ((v - lo) / (hi - lo) * 100).toFixed(1);
    zb = `<div style="position:relative;height:26px;margin:14px 0 4px">
      <div style="position:absolute;top:11px;left:0;right:0;height:4px;border-radius:3px;background:var(--panel2)"></div>
      ${x.ziel_tief && x.ziel_hoch ? `<div style="position:absolute;top:11px;left:${pos(x.ziel_tief)}%;width:${pos(x.ziel_hoch) - pos(x.ziel_tief)}%;height:4px;background:color-mix(in srgb,var(--accent) 45%,transparent)"></div>` : ""}
      <div title="Kurs" style="position:absolute;top:4px;left:calc(${pos(a.kurs)}% - 2px);width:4px;height:18px;border-radius:2px;background:var(--txt)"></div>
      <div title="Ø-Kursziel" style="position:absolute;top:6px;left:calc(${pos(x.ziel_mittel)}% - 7px);width:14px;height:14px;border-radius:50%;background:var(--accent)"></div></div>
      <div class="mute small">▮ Kurs ${fmt(a.kurs)} · ● Ø-Ziel ${fmt(x.ziel_mittel, c)}${x.ziel_tief ? ` · Spanne ${fmt(x.ziel_tief)}–${fmt(x.ziel_hoch)}` : ""}</div>`;
  }
  return `<b><span class="dot ${x.ampel || ""}"></span> ${x.rating || "–"}</b>${x.anzahl ? ` <span class="mute">· ${x.anzahl} Analysten</span>` : ""}
    ${x.potenzial_pct != null ? ` · Potenzial ${pctTxt(x.potenzial_pct)}` : ""}${st}${zb}`;
}
function btBox(a){
  const b = a.backtest;
  if (!b) return '<span class="mute">Keine Daten.</span>';
  const meter = (t, f, lbl) => { const n = t + f; if (!n) return `<div class="small mute">${lbl}: noch keine abgeschlossenen Signale</div>`;
    const q = Math.round(t / n * 100);
    return `<div class="small"><b>${lbl}: ${q} %</b> <span class="mute">(${t} Treffer, ${f} Fehler)</span></div><div class="meter"><i style="width:${q}%;background:${scoreCol(q)}"></i></div>`; };
  const v = b.verkauf || {treffer: 0, fehler: 0};
  const icon = {treffer: "🟢", fehler: "🔴", offen: "⚪"};
  const rows = (b.signale || []).slice().reverse().slice(0, 8).map(s =>
    `<tr><td>${icon[s.ergebnis]} ${dateDe(s.datum)}</td><td class="num">${fmt(s.einstieg)}</td><td class="num">${fmt(s.ziel)}</td><td class="num">${s.ergebnis === "offen" ? "offen" : pctTxt(s.rendite_pct)}</td></tr>`).join("");
  return meter(b.treffer, b.fehler, "Kaufsignale") + meter(v.treffer || 0, v.fehler || 0, "Verkaufssignale")
    + (rows ? `<table class="plan" style="width:100%;margin-top:6px"><tr class="mute"><td>Kaufsignal</td><td class="num">Einstieg</td><td class="num">Ziel</td><td class="num">Ergebnis</td></tr>${rows}</table>` : "")
    + `<div class="mute small" style="margin-top:4px">Kauf-Treffer = halber Weg zum alten Hoch vor Invalidierung. Verkauf-Treffer = nach „Impuls vollendet“ erst −10 % statt +10 %.</div>`;
}
function scBox(v){
  const s = v.szenarien; if (!s) return '<span class="mute">–</span>';
  const pr = x => x.prob_pct != null ? x.prob_pct : null;
  const ph = pr(s.haupt);
  const bar = ph != null ? `<div class="stack" style="height:10px"><i style="width:${ph}%;background:#22c55e"></i><i style="width:${100 - ph}%;background:#f97316"></i></div>` : "";
  return `${bar}<div class="scen"><i style="border-color:#22c55e"></i><div><b>Haupt:</b> ${s.haupt.name}${ph != null ? ` <b>${ph} %</b>` : ""}<br><span class="mute">${s.haupt.text}</span></div></div>
    <div class="scen"><i style="border-color:#f97316"></i><div><b>Alternative:</b> ${s.alternative.name}${pr(s.alternative) != null ? ` <b>${pr(s.alternative)} %</b>` : ""}<br><span class="mute">${s.alternative.text}</span></div></div>
    <div class="mute small">Wahrscheinlichkeit ${s.basis === "Backtest" ? "aus dem Backtest abgeleitet" : "geschätzt (keine Backtest-Basis)"}. Pfade sind schematisch.</div>`;
}
function newsBox(a){
  const n = a.news || []; if (!n.length) return '<span class="mute">Keine aktuellen News.</span>';
  return `<ul class="news" style="padding-left:16px;margin:0">${n.map(x => `<li><a href="${x.url}" target="_blank" rel="noopener">${x.titel}</a><br><span class="mute small">${[x.quelle, x.datum ? dateDe(x.datum) : ""].filter(Boolean).join(" · ")}</span></li>`).join("")}</ul>`;
}
function termBox(a){
  const t = a.termine || {}; const r = [];
  if (t.earnings) r.push(`Quartalszahlen: <b>${dateDe(t.earnings)}</b> <span class="mute">(in ${t.earnings_in_tagen} Tagen)</span>`);
  if (t.ex_dividende) r.push(`Ex-Dividende: ${dateDe(t.ex_dividende)}`);
  if (t.dividende_zahltag) r.push(`Dividenden-Zahltag: ${dateDe(t.dividende_zahltag)}`);
  return r.length ? r.join("<br>") : '<span class="mute">Keine anstehenden Termine bekannt.</span>';
}

// ---------- Detail (Overlay) ----------
function closeDetail(){ openSym = null; document.getElementById("ov").style.display = "none"; document.body.style.overflow = ""; if (chart) { chart.remove(); chart = null; } }
async function getFull(a){
  if (DETAIL[a.symbol]) return DETAIL[a.symbol];
  if (a.datei) {
    try { const r = await fetch("aktien/" + a.datei + "?ts=" + Date.now()); if (r.ok) { DETAIL[a.symbol] = {...a, ...(await r.json())}; return DETAIL[a.symbol]; } } catch(e) {}
  }
  return a;
}
async function showDetail(sym, h){
  const a0 = DATA.find(x => x.symbol === sym); if (!a0) return;
  openSym = sym; horizon = h || "lang";
  const ov = document.getElementById("ov"), el = document.getElementById("detail");
  if (chart) { chart.remove(); chart = null; }
  if (!DETAIL[sym]) { el.innerHTML = `<h2>${a0.name}</h2><div class="mute">lädt …</div>`; ov.style.display = "block"; document.body.style.overflow = "hidden"; }
  const a = await getFull(a0);
  if (openSym !== sym) return;
  const hasKurz = !!(a.kurz && a.kurz.chart);
  if (!hasKurz) horizon = "lang";
  const v = horizon === "kurz" ? a.kurz : a, c = a.currency, k = a.kurs;
  const planRow = (label, val, color) => val == null ? "" :
    `<tr><td><span class="dot" style="background:${color}"></span> ${label}</td><td class="num">${fmt(val, c)}</td><td class="num">${pctTxt(pct(val, k))}</td></tr>`;
  const tab = (h, lbl, x) => `<button data-h="${h}" class="${horizon === h ? "on" : ""}" ${x ? "" : "disabled"}>${lbl}${x ? ` <span class="dot ${x.ampel}"></span> ${x.status}` : ""}</button>`;
  const w = v.welle || {};
  const mf = a.markt_filter || {}, crv = crvCalc(v, k);
  el.innerHTML = `
    <button class="btn" id="closeBtn" type="button">✕ Schließen</button>
    <div class="dtop">
      <div><h2><span class="dot ${a.ampel}" style="width:12px;height:12px"></span>${a.name}<span class="sym">${a.symbol}</span></h2>
        <div class="dprice"><b>${fmt(jetztKurs(a), c)}</b>${jetztTag(a) != null ? pctTxt(jetztTag(a)) + " heute" : ""} <span class="mute">· ${a.live ? `Kurs ${liveZeit()} · Analyse vom ${dateDe(a.stand)} mit ${fmt(a.kurs)}` : `Stand ${dateDe(a.stand)}`}${a.meta ? " · " + [a.meta.land, a.meta.sektor].filter(Boolean).join(", ") : ""}</span></div></div>
    </div>
    <div class="dtools">
      <div class="htabs" role="tablist">${tab("lang", "Langfristig", a)}${tab("kurz", "Kurzfristig", hasKurz ? a.kurz : null)}</div>
      ${a.check ? `<span class="kbadge">Entscheidungscheck ${a.check.label} ${scoreBadge(a.check)}</span>` : ""}
      ${crv && crv.ok ? `<span class="kbadge">Chance/Risiko <span class="score" style="background:${crvCol(crv.crv)}">${crvTxt(crv.crv)}</span></span>` : ""}
      ${isEmpf(a0) ? empfTag : ""}${mf.blockiert || mf.reduziert ? '<span class="tag warn">Marktfilter</span>' : ""}${earnWarn(a)}
    </div>
    <div class="dmain">
      <div class="chartbox"><div class="volzeile small"><button type="button" id="volBtn" aria-pressed="${volAn}" title="Unten: Volumen je Kerze. Rechts: wie viel bei welchem Kurs gehandelt wurde" hidden>Volumen</button><span id="volInfo" class="mute"></span></div><div id="chart"></div>
        <div class="legend">
          <span><i style="background:#a855f7"></i>Elliott-Wellen</span>
          <span><i style="background:var(--zone)"></i>Einstiegszone</span>
          <span><i style="background:#93c5fd"></i>Nachkauf 61,8 %</span>
          <span><i style="background:var(--red)"></i>Invalidierung</span>
          <span><i style="background:var(--green)"></i>Ziele</span>
          ${v.welle && v.welle.alternative ? `<span><i style="height:0;border-top:3px dotted #ec4899"></i>Alternative Zählung <b>${v.welle.alternative.gewicht_pct} %</b></span>` : ""}
          ${v.szenarien ? `<span><i style="height:0;border-top:3px dashed #22c55e"></i>Hauptszenario ${v.szenarien.haupt.prob_pct != null ? "<b>" + v.szenarien.haupt.prob_pct + " %</b>" : ""}</span><span><i style="height:0;border-top:3px dashed #f97316"></i>Alternative ${v.szenarien.alternative.prob_pct != null ? "<b>" + v.szenarien.alternative.prob_pct + " %</b>" : ""}</span>` : ""}
          ${volAn && v.chart && v.chart.some(k => k.v) ? `<span title="Zählt immer die gerade sichtbaren Kerzen. Kräftig: Bereich mit 70 % des Volumens"><i style="background:linear-gradient(90deg,var(--green) 55%,var(--red) 55%)"></i>Volumen je Kurs (rechts)</span><span><i style="height:0;border-top:3px dotted var(--orange)"></i>Meistgehandelter Kurs</span>` : ""}
          <span>${horizon === "kurz" ? "Tageskerzen, Wellen über Wochen bis Monate" : "Wochenkerzen, Wellen über Monate bis Jahre"}</span>
        </div></div>
      <div class="dright">
        <div class="box sigcard" style="--c:var(--${v.ampel === "gruen" ? "green" : v.ampel === "rot" ? "red" : "orange"})"><h3>Signal ${horizon === "kurz" ? "kurzfristig" : "langfristig"}</h3>
          <div class="sigbig"><span class="dot ${v.ampel}"></span>${v.status}</div><div class="sigtxt">${v.signal}</div>
          ${horizon === "lang" && mf.hinweise && mf.hinweise.length ? `<div class="mfbox">${mf.hinweise.map(h => `<div>🧭 ${h}</div>`).join("")}${mf.signal_original ? `<div class="mute small">Ohne Marktfilter: ${mf.signal_original}</div>` : ""}</div>` : ""}
          ${hasKurz ? `<div class="mute small" style="margin-top:10px">${horizon === "kurz" ? `Langfristig: <span class="dot ${a.ampel}"></span> ${a.status}` : `Kurzfristig: <span class="dot ${a.kurz.ampel}"></span> ${a.kurz.status}`}</div>` : ""}</div>
        <div class="box"><h3>Chance & Risiko</h3>${riskBox(a, v)}</div>
      </div>
    </div>
    <div class="drow3">
      <div class="box"><h3>Szenarien</h3>${scBox(v)}</div>
      <div class="box"><h3>Handlungsplan</h3>
        <table class="plan">
          ${v.plan ? planRow("Teilkauf 1 (38,2 %)", v.plan.teilkauf_1, "#3b82f6") + planRow("Teilkauf 2 (50 %)", v.plan.teilkauf_2, "#3b82f6")
            + planRow("Teilkauf 3 (61,8 %)", v.plan.teilkauf_3, "#93c5fd") + planRow("Invalidierung (78,6 %)", v.plan.invalidierung, "#ef4444")
            + planRow("Teilverkauf 1 (altes Hoch)", v.plan.teilverkauf_1, "#22c55e") + planRow("Teilverkauf 2 (127,2 %)", v.plan.teilverkauf_2, "#22c55e")
            + planRow("Teilverkauf 3 (161,8 %)", v.plan.teilverkauf_3, "#22c55e") : ""}
        </table></div>
      <div class="box"><h3>Wellenstruktur</h3>
        ${w.start ? `<div class="facts">
          <div><b>${fmt(w.start.price)}</b><span>Start ${dateDe(w.start.date)}</span></div>
          <div><b>${fmt(w.hoch.price)}</b><span>Hoch ${dateDe(w.hoch.date)}</span></div>
          <div><b>${(w.retracement_aktuell_pct || 0).toLocaleString("de-DE")} %</b><span>Korrektur aktuell</span></div>
          <div><b>${(w.retracement_max_pct || 0).toLocaleString("de-DE")} %</b><span>Korrektur maximal</span></div>
          <div><b>${w.zaehlung_qualitaet ? w.zaehlung_qualitaet + " / 100" : "–"}</b><span>Zählqualität</span></div>
          ${w.alternative ? `<div style="grid-column:1/-1"><b style="color:#ec4899">${100 - w.alternative.gewicht_pct} % / ${w.alternative.gewicht_pct} %</b><span>Hauptzählung / alternative Zählung (Qualität ${w.alternative.qualitaet} / 100, rosa gepunktet im Chart)</span></div>` : ""}
          <div><b>${a.trend_tageschart || "–"}</b><span>Trend Tageschart</span></div>
          <div><b>${fmt(a.sma50)}</b><span>50-Tage-Linie</span></div>
          <div><b>${fmt(a.sma200)}</b><span>200-Tage-Linie</span></div>
        </div>` : '<span class="mute">Keine Wellendaten.</span>'}</div>
    </div>
    <div class="dmason">
      <div class="box"><h3>Entscheidungscheck</h3>${checkBox(a)}</div>
      <div class="box"><h3>Über Nacht</h3>${nachtBox(a)}</div>
      <div class="box"><h3>Saisonalität</h3>${saisonBox(a)}</div>
      <div class="box"><h3>Performance</h3>${perfBox(a)}</div>
      <div class="box"><h3>Letzte 4 Quartale</h3>${quartBox(a)}</div>
      <div class="box"><h3>Analysten</h3>${anBox(a)}</div>
      <div class="box"><h3>Trefferquote dieser Aktie</h3>${btBox(a)}</div>
      <div class="box"><h3>Termine</h3>${termBox(a)}</div>
      <div class="box"><h3>News</h3>${newsBox(a)}</div>
    </div>`;
  ov.style.display = "block"; document.body.style.overflow = "hidden";
  document.getElementById("closeBtn").onclick = closeDetail;
  el.querySelectorAll("[data-h]").forEach(b => b.onclick = () => { if (!b.disabled) showDetail(sym, b.dataset.h); });
  document.getElementById("volBtn").onclick = () => { volAn = !volAn; try { localStorage.setItem("mc_vol", volAn ? "1" : "0"); } catch(e) {} renderFokus(); showDetail(sym, horizon); };
  if (v.chart && v.chart.length) drawChart(v, horizon, c); else document.getElementById("chart").innerHTML = '<div class="empty">Chartdaten kommen mit dem nächsten Lauf.</div>';
}

// ---------- Volumen: Balken je Kerze (unten) und Volumenprofil je Kursniveau (rechts) ----------
let volAn = true; try { volAn = localStorage.getItem("mc_vol") !== "0"; } catch(e) {}
const volTxt = n => n >= 1e9 ? (n / 1e9).toLocaleString("de-DE", {maximumFractionDigits: 1}) + " Mrd." : n >= 1e6 ? (n / 1e6).toLocaleString("de-DE", {maximumFractionDigits: 1}) + " Mio." : n >= 1e3 ? Math.round(n / 1e3) + " Tsd." : String(Math.round(n));
// Verteilt das Volumen jeder Kerze gleichmäßig auf ihre Spanne Tief–Hoch. poc = Kursniveau mit dem meisten Volumen,
// va = engster Bereich um den poc mit 70 % des Volumens.
function volProfil(kerzen, zeilen){
  const ks = kerzen.filter(c => c.v > 0); if (ks.length < 5) return null;
  const lo = Math.min(...ks.map(c => c.low)), hi = Math.max(...ks.map(c => c.high)), st = (hi - lo) / zeilen; if (!(st > 0)) return null;
  const auf = new Array(zeilen).fill(0), ab = new Array(zeilen).fill(0); let ges = 0;
  ks.forEach(c => { const z = c.close >= c.open ? auf : ab, sp = c.high - c.low; ges += c.v;
    const i0 = Math.min(zeilen - 1, Math.floor((c.low - lo) / st)), i1 = Math.min(zeilen - 1, Math.floor((c.high - lo) / st));
    if (i0 === i1 || sp <= 0) { z[i0] += c.v; return; }
    for (let i = i0; i <= i1; i++) z[i] += c.v * Math.max(0, Math.min(c.high, lo + (i + 1) * st) - Math.max(c.low, lo + i * st)) / sp; });
  const sum = auf.map((x, i) => x + ab[i]), max = Math.max(...sum), poc = sum.indexOf(max);
  let a = poc, b = poc, s = max;
  while (s < ges * .7 && (a > 0 || b < zeilen - 1)) { const u = a > 0 ? sum[a - 1] : -1, o = b < zeilen - 1 ? sum[b + 1] : -1; if (o >= u) s += sum[++b]; else s += sum[--a]; }
  return {lo, hi, st, auf, ab, sum, max, ges, poc, va: [a, b], pocKurs: lo + (poc + .5) * st};
}
class VolumenProfil { // Zeichenschicht für den Chart; rechnet immer mit den gerade sichtbaren Kerzen
  constructor(kerzen, melden){ this.k = kerzen; this.melden = melden; this.key = ""; this.p = null; }
  attached({chart, series}){ this.c = chart; this.s = series; }
  detached(){ this.c = this.s = null; }
  updateAllViews(){}
  paneViews(){ return [{zOrder: () => "bottom", renderer: () => ({draw: t => t.useMediaCoordinateSpace(({context, mediaSize}) => this.malen(context, mediaSize))})}]; }
  malen(x, gr){
    if (!this.c) return;
    const ts = this.c.timeScale(), sicht = this.k.filter(c => { const q = ts.timeToCoordinate(c.time); return q != null && q >= 0 && q <= gr.width; });
    if (!sicht.length) return;
    const key = sicht[0].time + sicht[sicht.length - 1].time;
    if (key !== this.key) { this.key = key; this.p = volProfil(sicht, 48); setTimeout(() => this.melden(this.p), 0); }
    const p = this.p; if (!p) return;
    const breit = gr.width * .24, gruen = cssVar("--green"), rot = cssVar("--red");
    p.sum.forEach((s, i) => { if (!s) return;
      const yo = this.s.priceToCoordinate(p.lo + (i + 1) * p.st), yu = this.s.priceToCoordinate(p.lo + i * p.st); if (yo == null || yu == null) return;
      const w = s / p.max * breit, wa = p.auf[i] / p.max * breit, h = Math.max(1, yu - yo - 1);
      x.globalAlpha = i === p.poc ? .62 : i >= p.va[0] && i <= p.va[1] ? .36 : .17;
      x.fillStyle = gruen; x.fillRect(gr.width - w, yo, wa, h); x.fillStyle = rot; x.fillRect(gr.width - w + wa, yo, w - wa, h); });
    const yp = this.s.priceToCoordinate(p.pocKurs);
    if (yp != null) { x.globalAlpha = .9; x.strokeStyle = cssVar("--orange"); x.lineWidth = 1.5; x.setLineDash([2, 3]); x.beginPath(); x.moveTo(0, yp); x.lineTo(gr.width, yp); x.stroke(); x.setLineDash([]); }
    x.globalAlpha = 1;
  }
}
function volSatz(p, kurs, cur){ // Einordnung in Alltagssprache
  if (!p) return "";
  const ab = (p.pocKurs / kurs - 1) * 100;
  return `Am meisten gehandelt wurde um <b>${fmt(p.pocKurs, cur)}</b> (${Math.abs(ab) < 1 ? "etwa beim aktuellen Kurs" : `${num1(Math.abs(ab)).replace("+", "")} ${ab < 0 ? "unter" : "über"} dem aktuellen Kurs${Math.abs(ab) <= 25 ? `, wirkt oft als ${ab < 0 ? "Unterstützung" : "Widerstand"}` : ""}`}).`;
}

function drawChart(v, h, cur){
  const box = document.getElementById("chart");
  chart = LightweightCharts.createChart(box, {
    layout: {background: {color: cssVar("--panel")}, textColor: cssVar("--mute"), fontFamily: "Inter, system-ui, sans-serif"},
    grid: {vertLines: {color: cssVar("--chart-grid")}, horzLines: {color: cssVar("--chart-grid")}},
    rightPriceScale: {borderColor: cssVar("--line")}, timeScale: {borderColor: cssVar("--line")},
    autoSize: true, localization: {locale: "de-DE"},
  });
  const s = chart.addCandlestickSeries({upColor: "#22c55e", downColor: "#ef4444", borderVisible: false, wickUpColor: "#22c55e", wickDownColor: "#ef4444"});
  s.setData(v.chart);
  const info = document.getElementById("volInfo"), hatVol = v.chart.some(c => c.v > 0);
  document.getElementById("volBtn").hidden = !hatVol; info.textContent = "";
  if (hatVol && volAn) {
    const vs = chart.addHistogramSeries({priceScaleId: "vol", priceFormat: {type: "volume"}, priceLineVisible: false, lastValueVisible: false});
    vs.setData(v.chart.map(c => ({time: c.time, value: c.v || 0, color: c.close >= c.open ? "rgba(34,197,94,.45)" : "rgba(239,68,68,.45)"})));
    chart.priceScale("vol").applyOptions({scaleMargins: {top: .87, bottom: 0}});
    chart.priceScale("right").applyOptions({scaleMargins: {top: .06, bottom: .16}});
    let profil = null; const ruhe = () => { info.innerHTML = volSatz(profil, v.kurs, cur); };
    s.attachPrimitive(new VolumenProfil(v.chart, p => { profil = p; ruhe(); }));
    const nach = new Map(v.chart.map(c => [c.time, c]));
    chart.subscribeCrosshairMove(m => {
      const c = m.time && nach.get(typeof m.time === "string" ? m.time : `${m.time.year}-${String(m.time.month).padStart(2, "0")}-${String(m.time.day).padStart(2, "0")}`), kurs = m.point ? s.coordinateToPrice(m.point.y) : null;
      if (!m.point || kurs == null) return ruhe();
      const i = profil ? Math.floor((kurs - profil.lo) / profil.st) : -1, teil = [];
      if (c && c.v) teil.push(`${h === "kurz" ? "Am" : "Woche bis"} ${dateDe(c.time)}: <b>${volTxt(c.v)}</b> Aktien gehandelt`);
      if (profil && i >= 0 && i < profil.sum.length) teil.push(`um ${fmt(kurs, cur)}: <b>${(profil.sum[i] / profil.ges * 100).toLocaleString("de-DE", {maximumFractionDigits: 1})} %</b> des sichtbaren Volumens`);
      teil.length ? info.innerHTML = teil.join(" · ") : ruhe();
    });
  }
  const line = (price, color, title, style = 0, w = 2) => price != null && s.createPriceLine({price, color, lineWidth: w, lineStyle: style, axisLabelVisible: true, title});
  line(v.zone.oben, "#3b82f6", "Zone oben");
  line(v.zone.unten, "#3b82f6", "Zone unten");
  line(v.zone.nachkauf, "#93c5fd", "Nachkauf", 2, 1);
  line(v.zone.invalidierung, "#ef4444", "Invalidierung", 2, 1);
  line(v.ziele.t1, "#22c55e", "Ziel 1", 2, 1);
  line(v.ziele.t2, "#22c55e", "Ziel 2", 2, 1);

  // Wellen-Punkte auf die nächstgelegene Kerze legen
  const times = v.chart.map(c => c.time), t0 = times[0], tN = times[times.length - 1];
  const snap = d => { if (d < t0 || d > tN) return null; let best = times[0], bd = Infinity;
    for (const t of times) { const dd = Math.abs(new Date(t) - new Date(d)); if (dd < bd) { bd = dd; best = t; } } return best; };
  const labels = ((v.welle && v.welle.labels) || []).map(l => ({...l, t: snap(l.date)})).filter(l => l.t).sort((x, y) => x.t < y.t ? -1 : 1);
  const uniq = []; labels.forEach(l => { if (!uniq.length || uniq[uniq.length - 1].t !== l.t) uniq.push(l); });
  if (uniq.length >= 2) {
    const wl = chart.addLineSeries({color: "#a855f7", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false});
    wl.setData(uniq.map(l => ({time: l.t, value: l.price})));
  }
  const lblCol = cssVar("--txt");
  const lowSet = ["0", "2", "4", "Start", "Korr.-Tief", "A", "C"];
  s.setMarkers(uniq.map(l => {
    const low = lowSet.includes(l.label);
    return {time: l.t, position: low ? "belowBar" : "aboveBar", color: /^\d$/.test(l.label) ? "#a855f7" : (low ? "#f59e0b" : lblCol),
            shape: low ? "arrowUp" : "arrowDown", text: /^\d$/.test(l.label) ? `(${l.label})` : l.label};
  }));

  // Alternative Wellenzählung (gepunktet)
  const alt = v.welle && v.welle.alternative;
  if (alt && alt.labels) {
    const al = alt.labels.map(l => ({...l, t: snap(l.date)})).filter(l => l.t).sort((x, y) => x.t < y.t ? -1 : 1);
    const au = []; al.forEach(l => { if (!au.length || au[au.length - 1].t !== l.t) au.push(l); });
    if (au.length >= 2) {
      const als = chart.addLineSeries({color: "#ec4899", lineWidth: 2, lineStyle: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false});
      als.setData(au.map(l => ({time: l.t, value: l.price})));
      als.setMarkers(au.filter(l => !["0", "5"].includes(l.label)).map(l => ({time: l.t, position: ["2", "4"].includes(l.label) ? "belowBar" : "aboveBar",
        color: "#ec4899", shape: "circle", size: 0.4, text: `${l.label}'`})));
    }
  }

  // Szenario-Pfade: wöchentlich (lang) bzw. börsentäglich (kurz) interpolieren
  if (v.szenarien) {
    const DAY = 864e5;
    const expand = pfad => { const out = [];
      for (let i = 0; i < pfad.length - 1; i++) {
        const a0 = new Date(pfad[i].time).getTime(), a1 = new Date(pfad[i + 1].time).getTime();
        if (h === "kurz") {
          const days = []; for (let t = a0; t < a1; t += DAY) { const wd = new Date(t).getUTCDay(); if (wd !== 0 && wd !== 6) days.push(t); }
          const n = Math.max(1, days.length);
          days.forEach((t, k) => out.push({time: new Date(t).toISOString().slice(0, 10), value: pfad[i].value + (pfad[i + 1].value - pfad[i].value) * k / n}));
        } else {
          const n = Math.max(1, Math.round((a1 - a0) / (7 * DAY)));
          for (let k = 0; k < n; k++) out.push({time: new Date(a0 + k * 7 * DAY).toISOString().slice(0, 10), value: pfad[i].value + (pfad[i + 1].value - pfad[i].value) * k / n});
        }
      }
      out.push(pfad[pfad.length - 1]);
      const seen = new Set(); return out.filter(p => !seen.has(p.time) && seen.add(p.time));
    };
    const ls = (pfad, color, w) => { if (!pfad || pfad.length < 2) return;
      const l = chart.addLineSeries({color, lineWidth: w, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false}); l.setData(expand(pfad)); };
    ls(v.szenarien.alternative.pfad, "#f97316", 2);
    ls(v.szenarien.haupt.pfad, "#22c55e", 3);
  }
  chart.timeScale().fitContent();
}

// ---------- Erwartungswert, Übernacht, Saisonalität ----------
const sgn2 = v => v == null ? "–" : (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(2).replace(".", ",");
const evCol = e => e >= 0.2 ? "#16a34a" : e > 0 ? "#ca8a04" : "#dc2626";
const evTxt = e => (e >= 0 ? "+" : "−") + Math.abs(e).toFixed(2).replace(".", ",") + " R";
function evBadge(a){
  if (a.ev == null || a.ev === -99) return '<span class="mute">–</span>';
  return `<span class="evb" style="color:${evCol(a.ev)};border-color:${evCol(a.ev)}" title="Erwartungswert pro Trade: im Schnitt ${evTxt(a.ev)} je eingesetztem Risiko (Trefferquote ca. ${a.ev_p_pct} %, CRV ${a.crv > 0 ? crvTxt(a.crv) : "–"})">${evTxt(a.ev)}</span>`;
}
const MONATE = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
const MONATE_LANG = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
function nachtBox(a){
  const u = a.uebernacht; if (!u) return '<span class="mute">Noch keine Daten – kommen mit dem nächsten Lauf.</span>';
  const row = (lbl, v, pos) => v == null ? "" : `<div class="rk"><span>${lbl}</span><b class="${v >= 0 ? "pos" : "neg"}">Ø ${sgn2(v)} %${pos != null ? ` · ${pos} % positiv` : ""}</b></div>`;
  return `<div class="crvhead"><span class="score" style="background:${u.pos_pct >= 55 ? "#16a34a" : u.pos_pct >= 48 ? "#ca8a04" : "#dc2626"};font-size:16px;height:30px;min-width:64px">${u.pos_pct} %</span>
      <span class="small mute">der Nächte positiv – vom Schlusskurs am Abend bis zur Eröffnung am nächsten Morgen.</span></div>
    ${row("Alle Nächte", u.mittel_pct, null)}
    ${row(`Nach einem Minustag (≤ −2 %, ${u.n_minus}×)`, u.nach_minus_pct, u.nach_minus_pos_pct)}
    ${row("Nach einem Plustag (≥ +2 %)", u.nach_plus_pct, null)}
    <div class="rk"><span>Beste / schlechteste Nacht</span><b><span class="pos">${sgn2(u.beste_pct)} %</span> / <span class="neg">${sgn2(u.schlechteste_pct)} %</span></b></div>
    <div class="mute small" style="margin-top:6px">Basis: ${u.n} Handelstage (ca. 2 Jahre), Schlusskurs → Eröffnung am nächsten Handelstag. Abends gekauft und morgens verkauft wird außerbörslich zu leicht abweichenden Kursen.</div>`;
}
function saisonBars(ms, cur){
  const ok = (ms || []).filter(m => m.mittel_pct != null); if (!ok.length) return "";
  const mx = Math.max(...ok.map(m => Math.abs(m.mittel_pct)), 1);
  return `<div class="sbars">${ms.map(m => { const v = m.mittel_pct, h = v == null ? 0 : Math.abs(v) / mx * 46;
    return `<div class="sb${m.m === cur ? " cur" : ""}" title="${MONATE_LANG[m.m - 1]}: ${v == null ? "zu wenige Daten" : `Ø ${num1(v)}, ${m.pos_pct} % der Jahre positiv (${m.n} Jahre)`}">
      <div class="sbu">${v != null && v >= 0 ? `<i style="height:${h}px;background:${heatCol(v, mx)}"></i>` : ""}</div>
      <div class="sbd">${v != null && v < 0 ? `<i style="height:${h}px;background:${heatCol(v, mx)}"></i>` : ""}</div>
      <span>${MONATE[m.m - 1].slice(0, 1)}</span></div>`; }).join("")}</div>`;
}
function saisonBox(a){
  const ms = a.saison; if (!ms) return '<span class="mute">Noch keine Daten – kommen mit dem nächsten Lauf.</span>';
  const cur = Number((a.stand || "").slice(5, 7)), c = ms.find(m => m.m === cur), nx = ms.find(m => m.m === cur % 12 + 1);
  const satz = m => m && m.mittel_pct != null ? `im Schnitt <b class="${m.mittel_pct >= 0 ? "pos" : "neg"}">${num1(m.mittel_pct)}</b>, in <b>${m.pos_pct} %</b> der Jahre positiv` : "zu wenige Daten";
  return saisonBars(ms, cur) + `<div class="small" style="margin-top:8px"><b>${MONATE_LANG[cur - 1]}:</b> ${satz(c)}.<br><b>${MONATE_LANG[cur % 12]}:</b> ${satz(nx)}.</div>
    <div class="mute small" style="margin-top:4px">Durchschnittliche Monatsrendite der letzten bis zu 10 Jahre. Saisonalität ist nur ein Rückenwind, kein Signal.</div>`;
}

// ---------- Mini-Linie ----------
function spark(xs, w = 96, h = 28){
  if (!xs || xs.length < 2) return "";
  const lo = Math.min(...xs), hi = Math.max(...xs), r = hi - lo || 1;
  const pts = xs.map((v, i) => `${(i / (xs.length - 1) * w).toFixed(1)},${(h - 2 - (v - lo) / r * (h - 4)).toFixed(1)}`).join(" ");
  const col = xs[xs.length - 1] >= xs[0] ? "var(--green)" : "var(--red)";
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
}

// ---------- Reiter: Markt ----------
function renderMarkt(){
  const el = document.getElementById("mkt"), m = MARKT || {}, k = RAW.kommentar;
  const kurs = (x, e) => x.kurs.toLocaleString("de-DE", {maximumFractionDigits: x.kurs < 10 ? 4 : x.kurs < 1000 ? 2 : 0}) + (e === "%" ? " %" : "");
  const zeile = (x, e) => `<div class="mkrow"><div><b>${x.name}</b><div class="mute small">${x.monat_pct != null ? "1 M " + num1(x.monat_pct) : ""}${x.jahr_pct != null ? " · 1 J " + num1(x.jahr_pct) : ""}</div></div>
    ${spark(x.spark)}<div class="num"><b>${kurs(x, e)}</b><div class="small">${pctTxt(x.tag_pct)}</div></div></div>`;
  const idx = (m.indizes || []).filter(x => !["GC=F", "EURUSD=X", "BTC-USD"].includes(x.symbol));
  const mak = m.makro || [];
  // Termine der Woche: Makro + Quartalszahlen der Watchlist (nächste 7 Tage)
  const tm = [];
  MAKRO.forEach(t => { const n = daysTo(t.datum); if (n >= 0 && n <= 7) tm.push([t.datum, `${FLAG[landOf(t)]} <b>${t.titel}</b><span class="kat">${t.kategorie}</span>`]); });
  DATA.forEach(a => { const t = a.termine || {}; if (t.earnings && t.earnings_in_tagen != null && t.earnings_in_tagen <= 7) tm.push([t.earnings, `<span class="dot ${a.ampel}"></span> <b>${a.name}</b> <span class="mute small">Quartalszahlen</span>`]); });
  tm.sort((x, y) => x[0] < y[0] ? -1 : 1);
  const cur = STAND ? Number(STAND.slice(5, 7)) : new Date().getMonth() + 1;
  const sais = (m.saison || []).map(s => { const c = (s.monate || []).find(x => x.m === cur);
    return `<div style="margin-bottom:10px"><div class="small"><b>${s.name}</b> im ${MONATE_LANG[cur - 1]}: ${c && c.mittel_pct != null ? `Ø ${pctTxt(c.mittel_pct)}, ${c.pos_pct} % der Jahre positiv` : "–"}</div>${saisonBars(s.monate, cur)}</div>`; }).join("");
  el.innerHTML = `
    ${k ? `<div class="kommentar"><div class="k">Abendkommentar${STAND ? " · " + wdKurz(STAND) : ""}</div><h3>${k.titel}</h3><p>${k.text}</p></div>` : ""}
    <div class="mkgrid">
      <div class="mkcol"><div class="k">Indizes</div>${idx.map(x => zeile(x)).join("") || '<div class="empty">Kommt mit dem nächsten Lauf.</div>'}</div>
      <div class="mkcol"><div class="k">Zinsen, Währung, Rohstoffe</div>${mak.map(x => zeile(x, x.einheit)).join("") || '<div class="empty">Kommt mit dem nächsten Lauf.</div>'}</div>
      <div class="mkcol"><div class="k">Saisonalität (Monatsrenditen, 20 Jahre)</div>${sais || '<div class="empty">Kommt mit dem nächsten Lauf.</div>'}</div>
      <div class="mkcol"><div class="k">Termine der nächsten 7 Tage</div>${tm.length ? `<ul class="list">${tm.map(([d, h]) => `<li><span class="date">${dateWd(d)}</span> ${h}</li>`).join("")}</ul>` : '<div class="empty">Keine wichtigen Termine.</div>'}</div>
    </div>`;
}

// ---------- Reiter: News ----------
const ENTRY_ST = ["In Zone", "In Zone (unten)", "Nachkaufbereich"];
function newsKontext(n){
  const z = n.zone || {};
  if (ENTRY_ST.includes(n.status)) return ["g", `liegt jetzt im Einstiegsbereich (Zone ${fmt(z.unten)}–${fmt(z.oben)})`];
  if (n.status === "Abwärtstrend") return ["r", `unter der Invalidierung – Abwärtstrend, nicht kaufen`];
  if (n.status === "Zulaufend" && z.oben) return ["o", `Kaufzone erst bei ${fmt(z.oben)} (${num1(pct(z.oben, n.kurs))})`];
  if (["Ziel 1 erreicht", "Ziel 2 erreicht", "Impuls vollendet"].includes(n.status)) return ["o", `${n.status} – Gewinne sichern prüfen`];
  return ["", n.status];
}
function renderNews(){
  const el = document.getElementById("newsP"), xs = RAW.wichtige_news || [];
  if (!xs.length) { el.innerHTML = `<div class="empty">${RAW.wichtige_news ? "Heute hat sich keine Watchlist-Aktie um mehr als 4 % bewegt." : "Kommt mit dem nächsten Analyse-Lauf."}</div>`; return; }
  el.innerHTML = `<p class="mute small" style="margin:0 0 10px">Nur Meldungen zu Watchlist-Aktien, die sich heute um mindestens 4 % bewegt haben – mit Einordnung zur Elliott-Zone.</p>
    <div class="ngrid">${xs.map(n => { const [c, txt] = newsKontext(n), up = n.tag_pct >= 0, nw = n.news;
      return `<div class="ncard ${up ? "up" : "down"}"><div class="nhead"><span class="sym" data-sym="${n.symbol}">${n.name}</span>
          <b class="${up ? "pos" : "neg"}">${up ? "▲" : "▼"} ${num1(n.tag_pct)}</b><span class="chip ${up ? "g" : "r"}">${up ? "positiv" : "negativ"}</span></div>
        ${nw ? `<a class="ntitle" href="${nw.url}" target="_blank" rel="noopener">${nw.titel}</a><div class="mute small">${[nw.quelle, nw.datum ? dateDe(nw.datum) : ""].filter(Boolean).join(" · ")}</div>` : '<div class="mute small">Keine passende Meldung gefunden.</div>'}
        <div class="nctx"><span class="dot ${n.ampel}"></span> ${c ? `<span class="chip ${c}">${txt}</span>` : txt}</div></div>`; }).join("")}</div>`;
  el.querySelectorAll("[data-sym]").forEach(x => x.onclick = () => showDetail(x.dataset.sym));
}

// ---------- Reiter: Chancen-Finder ----------
let chTab = "ruecksetzer";
function tvLink(sym){ return "https://www.tradingview.com/chart/?symbol=" + encodeURIComponent(sym.endsWith(".DE") ? "XETR:" + sym.slice(0, -3) : sym); }
function renderChancen(){
  const el = document.getElementById("chP"), c = RAW.chancen;
  if (!c) { el.innerHTML = '<div class="empty">Kommt mit dem nächsten Analyse-Lauf.</div>'; return; }
  const xs = c[chTab] || [];
  const erkl = chTab === "ruecksetzer"
    ? "Starke Aktien im Aufwärtstrend (über der 200-Tage-Linie, gutes Halbjahr), die gerade an ihre 50-Tage-Linie zurückgekommen sind – RSI abgekühlt."
    : "Aktien knapp unter ihrem 52-Wochen-Hoch mit enger Seitwärtsphase der letzten 4 Wochen – oft die Ruhe vor einem Ausbruch.";
  el.innerHTML = `<div class="chhead"><span class="seg small"><button data-ch="ruecksetzer" class="${chTab === "ruecksetzer" ? "on" : ""}">Rücksetzer im Trend (${(c.ruecksetzer || []).length})</button><button data-ch="ausbruch" class="${chTab === "ausbruch" ? "on" : ""}">Vor dem Ausbruch (${(c.ausbruch || []).length})</button></span>
      <span class="mute small">${c.geprueft} von ${c.universum} großen US- und deutschen Aktien geprüft</span></div>
    <p class="mute small" style="margin:8px 0 10px">${erkl} Das ist ein Vorfilter, kein Kaufsignal – erst nach der vollen Elliott-Analyse kaufen.</p>
    ${xs.length ? `<div class="chgrid">${xs.map((x, i) => { const e = x.elliott_kurz;
      const chips = chTab === "ruecksetzer"
        ? [`Halbjahr ${num1(x.halbjahr_pct)}`, `${num1(x.abstand_sma50_pct)} zur 50-T-Linie`, `RSI ${x.rsi}`]
        : [`${num1(x.abstand_hoch_pct)} unter Hoch`, `Spanne 4 Wo. ${x.enge_pct.toFixed(1).replace(".", ",")} %`, `Halbjahr ${num1(x.halbjahr_pct)}`];
      return `<div class="chcard"><div class="chtop"><span class="rank">${i + 1}</span><div style="min-width:0"><b>${x.name}</b> <span class="mute small">${x.symbol}</span></div>
          <div class="num"><b>${fmt(x.kurs, x.currency === "EUR" ? "€" : "$")}</b><div class="small">1 M ${pctTxt(x.monat_pct)}</div></div></div>
        <div class="chips2">${chips.map(t => `<span class="chip2">${t}</span>`).join("")}</div>
        ${e ? `<div class="small" style="margin-top:6px"><span class="dot ${e.ampel}"></span> Elliott kurzfristig: <b>${e.status}</b>${e.zone_oben ? ` · Zone ${fmt(e.zone_unten)}–${fmt(e.zone_oben)}` : ""}</div>` : ""}
        <div class="chact">${x.in_watchlist ? `<button class="btn small" data-sym="${x.symbol}">✓ schon in der Watchlist</button>` : `<button class="btn small" data-add="${x.symbol}" data-name="${x.name.replace(/"/g, "")}">＋ Zur Watchlist</button>`}
          <a class="btn small" href="${tvLink(x.symbol)}" target="_blank" rel="noopener">Chart ↗</a><span class="mute small" style="margin-left:auto">Punkte ${x.punkte}</span></div></div>`; }).join("")}</div>`
      : '<div class="empty">Heute erfüllt keine Aktie die Kriterien.</div>'}`;
  el.querySelectorAll("[data-ch]").forEach(b => b.onclick = () => { chTab = b.dataset.ch; renderChancen(); });
  el.querySelectorAll("[data-sym]").forEach(b => b.onclick = () => showDetail(b.dataset.sym));
  el.querySelectorAll("[data-add]").forEach(b => b.onclick = async () => {
    const line = `${b.dataset.add},${b.dataset.name}`;
    try { await navigator.clipboard.writeText(line); } catch(e) {}
    b.textContent = "✓ Zeile kopiert – unten in die Watchlist einfügen";
    window.open(document.getElementById("editWl").href, "_blank", "noopener");
  });
}

// ---------- Reiter: Live-Bilanz ----------
let LB = null, lbTab = "alle";
async function renderLive(){
  const el = document.getElementById("lbP");
  if (LB === null) {
    try { const r = await fetch("live_bilanz.json?ts=" + Date.now()); LB = r.ok ? await r.json() : false; } catch(e) { LB = false; }
  }
  if (!LB) { el.innerHTML = '<div class="empty">Die Live-Bilanz startet mit dem nächsten Analyse-Lauf. Ab dann wird jedes neue Kaufsignal mit echten Kursen nachgehalten.</div>'; return; }
  const all = LB.trades || [], ts = all.filter(t => lbTab === "alle" || (lbTab === "empfohlen" ? t.empfohlen : t.horizont === lbTab));
  const st = (LB.statistik || {})[lbTab] || {};
  const zu = (st.ziel || 0) + (st.stopp || 0);
  const tile = (lbl, val, sub, col) => `<div class="lbt"><span>${lbl}</span><b style="${col ? "color:" + col : ""}">${val}</b>${sub ? `<em>${sub}</em>` : ""}</div>`;
  const rTxt = v => v == null ? "–" : (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(2).replace(".", ",") + " R";
  const rCol = v => v == null ? "" : v > 0 ? "var(--green)" : v < 0 ? "var(--red)" : "";
  const ERG = {ziel: '<span class="chip g">Ziel erreicht</span>', stopp: '<span class="chip r">Stopp</span>', offen: '<span class="chip o">läuft</span>'};
  el.innerHTML = `<div class="chhead"><span class="seg small">${[["alle", "Alle"], ["lang", "Langfristig"], ["kurz", "Kurzfristig"], ["empfohlen", "⭐ Empfohlen"]].map(([k, l]) =>
      `<button data-lb="${k}" class="${lbTab === k ? "on" : ""}">${l}</button>`).join("")}</span>
      <span class="mute small">Seit ${LB.start ? dateDe(LB.start) : "–"} · jedes neue Kaufsignal wird mit echten Tageskerzen nachgespielt</span></div>
    ${zu < 20 ? `<div class="mfbox" style="margin:10px 0">Noch wenig Daten: ${zu} abgeschlossene Trades. Aussagekräftig wird die Bilanz ab etwa 20–30 – bis dahin sind die Zahlen ein erster Eindruck.</div>` : ""}
    <div class="lbtiles">
      ${tile("Signale", st.signale || 0, `${st.offen || 0} laufen noch`)}
      ${tile("Trefferquote", st.quote_pct != null ? st.quote_pct + " %" : "–", `${st.ziel || 0} Ziele · ${st.stopp || 0} Stopps`, st.quote_pct == null ? "" : st.quote_pct >= 50 ? "var(--green)" : "var(--red)")}
      ${tile("Ø Ergebnis je Trade", rTxt(st.r_schnitt), "abgeschlossene Trades", rCol(st.r_schnitt))}
      ${tile("Summe", rTxt(st.r_summe), `offen: ${rTxt(st.r_offen)}`, rCol(st.r_summe))}
      ${tile("Profitfaktor", st.profitfaktor != null ? String(st.profitfaktor).replace(".", ",") : "–", "Gewinne ÷ Verluste", st.profitfaktor == null ? "" : st.profitfaktor >= 1 ? "var(--green)" : "var(--red)")}
      ${tile("Über Nacht", st.uebernacht_schnitt_pct != null ? sgn2(st.uebernacht_schnitt_pct) + " %" : "–", st.uebernacht_pos_pct != null ? `${st.uebernacht_pos_pct} % positiv (${st.uebernacht_n})` : "abends kaufen → morgens", rCol(st.uebernacht_schnitt_pct))}
    </div>
    ${ts.length ? `<div class="tablewrap lbtab" style="min-height:0;max-height:420px;margin-top:12px"><table><thead><tr><th>Signal</th><th>Aktie</th><th>Horizont</th><th class="num">Einstieg</th><th class="num">Stopp</th><th class="num">Ziel</th><th class="num">Über Nacht</th><th class="num">Ergebnis</th><th>Status</th></tr></thead><tbody>
      ${ts.slice().sort((x, y) => x.datum < y.datum ? 1 : -1).map(t => `<tr class="row" data-sym="${t.symbol}"><td>${dateDe(t.datum)}${t.nachgetragen ? ' <span class="mute small" title="Aus der Signalhistorie nachgetragen, Zone/Ziel vom Starttag der Bilanz">*</span>' : ""}</td>
        <td><b>${t.name}</b>${t.empfohlen ? " ⭐" : ""}</td><td>${t.horizont === "lang" ? "langfristig" : "kurzfristig"}</td>
        <td class="num">${fmt(t.einstieg)}</td><td class="num">${fmt(t.stop)}</td><td class="num">${fmt(t.ziel)}</td>
        <td class="num">${t.uebernacht_pct != null ? pctTxt(t.uebernacht_pct) : '<span class="mute">–</span>'}</td>
        <td class="num"><b style="color:${rCol(t.r)}">${rTxt(t.r)}</b> <span class="small">${pctTxt(t.rendite_pct)}</span></td>
        <td>${ERG[t.ergebnis] || t.ergebnis}${t.ende ? ` <span class="mute small">${dateDe(t.ende)}</span>` : ""}</td></tr>`).join("")}
      </tbody></table></div>` : '<div class="empty" style="margin-top:12px">Noch keine Signale in dieser Auswahl.</div>'}
    <p class="mute small" style="margin:10px 0 0">1 R = Abstand vom Einstieg bis zum Stopp (Invalidierung). +2 R heißt: doppelt so viel gewonnen wie riskiert. Einstieg = Schlusskurs am Signaltag, Ziel = nächstes Kursziel über dem Kurs. Erreicht eine Tageskerze Ziel und Stopp, zählt vorsichtshalber der Stopp.${all.some(t => t.nachgetragen) ? " * = aus der Signalhistorie nachgetragen." : ""}</p>`;
  el.querySelectorAll("[data-lb]").forEach(b => b.onclick = () => { lbTab = b.dataset.lb; renderLive(); });
  el.querySelectorAll("tr[data-sym]").forEach(x => x.onclick = () => showDetail(x.dataset.sym));
}

// ---------- Termine: Zwei-Wochen-Übersicht ----------
// Kleine SVG-Flaggen (Flaggen-Emojis zeigt Windows nur als Buchstaben an)
const svgFlag = inner => `<svg class="flg" viewBox="0 0 18 12" width="18" height="12" aria-hidden="true">${inner}</svg>`;
const EU_STERNE = Array.from({length: 12}, (_, i) => { const w = i * Math.PI / 6; return `<circle cx="${(9 + 3.6 * Math.sin(w)).toFixed(2)}" cy="${(6 - 3.6 * Math.cos(w)).toFixed(2)}" r=".55" fill="#ffcc00"/>`; }).join("");
const FLAG = {
  US: svgFlag(`<rect width="18" height="12" fill="#fff"/>${[0, 2, 4, 6, 8, 10].map(y => `<rect y="${y * 12 / 13 * 1.083}" width="18" height="${12 / 13}" fill="#b22234"/>`).join("")}<rect width="8" height="6.5" fill="#3c3b6e"/>`),
  DE: svgFlag(`<rect width="18" height="4" fill="#000"/><rect y="4" width="18" height="4" fill="#dd0000"/><rect y="8" width="18" height="4" fill="#ffce00"/>`),
  EU: svgFlag(`<rect width="18" height="12" fill="#003399"/>${EU_STERNE}`),
  CN: svgFlag(`<rect width="18" height="12" fill="#de2910"/><polygon points="3.6,1.6 4.2,3.3 6,3.3 4.55,4.35 5.1,6.1 3.6,5 2.1,6.1 2.65,4.35 1.2,3.3 3,3.3" fill="#ffde00"/>`),
  Global: svgFlag(`<rect width="18" height="12" rx="2" fill="#64748b"/><circle cx="9" cy="6" r="4" fill="none" stroke="#fff" stroke-width=".9"/><path d="M5 6h8M9 2c-1.6 1.2-1.6 6.8 0 8M9 2c1.6 1.2 1.6 6.8 0 8" stroke="#fff" stroke-width=".7" fill="none"/>`),
};
const LAND_NAME = {US: "USA", DE: "Deutschland", EU: "Eurozone", CN: "China", Global: "Weltweit"};
const landOf = t => t.land || "US";
const isoOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
let tmTypen = new Set(["makro", "earn", "div"]), tmLaender = new Set(["US", "DE", "EU", "CN"]);
try {
  const g = JSON.parse(localStorage.getItem("tmFilter") || "null");
  if (g) { tmTypen = new Set(g.typen); tmLaender = new Set(g.laender); }
} catch(e) {}
function tmMerken(){ try { localStorage.setItem("tmFilter", JSON.stringify({typen: [...tmTypen], laender: [...tmLaender]})); } catch(e) {} }
function renderWoche(){
  const el = document.getElementById("wboard"); if (!el) return;
  // 10 Handelstage ab heute (am Wochenende ab Montag)
  const start = new Date(new Date().toDateString());
  while (start.getDay() === 0 || start.getDay() === 6) start.setDate(start.getDate() + 1);
  const tage = []; const d = new Date(start);
  while (tage.length < 10) { if (d.getDay() !== 0 && d.getDay() !== 6) tage.push(isoOf(d)); d.setDate(d.getDate() + 1); }
  const bis = tage[tage.length - 1];
  // Wochenend-Termine dem folgenden Montag zuordnen
  const ziel = iso => { const x = new Date(iso); const wd = x.getDay(); if (wd === 6) x.setDate(x.getDate() + 2); if (wd === 0) x.setDate(x.getDate() + 1); return isoOf(x); };
  const tagKurz = iso => WT[new Date(iso).getDay()];
  const box = {}; tage.forEach(t => box[t] = {makro: [], earn: [], div: []});
  const heute = isoOf(new Date());
  MAKRO.forEach(t => { if (t.datum < heute || t.datum > bis || !tmLaender.has(landOf(t)) && landOf(t) !== "Global") return;
    const z = ziel(t.datum); if (box[z]) box[z].makro.push({...t, wochenende: z !== t.datum ? tagKurz(t.datum) : ""}); });
  DATA.forEach(a => { const t = a.termine || {};
    if (t.earnings && box[t.earnings]) box[t.earnings].earn.push(a);
    if (t.ex_dividende && box[t.ex_dividende]) box[t.ex_dividende].div.push(a); });
  const kurzTitel = t => t.titel.replace(/^(Deutschland|China|Eurozone):\s*/, "");
  const spalte = (iso, i) => {
    const b = box[iso], heu = iso === heute;
    const mk = tmTypen.has("makro") ? b.makro.sort((x, y) => (y.wichtig ? 1 : 0) - (x.wichtig ? 1 : 0)).map(t =>
      `<div class="ev makro${t.wichtig ? " hoch" : ""}" title="${LAND_NAME[landOf(t)]} · ${t.kategorie}${t.info ? " · " + t.info : ""}">
        <span class="flag">${FLAG[landOf(t)]}</span><span class="evt">${kurzTitel(t)}${t.wochenende ? ` <span class="mute">(${t.wochenende})</span>` : ""}</span></div>`).join("") : "";
    const er = tmTypen.has("earn") && b.earn.length ? (() => { const xs = b.earn.slice().sort((x, y) => (y.check?.score || 0) - (x.check?.score || 0));
      return `<div class="ev earn"><span class="evh">${xs.length} ${xs.length === 1 ? "Quartalszahl" : "Quartalszahlen"}</span>
        <span class="evnames">${xs.slice(0, 4).map(a => `<button class="nm" data-sym="${a.symbol}"><span class="dot ${a.ampel}"></span>${a.name}</button>`).join("")}${xs.length > 4 ? `<span class="mute small">+${xs.length - 4} weitere</span>` : ""}</span></div>`; })() : "";
    const dv = tmTypen.has("div") && b.div.length ? `<div class="ev div"><span class="evh">Ex-Dividende</span><span class="evnames">${b.div.map(a => `<button class="nm" data-sym="${a.symbol}">${a.name}</button>`).join("")}</span></div>` : "";
    const inhalt = mk + er + dv;
    return `<div class="wday${heu ? " heute" : ""}${i === 5 ? " wk2" : ""}">
      <div class="wdh"><b>${tagKurz(iso)}</b> <span>${dateDe(iso).slice(0, 6)}</span>${heu ? '<em>heute</em>' : ""}</div>
      ${inhalt || '<div class="ev leer">–</div>'}</div>`;
  };
  document.getElementById("tmZeitraum").textContent = `${dateDe(tage[0]).slice(0, 6)} – ${dateDe(bis).slice(0, 6)} · zwei Wochen`;
  el.innerHTML = `<div class="wlabel">Diese Woche</div><div class="wlabel wk2">Nächste Woche</div>` + tage.map(spalte).join("");
  el.querySelectorAll("[data-sym]").forEach(x => x.onclick = () => showDetail(x.dataset.sym));
}
document.querySelectorAll("#tmTyp .tbtn").forEach(b => {
  const sync = () => { b.classList.toggle("on", tmTypen.has(b.dataset.typ)); b.setAttribute("aria-pressed", tmTypen.has(b.dataset.typ)); };
  sync(); b.onclick = () => { tmTypen.has(b.dataset.typ) ? tmTypen.delete(b.dataset.typ) : tmTypen.add(b.dataset.typ); sync(); tmMerken(); renderWoche(); };
});
document.querySelectorAll("#tmLand .lbtn").forEach(b => { b.innerHTML = `${FLAG[b.dataset.land]}<span>${{US: "USA", DE: "DE", EU: "EU", CN: "China"}[b.dataset.land]}</span>`; });
document.querySelectorAll("#tmLand .lbtn").forEach(b => {
  const sync = () => { b.classList.toggle("on", tmLaender.has(b.dataset.land)); b.setAttribute("aria-pressed", tmLaender.has(b.dataset.land)); };
  sync(); b.onclick = () => { tmLaender.has(b.dataset.land) ? tmLaender.delete(b.dataset.land) : tmLaender.add(b.dataset.land); sync(); tmMerken(); renderWoche(); };
});
document.getElementById("tmAlle").onclick = e => {
  const l = document.getElementById("tmList"), auf = l.hidden;
  l.hidden = !auf; e.currentTarget.setAttribute("aria-expanded", auf); e.currentTarget.textContent = auf ? "Alle Termine ▴" : "Alle Termine ▾";
  if (auf) renderCal();
};

// ---------- Bedienung ----------
document.querySelectorAll("[data-f]").forEach(b => b.onclick = () => {
  document.querySelectorAll("[data-f]").forEach(x => x.classList.remove("active"));
  b.classList.add("active"); filter = b.dataset.f; render();
});
document.querySelectorAll("[data-t]").forEach(b => b.onclick = () => {
  document.querySelectorAll("[data-t]").forEach(x => x.classList.remove("active"));
  b.classList.add("active"); calTab = b.dataset.t; renderCal();
});
document.querySelectorAll("[data-sec]").forEach(b => b.onclick = () => {
  document.querySelectorAll("[data-sec]").forEach(x => x.classList.remove("on"));
  b.classList.add("on"); secTab = b.dataset.sec; renderSectors(); renderHeatmap();
});
document.querySelectorAll("th[data-s]").forEach(th => th.onclick = () => {
  const k = th.dataset.s; sortDir = (sortKey === k) ? -sortDir : (["w1", "score", "crv", "ev"].includes(k) ? -1 : 1); sortKey = k; render();
});
document.querySelectorAll("[data-ptab]").forEach(b => b.onclick = () => {
  document.querySelectorAll("[data-ptab]").forEach(x => x.classList.toggle("on", x === b));
  ["hm", "sek", "mkt", "news", "ch", "lb", "mf"].forEach(k => document.getElementById("pane-" + k).hidden = b.dataset.ptab !== k);
  document.getElementById("secSeg").style.visibility = ["hm", "sek"].includes(b.dataset.ptab) ? "visible" : "hidden";
  if (b.dataset.ptab === "hm") renderHeatmap();
});
document.getElementById("q").oninput = render;
document.getElementById("fLand").onchange = render;
document.getElementById("fSektor").onchange = render;
document.getElementById("ov").onclick = e => { if (e.target.id === "ov") closeDetail(); };
document.addEventListener("keydown", e => { if (e.key !== "Escape") return; const m = document.querySelector(".mdl:not([hidden])"); m ? modalZu(m) : closeDetail(); });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (document.documentElement.dataset.pref === "auto") applyTheme("auto"); });
load().catch(e => { document.getElementById("stand").textContent = "Fehler beim Laden der Daten: " + e; });

// ---------- Kleine Fenster (Verlauf, Wunsch) ----------
function modalAuf(id){ const m = document.getElementById(id); m.hidden = false; document.body.style.overflow = "hidden";
  const f = m.querySelector("input,button.vday.sel,button"); if (f) setTimeout(() => f.focus(), 30); }
function modalZu(m){ m.hidden = true; if (document.getElementById("ov").style.display !== "block") document.body.style.overflow = ""; }
document.querySelectorAll(".mdl").forEach(m => { m.addEventListener("click", e => { if (e.target === m || e.target.closest("[data-close]")) modalZu(m); }); });

// ---------- Verlauf: welche Aufgaben an welchem Tag anstanden ----------
let VH = null, vMonat = null, vSel = null, vTab = "auf", RS = null, rsTag = {}, rsVerk = {}, rsSuche = "";
const isoD = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function vText(t){
  if (t.typ === "kauf") return t.tranche >= 3 ? "Teilkauf 3 von 3 (Rest)" : `Teilkauf ${t.tranche} von 3 (ca. 1/3)`;
  return {1: "Ziel 1 erreicht – ca. 1/3 verkaufen", 2: "Ziel 2 erreicht – weiteres Drittel verkaufen",
          3: "5 Wellen vollendet – Rest verkaufen oder eng absichern", 4: "Szenario invalidiert – Restposition auflösen"}[t.stufe] || "Verkaufen";
}
async function verlaufLaden(){
  if (VH) return VH;
  try { const r = await fetch("aufgaben_historie.json?ts=" + Date.now()); VH = r.ok ? await r.json() : {tage: {}}; } catch(e) { VH = {tage: {}}; }
  return VH;
}
// Rücksetzer-Prinzip: alle Käufe und Verkäufe aus der Kurshistorie, neueste zuerst
async function rsLaden(){
  if (RS) return RS;
  let j = null; try { const r = await fetch("ruecksetzer.json?ts=" + Date.now()); if (r.ok) j = await r.json(); } catch(e) {}
  if (!j || !j.regel) return {faelle: [], statistik: null, seit: null, sp: {}, spT: []};
  const sp = j.sp500 || {}, spT = Object.keys(sp).sort(), spEnde = spT.length ? sp[spT[spT.length - 1]] : null, faelle = [];
  Object.entries(j.aktien).forEach(([sym, x]) => { const a = DATA.find(q => q.symbol === sym);
    x.faelle.forEach(f => { const erg = f.vk ? (f.vk / f.k - 1) * 100 : a && f.d < a.stand ? (a.kurs / f.k - 1) * 100 : null;
      faelle.push({...f, sym, name: x.name, cur: x.cur || (a && a.currency) || "", erg, spx: f.sp != null ? f.sp : f.s0 && spEnde && erg != null ? (spEnde / f.s0 - 1) * 100 : null}); }); });
  faelle.sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : a.w - b.w);
  rsTag = {}; rsVerk = {}; faelle.forEach(f => { (rsTag[f.d] = rsTag[f.d] || []).push(f); if (f.v) (rsVerk[f.v] = rsVerk[f.v] || []).push(f); });
  return RS = {faelle, statistik: j.statistik, gegen: j.gegenprobe, seit: j.seit, sp, spT};
}
const rsZeile = (f, marke = "Kauf", verkauf = false) => `<div class="vrow rs" data-sym="${f.sym}" role="button" tabindex="0"><span class="vtyp">${marke}</span>
    <div class="vmain"><b>${escH(f.name)}</b> <span class="mute small">${f.sym}</span><div class="small">${verkauf ? `Verkaufen: ${f.g === "ziel" ? "Ziel von +50 % erreicht" : "12 Monate vorbei"}` : `Rücksetzer: ${num1(f.w)} in einer Woche`}</div>
      <div class="small mute">${verkauf ? `gekauft am ${dateDe(f.d)} bei ${fmt(f.k, f.cur)} · verkauft bei ${fmt(f.vk, f.cur)}` : `damals ${fmt(f.k, f.cur)}${f.vk ? ` · verkauft bei ${fmt(f.vk, f.cur)}` : ` · Verkaufen ab ${fmt(f.k * 1.5, f.cur)}`}`}</div></div>
    ${f.erg == null ? "" : `<span class="verg"><b class="${f.erg >= 0 ? "pos" : "neg"}">${num1(f.erg)}</b><span class="small mute">${f.v ? (verkauf ? "Ergebnis" : "verkauft am " + dateDe(f.v)) : "noch offen"}</span>${f.spx != null ? `<span class="small mute">S&P 500: ${num1(f.spx)}</span>` : ""}</span>`}</div>`;
function rsKlicks(el){ el.querySelectorAll("[data-sym]").forEach(r => { const go = () => { modalZu(document.getElementById("mVerlauf")); showDetail(r.dataset.sym); };
  r.onclick = go; r.onkeydown = e => { if (e.key === "Enter") go(); }; }); }
function renderRs(){
  const el = document.getElementById("vRs"); if (!RS || !RS.faelle.length) { el.innerHTML = '<div class="empty">Noch keine Fälle vorhanden.</div>'; return; }
  const jahr = new Date((STAND || isoD(new Date())) + "T12:00:00"); jahr.setFullYear(jahr.getFullYear() - 1); const ab = isoD(jahr);
  const letzte = RS.faelle.filter(f => f.d > ab), st = RS.statistik, g = RS.gegen, live = RS.faelle.filter(f => f.d >= RS.seit), auf = live.filter(f => !f.v).length;
  const karte = (x, t) => `<div><b>${num1(x.mittel)}</b><span>${t}: im Schnitt je Kauf, ${x.plus_pct} % im Plus</span><span class="spv">S&P 500 im selben Zeitraum: ${num1(x.sp_mittel)}</span></div>`;
  el.innerHTML = `<div class="vbil"><div class="vbk">${g ? karte(g, `Gegenprobe mit großen Werten von 2016 (${g.n.toLocaleString("de-DE")} Käufe)`) : ""}${st ? karte(st, `Deine Watchlist seit ${st.seit.slice(0, 4)} (${st.n.toLocaleString("de-DE")} Käufe)`) : ""}</div>
    <p class="small">Die Gegenprobe ist die realistischere Zahl, denn deine Watchlist enthält die Gewinner von heute. ${live.length ? `Live seit ${dateDe(RS.seit)}: <b>${live.length} ${live.length === 1 ? "Kauf" : "Käufe"}</b>, davon ${auf} noch offen. Alles davor ist Rückblick.` : `Live zählt die Regel ab dem ${dateDe(RS.seit)}. Alles davor ist Rückblick.`}</p>
    <details><summary class="small">Regel und Rechenweg</summary>
      <p class="small mute"><b>Kaufen:</b> Die Aktie ist in einer Woche (5 Börsentage) mindestens 7 % gefallen und schließt trotzdem über ihrer 200-Tage-Linie. Danach ist sie 20 Börsentage gesperrt.</p>
      <p class="small mute"><b>Noch im Kaufbereich:</b> Bis zu 10 Börsentage nach dem Signal, solange der Kurs nicht über dem Signalkurs und noch über der 200-Tage-Linie liegt.</p>
      <p class="small mute"><b>Verkaufen:</b> Bei einem Schlusskurs von mindestens +50 %, spätestens nach 250 Börsentagen (12 Monaten).${st ? ` In deiner Watchlist erreichten ${st.ziel_pct} % der Käufe die +50 %, im schlechtesten Zehntel lag man am Ende ${num1(st.schlecht10)} oder tiefer.` : ""}</p>
      <p class="small mute">Gerechnet mit Schlusskursen, die am jeweiligen Tag bekannt waren. Ohne Gebühren, Steuern, Dividenden und Wechselkurse. Die Durchschnitte zählen nur Käufe, die schon wieder verkauft wären.</p></details></div>
    <input type="search" id="rsQ" placeholder="Aktie suchen (alle Jahre)" aria-label="Rücksetzer nach Aktie durchsuchen" value="${escH(rsSuche)}"><div id="rsListe"></div>`;
  const liste = () => { const q = rsSuche.trim().toLowerCase(), xs = q ? RS.faelle.filter(f => f.name.toLowerCase().includes(q) || f.sym.toLowerCase().startsWith(q)) : letzte, L = document.getElementById("rsListe");
    if (!xs.length) { L.innerHTML = '<div class="empty">Kein Fall zu dieser Aktie.</div>'; return; }
    const gr = new Map(); xs.forEach(f => { const k = q ? f.d.slice(0, 4) : f.d.slice(0, 7); if (!gr.has(k)) gr.set(k, []); gr.get(k).push(f); });
    L.innerHTML = [...gr].map(([k, fs], i) => { const m = fs.filter(f => f.erg != null), p = m.filter(f => f.erg > 0).length;
      return `<details class="rsm" ${i < 2 || q ? "open" : ""}><summary><b>${q ? k : `${MONATE_LANG[+k.slice(5) - 1]} ${k.slice(0, 4)}`}</b><span class="small mute">${m.length ? `${p} von ${m.length} im Plus` : `${fs.length} ${fs.length === 1 ? "Fall" : "Fälle"}`}</span></summary>${fs.map(f => rsZeile(f, q ? dateDe(f.d) : wdKurz(f.d))).join("")}</details>`; }).join("");
    rsKlicks(L); };
  document.getElementById("rsQ").oninput = e => { rsSuche = e.target.value; liste(); }; liste();
}
function vTabSetzen(t){
  vTab = t; document.querySelectorAll("[data-vtab]").forEach(b => { b.classList.toggle("on", b.dataset.vtab === t); b.setAttribute("aria-selected", b.dataset.vtab === t); });
  document.getElementById("vAuf").hidden = t !== "auf"; document.getElementById("vRs").hidden = t !== "rs"; if (t === "rs") renderRs();
}
document.querySelectorAll("[data-vtab]").forEach(b => b.onclick = () => vTabSetzen(b.dataset.vtab));
// Ergebnis einer Kaufaufgabe, wenn man den späteren Verkaufsaufgaben folgt: Ziel 1/2 = je 1/3, Stufe 3/4 = Rest.
function spAm(tag){ if (!RS || !RS.spT || !RS.spT.length) return null; let v = null; for (const d of RS.spT) { if (d > tag) break; v = RS.sp[d]; } return v; }
function kaufErgebnis(tag, t){
  const a = DATA.find(x => x.symbol === t.symbol); if (!a || !t.kurs || tag >= STAND) return null;
  let rest = 1, erg = 0, bis = null, spx = 0; const s0 = spAm(tag), spSeit = d => s0 ? spAm(d) / s0 - 1 : 0;
  for (const d of Object.keys(VH.tage).sort()) { if (d <= tag || rest < .01) continue;
    VH.tage[d].filter(x => x.symbol === t.symbol && x.typ === "verkauf" && !x.blockiert && x.kurs).forEach(x => {
      const teil = x.stufe >= 3 ? rest : Math.min(rest, 1 / 3); erg += teil * (x.kurs / t.kurs - 1); spx += teil * spSeit(d); rest -= teil; if (rest < .01) bis = d; }); }
  return {pct: (erg + Math.max(0, rest) * (a.kurs / t.kurs - 1)) * 100, bis, teils: rest < .99 && !bis, spx: s0 ? (spx + Math.max(0, rest) * spSeit(STAND)) * 100 : null};
}
// Beide Prinzipien und der S&P 500 im jeweils selben Zeitraum
function renderVergleich(){
  const el = document.getElementById("vVergl"), tage = Object.keys(VH.tage).sort(), ab = tage[0]; if (!ab || !RS || !RS.faelle.length) { el.hidden = true; return; }
  const e = []; tage.forEach(d => VH.tage[d].forEach(t => { if (t.typ === "kauf" && !t.blockiert) { const r = kaufErgebnis(d, t); if (r && r.spx != null) e.push([r.pct, r.spx]); } }));
  const r = RS.faelle.filter(f => f.d >= ab && f.erg != null && f.spx != null).map(f => [f.erg, f.spx]);
  if (!e.length && !r.length) { el.hidden = true; return; } el.hidden = false;
  const o = (xs, i) => xs.reduce((s, x) => s + x[i], 0) / xs.length, c = v => `<b class="${v >= 0 ? "pos" : "neg"}">${num1(v)}</b>`;
  const z = (n, xs) => xs.length ? `<tr><th scope="row">${n}</th><td>${xs.length}</td><td>${Math.round(xs.filter(x => x[0] > 0).length / xs.length * 100)} %</td><td>${c(o(xs, 0))}</td><td>${num1(o(xs, 1))}</td></tr>` : "";
  el.innerHTML = `<b class="vvt">Welches Prinzip liegt vorn?</b><table><thead><tr><td></td><th scope="col">Käufe</th><th scope="col">im Plus</th><th scope="col">Ø je Kauf</th><th scope="col">S&P 500</th></tr></thead><tbody>${z("Elliott", e)}${z("Rücksetzer", r)}</tbody></table>
    <p class="small mute">Alle Käufe seit ${dateDe(ab)} bis heute oder bis zum Verkauf. Die Spalte S&P 500 zeigt, was der Index in genau denselben Zeiträumen gebracht hat. ${RS.seit > ab ? `Rücksetzer vor dem ${dateDe(RS.seit)} sind Rückblick. ` : ""}Wirklich aussagekräftig wird das erst nach vielen Monaten.</p>`;
}
function renderBilanz(){
  const ks = [], vs = [];
  Object.entries(VH.tage).forEach(([d, xs]) => xs.forEach(t => { if (t.blockiert) return;
    if (t.typ === "kauf") { const r = kaufErgebnis(d, t); if (r) ks.push({...r, t, d}); }
    else { const a = DATA.find(x => x.symbol === t.symbol); if (a && t.kurs && d < STAND) vs.push((a.kurs / t.kurs - 1) * 100); } }));
  const el = document.getElementById("vBilanz"); if (!ks.length) { el.hidden = true; return; } el.hidden = false;
  const o = xs => xs.reduce((s, x) => s + x, 0) / xs.length, plus = xs => xs.filter(x => x.pct > 0).length, f = v => `<b class="${v >= 0 ? "pos" : "neg"}">${num1(v)}</b>`;
  const so = [...ks].sort((a, b) => b.pct - a.pct), best = so[0], schw = so[so.length - 1], runter = vs.filter(x => x < 0).length;
  const stufen = [1, 2, 3].map(n => [n, ks.filter(x => Math.min(3, x.t.tranche) === n)]).filter(x => x[1].length)
    .map(([n, xs]) => `Teilkauf ${n}: ${plus(xs)} von ${xs.length} im Plus, Ø ${f(o(xs.map(x => x.pct)))}`).join(" · ");
  el.innerHTML = `<div class="vbk"><div><b>${Math.round(plus(ks) / ks.length * 100)} %</b><span>Elliott: ${plus(ks)} von ${ks.length} Käufen im Plus</span></div>
      <div>${f(o(ks.map(x => x.pct)))}<span>im Schnitt je Kauf</span></div>
      ${vs.length ? `<div><b>${runter} von ${vs.length}</b><span>Verkäufen: Kurs steht heute tiefer (Ø ${num1(o(vs))})</span></div>` : ""}
      <div class="vbt"><span>Bester: ${escH(best.t.name)} ${f(best.pct)}</span><span>Schwächster: ${escH(schw.t.name)} ${f(schw.pct)}</span></div></div>
    <details><summary class="small">Nach Teilkauf und Rechenweg</summary><p class="small mute">${stufen}</p>
    <p class="small mute">Gerechnet ab dem Schlusskurs des Aufgabentags bis zum ${dateDe(STAND)}, mit den Verkaufsaufgaben: je 1/3 bei Ziel 1 und 2, sonst der Rest. Ohne Gebühren, Steuern und Wechselkurse.</p></details>`;
}
async function verlaufOeffnen(){
  modalAuf("mVerlauf");
  const [h] = await Promise.all([verlaufLaden(), rsLaden()]), tage = Object.keys(h.tage).sort();
  vTabSetzen(vTab);
  if (!vSel) vSel = [...tage].reverse().find(d => h.tage[d].length) || STAND || isoD(new Date());
  const d = new Date(vSel + "T12:00:00"); vMonat = new Date(d.getFullYear(), d.getMonth(), 1);
  renderVergleich(); renderBilanz(); renderVerlauf();
}
function renderVerlauf(){
  const h = VH || {tage: {}}, tage = Object.keys(h.tage).sort(), erst = tage[0], letzt = tage[tage.length - 1];
  document.getElementById("vMonat").textContent = `${MONATE_LANG[vMonat.getMonth()]} ${vMonat.getFullYear()}`;
  const vor = new Date(vMonat.getFullYear(), vMonat.getMonth() - 1, 1), nach = new Date(vMonat.getFullYear(), vMonat.getMonth() + 1, 1);
  document.getElementById("vPrev").disabled = !erst || isoD(new Date(vMonat - 1)) < erst;
  document.getElementById("vNext").disabled = !letzt || isoD(nach) > letzt;
  document.getElementById("vPrev").onclick = () => { vMonat = vor; renderVerlauf(); };
  document.getElementById("vNext").onclick = () => { vMonat = nach; renderVerlauf(); };
  let html = "", lead = (vMonat.getDay() + 6) % 7;
  if (lead < 5) html += '<span class="vday leer"></span>'.repeat(lead);
  for (let d = new Date(vMonat); d.getMonth() === vMonat.getMonth(); d.setDate(d.getDate() + 1)) {
    const wd = d.getDay(); if (wd === 0 || wd === 6) continue;
    const iso = isoD(d), xs = h.tage[iso], k = xs ? xs.filter(t => t.typ === "kauf").length : 0, v = xs ? xs.length - k : 0, r = xs ? (rsTag[iso] || []).length + (rsVerk[iso] || []).length : 0;
    const bekannt = !!xs, zukunft = letzt && iso > letzt;
    html += `<button type="button" class="vday${bekannt ? "" : " aus"}${iso === vSel ? " sel" : ""}${iso === STAND ? " heute" : ""}" data-d="${iso}" ${bekannt ? "" : "disabled"}
      aria-label="${wdKurz(iso)} ${bekannt ? `${k} Käufe, ${v} Verkäufe${r ? `, ${r} Rücksetzer` : ""}` : (zukunft ? "noch offen" : "keine Daten")}">
      <span class="vn">${d.getDate()}</span><span class="vdots">${k ? `<i class="dk">${k}</i>` : ""}${v ? `<i class="dv">${v}</i>` : ""}${r ? `<i class="dr">${r}</i>` : ""}${bekannt && !k && !v && !r ? '<i class="d0">–</i>' : ""}</span></button>`;
  }
  const el = document.getElementById("vDays"); el.innerHTML = html;
  el.querySelectorAll(".vday[data-d]:not([disabled])").forEach(b => b.onclick = () => { vSel = b.dataset.d; renderVerlauf(); });
  renderVerlaufTag();
}
function renderVerlaufTag(){
  const xs = ((VH && VH.tage[vSel]) || []).slice().sort((a, b) => (a.typ > b.typ ? 1 : -1) || (b.empfohlen ? 1 : 0) - (a.empfohlen ? 1 : 0));
  const el = document.getElementById("vTag");
  const titel = `<h3 class="vth">${wdKurz(vSel)}${vSel === STAND ? ' <span class="mute small">heute</span>' : ""}</h3>`;
  const rs = rsTag[vSel] || [], rv = rsVerk[vSel] || [], rsTeil = rs.length + rv.length ? `<div class="grp">Rücksetzer-Prinzip · ${rs.length + rv.length}</div>` + rs.map(f => rsZeile(f)).join("") + rv.map(f => rsZeile(f, "Verkauf", true)).join("") : "";
  if (!xs.length) { el.innerHTML = titel + '<div class="empty">An diesem Abend gab es keine Elliott-Aufgabe.</div>' + rsTeil; rsKlicks(el); return; }
  const zeile = t => { const a = DATA.find(x => x.symbol === t.symbol), jetzt = a ? a.kurs : null, cur = t.currency || (a && a.currency) || "";
    const ch = jetzt != null && t.kurs ? (jetzt / t.kurs - 1) * 100 : null, gut = ch == null ? "" : ((t.typ === "kauf") === (ch >= 0) ? "pos" : "neg");
    const r = t.typ === "kauf" && !t.blockiert ? kaufErgebnis(vSel, t) : null, erg = r ? r.pct : (t.typ !== "kauf" && vSel < STAND ? ch : null);
    const lief = erg == null ? "" : `<span class="verg"><b class="${(t.typ === "kauf") === (erg >= 0) ? "pos" : "neg"}">${num1(erg)}</b><span class="small mute">${t.typ !== "kauf" ? "Kurs seitdem" : r.bis ? "verkauft am " + dateDe(r.bis).slice(0, 6) : r.teils ? "teils verkauft" : "noch offen"}</span></span>`;
    return `<div class="vrow ${t.typ}" ${a ? `data-sym="${t.symbol}" role="button" tabindex="0"` : ""}>
      <span class="vtyp">${t.typ === "kauf" ? "Kauf" : "Verkauf"}</span>
      <div class="vmain"><b>${t.empfohlen ? "⭐ " : ""}${t.name}</b> <span class="mute small">${t.symbol}</span>
        <div class="small">${vText(t)}${t.blockiert ? ' · <span class="mute">pausiert durch Marktfilter</span>' : ""}</div>
        <div class="small mute">damals ${fmt(t.kurs, cur)}${jetzt != null && vSel !== STAND ? ` · jetzt ${fmt(jetzt, cur)}${lief ? "" : ` <b class="${gut}">${sgn2(ch)} %</b>`}` : ""}${t.stopp ? ` · Stopp ${fmt(t.stopp)}` : ""}${t.nachgetragen ? " · nachgetragen" : ""}</div></div>${lief}</div>`; };
  const k = xs.filter(t => t.typ === "kauf"), v = xs.filter(t => t.typ !== "kauf");
  el.innerHTML = titel + (k.length ? `<div class="grp">Kaufen · ${k.length}</div>` + k.map(zeile).join("") : "")
    + (v.length ? `<div class="grp">Verkaufen · ${v.length}</div>` + v.map(zeile).join("") : "") + rsTeil;
  el.querySelectorAll("[data-sym]").forEach(r => { const go = () => { modalZu(document.getElementById("mVerlauf")); showDetail(r.dataset.sym); };
    r.onclick = go; r.onkeydown = e => { if (e.key === "Enter") go(); }; });
}
document.getElementById("verlaufBtn").onclick = () => { vTab = "auf"; verlaufOeffnen(); };

// ---------- Aktienwunsch: per GitHub-Issue, der Rest läuft automatisch ----------
const W_STATUS = {hinzugefuegt: ["ok", "hinzugefügt"], schon_drin: ["info", "schon drin"], zu_wenig_daten: ["warn", "zu wenig Kursdaten"], nicht_gefunden: ["neg", "nicht gefunden"]};
async function wunschOeffnen(){
  modalAuf("mWunsch");
  const el = document.getElementById("wListe");
  try { const r = await fetch("wuensche.json?ts=" + Date.now()); const w = r.ok ? (await r.json()).wuensche || [] : [];
    if (w.length) el.innerHTML = w.slice(0, 12).map(x => { const [c, t] = W_STATUS[x.status] || ["info", x.status];
      return `<div class="wz"><span class="wst ${c}">${t}</span><div><b>${x.eingabe}</b>${x.symbol ? ` → ${x.name || ""} <span class="mute small">${x.symbol}${x.boerse ? " · " + x.boerse : ""}</span>` : ""}
        <div class="small mute">${(x.datum || "").slice(0, 10).split("-").reverse().join(".")}</div></div></div>`; }).join("");
  } catch(e) {}
}
document.getElementById("wishBtn").onclick = wunschOeffnen;
document.getElementById("wForm").onsubmit = e => {
  e.preventDefault();
  const v = document.getElementById("wIn").value.trim(); if (!v) return;
  const url = `${window.REPO_BASE}/issues/new?title=${encodeURIComponent("Aktienwunsch: " + v)}&body=${encodeURIComponent("Wird automatisch bearbeitet – einfach auf „Create“ klicken.")}`;
  window.open(url, "_blank", "noopener");
  document.getElementById("wIn").value = "";
  modalZu(document.getElementById("mWunsch"));
};

// ---------- Als App installierbar (PWA) ----------
if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
let installEvt = null;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; document.getElementById("installBtn").hidden = false; });
addEventListener("appinstalled", () => { installEvt = null; document.getElementById("installBtn").hidden = true; });
document.getElementById("installBtn").onclick = async () => {
  if (!installEvt) return;
  installEvt.prompt(); await installEvt.userChoice.catch(() => {});
  installEvt = null; document.getElementById("installBtn").hidden = true;
};

// ---------- Update-Hinweis & „Was ist neu?“ ----------
// Prüft alle 5 Minuten (und beim Zurückkehren in die App), ob es eine neue Version (version.json)
// oder eine neue Analyse (data.json) gibt, und blendet dann oben rechts einen Hinweis ein.
let VER = null, DATA_TAG = null;
// Zeitstempel "erstellt" steht ganz am Anfang von data.json – nur die ersten Bytes laden statt der ganzen Datei.
const datenTag = async () => { try {
  const r = await fetch("data.json?probe=" + Date.now(), {headers: {Range: "bytes=0-127"}, cache: "no-store"});
  if (!r.ok || !r.body) return null;
  const rd = r.body.getReader(); const {value} = await rd.read(); rd.cancel().catch(() => {});
  const m = new TextDecoder().decode(value || new Uint8Array()).match(/"erstellt":\s*"([^"]+)"/);
  return m ? m[1] : null; } catch(e) { return null; } };
const holeVersion = async () => { try { const r = await fetch("version.json?ts=" + Date.now(), {cache: "no-store"}); return r.ok ? await r.json() : null; } catch(e) { return null; } };
const lsGet = k => { try { return localStorage.getItem(k); } catch(e) { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch(e) {} };
function neuZeigen(abVersion){
  if (!VER) return;
  const liste = VER.aenderungen.filter(a => !abVersion || a.version > abVersion);
  document.getElementById("neuListe").innerHTML = (liste.length ? liste : VER.aenderungen).slice(0, 12).map(a =>
    `<div class="neue"><div class="small mute">${a.datum}</div><ul>${a.punkte.map(p => `<li>${p}</li>`).join("")}</ul></div>`).join("");
  modalAuf("mNeu");
}
function updHinweis(art){
  const b = document.getElementById("updBtn");
  if (b.dataset.art === "version") return; // neue Version hat Vorrang
  b.dataset.art = art;
  b.textContent = art === "version" ? "✨ Update verfügbar – neu laden" : "🔄 Neue Analyse – anzeigen";
  b.title = art === "version" ? "Eine neue Version des Dashboards ist da" : "Die Abendanalyse wurde aktualisiert";
  b.hidden = false;
}
async function updPruefen(){
  const [v, t] = await Promise.all([holeVersion(), datenTag()]);
  if (v && VER && v.version !== VER.version) updHinweis("version");
  else if (t && DATA_TAG && t !== DATA_TAG) updHinweis("daten");
  const j = RAW ? await liveLaden() : null; // neue Stundenkurse still übernehmen, ohne neu zu laden
  if (j && j.erstellt > RAW.erstellt && (!LIVE || j.erstellt !== LIVE.erstellt)) { liveSetzen(j); liveZeigen(); }
}
document.getElementById("updBtn").onclick = () => location.reload();
document.getElementById("neuBtn").onclick = () => neuZeigen(null);
(async () => {
  [VER, DATA_TAG] = await Promise.all([holeVersion(), datenTag()]);
  if (VER) { const gesehen = lsGet("mc_version") || "2026-11-17.1"; // erste Einführung: einmal zeigen, was neu ist
    if (gesehen && gesehen < VER.version) neuZeigen(gesehen);
    lsSet("mc_version", VER.version); }
  setInterval(updPruefen, 5 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") updPruefen(); });
})();

// ---------- Einmaliger Hinweis „keine Anlageberatung“ ----------
if (lsGet("mc_hinweis") !== "1") document.getElementById("erstInfo").hidden = false;
document.getElementById("erstOk").onclick = () => { lsSet("mc_hinweis", "1"); document.getElementById("erstInfo").hidden = true; };
