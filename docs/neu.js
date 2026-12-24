"use strict";
/* MarketCompass – Design „Strömung“ (Vorschau). Ändert nur das Aussehen, keine Daten und keine Berechnungen. */
(() => {
  const ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wurzel = document.documentElement, dunkel = () => wurzel.dataset.theme === "dark";

  // ---------- Die Strömung: ein gedrehtes Band aus feinen Linien, das an der Seite hängt und beim Scrollen mitläuft ----------
  const cv = document.getElementById("strom"), x = cv.getContext("2d");
  const F = [[20, 184, 166], [59, 130, 246], [139, 92, 246]];
  const farbe = t => { t = Math.max(0, Math.min(.9999, t)) * 2; const i = Math.floor(t), f = t - i; return F[i].map((c, k) => Math.round(c + (F[i + 1][k] - c) * f)); };
  let B = 0, H = 0, S = 1, zeit = 0, zuletzt = 0, schmutz = true;
  function masse(){ B = innerWidth; H = innerHeight; S = Math.min(1.5, devicePixelRatio || 1); cv.width = B * S; cv.height = H * S; schmutz = true; }
  function mitte(Y){ return B * (.5 + .34 * Math.sin(Y / 640 + .5 + zeit * .35)); }
  function malen(){
    const hoehe = Math.max(wurzel.scrollHeight, H + 1), sy = scrollY, d = dunkel(), schmal = B < 760, n = schmal ? 20 : 40, breite = Math.max(230, B * (schmal ? .62 : .34));
    x.setTransform(S, 0, 0, S, 0, 0); x.clearRect(0, 0, B, H);
    // weiches Leuchten entlang des Bandes
    for (let Y = Math.floor((sy - 500) / 420) * 420; Y < sy + H + 500; Y += 420) {
      const [r, g, b] = farbe(Y / hoehe), cx = mitte(Y), cy = Y - sy, R = Math.max(420, B * .4);
      const v = x.createRadialGradient(cx, cy, 0, cx, cy, R); v.addColorStop(0, `rgba(${r},${g},${b},${d ? .17 : .2})`); v.addColorStop(1, `rgba(${r},${g},${b},0)`);
      x.fillStyle = v; x.fillRect(cx - R, cy - R, 2 * R, 2 * R);
    }
    const lin = x.createLinearGradient(0, 0, 0, H);
    for (let i = 0; i <= 4; i++) lin.addColorStop(i / 4, `rgb(${farbe((sy + H * i / 4) / hoehe)})`);
    x.strokeStyle = lin; x.lineWidth = 1.1; x.lineJoin = "round";
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1) - .5; x.globalAlpha = (d ? .34 : .42) * (1 - Math.abs(u) * 1.35);
      x.beginPath();
      for (let y = -30; y <= H + 30; y += 18) {
        const Y = y + sy, dreh = Math.sin(Y / 430 + zeit * .9), tiefe = Math.cos(Y / 430 + zeit * .9);
        const px = mitte(Y) + u * breite * dreh + Math.sin(u * 7 + Y / 210 + zeit * 1.7) * 15 * tiefe + u * u * breite * .5 * tiefe;
        y === -30 ? x.moveTo(px, y) : x.lineTo(px, y);
      }
      x.stroke();
    }
    x.globalAlpha = 1;
  }
  const grob = matchMedia("(pointer: coarse)").matches; // am Handy nur beim Scrollen neu zeichnen, das schont den Akku
  function takt(t){
    requestAnimationFrame(takt);
    if (document.hidden || document.body.style.overflow === "hidden") return;
    const lebt = !ruhig && !grob;
    if (!schmutz && (!lebt || t - zuletzt < 33)) return;
    if (lebt) zeit += Math.min(.1, (t - zuletzt) / 1000) * .22;
    zuletzt = t; schmutz = false; malen();
  }
  addEventListener("resize", masse); addEventListener("scroll", () => { schmutz = true; }, {passive: true});
  new MutationObserver(() => { schmutz = true; }).observe(wurzel, {attributes: true, attributeFilter: ["data-theme"]});
  new ResizeObserver(() => { schmutz = true; }).observe(document.body);
  masse(); requestAnimationFrame(takt);

  // ---------- Gleitende Markierung in Umschaltern ----------
  function gleiter(gruppe, aktiv, farbig){
    if (!gruppe || gruppe.querySelector(":scope > .gleit")) return;
    const g = document.createElement("i"); g.className = "gleit still" + (farbig ? " farbe" : ""); g.setAttribute("aria-hidden", "true"); gruppe.prepend(g);
    const setz = () => { const a = gruppe.querySelector(aktiv); g.style.opacity = a ? 1 : 0; if (!a || !a.offsetWidth) return;
      g.style.width = a.offsetWidth + "px"; g.style.height = a.offsetHeight + "px"; g.style.transform = `translate(${a.offsetLeft}px,${a.offsetTop}px)`; };
    setz(); requestAnimationFrame(() => requestAnimationFrame(() => g.classList.remove("still")));
    new MutationObserver(setz).observe(gruppe, {subtree: true, attributes: true, attributeFilter: ["class"]});
    new ResizeObserver(setz).observe(gruppe); if (document.fonts) document.fonts.ready.then(setz);
  }
  gleiter(document.querySelector(".ptabs"), "button.on");
  gleiter(document.querySelector(".toolbar .chips"), ".fbtn.active", true);
  document.querySelectorAll(".seg").forEach(s => gleiter(s, "button.on"));

  // ---------- Stimmungsanzeige: weicher Verlauf statt fünf harter Stücke ----------
  window.gauge = v => {
    const r = 62, cx = 74, cy = 74, w = Math.PI * (1 - v / 100), px = cx + r * Math.cos(w), py = cy - r * Math.sin(w), d = `M${cx - r},${cy} A${r},${r} 0 0 1 ${cx + r},${cy}`;
    return `<svg width="148" height="86" viewBox="0 0 148 86" aria-hidden="true"><defs><linearGradient id="stimV" gradientUnits="userSpaceOnUse" x1="12" y1="0" x2="136" y2="0">
      <stop offset="0" stop-color="var(--g1)"/><stop offset=".27" stop-color="var(--g2)"/><stop offset=".5" stop-color="var(--g3)"/><stop offset=".73" stop-color="var(--g4)"/><stop offset="1" stop-color="var(--g5)"/></linearGradient></defs>
      <path d="${d}" stroke="url(#stimV)" stroke-width="11" stroke-linecap="round" fill="none"/>
      <circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="10" fill="var(--txt)" stroke="var(--bg)" stroke-width="4"/></svg>`;
  };

  // ---------- Balken mit fließenden Übergängen (Watchlist, Chance/Risiko, Analysten) ----------
  function fliessen(b){
    const t = [...b.children].filter(i => i.tagName === "I"); if (t.length < 2 || b.dataset.fl) return; b.dataset.fl = "1";
    const br = t.map(i => parseFloat(i.style.width) || parseFloat(i.style.flexGrow || i.style.flex) || 0), ges = br.reduce((s, v) => s + v, 0); if (!ges) return;
    let p = 0; const st = []; t.forEach((i, k) => { const c = getComputedStyle(i).backgroundColor, a = p / ges * 100, e = (p + br[k]) / ges * 100, h = Math.min(3, (e - a) / 2.2);
      st.push(`${c} ${(k ? a + h : 0).toFixed(1)}%`, `${c} ${(k < t.length - 1 ? e - h : 100).toFixed(1)}%`); p += br[k]; });
    b.style.background = `linear-gradient(90deg,${st.join(",")})`; t.forEach(i => { i.style.background = "transparent"; });
  }
  const BALKEN = ".wlbar,.crvbar,.stack";
  // ---------- Zeitlinie der Termine: Farbe wandert von Türkis nach Blau ----------
  function zeitlinie(){ document.querySelectorAll("#wboard .wday").forEach((t, i) => { t.style.setProperty("--l1", `rgb(${farbe(i / 20)})`); t.style.setProperty("--l2", `rgb(${farbe((i + 1) / 20)})`); }); }

  // ---------- Wellen-Chart: Kaufzone läuft zu den Rändern hin aus ----------
  function zone(){
    const d = document.querySelector("#wfChart defs"); if (!d || d.querySelector("#wfZone")) return;
    d.insertAdjacentHTML("beforeend", `<linearGradient id="wfZone" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#3b82f6" stop-opacity=".06"/><stop offset=".5" stop-color="#3b82f6" stop-opacity=".24"/><stop offset="1" stop-color="#8b5cf6" stop-opacity=".2"/></linearGradient>`);
  }
  const pflege = () => { document.querySelectorAll(BALKEN).forEach(fliessen); zeitlinie(); zone(); gleiter(document.querySelector("#detail .htabs"), "button.on", true); };
  let warte = 0; new MutationObserver(() => { if (!warte) warte = requestAnimationFrame(() => { warte = 0; pflege(); }); }).observe(document.body, {childList: true, subtree: true});
  pflege();

  // ---------- Kerzenchart ohne eigenen Kasten ----------
  const alt = window.drawChart;
  window.drawChart = function(...a){ alt.apply(this, a);
    if (chart) chart.applyOptions({layout: {background: {type: "solid", color: "transparent"}, textColor: cs("--mute"), fontFamily: "Figtree, system-ui, sans-serif", fontSize: 12},
      grid: {vertLines: {visible: false}, horzLines: {color: cs("--haar")}}, rightPriceScale: {borderVisible: false}, timeScale: {borderVisible: false}}); };
  const cs = n => getComputedStyle(document.body).getPropertyValue(n).trim();

  // ---------- Hell/Dunkel blendet weich über ----------
  document.querySelectorAll("[data-theme-set]").forEach(b => { const f = b.onclick; b.onclick = e => document.startViewTransition && !ruhig ? document.startViewTransition(() => f.call(b, e)) : f.call(b, e); });
})();
