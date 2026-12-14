// ---------- ventas ----------
let salesPeriod = store.get("mostrador.salesPeriod") || "30d";
let salesCompare = store.get("mostrador.salesCompare") || "prev"; // prev | year | none
let salesMetric = "total"; // total (importe) | count (número de ventas)
let salesTopMode = "units", salesQ = "", salesSort = "fecha", salesDir = -1, salesLimit = 25;
const salesPeriods = [["today", "Hoy"], ["day", "Por día"], ["7d", "7 días"], ["30d", "30 días"], ["month", "Este mes"], ["all", "Todo"]];
const salesCompares = [["prev", "Período anterior"], ["year", "Año pasado"], ["none", "Sin comparar"]];
const DIA_MS = 86400000;
const dayStart = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
// «Por día»: un solo día completo (por defecto ayer); no se guarda, al volver a abrir empieza otra vez en ayer
const isoDiaLocal = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
let salesDia = isoDiaLocal(addDays(dayStart(new Date()), -1));
const salesDiaFecha = () => { const [y, m, d] = salesDia.split("-").map(Number); return new Date(y, m - 1, d); };
const salesUnDia = () => salesPeriod === "today" || salesPeriod === "day";
function salesDiaNombre(d) {
  const hoy = dayStart(new Date()), dif = Math.round((hoy - dayStart(d)) / DIA_MS);
  const txt = d.toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === hoy.getFullYear() ? undefined : "numeric" });
  return (dif === 0 ? "Hoy, " : dif === 1 ? "Ayer, " : dif === 2 ? "Anteayer, " : "") + txt;
}
const enRango = (n, r) => { const d = new Date(n.fecha); return !Number.isNaN(d.getTime()) && d >= r.start && d <= r.end; };
// el período elegido va desde su primer día hasta este momento
function salesRange() {
  if (salesPeriod === "all") return null;
  if (salesPeriod === "day") { const start = salesDiaFecha(); return { start, end: new Date(addDays(start, 1) - 1), days: 1 }; }
  const now = new Date(), hoy = dayStart(now);
  const start = salesPeriod === "7d" ? addDays(hoy, -6) : salesPeriod === "30d" ? addDays(hoy, -29)
    : salesPeriod === "month" ? new Date(hoy.getFullYear(), hoy.getMonth(), 1) : hoy;
  return { start, end: now, days: Math.round((hoy - start) / DIA_MS) + 1 };
}
// período con el que se compara: mismo largo y hasta el mismo momento (por ejemplo, ayer hasta esta hora),
// para no comparar un día a medias contra uno completo
function salesCompareRange() {
  const r = salesRange();
  if (!r || salesCompare === "none") return null;
  let start;
  if (salesCompare === "year") { start = new Date(r.start); start.setFullYear(start.getFullYear() - 1); }
  else if (salesPeriod === "month") start = new Date(r.start.getFullYear(), r.start.getMonth() - 1, 1);
  else start = addDays(r.start, -r.days);
  let end = new Date(start.getTime() + (r.end - r.start));
  // un mes anterior más corto (febrero) no se mete en el mes siguiente
  if (salesPeriod === "month" && salesCompare === "prev") end = new Date(Math.min(end, new Date(start.getFullYear(), start.getMonth() + 1, 1) - 1));
  const corto = salesCompare === "year" ? "Año pasado" : salesPeriod === "today" ? "Ayer" : salesPeriod === "day" ? "Día anterior" : salesPeriod === "month" ? "Mes anterior" : "Período anterior";
  return { start, end, days: r.days, corto };
}
// el vendedor (sin estadísticas) solo ve las notas que emitió él
function salesEsMia(n) {
  const u = usuarioActual();
  return !!u && (n.vendedorId ? n.vendedorId === u.id : !!n.vendedorNombre && n.vendedorNombre === u.nombre);
}
function salesInPeriod() {
  const r = salesRange();
  const notas = r ? S.notes.filter(n => enRango(n, r)) : [...S.notes];
  return puede("estadisticas.ver") ? notas : notas.filter(salesEsMia);
}
// la fecha más antigua que necesita Ventas con las notas que escucha el equipo (el año pasado se pide aparte)
function salesDesde() {
  const r = salesRange();
  if (!r) return null;
  const cr = salesCompare === "prev" ? salesCompareRange() : null;
  return cr ? cr.start : r.start;
}
// notas del período de comparación; si quedan antes de lo que escucha el equipo, se piden una sola vez por días completos
const salesRangoCache = new Map();
function salesCompareNotes(cr) {
  if (!cr) return null;
  if (!db || !db.notesRango || !notasDesde || cr.start.toISOString() >= notasDesde) return S.notes.filter(n => enRango(n, cr));
  const a = dayStart(cr.start).toISOString(), b = addDays(dayStart(cr.end), 1).toISOString(), key = a + "|" + b;
  let e = salesRangoCache.get(key);
  if (!e) {
    e = { notes: null, error: false };
    salesRangoCache.set(key, e);
    db.notesRango(a, b).then(docs => { e.notes = docs; }).catch(() => { e.error = true; salesRangoCache.delete(key); })
      .then(() => { if (S.view === "ventas") renderVentas(); });
  }
  return e.notes ? e.notes.filter(n => enRango(n, cr)) : e.error ? "error" : "loading";
}
function salesMetrics(notes) {
  const valid = notes.filter(n => n.estado !== "anulada");
  const total = valid.reduce((a, n) => a + n2(n.total), 0);
  return { total, count: valid.length, average: valid.length ? total / valid.length : 0, units: valid.reduce((a, n) => a + n.items.reduce((b, i) => b + itemUnits(i), 0), 0) };
}
// cambio porcentual con flecha; el color lo da la clase (verde sube, rojo baja) y la flecha lo dice sin color
function salesDelta(a, b) {
  if (!b) return a ? { cls: "new", txt: "nuevo" } : null;
  const p = Math.round((a - b) / b * 100);
  return { cls: p > 0 ? "up" : p < 0 ? "down" : "", txt: (p > 0 ? "▲ " : p < 0 ? "▼ " : "= ") + Math.abs(p) + " %" };
}
const deltaHtml = (a, b) => { const d = salesDelta(a, b); return d ? `<span class="delta ${d.cls}">${d.txt}</span>` : ""; };
function salesKpis(notes, prevNotes, cmp) {
  const cur = salesMetrics(notes), prior = Array.isArray(prevNotes) ? salesMetrics(prevNotes) : null;
  const fmt = { total: money, count: qty, average: money, units: qty };
  const context = key => {
    if (!cmp) return salesPeriod === "all" ? "todo el historial" : "sin comparar";
    if (prevNotes === "loading") return "cargando " + cmp.corto.toLowerCase() + "…";
    if (prevNotes === "error") return "sin conexión para comparar";
    if (!prior[key]) return `${cmp.corto}: sin ventas`;
    return `${deltaHtml(cur[key], prior[key])} · ${cmp.corto}: ${fmt[key](prior[key])}`;
  };
  const data = [["Total vendido", money(cur.total), "total"], ["Ventas", qty(cur.count), "count"], ["Ticket promedio", money(cur.average), "average"], ["Unidades vendidas", qty(cur.units), "units"]];
  return `<div class="summary-stats">${data.map(x => `<div class="summary-stat"><span class="summary-stat-label">${x[0]}</span><b class="summary-stat-value">${x[1]}</b><span class="summary-stat-context">${context(x[2])}</span></div>`).join("")}</div>`;
}
// suma las notas emitidas en barras de una hora, un día o una semana desde «start»
function salesSeries(notes, start, length, unit) {
  const paso = unit === "week" ? 7 : 1;
  const bs = Array.from({ length }, (_, i) => ({ total: 0, count: 0, hour: unit === "hour" ? i : null, date: unit === "hour" ? null : addDays(start, i * paso) }));
  notes.forEach(n => {
    if (n.estado === "anulada") return;
    const d = new Date(n.fecha);
    if (Number.isNaN(d.getTime())) return;
    const i = unit === "hour" ? d.getHours() : Math.floor(Math.round((dayStart(d) - start) / DIA_MS) / paso);
    if (i >= 0 && i < length) { bs[i].total = round2(bs[i].total + n2(n.total)); bs[i].count++; }
  });
  return bs;
}
// tope del eje con números redondos; con cantidades, la mitad también es entera
function niceMax(m, enteros) {
  if (m <= 0) return 0;
  const p = 10 ** Math.floor(Math.log10(m));
  const r = (enteros ? [1, 2, 4, 6, 8, 10] : [1, 2, 2.5, 5, 10]).map(k => k * p).find(v => v >= m);
  return enteros ? Math.max(2, r) : r;
}
const salesVal = b => salesMetric === "count" ? b.count : b.total;
const salesFmt = v => salesMetric === "count" ? qty(v) : money(v);
const ventasTxt = n => qty(n) + (n === 1 ? " venta" : " ventas");
function salesWhen(b, unit) {
  if (unit === "hour") return b.hour + ":00 a " + b.hour + ":59";
  if (unit === "week") return "Semana del " + b.date.toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" });
  return b.date.toLocaleDateString("es", { weekday: "short", day: "numeric", month: "short" });
}
function salesTipTxt(b, pb, unit, cmp) {
  let t = salesWhen(b, unit) + "\n" + money(b.total) + " · " + ventasTxt(b.count);
  if (pb) {
    const d = salesDelta(salesVal(b), salesVal(pb));
    t += "\n" + cmp.corto + (unit === "hour" ? "" : " (" + salesWhen(pb, unit) + ")") + ": " + money(pb.total) + " · " + ventasTxt(pb.count) + (d ? "\nCambio: " + d.txt : "");
  }
  return t;
}
function renderSalesChart(notes, prevNotes, cmp) {
  const r = salesRange(), now = new Date();
  let unit = "day", start = r && r.start, length = r ? r.days : 1;
  if (salesUnDia()) { unit = "hour"; length = 24; }
  else if (!r) {
    const fechas = notes.map(n => new Date(n.fecha)).filter(d => !Number.isNaN(d.getTime()));
    start = dayStart(fechas.length ? new Date(Math.min(...fechas)) : now);
    length = Math.round((dayStart(now) - start) / DIA_MS) + 1;
    // en «Todo» con más de 60 días, las barras son semanas que empiezan el lunes
    if (length > 60) { unit = "week"; start = addDays(start, -((start.getDay() + 6) % 7)); length = Math.floor(Math.round((dayStart(now) - start) / DIA_MS) / 7) + 1; }
  }
  let cur = salesSeries(notes, start, length, unit);
  let prev = cmp && Array.isArray(prevNotes) ? salesSeries(prevNotes, dayStart(cmp.start), length, unit) : null;
  if (unit === "hour") {
    // horario visible: de 8 a 20 h, ampliado si hubo ventas fuera de ese rango
    const usadas = [...cur, ...(prev || [])].filter(b => b.count).map(b => b.hour);
    const lo = Math.min(8, ...usadas), hi = Math.max(20, ...usadas);
    cur = cur.slice(lo, hi + 1); prev = prev && prev.slice(lo, hi + 1);
  }
  const trend = salesMetric === "total" && unit !== "hour" && !notasAviso() ? salesTrend(cur, unit === "week") : null;
  const max = Math.max(0, ...cur.map(salesVal), ...(prev || []).map(salesVal), trend ? trend.max : 0);
  const tope = niceMax(max, salesMetric === "count");
  const alto = v => tope ? (v / tope * 100).toFixed(2) + "%" : "0";
  const cada = unit === "hour" ? 2 : cur.length <= 10 ? 1 : Math.ceil(cur.length / 8);
  const bars = cur.map((b, i) => {
    const pb = prev && prev[i], v = salesVal(b);
    return `<div class="sales-bar-col"${unit === "day" && b.count ? ` data-sales-fecha="${isoDiaLocal(b.date)}" role="button" tabindex="0"` : ""} data-tip="${esc(salesTipTxt(b, pb, unit, cmp))}">${pb && salesVal(pb) ? `<div class="sales-bar prev" style="height:${alto(salesVal(pb))}"></div>` : ""}<div class="sales-bar${v ? "" : " zero"}" style="${v ? "height:" + alto(v) : ""}"></div></div>`;
  }).join("");
  const labels = cur.map((b, i) => `<span>${i % cada === 0 || i === cur.length - 1 && cur.length <= 10 ? esc(unit === "hour" ? b.hour + ":00" : b.date.toLocaleDateString("es", { day: "2-digit", month: "short" })) : ""}</span>`).join("");
  const ancho = Math.max(600, cur.length * (unit === "hour" ? 24 : 12));
  const titulo = unit === "hour" ? "Ventas por hora" : unit === "week" ? "Ventas por semana" : "Ventas por día";
  const sinVentas = !cur.some(b => b.count) && !(prev || []).some(b => b.count);
  const leyenda = [
    `<span><i></i>${salesPeriod === "today" ? "Hoy" : salesPeriod === "day" ? esc(r.start.toLocaleDateString("es", { weekday: "short", day: "numeric", month: "short" })) : "Este período"}</span>`,
    prev ? `<span><i class="prev"></i>${esc(cmp.corto)}</span>` : "",
    trend ? `<span><i class="line"></i>Tendencia</span>` : "",
  ].join("");
  const espera = cmp && prevNotes === "loading" ? `<p class="muted sales-note">Cargando ${esc(cmp.corto.toLowerCase())}…</p>` : cmp && prevNotes === "error" ? `<p class="muted sales-note">Sin conexión: no se pudo traer ${esc(cmp.corto.toLowerCase())} para comparar.</p>` : "";
  return `<section class="dash-card dash-wide"><div class="dash-heading sales-head"><h2>${titulo}</h2>
      <span class="sales-top-toggle" role="group" aria-label="Qué medir"><button data-sales-metric="total" aria-pressed="${salesMetric === "total"}">Importe</button><button data-sales-metric="count" aria-pressed="${salesMetric === "count"}">N.º de ventas</button></span></div>
    ${sinVentas ? `<div class="sales-empty">Aún no hay ventas en este período. <button class="btn primary" data-view="venta">Nueva venta</button></div>` : `
    <div class="sales-legend sales-legend-top">${leyenda}</div>
    <div class="sales-chart-wrap"><div class="sales-chart${prev ? " compara" : ""}" style="grid-template-columns:64px minmax(${ancho}px,1fr)">
      <div class="sales-axis"><span>${salesFmt(tope)}</span><span>${salesFmt(tope / 2)}</span><span>${salesFmt(0)}</span></div>
      <div class="sales-plot" role="img" aria-label="${esc(titulo)}. El detalle de cada venta está en la tabla de abajo.">${bars}${trend && tope ? trendSvg(trend, cur.length, tope) : ""}</div>
    </div><div class="sales-xlabels" style="min-width:${ancho + 64}px">${labels}</div></div>
    ${espera}
    ${trend ? `<p class="sales-trend"><b>${esc(trend.title)}</b>${esc(trend.change)}${trend.restNote ? `<small>${esc(trend.restNote)}</small>` : ""}</p>` : ""}`}
  </section>`;
}
// qué días de la semana se vende más, comparado con el otro período
function renderWeekdays(notes, prevNotes, cmp) {
  if (salesUnDia()) return "";
  const dias = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"], largos = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
  const sumar = list => {
    const a = dias.map(() => ({ total: 0, count: 0 }));
    list.forEach(n => {
      if (n.estado === "anulada") return;
      const d = new Date(n.fecha);
      if (Number.isNaN(d.getTime())) return;
      const x = a[(d.getDay() + 6) % 7]; x.total = round2(x.total + n2(n.total)); x.count++;
    });
    return a;
  };
  const cur = sumar(notes), prev = cmp && Array.isArray(prevNotes) ? sumar(prevNotes) : null;
  if (!cur.some(b => b.count)) return "";
  const tope = Math.max(1, ...cur.map(salesVal), ...(prev || []).map(salesVal));
  const mejor = cur.reduce((m, b, i) => salesVal(b) > salesVal(cur[m]) ? i : m, 0);
  const cols = cur.map((b, i) => {
    const pb = prev && prev[i], d = pb ? salesDelta(salesVal(b), salesVal(pb)) : null;
    const tip = largos[i][0].toUpperCase() + largos[i].slice(1) + "\n" + money(b.total) + " · " + ventasTxt(b.count) + (pb ? "\n" + cmp.corto + ": " + money(pb.total) + " · " + ventasTxt(pb.count) + (d ? "\nCambio: " + d.txt : "") : "");
    const barra = (v, cls) => `<i class="${cls}${v ? "" : " zero"}" style="${v ? "height:" + (v / tope * 100).toFixed(2) + "%" : ""}"></i>`;
    return `<div class="wk-col${prev ? " compara" : ""}" data-tip="${esc(tip)}">${barra(salesVal(b), "")}${prev ? barra(salesVal(pb), "prev") : ""}</div>`;
  }).join("");
  return `<section class="dash-card"><div class="dash-heading"><h2>Por día de la semana</h2><span class="dash-subtitle">mejor día: ${largos[mejor]} (${salesFmt(salesVal(cur[mejor]))})</span></div>
    ${prev ? `<div class="sales-legend sales-legend-top"><span><i></i>Este período</span><span><i class="prev"></i>${esc(cmp.corto)}</span></div>` : ""}
    <div class="wk-chart">${cols}</div><div class="wk-labels">${dias.map(d => `<span>${d}</span>`).join("")}</div></section>`;
}
// cada medio de pago tiene siempre el mismo color, por su lugar en la lista y no por cuánto vendió
const pagoColor = label => { const i = MEDIOS_PAGO.indexOf(label); return i >= 0 && i < 5 ? `var(--c${i + 1})` : "var(--c-otro)"; };
function renderPagos(notes, prevNotes, cmp) {
  const rows = pagoResumen(notes);
  if (!rows.length) return "";
  const prior = cmp && Array.isArray(prevNotes) ? new Map(pagoResumen(prevNotes).map(d => [d.label, d])) : null;
  const total = rows.reduce((a, d) => a + d.total, 0) || 1;
  const pct = d => Math.round(d.total / total * 100);
  const stack = rows.filter(d => d.total > 0).map(d => `<span style="flex-grow:${d.total};background:${pagoColor(d.label)}" data-tip="${esc(d.label + "\n" + money(d.total) + " · " + pct(d) + " %\n" + qty(d.count) + (d.count === 1 ? " nota" : " notas"))}"></span>`).join("");
  const filas = rows.map(d => `<tr class="ver-fila" data-ver-pago="${esc(d.label)}" data-tip="${esc(d.label + ": " + money(d.total) + "\nToca para ver estas ventas")}"><td><i class="sw" style="background:${pagoColor(d.label)}"></i>${esc(d.label)}</td><td class="num">${money(d.total)}</td><td class="num">${pct(d)} %</td><td class="num notas">${qty(d.count)}</td>${prior ? `<td class="num">${deltaHtml(d.total, prior.get(d.label)?.total || 0) || "—"}</td>` : ""}</tr>`).join("");
  return `<section class="dash-card"><div class="dash-heading"><h2>Por medio de pago</h2><span class="dash-subtitle">sin contar anuladas</span></div>
    <div class="pay-stack" role="img" aria-label="Reparto por medio de pago; los montos están en la tabla">${stack}</div>
    <div class="pay-wrap"><table class="pay-table"><thead><tr><th>Medio</th><th class="num">Importe</th><th class="num">%</th><th class="num notas">Notas</th>${prior ? `<th class="num" title="${esc("Cambio vs. " + cmp.corto.toLowerCase())}">Cambio</th>` : ""}</tr></thead><tbody>${filas}</tbody></table></div></section>`;
}
// cuánto vendió cada persona, según quién emitió la nota (mismo diseño que «Por medio de pago»)
function vendedoresResumen(notes) {
  const m = new Map();
  notes.filter(n => n.estado !== "anulada").forEach(n => {
    const label = n.vendedorNombre || "Sin registrar", d = m.get(label) || { label, count: 0, total: 0, und: 0 };
    d.count++; d.total = round2(d.total + n2(n.total)); d.und += n.items.reduce((a, i) => a + n2(i.cant), 0);
    m.set(label, d);
  });
  return [...m.values()].sort((a, b) => b.total - a.total);
}
function renderVendedores(notes, prevNotes, cmp) {
  const rows = vendedoresResumen(notes);
  if (!rows.length) return "";
  const prior = cmp && Array.isArray(prevNotes) ? new Map(vendedoresResumen(prevNotes).map(d => [d.label, d])) : null;
  const total = rows.reduce((a, d) => a + d.total, 0) || 1;
  const pct = d => Math.round(d.total / total * 100);
  const color = i => i < 5 ? `var(--c${i + 1})` : "var(--c-otro)";
  const cambio = d => `<td class="num">${deltaHtml(d.total, prior.get(d.label)?.total || 0) || "—"}</td>`;
  const stack = rows.filter(d => d.total > 0).map((d, i) => `<span style="flex-grow:${d.total};background:${color(i)}" data-tip="${esc(d.label + "\n" + money(d.total) + " · " + pct(d) + " %\n" + qty(d.count) + (d.count === 1 ? " venta" : " ventas"))}"></span>`).join("");
  const filas = rows.map((d, i) => `<tr class="ver-fila" data-ver-vendedor="${esc(d.label)}" data-tip="${esc(d.label + ": " + money(d.total) + "\nToca para ver sus ventas")}"><td><i class="sw" style="background:${color(i)}"></i>${esc(d.label)}</td><td class="num">${money(d.total)}</td><td class="num">${pct(d)} %</td><td class="num">${qty(d.count)}</td><td class="num notas">${qty(d.und)}</td>${prior ? cambio(d) : ""}</tr>`).join("");
  const titulo = salesPeriod === "today" ? "Ventas de hoy por vendedor" : salesPeriod === "day" ? "Ventas del día por vendedor" : "Por vendedor";
  return `<section class="dash-card sales-sellers"><div class="dash-heading"><h2>${titulo}</h2><span class="dash-subtitle">según quién emitió la nota · sin contar anuladas</span></div>
    <div class="pay-stack" role="img" aria-label="Reparto por vendedor; los montos están en la tabla">${stack}</div>
    <div class="pay-wrap"><table class="pay-table"><thead><tr><th>Vendedor</th><th class="num">Vendido</th><th class="num">%</th><th class="num">Ventas</th><th class="num notas">Unidades</th>${prior ? `<th class="num" title="${esc("Cambio vs. " + cmp.corto.toLowerCase())}">Cambio</th>` : ""}</tr></thead><tbody>${filas}</tbody></table></div></section>`;
}
// Parábola de tendencia: ajuste por mínimos cuadrados y = a + b·x + c·x² sobre las ventas de cada barra
// (x de 0 a 1). Describe el período, no predice. Diseñada junto con Codex.
function salesTrend(buckets, weekly) {
  const n = buckets.length;
  if (salesUnDia() || n < 5) return null;
  // un día de la semana sin ninguna venta en todo el período se toma como día de descanso y no cuenta
  let rest = [];
  if (!weekly) {
    const byDay = new Map();
    buckets.forEach(b => { const k = b.date.getDay(), e = byDay.get(k) || { n: 0, sold: 0 }; e.n++; if (b.total) e.sold++; byDay.set(k, e); });
    rest = [...byDay].filter(([, e]) => e.n >= 2 && !e.sold).map(([k]) => k);
  }
  const pts = buckets.map((b, i) => ({ x: i / (n - 1), y: b.total, day: b.date && b.date.getDay() })).filter(p => !rest.includes(p.day));
  if (pts.length < 5 || pts.filter(p => p.y > 0).length < 3) return null;
  // ecuaciones normales 3 × 3 resueltas por Cramer
  const sx = k => pts.reduce((a, p) => a + p.x ** k, 0), sxy = k => pts.reduce((a, p) => a + p.x ** k * p.y, 0);
  const [s0, s1, s2, s3, s4] = [0, 1, 2, 3, 4].map(sx), [t0, t1, t2] = [0, 1, 2].map(sxy);
  const det3 = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const M = [[s0, s1, s2], [s1, s2, s3], [s2, s3, s4]], D = det3(M);
  if (!D) return null;
  const solve = col => det3(M.map((r, i) => r.map((v, j) => j === col ? [t0, t1, t2][i] : v))) / D;
  const a = solve(0), b = solve(1), c = solve(2);
  const f = x => a + b * x + c * x * x;
  const mean = t0 / pts.length;
  const ssTot = pts.reduce((acc, p) => acc + (p.y - mean) ** 2, 0), ssRes = pts.reduce((acc, p) => acc + (p.y - f(p.x)) ** 2, 0);
  const r2 = ssTot ? 1 - ssRes / ssTot : 1;
  // pendientes medidas en todo el período (cuánto cambiaría la venta de punta a punta a ese ritmo),
  // comparadas con el 15 % del promedio (mínimo S/ 1, para no exagerar con montos chicos)
  const step = 1 / (n - 1), tol = 0.15 * Math.max(mean, 1);
  const startSlope = b, endSlope = b + 2 * c, bend = Math.abs(2 * c) >= 2 * tol; // "acelera / se frena" solo si se nota
  const curve = Array.from({ length: 61 }, (_, i) => f(i / 60)), flat = Math.max(...curve) - Math.min(...curve) < tol;
  const xv = c ? -b / (2 * c) : -1;
  const turn = xv > step / 2 && xv < 1 - step / 2 && Math.sign(startSlope) !== Math.sign(endSlope) && Math.abs(startSlope) >= tol;
  // la parábola siempre "vuelve": si después del pico o del valle cambia poco, se dice que se mantiene
  const settled = turn && Math.abs(f(1) - f(xv)) < 2 * tol;
  const vDate = turn ? buckets[Math.round(xv * (n - 1))].date : null;
  const when = vDate ? (weekly ? "la semana del " : "el ") + vDate.toLocaleDateString("es", { day: "numeric", month: "long" }) : "";
  const around = when.replace(/^el /, "del ").replace(/^la /, "de la ");
  let title;
  // una línea casi plana es "estable" aunque el R² sea bajo (sin tendencia no hay nada que explicar)
  if (flat) title = "Las ventas se mantienen estables.";
  else if (r2 < 0.3) title = "Las ventas cambian mucho de un " + (weekly ? "período" : "día") + " a otro; la línea es solo una guía.";
  else if (Math.abs(endSlope) < tol || settled) title = turn ? (startSlope > 0 ? `Subieron hasta ${when} y ahora se mantienen.` : `Bajaron hasta ${when} y ahora se mantienen.`)
    : Math.abs(startSlope) >= tol ? (startSlope > 0 ? "Las ventas subieron y ahora se mantienen." : "Las ventas bajaron y ahora se mantienen.") : "Las ventas se mantienen estables.";
  else if (endSlope > 0) title = turn ? `Venían bajando, tocaron su punto más bajo alrededor ${around} y ya se están recuperando.` : !bend ? "Las ventas van subiendo." : c > 0 ? "Las ventas van subiendo y cada vez más rápido." : "Las ventas suben, pero cada vez más lento.";
  else title = turn ? `Llegaron a su punto más alto alrededor ${around} y ahora van bajando.` : !bend ? "Las ventas van bajando." : c < 0 ? "Las ventas van bajando y cada vez más rápido." : "Las ventas bajan, pero cada vez más lento.";
  const from = Math.max(0, f(0)), to = Math.max(0, f(1)), per = weekly ? "por semana" : "por día";
  const change = !flat && r2 >= 0.3 && Math.abs(to - from) >= tol ? `La línea pasó de unos ${money(from)} a ${money(to)} ${per}.` : "";
  const plural = d => /s$/.test(d) ? d : d + "s";
  const restNames = rest.sort((x, y) => (x + 6) % 7 - (y + 6) % 7).map(k => plural(new Date(2024, 0, 7 + k).toLocaleDateString("es", { weekday: "long" })));
  const restNote = restNames.length ? `No se cuentan los ${restNames.length > 1 ? restNames.slice(0, -1).join(", los ") + " ni los " + restNames.at(-1) : restNames[0]}: no hubo ventas en ninguno de esos días (seguramente la tienda no abre).` : "";
  const samples = Array.from({ length: 61 }, (_, i) => i / 60);
  return { f, title, change, restNote, max: Math.max(...samples.map(x => Math.max(0, f(x)))), samples };
}
function trendSvg(trend, n, top) {
  const d = trend.samples.map((x, i) => `${i ? "L" : "M"}${(x * (n - 1) + 0.5).toFixed(3)} ${(top - Math.min(top, Math.max(0, trend.f(x)))).toFixed(2)}`).join(" ");
  return `<svg class="sales-trend-svg" viewBox="0 0 ${n} ${top}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" vector-effect="non-scaling-stroke"/></svg>`;
}
function salesTopData(notes) {
  const products=new Map(),variants=new Map(),categories=new Map();
  notes.filter(n=>n.estado!=="anulada").forEach(n=>n.items.forEach(i=>{const p=S.products.find(x=>x.id===i.productId),savedName=i.variantId?String(i.nombre||"").replace(/\s+–\s+[^–]*$/,""):i.nombre,name=p?p.nombre:savedName,key=i.productId||name,units=n2(i.cant),amount=units*n2(i.precio);if(!products.has(key))products.set(key,{label:name,units:0,amount:0});products.get(key).units+=units;products.get(key).amount+=amount;if(i.variantId){const v=(p?.variantes||[]).find(x=>x.id===i.variantId),size=i.talla||v?.talla||"Sin talla",color=i.color||v?.color||"Sin color",vk=key+size+color;if(!variants.has(vk))variants.set(vk,{label:`${name} – ${size} / ${color}`,value:0});variants.get(vk).value+=units;}else{const cat=p?.categoria||"Sin categoría";categories.set(cat,(categories.get(cat)||0)+units);}}));
  const top=[...products].map(([key,x])=>({...x,key,value:salesTopMode==="units"?x.units:x.amount})).sort((a,b)=>b.value-a.value).slice(0,10), detail=variants.size?[...variants.values()].sort((a,b)=>b.value-a.value).slice(0,8):[...categories].map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value).slice(0,8);
  return {top,detail,variants:variants.size>0,products};
}
function renderTopProducts(notes, prevNotes, cmp) {
  const data = salesTopData(notes), prior = cmp && Array.isArray(prevNotes) ? salesTopData(prevNotes).products : null;
  const empty = `<div class="sales-empty">Aún no hay ventas en este período. <button class="btn primary" data-view="venta">Nueva venta</button></div>`;
  const tope = Math.max(1, ...data.top.map(y => y.value)), topeDet = Math.max(1, ...data.detail.map(y => y.value));
  const productRows = data.top.map((x, i) => {
    const p = prior && prior.get(x.key), pv = p ? (salesTopMode === "units" ? p.units : p.amount) : 0;
    const tip = x.label + "\n" + qty(x.units) + " und · " + money(x.amount) + (prior ? "\n" + cmp.corto + ": " + (p ? qty(p.units) + " und · " + money(p.amount) : "sin ventas") : "");
    return `<div class="bar-row" data-tip="${esc(tip)}"><span class="bar-label"><span class="rank">${i + 1}.</span>${esc(x.label)}</span><span class="bar-track"><span class="bar s1" style="width:calc((100% - ${prior ? 15 : 11}em) * ${(x.value / tope).toFixed(4)})"></span><span class="bar-val num">${qty(x.units)} und · ${money(x.amount)}${prior ? " " + deltaHtml(x.value, pv) : ""}</span></span></div>`;
  }).join("");
  const detailRows = data.detail.map((x, i) => `<div class="bar-row" data-tip="${esc(x.label + "\n" + qty(x.value) + " und")}"><span class="bar-label"><span class="rank">${i + 1}.</span>${esc(x.label)}</span><span class="bar-track"><span class="bar s1" style="width:calc((100% - 5em) * ${(x.value / topeDet).toFixed(4)})"></span><span class="bar-val num">${qty(x.value)} und</span></span></div>`).join("");
  return `<div class="dash-grid"><section class="dash-card"><div class="dash-heading"><h2>Productos más vendidos</h2><span class="sales-top-toggle"><button data-sales-mode="units" aria-pressed="${salesTopMode === "units"}">Unidades</button><button data-sales-mode="amount" aria-pressed="${salesTopMode === "amount"}">Ingresos</button></span>${prior ? `<span class="dash-subtitle">cambio vs. ${esc(cmp.corto.toLowerCase())}</span>` : ""}</div>${productRows ? `<div class="bars">${productRows}</div>` : empty}</section><section class="dash-card"><div class="dash-heading"><h2>Tallas y colores más vendidos</h2><span class="dash-subtitle">${data.variants ? "por unidades" : "por categoría · unidades"}</span></div>${detailRows ? `<div class="bars">${detailRows}</div>` : empty}</section></div>`;
}
function renderSalesTable(notes) {
  const query=norm(salesQ),rows=notes.filter(n=>!query||norm([folioTxt(n.folio),n.cliente,n.pago,n.vendedorNombre,...n.items.map(i=>i.nombre)].join(" ")).includes(query));
  rows.sort((a,b)=>{
    let v=0;
    if(salesSort==="folio")v=n2(a.folio)-n2(b.folio);
    else if(salesSort==="cliente")v=String(a.cliente||"").localeCompare(String(b.cliente||""),"es");
    else if(salesSort==="total")v=n2(a.total)-n2(b.total);
    else if(salesSort==="productos")v=a.items.map(i=>i.nombre).join(" ").localeCompare(b.items.map(i=>i.nombre).join(" "),"es");
    else if(salesSort==="unidades")v=a.items.reduce((x,i)=>x+n2(i.cant),0)-b.items.reduce((x,i)=>x+n2(i.cant),0);
    else if(salesSort==="pago")v=String(a.pago||PAGO_SIN_DATO).localeCompare(String(b.pago||PAGO_SIN_DATO),"es");
    else if(salesSort==="vendedor")v=String(a.vendedorNombre||"").localeCompare(String(b.vendedorNombre||""),"es");
    else if(salesSort==="estado")v=String(a.estado||"").localeCompare(String(b.estado||""),"es");
    else v=new Date(a.fecha)-new Date(b.fecha);
    return v*salesDir;
  });
  const shown=rows.slice(0,salesLimit), columns=[["fecha","Fecha y hora"],["folio","N.º"],["cliente","Cliente"],["productos","Productos"],["unidades","Unidades"],["total","Total"],["pago","Medio de pago"],["vendedor","Vendedor"],["estado","Estado"]];
  const body=shown.map(n=>{const summary=n.items.map(i=>{
    // el nombre de la línea ya trae " – talla / color" desde Nueva venta; solo se agrega si falta
    const variant=[i.talla,i.color].filter(Boolean).join(" / ");
    const name=i.nombre||"Producto";
    return `${name}${variant&&!name.includes(variant)?` – ${variant}`:""} ×${qty(i.cant)}`;
  }).join(", "),units=n.items.reduce((a,i)=>a+n2(i.cant),0),voided=n.estado==="anulada";return `<tr data-sales-note="${esc(n.id)}"><td class="${voided?"voided":""}">${esc(fmtDate(n.fecha))}</td><td class="${voided?"voided":""}">${esc(folioTxt(n.folio))}</td><td class="${voided?"voided":""}">${esc(n.cliente||"Público en general")}</td><td class="${voided?"voided":""}" title="${esc(summary)}"><span class="sales-summary">${esc(summary)}</span></td><td class="num ${voided?"voided":""}">${qty(units)}</td><td class="num ${voided?"voided":""}">${money(n.total)}</td><td class="${voided?"voided":""}">${esc(n.pago||PAGO_SIN_DATO)}</td><td class="${voided?"voided":""}">${esc(n.vendedorNombre||"—")}</td><td><span class="chip ${voided?"out":""}">${voided?"Anulada":"Emitida"}</span></td></tr>`;}).join("");
  // las anuladas se muestran en la tabla pero no suman, igual que en los indicadores
  const units=notes.reduce((a,n)=>a+(n.estado==="anulada"?0:n.items.reduce((b,i)=>b+n2(i.cant),0)),0),total=notes.reduce((a,n)=>a+(n.estado==="anulada"?0:n2(n.total)),0);
  return `<div class="toolbar"><h2 style="margin-right:auto">Todas las ventas</h2><input class="grow" type="search" id="salesSearch" placeholder="Buscar cliente, folio o producto" value="${esc(salesQ)}"><button class="btn" id="salesExport">Exportar Excel</button></div><div class="summary-table-wrap"><table class="summary-table sales-table"><thead><tr>${columns.map(([key,title])=>`<th><button data-sales-sort="${key}">${title}${salesSort===key?(salesDir===1?" ↑":" ↓"):""}</button></th>`).join("")}</tr></thead><tbody>${body||`<tr><td colspan="9" class="sales-empty">Aún no hay ventas en este período. <button class="btn primary" data-view="venta">Nueva venta</button></td></tr>`}</tbody><tfoot><tr><td colspan="4">Totales del período</td><td class="num">${qty(units)}</td><td class="num">${money(total)}</td><td colspan="3"></td></tr></tfoot></table></div>${shown.length<rows.length?`<div class="toolbar" style="justify-content:center;margin-top:12px"><button class="btn" id="salesMore">Mostrar más</button></div>`:""}`;
}
// «Mis ventas» (vendedora sin estadísticas): sus propias ventas, una por una, con cada producto
const misPeriods = [["today", "Hoy"], ["7d", "7 días"], ["30d", "30 días"], ["month", "Este mes"]];
let misPeriod = store.get("mostrador.misPeriod") || "today", misAbiertas = new Map(); // id → abierta o cerrada (las de hoy empiezan abiertas)
if (!misPeriods.some(([k]) => k === misPeriod)) misPeriod = "today";
function misVentaHtml(n, admin = false) {
  const anulada = n.estado === "anulada", d = new Date(n.fecha), hoy = d.toDateString() === new Date().toDateString();
  const cuando = (hoy ? "Hoy" : d.toLocaleDateString("es", { weekday: "short", day: "numeric", month: "short" })) + ", " + d.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  const lineas = (n.items || []).filter(i => i.nombre !== "Descuento" || n2(i.precio) >= 0);
  const desc = (n.items || []).filter(i => i.nombre === "Descuento" && n2(i.precio) < 0).reduce((a, i) => a + n2(i.precio) * n2(i.cant || 1), 0);
  const und = lineas.reduce((a, i) => a + n2(i.cant), 0);
  const pagos = Array.isArray(n.pagos) && n.pagos.length ? n.pagos.map(p => esc(p.medio) + " " + money(p.monto)).join(" + ") : esc(n.pago || PAGO_SIN_DATO);
  const comp = n.comprobante && typeof compNumTxt === "function" ? (typeof COMP_TIPOS !== "undefined" && COMP_TIPOS[compTipoDe(n.comprobante)] ? COMP_TIPOS[compTipoDe(n.comprobante)].corto + " " : "") + compNumTxt(n.comprobante) : "";
  const abierta = misAbiertas.has(n.id) ? misAbiertas.get(n.id) : admin ? misAbrirTodas && !anulada : hoy && !anulada;
  return `<details class="mis-venta${anulada ? " anulada" : ""}" data-mis-venta="${esc(n.id)}"${abierta ? " open" : ""}>
    <summary><span class="mis-cuando">${esc(cuando)}</span><span class="mis-folio">${esc(folioTxt(n.folio))}${comp ? " · " + esc(comp) : ""}</span><span class="mis-cli">${esc(n.cliente || "Público en general")}</span>${admin ? `<span class="mis-vend">${esc(n.vendedorNombre || "Sin vendedor")}</span><span class="mis-pago">${esc(n.pago || PAGO_SIN_DATO)}</span>` : ""}<b class="mis-tot num">${money(n.total)}</b>${anulada ? `<span class="chip out">Anulada</span>` : ""}</summary>
    <table class="mis-items"><thead><tr><th>Producto</th><th class="num">Cant.</th><th class="num mis-pu">Precio</th><th class="num">Importe</th></tr></thead><tbody>
      ${lineas.map(i => `<tr><td>${esc(i.nombre || "Producto")}<small class="mis-pu-m">${money(i.precio)} c/u</small></td><td class="num">${qty(i.cant)}${i.unidad && i.unidad !== "und" ? " " + esc(i.unidad) : ""}</td><td class="num mis-pu">${money(i.precio)}</td><td class="num">${money(n2(i.precio) * n2(i.cant))}</td></tr>`).join("")}
      ${desc ? `<tr class="mis-desc"><td colspan="2">Descuento</td><td class="mis-pu"></td><td class="num">${money(desc)}</td></tr>` : ""}
    </tbody><tfoot><tr><td>Total</td><td class="num">${qty(und)}</td><td class="mis-pu"></td><td class="num">${money(n.total)}</td></tr></tfoot></table>
    <div class="mis-datos">
      <div><span>Pago</span><b>${pagos}${n.yapeNombre ? ` · Yape de ${esc(n.yapeNombre)}` : ""}</b></div>
      ${n.doc ? `<div><span>Documento</span><b>${esc(n.doc)}</b></div>` : ""}
      ${n.recibido != null && n2(n.recibido) > 0 ? `<div><span>Recibido / vuelto</span><b>${money(n.recibido)} / ${money(n.vuelto || 0)}</b></div>` : ""}
      ${n.obs ? `<div><span>Observación</span><b>${esc(n.obs)}</b></div>` : ""}
      ${(hoy || admin) && !anulada ? `<div class="mis-acc"><button class="btn sm" data-sales-note="${esc(n.id)}">Ver nota e imprimir</button></div>` : ""}
    </div>
  </details>`;
}
let misAbrirTodas = false; // detalle del día (administrador): empiezan cerradas salvo que se pida abrir todas
function misVentasHtml(notes, admin = false) {
  const q = norm(salesQ);
  const rows = notes.filter(n => !q || norm([folioTxt(n.folio), n.cliente, n.doc, n.pago, n.vendedorNombre, n.comprobante && compNumTxt(n.comprobante), ...(n.items || []).map(i => i.nombre)].join(" ")).includes(q))
    .sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
  const shown = rows.slice(0, salesLimit);
  return `<section class="dash-card mis-ventas"><div class="toolbar"><div class="dash-heading" style="margin-right:auto"><h2>${admin ? "Detalle de ventas del día" : "Detalle de mis ventas"}</h2><span class="dash-subtitle">${qty(rows.length)} ${rows.length === 1 ? "venta" : "ventas"} · toca una para ver o esconder sus productos</span></div><input class="grow" type="search" id="salesSearch" placeholder="Buscar cliente, nota, ${admin ? "vendedor " : ""}o producto" value="${esc(salesQ)}">${admin && rows.length ? `<button class="btn" id="misAbrirTodas">${misAbrirTodas ? "Cerrar todas" : "Abrir todas"}</button>` : ""}${admin && puede("datos.exportar") ? `<button class="btn" id="salesExport">Exportar Excel</button>` : ""}</div>
    ${shown.length ? shown.map(n => misVentaHtml(n, admin)).join("") : `<div class="sales-empty">${q ? "Ninguna venta coincide con la búsqueda." : admin ? "No hubo ventas este día." : "Aún no tienes ventas en este período."} <button class="btn primary" data-view="venta">Nueva venta</button></div>`}
    ${shown.length < rows.length ? `<div class="toolbar" style="justify-content:center;margin-top:12px"><button class="btn" id="salesMore">Mostrar más</button></div>` : ""}</section>`;
}
// administrador, períodos de varios días: una fila por fecha; «Ver detalle» abre ese día en «Por día»
function salesPorFechaHtml(notes) {
  const m = new Map();
  notes.forEach(n => {
    const d = new Date(n.fecha); if (Number.isNaN(d.getTime())) return;
    const k = isoDiaLocal(d), f = m.get(k) || { k, d: dayStart(d), count: 0, anuladas: 0, total: 0, und: 0, pagos: new Map(), vend: new Set() };
    if (n.estado === "anulada") f.anuladas++;
    else {
      f.count++; f.total = round2(f.total + n2(n.total));
      f.und += (n.items || []).filter(i => i.nombre !== "Descuento").reduce((a, i) => a + n2(i.cant), 0);
      pagoResumen([n]).forEach(x => f.pagos.set(x.label, round2((f.pagos.get(x.label) || 0) + x.total)));
      if (n.vendedorNombre) f.vend.add(n.vendedorNombre);
    }
    m.set(k, f);
  });
  const filas = [...m.values()].sort((a, b) => b.d - a.d);
  if (!filas.length) return "";
  const fecha = d => { const t = salesDiaNombre(d); return t.charAt(0).toUpperCase() + t.slice(1); };
  return `<section class="dash-card por-fecha"><div class="dash-heading"><h2>Ventas por fecha</h2><span class="dash-subtitle">toca un día (aquí o en el gráfico) para ver cada venta con sus productos</span></div>
    <div class="summary-table-wrap"><table class="summary-table por-fecha-tabla"><thead><tr><th>Fecha</th><th class="num">Ventas</th><th class="num">Unidades</th><th>Medios de pago</th><th>Vendedores</th><th class="num">Total</th><th></th></tr></thead><tbody>
    ${filas.map(f => `<tr data-sales-fecha="${f.k}"><td>${esc(fecha(f.d))}</td><td class="num">${qty(f.count)}${f.anuladas ? ` <small class="muted">(+${f.anuladas} anulada${f.anuladas === 1 ? "" : "s"})</small>` : ""}</td><td class="num">${qty(f.und)}</td><td class="pf-pagos">${[...f.pagos].sort((a, b) => b[1] - a[1]).map(([l, v]) => esc(l) + " " + money(v)).join(" · ") || "—"}</td><td>${esc([...f.vend].join(", ")) || "—"}</td><td class="num"><b>${money(f.total)}</b></td><td><button class="btn sm" data-sales-fecha="${f.k}">Ver detalle</button></td></tr>`).join("")}
    </tbody><tfoot><tr><td>Total</td><td class="num">${qty(filas.reduce((a, f) => a + f.count, 0))}</td><td class="num">${qty(filas.reduce((a, f) => a + f.und, 0))}</td><td></td><td></td><td class="num">${money(filas.reduce((a, f) => a + f.total, 0))}</td><td></td></tr></tfoot></table></div></section>`;
}
// ---------- ventana «Ventas en orden»: cada venta por hora, con sus productos, precios y totales ----------
// se abre al tocar un día (Ayer, Anteayer, calendario, «Ventas por fecha», barra del gráfico), una tarjeta de números,
// un medio de pago o un vendedor. Filtros dentro: medio de pago y vendedor.
let ventDlg = { notes: [], titulo: "", sub: "", pago: "", vend: "" };
const ventOrden = l => [...l].sort((a, b) => new Date(a.fecha) - new Date(b.fecha));
// recargar: vuelve a buscar las ventas cuando llegan las de días que aún no estaban cargados
function ventanaVentas(notes, titulo, sub, filtro = {}, recargar = null) {
  ventDlg = { notes: ventOrden(notes), titulo, sub, pago: filtro.pago || "", vend: filtro.vend || "", recargar };
  let d = $("#ventasDlg");
  if (!d) {
    d = document.createElement("dialog"); d.id = "ventasDlg"; d.className = "ventas-dlg";
    d.addEventListener("click", e => {
      if (e.target === d || e.target.closest("[data-vd-cerrar]")) return d.close();
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.vdPago != null) { ventDlg.pago = b.dataset.vdPago; return ventanaPintar(); }
      if (b.dataset.vdVend != null) { ventDlg.vend = b.dataset.vdVend; return ventanaPintar(); }
      if (b.dataset.salesNote) { S.selNote = b.dataset.salesNote; d.close(); return go("notas"); }
      if (b.id === "vdImprimir") return ventanaImprimir();
    });
    document.body.append(d);
  }
  ventanaPintar();
  if (!d.open) d.showModal();
  d.querySelector(".vd-cuerpo").scrollTop = 0;
}
const ventPagos = n => pagoResumen([n]).map(x => x.label);
const ventVend = n => n.vendedorNombre || "Sin registrar";
function ventanaFiltradas() {
  return ventDlg.notes.filter(n => (!ventDlg.pago || ventPagos(n).includes(ventDlg.pago)) && (!ventDlg.vend || ventVend(n) === ventDlg.vend));
}
function ventanaPintar() {
  const d = $("#ventasDlg"), lista = ventanaFiltradas(), validas = lista.filter(n => n.estado !== "anulada");
  const total = validas.reduce((a, n) => a + n2(n.total), 0);
  const parte = ventDlg.pago ? validas.reduce((a, n) => a + pagoResumen([n]).filter(x => x.label === ventDlg.pago).reduce((b, x) => b + x.total, 0), 0) : 0;
  const und = validas.reduce((a, n) => a + (n.items || []).filter(i => i.nombre !== "Descuento").reduce((b, i) => b + n2(i.cant), 0), 0);
  const pagos = [...new Set(ventDlg.notes.flatMap(ventPagos))], vends = [...new Set(ventDlg.notes.map(ventVend))];
  const chips = (lista, sel, attr, todos) => lista.length < 2 && !sel ? "" : `<div class="vd-chips"><button type="button" ${attr}="" aria-pressed="${!sel}">${todos}</button>${lista.map(x => `<button type="button" ${attr}="${esc(x)}" aria-pressed="${sel === x}">${esc(x)}</button>`).join("")}</div>`;
  const varios = new Set(lista.map(n => new Date(n.fecha).toDateString())).size > 1;
  let dia = "";
  const ventas = lista.map(n => {
    const f = new Date(n.fecha), anulada = n.estado === "anulada";
    let cab = "";
    if (varios && f.toDateString() !== dia) { dia = f.toDateString(); const t = salesDiaNombre(dayStart(f)); cab = `<h3 class="vd-dia">${esc(t.charAt(0).toUpperCase() + t.slice(1))}</h3>`; }
    const lineas = (n.items || []).filter(i => i.nombre !== "Descuento" || n2(i.precio) >= 0);
    const desc = (n.items || []).filter(i => i.nombre === "Descuento" && n2(i.precio) < 0).reduce((a, i) => a + n2(i.precio) * n2(i.cant || 1), 0);
    const pago = Array.isArray(n.pagos) && n.pagos.length ? n.pagos.map(x => x.medio + " " + money(x.monto)).join(" + ") : (n.pago || PAGO_SIN_DATO);
    const comp = n.comprobante && typeof compNumTxt === "function" ? " · " + compNumTxt(n.comprobante) : "";
    return cab + `<article class="vd-venta${anulada ? " anulada" : ""}">
      <div class="vd-cab"><b class="vd-hora">${esc(f.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" }))}</b><span>${esc(folioTxt(n.folio) + comp)}</span><span>${esc(n.cliente || "Público en general")}${n.doc ? " · " + esc(n.doc) : ""}</span><span class="vd-quien">${esc(ventVend(n))}</span>${anulada ? `<span class="chip out">Anulada</span>` : ""}<b class="vd-tot num">${money(n.total)}</b></div>
      <table class="vd-items"><tbody>${lineas.map(i => `<tr><td>${esc(i.nombre || "Producto")}</td><td class="num">${qty(i.cant)} × ${money(i.precio)}</td><td class="num">${money(n2(i.precio) * n2(i.cant))}</td></tr>`).join("")}${desc ? `<tr class="vd-desc"><td>Descuento</td><td></td><td class="num">${money(desc)}</td></tr>` : ""}</tbody></table>
      <div class="vd-pie"><span>Pago: <b>${esc(pago)}</b>${n.yapeNombre ? " · Yape de " + esc(n.yapeNombre) : ""}${n.recibido != null && n2(n.recibido) > 0 ? ` · recibió ${money(n.recibido)}, vuelto ${money(n.vuelto || 0)}` : ""}${n.obs ? " · " + esc(n.obs) : ""}</span>${anulada ? "" : `<button type="button" class="btn sm" data-sales-note="${esc(n.id)}">Ver nota</button>`}</div>
    </article>`;
  }).join("");
  // lo vendido, sumado por producto
  const prod = new Map();
  validas.forEach(n => (n.items || []).forEach(i => { if (i.nombre === "Descuento") return; const k = i.nombre || "Producto", x = prod.get(k) || { k, cant: 0, imp: 0 }; x.cant += n2(i.cant); x.imp = round2(x.imp + n2(i.precio) * n2(i.cant)); prod.set(k, x); }));
  const prods = [...prod.values()].sort((a, b) => b.cant - a.cant || b.imp - a.imp);
  d.innerHTML = `<div class="vd-head"><div><h2>${esc(ventDlg.titulo)}</h2><p class="muted">${esc(ventDlg.sub)}</p></div><div class="vd-acc"><button type="button" class="btn sm" id="vdImprimir">Imprimir</button><button type="button" class="btn sm" data-vd-cerrar aria-label="Cerrar">✕</button></div></div>
    <div class="vd-cuerpo">
      ${chips(pagos, ventDlg.pago, "data-vd-pago", "Todos los pagos")}${chips(vends, ventDlg.vend, "data-vd-vend", "Todos los vendedores")}
      <div class="vd-resumen"><div><span>Ventas</span><b>${qty(validas.length)}</b>${lista.length > validas.length ? `<small>+${lista.length - validas.length} anulada${lista.length - validas.length === 1 ? "" : "s"}</small>` : ""}</div><div><span>Unidades</span><b>${qty(und)}</b></div><div><span>Total vendido</span><b>${money(total)}</b></div>${ventDlg.pago ? `<div><span>Cobrado en ${esc(ventDlg.pago)}</span><b>${money(parte)}</b></div>` : ""}</div>
      ${ventas || `<p class="sales-empty">No hay ventas con este filtro.</p>`}
      ${prods.length ? `<h3 class="vd-dia">Lo vendido, por producto</h3><table class="vd-items vd-prods"><thead><tr><th>Producto</th><th class="num">Cantidad</th><th class="num">Importe</th></tr></thead><tbody>${prods.map(x => `<tr><td>${esc(x.k)}</td><td class="num">${qty(x.cant)}</td><td class="num">${money(x.imp)}</td></tr>`).join("")}</tbody></table>` : ""}
    </div>`;
}
// imprime solo la ventana (en una ventana aparte, para no imprimir toda la app)
function ventanaImprimir() {
  const w = window.open("", "_blank", "width=800,height=900");
  if (!w) return toast("El navegador bloqueó la ventana de impresión.");
  const css = [...document.querySelectorAll('link[rel=stylesheet]')].map(l => `<link rel="stylesheet" href="${l.href}">`).join("");
  const cuerpo = $("#ventasDlg").cloneNode(true); cuerpo.querySelectorAll("button, .vd-chips").forEach(x => x.remove());
  w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(ventDlg.titulo)}</title>${css}<style>body{background:#fff;padding:16px}.ventas-dlg{display:block;position:static;border:0;width:auto;max-height:none}.vd-cuerpo{overflow:visible;max-height:none}</style></head><body><div class="ventas-dlg">${cuerpo.innerHTML}</div></body></html>`);
  w.document.close(); w.onload = () => { w.focus(); w.print(); };
}
function ventanaDelDia(iso) {
  const [y, m, dd] = iso.split("-").map(Number), d = new Date(y, m - 1, dd), fin = addDays(d, 1);
  notasAsegurar(d);
  const buscar = () => S.notes.filter(n => { const f = new Date(n.fecha); return f >= d && f < fin; }).filter(n => puede("estadisticas.ver") || salesEsMia(n));
  const t = salesDiaNombre(d), corto = t.split(",")[0];
  ventanaVentas(buscar(), "Ventas " + (["Hoy", "Ayer", "Anteayer"].includes(corto) ? "de " + corto.toLowerCase() : "del " + d.toLocaleDateString("es", { day: "numeric", month: "long" })), t.charAt(0).toUpperCase() + t.slice(1), {}, buscar);
}
function ventanaDelPeriodo(filtro = {}) {
  const r = salesRange(), notes = salesInPeriod();
  const sub = salesPeriod === "day" ? salesDiaNombre(salesDiaFecha()) : salesPeriod === "today" ? salesDiaNombre(dayStart(new Date())) : !r ? "Todo el historial" : r.start.toLocaleDateString("es", { day: "numeric", month: "short" }) + " al " + r.end.toLocaleDateString("es", { day: "numeric", month: "short" });
  const titulo = filtro.pago ? "Ventas con " + filtro.pago : filtro.vend ? "Ventas de " + filtro.vend : "Ventas en orden";
  ventanaVentas(notes, titulo, sub.charAt(0).toUpperCase() + sub.slice(1), filtro, salesInPeriod);
}
// barra para elegir el día en «Por día»: Ayer, Anteayer, flechas y calendario
function salesDiaBarHtml() {
  const d = salesDiaFecha(), hoy = dayStart(new Date()), dif = Math.round((hoy - d) / DIA_MS);
  return `<div class="sales-dia"><div class="sales-dia-nav">
    <button class="btn sm" data-sales-dia="-1" aria-label="Día anterior">‹</button>
    <input type="date" id="salesDiaInput" value="${salesDia}" max="${isoDiaLocal(hoy)}" aria-label="Elegir el día">
    <button class="btn sm" data-sales-dia="1" aria-label="Día siguiente"${dif <= 0 ? " disabled" : ""}>›</button></div>
    <div class="seg"><button data-sales-dia-ir="1" aria-pressed="${dif === 1}">Ayer</button><button data-sales-dia-ir="2" aria-pressed="${dif === 2}">Anteayer</button></div>
    <b class="sales-dia-nombre">${esc(salesDiaNombre(d))}</b><button class="btn primary sm" data-ver-todas="1">Ver ventas en orden</button></div>`;
}
let salesSoloHoyUsado = false;
function renderVentas() {
  // el vendedor (sin estadísticas) ve «Mis ventas»: solo las suyas, sin comparar con otros períodos
  const soloHoy = !puede("estadisticas.ver");
  if (soloHoy && !exigir("ventas.hoy", "ver tus ventas")) return;
  if (soloHoy) { salesPeriod = misPeriod; salesCompare = "none"; salesSoloHoyUsado = true; }
  else if (salesSoloHoyUsado) { salesPeriod = store.get("mostrador.salesPeriod") || "30d"; salesCompare = store.get("mostrador.salesCompare") || "prev"; salesSoloHoyUsado = false; }
  chartTip.hidden = true;
  const hadSearchFocus = document.activeElement && document.activeElement.id === "salesSearch";
  notasAsegurar(salesDesde());
  const cargando = !!(notasEscuchar && notasDesde !== notasInicio && notasDeCache);
  const el = $("#v-ventas"), notes = salesInPeriod(), cmp = salesCompareRange(), prevNotes = cmp && cargando ? "loading" : salesCompareNotes(cmp);
  const fecha = d => d.toLocaleDateString("es", { day: "numeric", month: "short", year: salesCompare === "year" ? "numeric" : undefined });
  const rango = !cmp ? "" : salesPeriod === "day" ? fecha(cmp.start) + ", el día completo" : salesPeriod === "today"
    ? fecha(cmp.start) + ", hasta las " + cmp.end.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })
    : fecha(cmp.start) + " al " + fecha(cmp.end) + ", hasta la misma hora";
  const todo = salesPeriod === "all";
  const compara = `<div class="sales-compare"><span>Comparar con</span><div class="seg">${salesCompares.map(([k, l]) => `<button data-sales-compare="${k}" aria-pressed="${todo ? k === "none" : salesCompare === k}"${todo && k !== "none" ? " disabled" : ""}>${l}</button>`).join("")}</div><span class="muted">${todo ? "Elige un período para comparar." : esc(rango)}</span></div>`;
  el.innerHTML = `<div class="toolbar"><div class="rv-head" style="margin-right:auto"><h1>${soloHoy ? "Mis ventas" : "Ventas"}</h1><p class="rv-sub">${soloHoy ? "Todo lo que vendiste tú, con cada producto" : salesPeriod === "day" ? "Lo vendido en un solo día" : "Cuánto vendiste y cómo vas"}</p></div><div class="seg">${(soloHoy ? misPeriods : salesPeriods).map(([key, label]) => `<button data-sales-period="${key}" aria-pressed="${salesPeriod === key}">${label}</button>`).join("")}</div></div>${!soloHoy && salesPeriod === "day" ? salesDiaBarHtml() : ""}${soloHoy ? "" : compara}${notasAviso()}${salesKpis(notes, prevNotes, cmp)}${soloHoy ? misVentasHtml(notes) : salesUnDia() ? misVentasHtml(notes, true) : ""}${renderSalesChart(notes, prevNotes, cmp)}${!soloHoy && !salesUnDia() ? salesPorFechaHtml(notes) : ""}<div class="dash-grid sales-pair">${renderWeekdays(notes, prevNotes, cmp)}${renderPagos(notes, prevNotes, cmp)}</div>${soloHoy ? "" : renderVendedores(notes, prevNotes, cmp)}${renderTopProducts(notes, prevNotes, cmp)}${soloHoy || salesUnDia() ? "" : renderSalesTable(notes)}`;
  // la ventana abierta se pone al día si llegaron ventas nuevas o de días que faltaban
  const dlg = $("#ventasDlg");
  if (dlg && dlg.open && ventDlg.recargar) { const nuevas = ventDlg.recargar(); if (nuevas.length !== ventDlg.notes.length || nuevas.some((n, i) => n.estado !== (ventDlg.notes.find(x => x.id === n.id) || {}).estado)) { const y = dlg.querySelector(".vd-cuerpo")?.scrollTop || 0; ventDlg.notes = ventOrden(nuevas); ventanaPintar(); dlg.querySelector(".vd-cuerpo").scrollTop = y; } }
  if (hadSearchFocus) { const input = $("#salesSearch"); input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
}
// detalle al pasar el mouse o tocar una barra: un solo cuadro flotante para toda la vista
const chartTip = document.createElement("div");
chartTip.className = "chart-tip";
chartTip.hidden = true;
chartTip.setAttribute("role", "tooltip");
document.body.append(chartTip);
function chartTipMove(e) {
  const t = e.target.closest && e.target.closest("[data-tip]");
  if (!t) { chartTip.hidden = true; return; }
  chartTip.textContent = t.dataset.tip;
  chartTip.hidden = false;
  const w = chartTip.offsetWidth, h = chartTip.offsetHeight;
  let x = e.clientX + 14, y = e.clientY - h - 12;
  if (x + w > innerWidth - 8) x = e.clientX - w - 14;
  if (y < 8) y = e.clientY + 18;
  chartTip.style.left = Math.max(8, x) + "px";
  chartTip.style.top = y + "px";
}
$("#v-ventas").addEventListener("pointermove", chartTipMove);
$("#v-ventas").addEventListener("pointerdown", chartTipMove);
$("#v-ventas").addEventListener("toggle", e => { const d = e.target; if (d.dataset && d.dataset.misVenta) misAbiertas.set(d.dataset.misVenta, d.open); }, true);
$("#v-ventas").addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && e.target.dataset && (e.target.dataset.salesFecha || e.target.dataset.verTodas)) { e.preventDefault(); e.target.click(); } });
$("#v-ventas").addEventListener("pointerleave", () => { chartTip.hidden = true; });
addEventListener("scroll", () => { chartTip.hidden = true; }, { passive: true });
$("#v-ventas").addEventListener("change", e => {
  if (e.target.id !== "salesDiaInput" || !/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) return;
  salesDia = e.target.value > isoDiaLocal(new Date()) ? isoDiaLocal(new Date()) : e.target.value; salesLimit = 25; renderVentas(); ventanaDelDia(salesDia);
});
$("#v-ventas").addEventListener("input", e => { if (e.target.id === "salesSearch") { salesQ = e.target.value; salesLimit = 25; renderVentas(); } });
$("#v-ventas").addEventListener("click", e => {
  const t = e.target.closest("button, tr[data-sales-note], tr[data-sales-fecha], .sales-bar-col[data-sales-fecha], [data-ver-pago], [data-ver-vendedor], [data-ver-todas]");
  if (!t) return;
  chartTip.hidden = true;
  if (t.dataset.salesFecha) return ventanaDelDia(t.dataset.salesFecha);
  if (t.dataset.verPago) return ventanaDelPeriodo({ pago: t.dataset.verPago });
  if (t.dataset.verVendedor) return ventanaDelPeriodo({ vend: t.dataset.verVendedor });
  if (t.dataset.verTodas) return ventanaDelPeriodo();
  if (t.id === "misAbrirTodas") { misAbrirTodas = !misAbrirTodas; misAbiertas.clear(); return renderVentas(); }
  if (t.dataset.view) return go(t.dataset.view);
  if (t.dataset.salesPeriod && !puede("estadisticas.ver")) { misPeriod = t.dataset.salesPeriod; store.set("mostrador.misPeriod", misPeriod); salesLimit = 25; return renderVentas(); }
  if (t.dataset.salesPeriod) { salesPeriod = t.dataset.salesPeriod; store.set("mostrador.salesPeriod", salesPeriod); salesLimit = 25; return renderVentas(); }
  if (t.dataset.salesCompare) { salesCompare = t.dataset.salesCompare; store.set("mostrador.salesCompare", salesCompare); return renderVentas(); }
  if (t.dataset.salesMetric) { salesMetric = t.dataset.salesMetric; return renderVentas(); }
  if (t.dataset.salesMode) { salesTopMode = t.dataset.salesMode; return renderVentas(); }
  if (t.dataset.salesSort) { if (salesSort === t.dataset.salesSort) salesDir *= -1; else { salesSort = t.dataset.salesSort; salesDir = t.dataset.salesSort === "fecha" ? -1 : 1; } return renderVentas(); }
  if (t.dataset.salesDia) { const d = addDays(salesDiaFecha(), Number(t.dataset.salesDia)); if (d <= new Date()) salesDia = isoDiaLocal(d); salesLimit = 25; return renderVentas(); }
  if (t.dataset.salesDiaIr) { salesDia = isoDiaLocal(addDays(dayStart(new Date()), -Number(t.dataset.salesDiaIr))); salesLimit = 25; renderVentas(); return ventanaDelDia(salesDia); }
  if (t.id === "salesMore") { salesLimit += 25; return renderVentas(); }
  if (t.id === "salesExport") return exportSalesCsv(salesInPeriod(), t);
  if (t.dataset.salesNote) { S.selNote = t.dataset.salesNote; return go("notas"); }
});
async function exportSalesCsv(notes, btn) {
  if (!exigir("datos.exportar", "exportar ventas")) return;
  await saveExcel("ventas-" + isoDay(new Date()), salesBook(notes), btn);
}

const mobileViewTitles = {
  inventario: "Inventario",
  ingreso: "Ingreso de mercadería",
  venta: "Nueva venta",
  yapes: "Yapes",
  pedidos: "Pedidos",
  notas: "Notas",
  caja: "Caja",
  cotizaciones: "Cotizaciones",
  ventas: "Ventas",
  reportes: "Reportes",
  resumen: "Resumen",
  usuarios: "Usuarios",
  config: "Configuración"
};
function setMobileMenu(open) {
  const header = document.querySelector("header.top");
  const toggle = document.querySelector(".mobile-menu-button");
  header.classList.toggle("menu-open", open);
  toggle.setAttribute("aria-expanded", String(open));
  toggle.setAttribute("aria-label", open ? "Cerrar menú" : "Abrir menú");
  document.body.classList.toggle("menu-locked", open);
}
document.querySelector(".mobile-menu-button").addEventListener("click", () => {
  setMobileMenu(!document.querySelector("header.top").classList.contains("menu-open"));
});
document.querySelector(".drawer-close").addEventListener("click", () => setMobileMenu(false));
document.querySelector(".drawer-backdrop").addEventListener("click", () => setMobileMenu(false));
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && document.querySelector("header.top").classList.contains("menu-open")) {
    setMobileMenu(false);
  }
});

// ---- Ventas con diseño nuevo (solo en el Mostrador con Cimiento; lo agrega preparar.mjs) ----
// Usa rsIcon de extra/resumen.js (resumen.js se carga antes). Reemplaza salesKpis y renderTopProducts con
// los mismos datos, botones (data-sales-mode) y cuadros de detalle (data-tip); los cálculos no cambian.
$("#v-ventas").classList.add("rv");
Object.assign(RS_ICON, {
  recibo: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  promedio: '<path d="M4 19h16"/><path d="M5 15l4-4 4 3 6-7"/><path d="M15 7h4v4"/>',
});

function salesKpis(notes, prevNotes, cmp) {
  const cur = salesMetrics(notes), prior = Array.isArray(prevNotes) ? salesMetrics(prevNotes) : null;
  const fmt = { total: money, count: qty, average: money, units: qty };
  const context = key => {
    if (!cmp) return salesPeriod === "all" ? "todo el historial" : "sin comparar";
    if (prevNotes === "loading") return "cargando " + cmp.corto.toLowerCase() + "…";
    if (prevNotes === "error") return "sin conexión para comparar";
    if (!prior[key]) return `${cmp.corto}: sin ventas`;
    return `${deltaHtml(cur[key], prior[key])} · ${cmp.corto}: ${fmt[key](prior[key])}`;
  };
  const data = [["rs-a", "plata", "Total vendido", money(cur.total), "total"], ["rs-b", "recibo", "Ventas", qty(cur.count), "count"], ["rs-c", "promedio", "Ticket promedio", money(cur.average), "average"], ["rs-f", "caja", "Unidades vendidas", qty(cur.units), "units"]];
  return `<div class="summary-stats">${data.map(x => `<div class="summary-stat rs-stat ver-fila ${x[0]}" data-ver-todas="1" role="button" tabindex="0" title="Ver estas ventas en orden"><span class="rs-stat-icon">${rsIcon(x[1])}</span><div class="rs-stat-body"><span class="summary-stat-label">${x[2]}</span><b class="summary-stat-value">${x[3]}</b><span class="summary-stat-context">${context(x[4])}</span></div></div>`).join("")}</div>`;
}

function renderTopProducts(notes, prevNotes, cmp) {
  const data = salesTopData(notes), prior = cmp && Array.isArray(prevNotes) ? salesTopData(prevNotes).products : null;
  const empty = `<div class="sales-empty">Aún no hay ventas en este período. <button class="btn primary" data-view="venta">Nueva venta</button></div>`;
  const tope = Math.max(1, ...data.top.map(y => y.value)), topeDet = Math.max(1, ...data.detail.map(y => y.value));
  const fila = (i, label, val, w, tip) => `<div class="rs-bar-row" data-tip="${esc(tip)}">
      <span class="rs-bar-label"><span class="rs-rank">${i + 1}</span><span class="rs-bar-name">${esc(label)}</span></span>
      <span class="rs-bar-val num">${val}</span>
      <span class="rs-bar-track"><span class="rs-bar" style="width:${(w * 100).toFixed(2)}%"></span></span>
    </div>`;
  const productRows = data.top.map((x, i) => {
    const p = prior && prior.get(x.key), pv = p ? (salesTopMode === "units" ? p.units : p.amount) : 0;
    const tip = x.label + "\n" + qty(x.units) + " und · " + money(x.amount) + (prior ? "\n" + cmp.corto + ": " + (p ? qty(p.units) + " und · " + money(p.amount) : "sin ventas") : "");
    const val = salesTopMode === "units" ? `${qty(x.units)} und <span class="muted">· ${money(x.amount)}</span>` : `${money(x.amount)} <span class="muted">· ${qty(x.units)} und</span>`;
    return fila(i, x.label, val + (prior ? " " + deltaHtml(x.value, pv) : ""), x.value / tope, tip);
  }).join("");
  const detailRows = data.detail.map((x, i) => fila(i, x.label, `${qty(x.value)} und`, x.value / topeDet, x.label + "\n" + qty(x.value) + " und")).join("");
  return `<div class="dash-grid"><section class="dash-card"><div class="dash-heading sales-head"><h2>Productos más vendidos</h2><span class="sales-top-toggle"><button data-sales-mode="units" aria-pressed="${salesTopMode === "units"}">Unidades</button><button data-sales-mode="amount" aria-pressed="${salesTopMode === "amount"}">Ingresos</button></span></div>${prior ? `<p class="rv-note">Cambio comparado con ${esc(cmp.corto.toLowerCase())}</p>` : ""}${productRows ? `<div class="rs-bars">${productRows}</div>` : empty}</section><section class="dash-card"><div class="dash-heading"><h2>Tallas y colores más vendidos</h2><span class="dash-subtitle">${data.variants ? "por unidades" : "por categoría · unidades"}</span></div>${detailRows ? `<div class="rs-bars rv-detail">${detailRows}</div>` : empty}</section></div>`;
}
