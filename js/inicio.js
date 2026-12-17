// ---------- Inicio: resumen del día (2026-12-17) ----------
// Solo muestra lo que ya está en el equipo (ventas, caja, Yapes del día, productos); no cambia nada.
// La vendedora (sin estadísticas) ve solo sus ventas, como en «Mis ventas».
S.view = "inicio"; // primera pantalla al abrir (arranque.js la cambia si la dirección trae otra)
if (typeof mobileViewTitles !== "undefined") mobileViewTitles.inicio = "Inicio";

const iniIco = d => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + "</svg>";
const INI_ICO = {
  ventas: iniIco('<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>'),
  caja: iniIco('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M3 11h18M8 7V4h8v3"/>'),
  yape: iniIco('<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>'),
  stock: iniIco('<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>'),
  mas: iniIco('<path d="M12 5v14M5 12h14"/>'),
};
// color de cada medio de pago (barras y etiquetas)
const INI_PAGO_CLASE = { Efectivo: "efectivo", Yape: "yape", Plin: "plin", Tarjeta: "tarjeta", Transferencia: "transferencia" };
const iniPagoClase = label => INI_PAGO_CLASE[label] || "otro";

function iniNotas() { return puede("estadisticas.ver") ? S.notes : S.notes.filter(salesEsMia); }
function iniSaludo(d) { const h = d.getHours(); return h < 12 ? "Buen día" : h < 19 ? "Buenas tardes" : "Buenas noches"; }
function iniEtiquetaPago(n) {
  const txt = Array.isArray(n.pagos) && n.pagos.length ? PAGO_DIVIDIDO_TXT : (n.pago || PAGO_SIN_DATO);
  const cls = Array.isArray(n.pagos) && n.pagos.length ? "dividido" : iniPagoClase(n.pago);
  return `<span class="ini-tag ini-tag-${cls}">${esc(txt)}</span>`;
}
function iniComprobante(n) {
  const c = n.comprobante;
  return c && c.serie && c.numero ? esc(c.serie + "-" + c.numero) : esc(folioTxt(n.folio));
}

function renderInicio() {
  const el = $("#v-inicio");
  if (!el) return;
  const ahora = new Date(), hoy = dayStart(ahora), ayer = addDays(hoy, -1);
  const user = usuarioActual(), admin = puede("estadisticas.ver");
  const notas = iniNotas(), validas = notas.filter(n => n.estado !== "anulada");
  const fechaDe = n => new Date(n.fecha);
  const deHoy = validas.filter(n => fechaDe(n) >= hoy);
  // ayer hasta esta misma hora, para comparar parejo
  const ayerHastaAhora = validas.filter(n => { const d = fechaDe(n); return d >= ayer && d <= new Date(ahora.getTime() - DIA_MS); });
  const suma = l => round2(l.reduce((a, n) => a + n2(n.total), 0));
  const totalHoy = suma(deHoy), totalAyer = suma(ayerHastaAhora);
  const delta = salesDelta(totalHoy, totalAyer);

  // caja
  const caja = cajaAbierta();
  const cajaRes = caja ? cajaResumen(caja) : null;
  const cajaHoraTxt = caja ? cajaHora(caja.abiertaEn) : "";

  // Yapes del día (los trae la sesión de Yapes de este equipo)
  const yPagos = (typeof yapeDatos !== "undefined" && yapeDatos && yapeDatos.pagos) || null;
  const yTotal = yPagos ? round2(yPagos.reduce((a, p) => a + n2(p.monto), 0)) : 0;
  const yLibres = yPagos ? yPagos.filter(p => !p.usado_en).length : 0;

  // productos
  const productos = S.products;
  const poco = productos.filter(p => p.variantes && p.variantes.length ? p.variantes.some(v => n2(v.stock) <= n2(v.minimo ?? p.minimo)) : n2(p.stock) <= n2(p.minimo)).length;
  const stockDe = p => p.variantes && p.variantes.length ? p.variantes.map(v => ({ s: Math.max(0, n2(v.stock)), c: n2(v.costo ?? p.costo), pr: n2(v.precio ?? p.precio) })) : [{ s: Math.max(0, n2(p.stock)), c: n2(p.costo), pr: n2(p.precio) }];
  const conCosto = productos.some(p => n2(p.costo) > 0);
  const valorizado = round2(productos.reduce((a, p) => a + stockDe(p).reduce((b, x) => b + x.s * (conCosto ? x.c : x.pr), 0), 0));

  // semana: los últimos 7 días, hoy al final
  const dias = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(hoy, -i), fin = addDays(d, 1);
    dias.push({ d, hoy: i === 0, total: suma(validas.filter(n => { const f = fechaDe(n); return f >= d && f < fin; })) });
  }
  const maxDia = Math.max(...dias.map(x => x.total), 1);
  // encima de las barras: soles redondeados, para que quepan
  const montoCorto = v => (S.settings.moneda || "S/") + " " + (v >= 10000 ? (v / 1000).toLocaleString("es", { maximumFractionDigits: 1 }) + " mil" : Math.round(v).toLocaleString("es"));

  // cómo pagan hoy
  const pagos = pagoResumen(notas.filter(n => fechaDe(n) >= hoy));
  const pagosTotal = pagos.reduce((a, p) => a + p.total, 0);

  // últimas ventas
  const ultimas = [...notas].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))).slice(0, 8);
  const verTodas = puede("ventas.hoy") || admin ? "ventas" : "notas";

  const fechaTxt = ahora.toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" });
  el.innerHTML = `
    <div class="ini-head">
      <div>
        <h1>${iniSaludo(ahora)}, ${esc((user?.nombre || "").split(" ")[0])}</h1>
        <p>${esc(fechaTxt.charAt(0).toUpperCase() + fechaTxt.slice(1))} · ${caja ? `Caja abierta a las ${esc(cajaHoraTxt)}` : S.cajas.length ? "Caja cerrada" : "Caja sin abrir"}</p>
      </div>
      ${puede("venta.crear") ? `<button type="button" class="btn primary ini-nueva" data-view="venta">${INI_ICO.mas}Nueva venta</button>` : ""}
    </div>

    <div class="ini-kpis">
      <button type="button" class="ini-kpi" data-view="${verTodas}">
        <span class="ini-kpi-top"><span>${admin ? "Ventas de hoy" : "Mis ventas de hoy"}</span><i class="ini-ico ini-ico-morado">${INI_ICO.ventas}</i></span>
        <b>${money(totalHoy)}</b>
        <small>${delta ? `<em class="ini-delta ${delta.cls}">${esc(delta.txt)}</em> vs. ayer · ` : ""}${deHoy.length} ${deHoy.length === 1 ? "venta" : "ventas"}</small>
      </button>
      <button type="button" class="ini-kpi" data-view="caja">
        <span class="ini-kpi-top"><span>Dinero en caja</span><i class="ini-ico ini-ico-verde">${INI_ICO.caja}</i></span>
        <b>${cajaRes ? money(cajaRes.esperado) : "—"}</b>
        <small>${cajaRes ? `Inicial ${money(caja.montoInicial)} + efectivo ${money(cajaRes.efectivo)}` : S.cajas.length ? "La caja está cerrada · toca para abrirla" : "Toca para abrir la caja"}</small>
      </button>
      <button type="button" class="ini-kpi" data-view="yapes">
        <span class="ini-kpi-top"><span>Yapes de hoy</span><i class="ini-ico ini-ico-fucsia">${INI_ICO.yape}</i></span>
        <b>${yPagos ? money(yTotal) : "—"}</b>
        <small>${yPagos ? `${yPagos.length} ${yPagos.length === 1 ? "Yape" : "Yapes"}${yLibres ? ` · ${yLibres} sin usar` : ""}` : "Entra a Yapes con tu PIN para verlos"}</small>
      </button>
      <button type="button" class="ini-kpi" data-view="inventario">
        <span class="ini-kpi-top"><span>${admin ? "Stock valorizado" : "Productos"}</span><i class="ini-ico ini-ico-azul">${INI_ICO.stock}</i></span>
        <b>${admin ? money(valorizado) : qty(productos.length)}</b>
        <small>${admin ? `${qty(productos.length)} productos${conCosto ? " a costo" : " a precio de venta"}` : "en el inventario"}${poco ? ` · <em class="ini-poco">${poco} con poco stock</em>` : ""}</small>
      </button>
    </div>

    <div class="ini-graficos">
      <section class="ini-card">
        <h2>${admin ? "Ventas de la semana" : "Mis ventas de la semana"}</h2>
        <div class="ini-semana" role="img" aria-label="${esc(dias.map(x => x.d.toLocaleDateString("es", { weekday: "long" }) + " " + money(x.total)).join(", "))}">
          ${dias.map(x => `<div class="ini-dia${x.hoy ? " hoy" : ""}">
            <span class="ini-dia-area">
              <span class="ini-dia-monto">${x.total ? montoCorto(x.total) : ""}</span>
              <span class="ini-dia-barra" style="height:${x.total ? Math.max(3, Math.round(x.total / maxDia * 85)) : 0}%"></span>
            </span>
            <span class="ini-dia-nombre">${x.hoy ? "Hoy" : esc(x.d.toLocaleDateString("es", { weekday: "short" }).replace(".", ""))}</span>
          </div>`).join("")}
        </div>
      </section>
      <section class="ini-card">
        <h2>Cómo pagan tus clientes hoy</h2>
        ${pagos.length ? `<div class="ini-pagos">${pagos.map(p => {
          const pct = pagosTotal ? Math.round(p.total / pagosTotal * 100) : 0;
          return `<div class="ini-pago">
            <div class="ini-pago-fila"><span>${esc(p.label)}</span><b>${money(p.total)}</b><small>${pct} %</small></div>
            <div class="ini-pago-pista"><span class="ini-pago-barra ini-bg-${iniPagoClase(p.label)}" style="width:${Math.max(2, pct)}%"></span></div>
          </div>`;
        }).join("")}</div>` : `<p class="ini-vacio">Todavía no hay ventas hoy.</p>`}
      </section>
    </div>

    <section class="ini-card ini-ultimas">
      <div class="ini-card-head"><h2>Últimas ventas</h2><button type="button" class="ini-link" data-view="${verTodas}">Ver todas</button></div>
      ${ultimas.length ? `<div class="ini-tabla-caja"><table class="ini-tabla">
        <thead><tr><th>Hora</th><th>Comprobante</th><th>Cliente</th><th>Pago</th><th class="num">Total</th></tr></thead>
        <tbody>${ultimas.map(n => {
          const d = fechaDe(n), deOtroDia = d < hoy;
          return `<tr class="${n.estado === "anulada" ? "anulada" : ""}">
            <td>${deOtroDia ? esc(d.toLocaleDateString("es", { day: "2-digit", month: "2-digit" })) + " " : ""}${esc(cajaHora(n.fecha))}</td>
            <td>${iniComprobante(n)}</td>
            <td class="ini-cliente">${esc(n.cliente || "Público en general")}</td>
            <td>${n.estado === "anulada" ? `<span class="ini-tag ini-tag-anulada">Anulada</span>` : iniEtiquetaPago(n)}</td>
            <td class="num">${money(n.total)}</td>
          </tr>`;
        }).join("")}</tbody>
      </table></div>` : `<p class="ini-vacio">Aquí aparecerán las ventas que hagas.</p>`}
    </section>`;
}
$("#v-inicio").addEventListener("click", e => {
  const b = e.target.closest("[data-view]");
  if (b) go(b.dataset.view);
});
