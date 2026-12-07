// ===== Vorschau-Varianten für MarketCompass =====
// Läuft nur auf vorschau.html. Nutzt die Daten, die app.js geladen hat (DATA, RAW, EMPF, showDetail …).
// A: Wellen-Fokus · B: Watchlist-Heatmap · C: Weltkarte · D: Feinschliff (kombinierbar)
(() => {
  const $ = id => document.getElementById(id);
  const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } };
  const q = new URLSearchParams(location.search);
  let modus = (q.get("v") || ls("pv_modus") || "A").toUpperCase();
  let fein = q.has("d") ? q.get("d") === "1" : ls("pv_fein") === "1";
  const per = {B: "tag", C: "tag"};
  const css = n => getComputedStyle(document.body).getPropertyValue(n).trim();
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const kurzSym = s => s.replace(/\.(DE|PA|L|AS|MI|MC|SW|CO|ST|HE|OL|BR|LS|VI|T|HK|KS|KQ|TW|AX|TO|NS|BO|SA)$/, "");
  const vz = x => x == null ? "–" : (x > 0 ? "+" : x < 0 ? "−" : "±") + Math.abs(x).toLocaleString("de-DE", {minimumFractionDigits: 1, maximumFractionDigits: 1}) + " %";
  const reduziert = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------- Umschalter ----------
  function anwenden() {
    ["A", "B", "C"].forEach(v => { $("pv" + v).hidden = modus !== v; });
    document.querySelectorAll("#pvbar [data-v]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === modus)));
    document.body.classList.toggle("pvD", fein);
    $("pvD").checked = fein;
    ls("pv_modus", modus); ls("pv_fein", fein ? "1" : "0");
    if (modus === "A") zeigeA();
    if (modus === "B") zeigeB();
    if (modus === "C") zeigeC();
  }
  document.querySelectorAll("#pvbar [data-v]").forEach(b => b.onclick = () => { modus = b.dataset.v; anwenden(); });
  $("pvD").onchange = e => { fein = e.target.checked; anwenden(); };
  document.querySelectorAll(".pvper").forEach(t => t.addEventListener("click", e => {
    const b = e.target.closest("[data-p]"); if (!b) return;
    per[t.dataset.ziel] = b.dataset.p;
    t.querySelectorAll("[data-p]").forEach(x => x.classList.toggle("on", x === b));
    t.dataset.ziel === "B" ? zeigeB() : zeigeC();
  }));
  let rz; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(anwenden, 200); });

  // Farbskala rot – neutral – grün, Spanne je Zeitraum
  const SPANNE = {tag: 3, woche: 7, monat: 14};
  function farbe(x, p) {
    if (x == null) return css("--panel2");
    const t = Math.max(-1, Math.min(1, x / SPANNE[p]));
    const a = Math.round(18 + Math.abs(t) * 72);
    return `color-mix(in srgb, ${t >= 0 ? "var(--green)" : "var(--red)"} ${a}%, var(--panel2))`;
  }
  function legende(el, p) {
    const s = SPANNE[p];
    el.innerHTML = `<span>${vz(-s)}</span><i class="pvleg-bar"></i><span>${vz(s)}</span><span class="mute">· Klick öffnet die Aktie</span>`;
  }

  // ---------- A: Wellen-Fokus ----------
  let fokus = null; const cache = {};
  function kandidaten() {
    const aus = [];
    (RAW.aufgaben || []).filter(t => t.typ === "kauf").forEach(t => aus.push(t.symbol));
    (EMPF || []).forEach(s => aus.push(typeof s === "string" ? s : s.symbol || (s.a && s.a.symbol)));
    [...DATA].filter(a => a.score >= 0).sort((a, b) => b.score - a.score).slice(0, 6).forEach(a => aus.push(a.symbol));
    (RAW.aufgaben || []).filter(t => t.typ !== "kauf").forEach(t => aus.push(t.symbol));
    return [...new Set(aus)].map(s => DATA.find(a => a.symbol === s)).filter(Boolean).slice(0, 7);
  }
  async function zeigeA() {
    const k = kandidaten(); if (!k.length) return;
    if (!fokus || !k.some(a => a.symbol === fokus)) fokus = k[0].symbol;
    const auf = sym => (RAW.aufgaben || []).find(t => t.symbol === sym);
    $("pvAChips").innerHTML = k.map(a => { const t = auf(a.symbol);
      return `<button type="button" role="tab" aria-selected="${a.symbol === fokus}" data-s="${esc(a.symbol)}">${esc(a.name)}${t ? `<i class="pvdot ${t.typ}"></i>` : ""}</button>`; }).join("");
    $("pvAChips").querySelectorAll("button").forEach(b => b.onclick = () => { fokus = b.dataset.s; zeigeA(); });
    const a = DATA.find(x => x.symbol === fokus), t = auf(fokus);
    $("pvATitel").textContent = a.name;
    const z = a.zone || {};
    $("pvAInfo").innerHTML = `
      <div class="pvA-kurs">${fmt(a.kurs, a.currency)} <span class="${(a.perf && a.perf.tag) >= 0 ? "pos" : "neg"}">${vz(a.perf && a.perf.tag)}</span></div>
      <div class="pvA-status">${esc(a.status)}${t ? ` · <b>${t.typ === "kauf" ? `Heute: Teilkauf ${t.tranche} von 3` : "Heute: verkaufen"}</b>` : ""}</div>
      <dl class="pvA-dl">
        <div><dt>Kaufzone</dt><dd>${fmt(z.unten)} – ${fmt(z.oben)}</dd></div>
        <div><dt>Nachkauf</dt><dd>${fmt(z.nachkauf)}</dd></div>
        <div><dt>Stopp</dt><dd class="neg">${fmt(z.invalidierung)}</dd></div>
        <div><dt>Ziel 1</dt><dd class="pos">${a.ziele && a.ziele.t1 != null ? fmt(a.ziele.t1) : "–"}</dd></div>
      </dl>
      <button type="button" class="btn pvA-mehr">Details öffnen</button>`;
    $("pvAInfo").querySelector(".pvA-mehr").onclick = () => showDetail(a.symbol);
    if (!cache[fokus]) {
      $("pvAChart").innerHTML = '<div class="empty">Chart wird geladen …</div>';
      try { cache[fokus] = await fetch("aktien/" + a.datei).then(r => r.json()); } catch (e) { $("pvAChart").innerHTML = '<div class="empty">Chart nicht verfügbar.</div>'; return; }
      if (fokus !== a.symbol) return;
    }
    zeichneWelle($("pvAChart"), cache[fokus], a);
  }
  function zeichneWelle(el, d, a) {
    const k = (d.kurz && d.kurz.chart) || d.chart || []; if (k.length < 5) { el.innerHTML = '<div class="empty">Zu wenig Kursdaten.</div>'; return; }
    const W = Math.max(320, el.clientWidth), H = W < 600 ? 260 : 360, P = {l: 8, r: 74, t: 26, b: 26};
    const z = (d.kurz && d.kurz.zone) || d.zone || {}, labels = ((d.kurz && d.kurz.welle) || d.welle || {}).labels || [];
    const idx = new Map(k.map((c, i) => [c.time, i]));
    const nahe = date => { if (idx.has(date)) return idx.get(date); let best = 0; k.forEach((c, i) => { if (c.time <= date) best = i; }); return best; };
    const lab = labels.filter(l => l.date >= k[0].time).map(l => ({...l, i: nahe(l.date)}));
    const werte = k.map(c => c.close).concat(lab.map(l => l.price), [z.oben, z.unten].filter(Boolean));
    let lo = Math.min(...werte), hi = Math.max(...werte); const pad = (hi - lo) * .08; lo -= pad; hi += pad;
    const x = i => P.l + i / (k.length - 1) * (W - P.l - P.r), y = v => P.t + (hi - v) / (hi - lo) * (H - P.t - P.b);
    const pfad = k.map((c, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(c.close).toFixed(1)}`).join("");
    const flaeche = `${pfad}L${x(k.length - 1).toFixed(1)},${H - P.b}L${x(0).toFixed(1)},${H - P.b}Z`;
    const letzt = k[k.length - 1].close, inZone = z.unten != null && z.oben != null;
    const linie = (v, cls, txt) => v == null || v < lo || v > hi ? "" : Math.abs(y(v) - y(letzt)) < 14 ? `<line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" class="${cls}"/>` :
      `<line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" class="${cls}"/><text x="${W - P.r + 6}" y="${y(v) + 4}" class="pvA-ax ${cls}">${txt}</text>`;
    const welle = lab.length > 1 ? `<polyline class="pvA-welle" points="${lab.map(l => `${x(l.i).toFixed(1)},${y(l.price).toFixed(1)}`).join(" ")}"/>` +
      lab.map((l, j) => { const oben = j === 0 ? l.price < lab[1].price : l.price >= lab[j - 1].price;
        const rand = x(l.i) > W - P.r - 60;
        return `<g class="pvA-lab"><circle cx="${x(l.i)}" cy="${y(l.price)}" r="4.5"/><text x="${rand ? x(l.i) - 10 : x(l.i)}" y="${rand ? y(l.price) + (oben ? -12 : 4) : y(l.price) + (oben ? -12 : 20)}" ${rand ? 'text-anchor="end"' : ""}>${esc(l.label)}</text></g>`; }).join("") : "";
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Tageschart ${esc(a.name)} mit Wellenzählung und Kaufzone">
      <defs>
        <linearGradient id="pvAfl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".32"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient>
        <linearGradient id="pvAln" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#14b8a6"/><stop offset=".65" stop-color="#3b82f6"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient>
        <filter id="pvAglow" x="-5%" y="-20%" width="110%" height="140%"><feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
      </defs>
      ${inZone ? `<rect x="${P.l}" width="${W - P.l - P.r}" y="${y(z.oben)}" height="${Math.max(2, y(z.unten) - y(z.oben))}" class="pvA-zone"/>
        <text x="${P.l + 8}" y="${y(z.oben) + 15}" class="pvA-zt">Kaufzone</text>` : ""}
      ${linie(z.nachkauf, "pvA-nk", "Nachkauf")}${linie(z.invalidierung, "pvA-stop", "Stopp")}
      <path d="${flaeche}" fill="url(#pvAfl)"/>
      <path d="${pfad}" class="pvA-kurs${reduziert ? "" : " zeichnen"}" stroke="url(#pvAln)" filter="url(#pvAglow)"/>
      ${welle}
      <circle cx="${x(k.length - 1)}" cy="${y(letzt)}" r="6" class="pvA-jetzt${reduziert ? "" : " puls"}"/>
      <text x="${W - P.r + 6}" y="${y(letzt) + 4}" class="pvA-ax pvA-preis">${fmt(letzt)}</text>
      <text x="${P.l}" y="${H - 6}" class="pvA-ax">${k[0].time.split("-").reverse().join(".")}</text>
      <text x="${W - P.r}" y="${H - 6}" class="pvA-ax" text-anchor="end">${k[k.length - 1].time.split("-").reverse().join(".")}</text>
    </svg>`;
    const p = el.querySelector(".pvA-kurs.zeichnen");
    if (p) { const L = p.getTotalLength(); p.style.strokeDasharray = L; p.style.strokeDashoffset = L; requestAnimationFrame(() => { p.style.transition = "stroke-dashoffset 1.4s ease-out"; p.style.strokeDashoffset = 0; }); }
  }

  // ---------- B: Watchlist-Heatmap (Treemap nach Branchen) ----------
  function squarify(items, x, y, w, h) {
    // items: [{wert, ...}] → setzt rect {x,y,w,h}
    const total = items.reduce((s, i) => s + i.wert, 0); if (!total) return;
    const skal = w * h / total, rest = items.map(i => ({...i, fl: i.wert * skal})), aus = [];
    let zeile = [], bx = x, by = y, bw = w, bh = h;
    const schlecht = (z, seite) => { const s = z.reduce((a, i) => a + i.fl, 0), mx = Math.max(...z.map(i => i.fl)), mn = Math.min(...z.map(i => i.fl));
      return Math.max(seite * seite * mx / (s * s), s * s / (seite * seite * mn)); };
    const legen = () => { const s = zeile.reduce((a, i) => a + i.fl, 0);
      if (bw >= bh) { const zw = s / bh; let yy = by; zeile.forEach(i => { const ih = i.fl / zw; aus.push({...i, x: bx, y: yy, w: zw, h: ih}); yy += ih; }); bx += zw; bw -= zw; }
      else { const zh = s / bw; let xx = bx; zeile.forEach(i => { const iw = i.fl / zh; aus.push({...i, x: xx, y: by, w: iw, h: zh}); xx += iw; }); by += zh; bh -= zh; }
      zeile = []; };
    rest.forEach(i => { const seite = Math.min(bw, bh);
      if (!zeile.length || schlecht(zeile.concat(i), seite) <= schlecht(zeile, seite)) zeile.push(i); else { legen(); zeile.push(i); } });
    if (zeile.length) legen();
    return aus;
  }
  function zeigeB() {
    const el = $("pvBMap"), p = per.B, W = el.clientWidth, H = W < 600 ? 640 : Math.round(Math.min(560, W * .42));
    el.style.height = H + "px";
    const gruppen = {};
    DATA.forEach(a => { const s = (a.meta && a.meta.sektor) || "Sonstige"; (gruppen[s] = gruppen[s] || []).push(a); });
    const sek = Object.entries(gruppen).map(([n, xs]) => ({n, xs, wert: xs.length})).sort((a, b) => b.wert - a.wert);
    const blöcke = squarify(sek, 0, 0, W, H) || [];
    let html = "";
    blöcke.forEach(b => {
      const tiles = squarify(b.xs.map(a => ({a, wert: 1})).sort((u, v) => (v.a.perf ? v.a.perf[p] : 0) - (u.a.perf ? u.a.perf[p] : 0)), b.x + 2, b.y + 20, b.w - 4, b.h - 22) || [];
      const schnitt = b.xs.reduce((s, a) => s + ((a.perf && a.perf[p]) || 0), 0) / b.xs.length;
      html += `<div class="pvB-sek" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px"><span>${esc(b.n)} <b class="${schnitt >= 0 ? "pos" : "neg"}">${vz(schnitt)}</b></span></div>`;
      tiles.forEach(t => { const a = t.a, v = a.perf ? a.perf[p] : null, gross = t.w > 30 && t.h > 22, mitWert = t.w > 44 && t.h > 36, auf = (RAW.aufgaben || []).find(x => x.symbol === a.symbol);
        html += `<button type="button" class="pvB-tile${t.w < 60 ? " klein" : ""}" data-s="${esc(a.symbol)}" title="${esc(a.name)} · ${vz(v)} · ${esc(a.status)}"
          style="left:${t.x}px;top:${t.y}px;width:${Math.max(0, t.w - 2)}px;height:${Math.max(0, t.h - 2)}px;background:${farbe(v, p)}">
          ${gross ? `<b>${esc(kurzSym(a.symbol))}</b>${mitWert ? `<span>${vz(v)}</span>` : ""}` : ""}${auf ? `<i class="pvdot ${auf.typ}"></i>` : ""}</button>`; });
    });
    el.innerHTML = html;
    el.querySelectorAll(".pvB-tile").forEach(b => b.onclick = () => showDetail(b.dataset.s));
    const gruen = DATA.filter(a => a.perf && a.perf[p] > 0).length;
    $("pvBSub").textContent = `${gruen} von ${DATA.length} im Plus`;
    legende($("pvBLeg"), p);
    $("pvBLeg").insertAdjacentHTML("beforeend", '<span class="mute">· <i class="pvdot kauf"></i> Kaufaufgabe <i class="pvdot verkauf"></i> Verkaufsaufgabe heute</span>');
  }

  // ---------- C: Weltkarte ----------
  const ISO = {"USA": 840, "Deutschland": 276, "China": 156, "Kanada": 124, "Frankreich": 250, "Großbritannien": 826, "Japan": 392, "Schweiz": 756,
    "Indien": 356, "Australien": 36, "Niederlande": 528, "Südkorea": 410, "Schweden": 752, "Uruguay": 858, "Brasilien": 76, "Dänemark": 208,
    "Spanien": 724, "Taiwan": 158, "Italien": 380, "Norwegen": 578, "Finnland": 246, "Belgien": 56, "Österreich": 40, "Irland": 372, "Israel": 376,
    "Hongkong": 344, "Singapur": 702, "Mexiko": 484, "Argentinien": 32, "Südafrika": 710, "Portugal": 620, "Polen": 616};
  let geo = null, cLand = null;
  const lade = src => new Promise((ok, fehler) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = fehler; document.head.appendChild(s); });
  async function zeigeC() {
    const el = $("pvCMap");
    if (!geo) {
      try {
        await lade("https://cdn.jsdelivr.net/npm/d3-array@3/dist/d3-array.min.js");
        await lade("https://cdn.jsdelivr.net/npm/d3-geo@3/dist/d3-geo.min.js");
        await lade("https://cdn.jsdelivr.net/npm/topojson-client@3/dist/topojson-client.min.js");
        const topo = await fetch("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json").then(r => r.json());
        geo = topojson.feature(topo, topo.objects.countries).features.filter(f => f.id !== "010");
      } catch (e) { el.innerHTML = '<div class="empty">Karte konnte nicht geladen werden.</div>'; return; }
    }
    const p = per.C, laender = {};
    DATA.forEach(a => { const l = (a.meta && a.meta.land) || null; if (!l) return; (laender[l] = laender[l] || []).push(a); });
    const proId = {}; Object.entries(laender).forEach(([l, xs]) => { if (ISO[l] != null) proId[String(ISO[l]).padStart(3, "0")] = {l, xs}; });
    const schnitt = xs => xs.reduce((s, a) => s + ((a.perf && a.perf[p]) || 0), 0) / xs.length;
    const W = el.clientWidth, H = Math.round(W * .5);
    const proj = d3.geoNaturalEarth1().fitExtent([[6, 6], [W - 6, H - 6]], {type: "FeatureCollection", features: geo});
    const pfad = d3.geoPath(proj);
    let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Weltkarte der Watchlist nach Ländern"><path d="${pfad({type: "Sphere"})}" class="pvC-see"/>`;
    geo.forEach(f => { const g = proId[f.id];
      svg += `<path d="${pfad(f)}" class="pvC-land${g ? " hat" : ""}${g && g.l === cLand ? " aktiv" : ""}" ${g ? `data-l="${esc(g.l)}" style="fill:${farbe(schnitt(g.xs), p)}"` : ""}><title>${esc(g ? `${g.l}: ${g.xs.length} Aktien · ${vz(schnitt(g.xs))}` : (f.properties && f.properties.name) || "")}</title></path>`; });
    const bub = [];
    geo.forEach(f => { const g = proId[f.id]; if (!g) return;
      let c = proj(d3.geoCentroid(f)); if (g.l === "USA") c = proj([-98, 39]); if (g.l === "Kanada") c = proj([-100, 56]); if (g.l === "Frankreich") c = proj([2.5, 46.5]);
      if (c) bub.push({g, x: c[0], y: c[1], ox: c[0], oy: c[1], r: (W < 600 ? 6 : 8) + Math.sqrt(g.xs.length) * (W < 600 ? 2 : 2.8)}); });
    for (let it = 0; it < 120; it++) for (let i = 0; i < bub.length; i++) for (let j = i + 1; j < bub.length; j++) {
      const a = bub[i], b = bub[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || .01, min = a.r + b.r + 2;
      if (d < min) { const m = (min - d) / 2, ux = dx / d, uy = dy / d, ga = b.r / (a.r + b.r), gb = a.r / (a.r + b.r);
        a.x -= ux * m * 2 * ga; a.y -= uy * m * 2 * ga; b.x += ux * m * 2 * gb; b.y += uy * m * 2 * gb; } }
    bub.forEach(b => { const weg = Math.hypot(b.x - b.ox, b.y - b.oy) > b.r;
      svg += `<g class="pvC-bub" data-l="${esc(b.g.l)}">${weg ? `<line x1="${b.ox}" y1="${b.oy}" x2="${b.x}" y2="${b.y}" class="pvC-pin"/>` : ""}<circle cx="${b.x}" cy="${b.y}" r="${b.r}"/><text x="${b.x}" y="${b.y + 4}">${b.g.xs.length}</text><title>${esc(b.g.l)}</title></g>`; });
    el.innerHTML = svg + "</svg>";
    el.querySelectorAll("[data-l]").forEach(n => n.addEventListener("click", () => { cLand = n.dataset.l; zeigeC(); }));
    if (!cLand || !laender[cLand]) cLand = Object.keys(laender).sort((a, b) => laender[b].length - laender[a].length)[0];
    const xs = [...laender[cLand]].sort((a, b) => ((b.perf && b.perf[p]) || 0) - ((a.perf && a.perf[p]) || 0));
    $("pvCList").innerHTML = `<h4>${esc(cLand)} <span class="mute small">${xs.length} Aktien · Ø ${vz(schnitt(xs))}</span></h4>
      <div class="pvC-rows">${xs.map(a => `<button type="button" data-s="${esc(a.symbol)}"><span>${esc(a.name)}</span><b class="${(a.perf && a.perf[p]) >= 0 ? "pos" : "neg"}">${vz(a.perf && a.perf[p])}</b></button>`).join("")}</div>
      <p class="small mute">Land antippen, um seine Aktien zu sehen.</p>`;
    $("pvCList").querySelectorAll("[data-s]").forEach(b => b.onclick = () => showDetail(b.dataset.s));
    $("pvCSub").textContent = `${Object.keys(laender).length} Länder`;
    legende($("pvCLeg"), p);
  }

  // Start, sobald app.js die Daten geladen hat
  (function warte(n) { if (typeof DATA !== "undefined" && DATA.length) anwenden(); else if (n < 200) setTimeout(() => warte(n + 1), 100); })(0);
})();
