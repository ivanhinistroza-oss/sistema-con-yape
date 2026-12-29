// ---------- nueva venta ----------
// medio de pago de cada venta: solo se anota, Mostrador no cobra ni confirma el pago
const MEDIOS_PAGO = ["Efectivo", "Yape", "Plin", "Tarjeta", "Transferencia"];
const PAGO_INICIAL = MEDIOS_PAGO[0];
const PAGO_SIN_DATO = "Sin registrar"; // notas emitidas antes de existir este dato
// pago dividido: una parte en efectivo y el resto por Yape (la nota guarda las dos partes en `pagos`)
const PAGO_DIVIDIDO = "Dividido", PAGO_DIVIDIDO_TXT = "Efectivo + Yape";
const montoTxt = v => { const t = String(v || "").trim().replace(",", "."); return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : NaN; };
// parte en efectivo del pago dividido; válida si es mayor que 0 y menor que el total
function draftDividido(total) {
  const ef = montoTxt(draft.parteEf);
  const ok = Number.isFinite(ef) && ef > 0 && ef < total - 0.004;
  return { ef, ok, yape: ok ? round2(total - ef) : null };
}
// cuánto debe pagar el Yape de esta venta (para ordenar y revisar el Yape elegido)
function draftMontoYape() {
  const total = draftTotal();
  if (draft.pago === PAGO_DIVIDIDO) return draftDividido(total).yape;
  return total;
}
const draftUsaYape = () => ["Yape", PAGO_DIVIDIDO].includes(draft.pago || PAGO_INICIAL);
function pagoResumen(notes) {
  const totals = new Map();
  notes.filter(n => n.estado !== "anulada").forEach(n => {
    // un pago dividido suma cada parte en su medio (así la caja cuenta solo el efectivo)
    const partes = Array.isArray(n.pagos) && n.pagos.length ? n.pagos.map(p => ({ label: p.medio, monto: n2(p.monto) })) : [{ label: n.pago || PAGO_SIN_DATO, monto: n2(n.total) }];
    partes.forEach(p => {
      const d = totals.get(p.label) || { label: p.label, count: 0, total: 0 };
      d.count++;
      d.total = round2(d.total + p.monto);
      totals.set(p.label, d);
    });
  });
  return [...totals.values()].sort((a, b) => b.total - a.total);
}
const blankDraft = () => ({ cliente: "", doc: "", obs: "", pago: PAGO_INICIAL, recibido: "", descuento: "", comp: "nota", dirCliente: "", items: [] });
let draft = blankDraft(); // el de cada tienda y cuenta lo carga cargarBorradoresCuenta (base.js)
let pickQ = "", pickTimer = 0, saleCategory = "", salePickProductId = null, saleShowAll = false;
const SALE_VISIBLES = 60; // productos que se dibujan de entrada; el resto sale con «Ver todos»
const saveDraft = () => guardarBorrador("mostrador.draft", draft);
const nextFolio = () => S.notes.reduce((m, n) => Math.max(m, n2(n.folio)), notasFolioMax) + 1;
const draftSubtotal = () => draft.items.reduce((a, i) => a + n2(i.cant) * n2(i.precio), 0);
// descuento de la venta en soles: al emitir se guarda como una línea negativa (igual que el de una cotización)
const draftDescuento = () => { const d = montoTxt(draft.descuento); return Number.isFinite(d) && d > 0 ? round2(d) : 0; };
const draftTotal = () => round2(draftSubtotal() - draftDescuento());
const draftDescMal = () => draftDescuento() > 0 && draftTotal() <= 0; // el descuento no puede ser todo el monto
const lineaDescuento = d => ({ nombre: "Descuento", unidad: "", cant: 1, precio: -d });
// campo de descuento del bloque Cobro; en celular va plegado para no alargar la ventana «Cobrar»
function saleDescuentoHtml(cel, focusId) {
  const d = draftDescuento(), mal = draftDescMal(), subtotal = round2(draftSubtotal());
  const campo = `<div class="sale-desc"><label class="f"><span>Descuento <small>(opcional)</small></span><span class="cash-input"><em aria-hidden="true">${esc(S.settings.moneda || "S/")}</em><input type="text" inputmode="decimal" id="d-descuento" value="${esc(draft.descuento || "")}" placeholder="0.00" autocomplete="off"></span></label>${d && !mal ? `<dl class="sale-desc-res"><dt>Subtotal</dt><dd>${money(subtotal)}</dd><dt>Descuento</dt><dd class="neg">− ${money(d)}</dd><dt class="tot">A cobrar</dt><dd class="tot">${money(draftTotal())}</dd></dl>` : ""}${mal ? `<p class="split-hint">El descuento debe ser menor que ${money(subtotal)}.</p>` : ""}</div>`;
  return cel ? `<details class="sale-desc-plegado" ${focusId === "d-descuento" || draft.descuento ? "open" : ""}><summary>Agregar descuento</summary>${campo}</details>` : campo;
}
function saleColorHex(color) {
  const c = norm(color);
  const colors = [["negro","#252525"],["blanco","#fff"],["rojo","#d3483e"],["azul","#3978c5"],["marino","#243b68"],["celeste","#72b8dd"],["verde","#31845b"],["oliva","#788640"],["amarillo","#e4c13d"],["mostaza","#c99b27"],["naranja","#e47a36"],["rosado","#e889a5"],["rosa","#e889a5"],["fucsia","#c53982"],["morado","#8059a5"],["violeta","#8059a5"],["lila","#ae91d0"],["beige","#d7c4a0"],["crema","#f1e7cc"],["marron","#805837"],["cafe","#805837"],["camel","#b88758"],["gris","#92999b"]];
  return colors.find(([name])=>c.includes(name))?.[1] || "var(--accent)";
}
function salePickerHtml(products, quickLabel) {
  const fotos = anyFoto();
  if (!products.length) return `<div class="sale-catalog-empty">${pickQ ? `<span>No encontramos ese producto.</span> <button type="button" class="btn ghost" data-quickadd="1">${quickLabel}</button>` : S.products.length ? "No hay productos en esta categoría." : "Agrega productos desde Inventario para comenzar."}</div>`;
  return `<div class="sale-products-grid">${products.map(p=>{
    const variants = p.variantes || [];
    const prices = variants.map(v=>n2(v.precio ?? p.precio));
    const price = prices.length ? Math.min(...prices) : n2(p.precio);
    const action = variants.length ? `data-sale-product="${esc(p.id)}"` : `data-addline="${esc(p.id)}"`;
    const sub = variants.length ? `${variants.length} colores o tallas · stock ${qty(totalStock(p))}` : `Stock ${qty(p.stock)} ${esc(p.unidad || "und")}`;
    const poco = variants.length ? variants.some(v => n2(v.stock) <= n2(v.minimo ?? p.minimo)) : n2(p.stock) <= n2(p.minimo);
    return `<button type="button" class="sale-product-card${poco ? " poco" : ""}" ${action}>${fotos ? thumbHtml(p,"md") : `<span class="sale-product-placeholder">${esc((p.nombre||"?").trim().charAt(0))}</span>`}<span class="sale-product-copy"><b>${esc(p.nombre)}</b><small>${sub}</small><strong>${variants.length ? "Desde " : ""}${money(price)}</strong></span><span class="sale-product-add">${variants.length ? "›" : "+"}</span></button>`;
  }).join("")}</div>`;
}
function saleVariantPickerHtml(p) {
  const variants = p.variantes || [];
  return `<div class="sale-variant-picker"><div class="sale-variant-head"><div><b>${esc(p.nombre)}</b><small>Elige el color o la talla para agregarla.</small></div><button type="button" class="btn ghost" data-sale-variants-close>Cerrar</button></div><div class="sale-variants">${variants.map(v=>{
    const label=[v.color,v.talla].filter(Boolean).join(" / ")||"Opción";
    const dot=v.color?`<i class="sale-color-dot" style="--swatch:${saleColorHex(v.color)}" aria-hidden="true"></i>`:'<i class="sale-color-dot neutral" aria-hidden="true">·</i>';
    return `<button type="button" class="sale-variant-option" data-addline="${esc(p.id)}" data-variant="${esc(v.id)}">${dot}<span><b>${esc(label)}</b><small>Stock ${qty(v.stock)}</small></span><strong>${money(v.precio ?? p.precio)}</strong><span class="sale-variant-plus">+</span></button>`;
  }).join("")}</div></div>`;
}

const icoLinea = d => '<svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>';
const PAGO_ICONO = {
  Efectivo: icoLinea('<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>'),
  Yape: icoLinea('<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>'),
  Plin: icoLinea('<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M9.5 9a3.5 3.5 0 0 1 5 0M10.8 11.4a1.7 1.7 0 0 1 2.4 0"/>'),
  Tarjeta: icoLinea('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>'),
  Transferencia: icoLinea('<path d="M4 8h15l-4-4M20 16H5l4 4"/>'),
};
const PAGO_ICONO_DIVIDIDO = icoLinea('<rect x="2" y="7" width="12" height="10" rx="2"/><circle cx="8" cy="12" r="2"/><rect x="16" y="4" width="6" height="16" rx="1.5"/>');
// montos rápidos en efectivo: exacto y los billetes que alcanzan para pagar
function montosRapidos(total) {
  if (!(total > 0)) return [];
  const out = [round2(total)];
  [10, 20, 50, 100, 200].forEach(b => { const v = Math.ceil(total / b) * b; if (v > total && !out.includes(v) && out.length < 4) out.push(v); });
  return out.sort((a, b) => a - b);
}
// ---------- barra flotante: el último producto, el total y «Emitir venta» siempre a mano ----------
let saleUltimoNombre = "", saleFloatPrevItems = draft.items.length, saleFloatObs = null;
function saleFloatHtml(total, pagoInvalido, recibidoValido, compAviso) {
  if (!draft.items.length) { saleFloatPrevItems = 0; return ""; }
  const hayCant = draft.items.some(i => n2(i.cant) > 0);
  const listo = hayCant && !pagoInvalido;
  const falta = !hayCant ? "Revisa las cantidades" : draftDescMal() ? "Revisa el descuento" : compAviso ? "Faltan datos del cliente" : recibidoValido ? "Falta efectivo" : "Falta el monto";
  const ultimo = draft.items.find(i => i.nombre === saleUltimoNombre) || draft.items[draft.items.length - 1];
  const n = draft.items.length, unidades = draft.items.reduce((a, i) => a + n2(i.cant), 0);
  const nuevo = n > saleFloatPrevItems; saleFloatPrevItems = n;
  return `<div class="sale-float${nuevo ? " pop" : ""}" id="d-float" role="region" aria-label="Resumen de la venta">
    <button type="button" class="sale-float-info" data-float-ver title="Ver la venta completa">
      <span class="sale-float-count" aria-hidden="true">${n}</span>
      <span class="sale-float-copy"><b>${esc(ultimo.nombre)}</b><small>${n} ${n === 1 ? "producto" : "productos"} · ${qty(unidades)} und</small></span>
    </button>
    ${saleEsCel() && hayCant ? `<button type="button" class="sale-float-emit" data-cobro-abrir aria-haspopup="dialog"><span>Cobrar</span><b>${money(total)}</b></button>` : `<button type="button" class="sale-float-emit${listo ? "" : " falta"}" data-float-emit><span>${listo ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>Emitir venta` : esc(falta)}</span><b>${money(total)}</b></button>`}
  </div>`;
}
// ---------- celular: ventana «Cobrar» que sube desde abajo ----------
// Es el mismo bloque de cobro de siempre (#d-cobro): en computadora va dentro de «Tu venta» y en celular es una ventana.
// Abrir y cerrar solo cambia la clase, sin redibujar: así no se vuelve a activar «Emitir» mientras se está emitiendo.
const SALE_CEL = matchMedia("(max-width:620px)");
const saleEsCel = () => SALE_CEL.matches;
let cobroAbierto = false, cobroHist = false;
function cobroMostrar(abierto) {
  cobroAbierto = abierto;
  const c = $("#d-cobro"); if (c) c.classList.toggle("abierta", abierto);
}
function cobroAbrir() {
  if (!saleEsCel() || !draft.items.length) return;
  // el botón «atrás» del celular cierra la ventana en vez de salir de la app
  if (!cobroHist) { try { history.pushState({ cobro: true }, "", location.href); cobroHist = true; } catch {} }
  cobroMostrar(true);
  const x = $("#d-cobro .cobro-x"); if (x) x.focus({ preventScroll: true });
}
function cobroCerrar() {
  if (cobroAbierto) cobroMostrar(false);
  if (cobroHist) { cobroHist = false; history.back(); }
}
window.addEventListener("popstate", () => {
  cobroHist = false;
  if (cobroAbierto) cobroMostrar(false);
  try { history.replaceState(null, "", "#" + S.view); } catch {}
});
document.addEventListener("keydown", e => { if (e.key === "Escape" && cobroAbierto) cobroCerrar(); });
SALE_CEL.addEventListener("change", () => { cobroCerrar(); if (S.view === "venta") renderVenta(); });
// con el teclado abierto, la ventana se queda encima de él
if (window.visualViewport) {
  const ajustar = () => {
    const v = window.visualViewport, r = document.documentElement.style;
    r.setProperty("--teclado", Math.max(0, Math.round(innerHeight - v.height - v.offsetTop)) + "px");
    r.setProperty("--alto-visible", Math.round(v.height) + "px");
  };
  visualViewport.addEventListener("resize", ajustar); visualViewport.addEventListener("scroll", ajustar); ajustar();
}
// la barra se esconde cuando el botón «Emitir venta» de abajo ya se ve en pantalla
function saleFloatObservar() {
  if (saleFloatObs) { saleFloatObs.disconnect(); saleFloatObs = null; }
  const bar = $("#d-float"), emit = $("#v-venta .sale-actions");
  if (!bar || !emit || saleEsCel() || !("IntersectionObserver" in window)) return;
  saleFloatObs = new IntersectionObserver(([en]) => bar.classList.toggle("oculta", en.isIntersecting), { threshold: 0.6 });
  saleFloatObs.observe(emit);
}
function saleIrA(sel) {
  const el = $(sel); if (!el) return;
  el.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
  if (el.matches("input")) setTimeout(() => el.focus({ preventScroll: true }), 350);
}
function renderVenta() {
  const el = $("#v-venta");
  const focusId = document.activeElement && document.activeElement.id;
  const caret = focusId && document.activeElement.selectionStart;
  const q = norm(pickQ);
  const total = draftTotal(), descuento = draftDescuento(), descMal = draftDescMal();
  const esEfectivo = (draft.pago || PAGO_INICIAL) === PAGO_INICIAL;
  const dividido = draft.pago === PAGO_DIVIDIDO, div = draftDividido(total);
  // lo que se cobra en efectivo: todo, la parte del pago dividido, o nada
  const cobroEf = esEfectivo ? total : dividido && div.ok ? div.ef : null;
  const recibido = montoTxt(draft.recibido);
  const recibidoValido = Number.isFinite(recibido);
  const vuelto = recibidoValido && cobroEf !== null ? round2(recibido - cobroEf) : null;
  const pagoInvalido = descMal || (esEfectivo && (!recibidoValido || vuelto < 0)) || (dividido && (!div.ok || !recibidoValido || vuelto < 0));
  const pagoTxt = dividido ? PAGO_DIVIDIDO_TXT : (draft.pago || PAGO_INICIAL);
  const comp = COMP_TIPOS[draft.comp] ? draft.comp : "nota", compAviso = compFalta(comp, draft.cliente, draft.doc, total);
  const opened = cajaAbierta(), cel = saleEsCel();
  if (cobroAbierto && !draft.items.length) cobroCerrar();
  const cobroScroll = $("#d-cobro .cobro-cuerpo")?.scrollTop || 0;
  const panelScroll = $("#v-venta .sale-checkout")?.scrollTop || 0;
  const vaciarBtn = `<button class="btn ghost" id="d-clear" ${draft.items.length || draft.cliente ? "" : "disabled"}>Vaciar</button>`;
  const variantProduct = salePickProductId && S.products.find(p => p.id === salePickProductId);
  const categories = [...new Set(S.products.map(p => String(p.categoria || "").trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"es"));
  if (saleCategory && !categories.includes(saleCategory)) saleCategory = ""; // la categoría ya no existe (o era de otra tienda)
  const categoryProducts = saleCategory ? S.products.filter(p => String(p.categoria || "").trim() === saleCategory) : S.products;
  const candidatos = q ? productMatches(pickQ, Infinity).map(x=>x.p) : categoryProducts;
  const products = saleShowAll ? candidatos : candidatos.slice(0, SALE_VISIBLES);
  el.innerHTML = `
    <div class="sale-heading"><div><span class="sale-eyebrow">PUNTO DE VENTA</span><h1>Nueva venta</h1><p>Busca tus productos, revisa el cobro y emite la nota.</p></div><div class="sale-heading-meta"><span class="sale-folio">${folioTxt(nextFolio())}</span><span class="sale-cash-status ${opened ? "is-open" : "is-closed"}"><i></i>${opened ? "Caja abierta" : S.cajas.length ? "Caja cerrada" : "Caja no configurada"}</span><small>${esc(usuarioActual()?.nombre || "")}</small></div></div>
    ${S.cajas.length && !opened ? `<div class="banner venta-caja"><span>La caja está cerrada: esta venta no entrará en ningún cierre.</span><button class="btn" data-view="caja">Abrir caja</button></div>` : ""}
    <div class="sale">
      <section class="panel sale-catalog">
        <div class="sale-section-head"><span class="sale-section-icon">▦</span><div><h2>Productos</h2><p>Busca por nombre o código, o elige una categoría.</p></div></div>
        <div class="sale-category-chips"><button type="button" data-sale-category="" aria-pressed="${!saleCategory}">Todos</button>${categories.map(c=>`<button type="button" data-sale-category="${esc(c)}" aria-pressed="${saleCategory===c}">${esc(c)}</button>`).join("")}</div>
        <div class="picker">
          <div class="scan-row sale-search-row"><label class="f sale-search"><span>Buscar producto</span><svg class="sale-search-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" id="d-pick" value="${esc(pickQ)}" placeholder="${S.products.length ? "Buscar producto o escanear código de barras…" : "Primero agrega productos en Inventario"}" autocomplete="off"></label><button type="button" class="btn" id="d-scan"><svg class="bc-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V5h3M20 8V5h-3M4 16v3h3M20 16v3h-3M8 9v6M11 9v6M14 9v6M17 9v6"/></svg>Escanear</button></div>
          ${salePickerHtml(products, `Crear «${esc(pickQ)}»`)}
          ${candidatos.length > products.length ? `<button type="button" class="btn ghost sale-more-products" data-sale-more>${q ? "Ver todos los resultados" : "Ver todos los productos"} (${candidatos.length})</button>` : ""}
          ${variantProduct ? saleVariantPickerHtml(variantProduct) : ""}
        </div>
      </section>
      <section class="panel sale-checkout">
        <div class="sale-section-head"><span class="sale-section-icon sale-cart-icon">▤</span><div><h2>Venta actual</h2><p>${draft.items.length ? `${draft.items.length} ${draft.items.length === 1 ? "producto" : "productos"} en esta nota` : "Agrega productos para comenzar"}</p></div></div>
        ${cel ? "" : compSelectorHtml(comp)}
        <details class="sale-customer" ${["d-cliente", "d-doc", "d-dir"].includes(focusId) || draft.cliente || draft.doc || comp !== "nota" ? "open" : ""}><summary>${cel ? `${comp === "nota" ? "Comprobante y cliente" : esc(COMP_TIPOS[comp].corto)}` : "Datos del cliente"} <small>${esc(draft.cliente || "Público en general")}</small></summary>${cel ? compSelectorHtml(comp) : ""}<div class="grid2">
          <label class="f"><span>${comp === "factura" ? "Razón social del cliente" : "Cliente"}</span><input type="text" id="d-cliente" value="${esc(draft.cliente)}" placeholder="${comp === "factura" ? "Empresa S.A.C." : "Público en general"}" autocomplete="off"></label>
          <label class="f"><span>${comp === "factura" ? "RUC del cliente" : "DNI / RUC / documento"}</span><input type="text" id="d-doc" value="${esc(draft.doc)}" placeholder="${comp === "factura" ? "11 dígitos" : "Opcional"}" autocomplete="off">${docHint(draft.doc)}</label>
          ${comp === "factura" ? `<label class="f"><span>Dirección del cliente <small>(opcional)</small></span><input type="text" id="d-dir" value="${esc(draft.dirCliente || "")}" placeholder="Av. … , distrito" autocomplete="off"></label>` : ""}
        </div></details>
        ${compAviso && draft.items.length ? `<p class="comp-aviso">${esc(compAviso)}${compEmisorListo() ? "" : ` <button type="button" class="btn ghost" data-view="config">Ir a Configuración</button>`}</p>` : ""}
        <div class="sale-cart-lines">
          ${draft.items.length ? `<div class="line line-head"><span>Producto</span><span style="text-align:right">Cant.</span><span style="text-align:right">Precio</span><span class="sub">Importe</span><span></span></div>` : ""}
          ${draft.items.map((i, k) => {
            const p = S.products.find(x => x.id === i.productId);
            const pv = p && i.variantId && p.variantes ? p.variantes.find(v=>v.id===i.variantId) : null;
            const available = pv ? n2(pv.stock) : p && totalStock(p);
            const over = p && n2(i.cant) > available;
            return `<div class="line">
              <div class="nm">${esc(i.nombre)}<small>${p ? `stock ${qty(available)} ${esc(p.unidad || "und")}` : i.productId ? "producto eliminado" : esDescuento(i) ? "se resta una sola vez" : "no descuenta stock"}</small>${over ? `<small class="warnline">Supera el stock disponible</small>` : ""}</div>
              ${esDescuento(i) ? `<div class="qty-step" style="visibility:hidden"></div>` : `<div class="qty-step"><button type="button" data-qty="${k}" data-d="-1" aria-label="Uno menos"${n2(i.cant) <= 1 ? " disabled" : ""}>−</button><input type="text" id="l-cant-${k}" data-cant="${k}" value="${esc(String(i.cant))}" inputmode="decimal" autocomplete="off" aria-label="Cantidad"><button type="button" data-qty="${k}" data-d="1" aria-label="Uno más">+</button></div>`}
              <span class="line-precio">${money(i.precio)}<small>c/u</small></span>
              <span class="sub">${money(n2(i.cant) * n2(i.precio))}</span>
              <button class="x" data-rmline="${k}" aria-label="Quitar ${esc(i.nombre)}">×</button>
            </div>`;
          }).join("") || `<p class="muted" style="margin:4px 0">Busca un producto arriba para agregarlo a la nota.</p>`}
        </div>
        ${cel && (draft.items.length || draft.cliente) ? `<div class="sale-vaciar">${vaciarBtn}</div>` : ""}
        <div class="sale-cobro${cobroAbierto ? " abierta" : ""}" id="d-cobro"${cel ? ` role="dialog" aria-label="Cobrar la venta"` : ""}>
        ${cel ? `<button type="button" class="cobro-fondo" data-cobro-cerrar tabindex="-1" aria-label="Cerrar"></button>` : ""}
        <div class="cobro-hoja">
        ${cel ? `<div class="cobro-head"><div><span>Total a cobrar</span><small>${(u => qty(u) + (u === 1 ? " unidad" : " unidades"))(draft.items.reduce((n, i) => n + itemUnits(i), 0))}${descuento && !descMal ? " · desc. " + money(descuento) : ""} · ${esc(pagoTxt)}</small></div><b>${money(total)}</b><button type="button" class="cobro-x" data-cobro-cerrar aria-label="Volver a la venta">×</button></div>` : ""}
        <div class="cobro-cuerpo">
        ${cel && compAviso && draft.items.length ? `<div class="comp-aviso">${esc(compAviso)} <button type="button" class="btn ghost" data-cobro-datos>Completar</button></div>` : ""}
        ${draft.items.length ? `<div class="sale-payment"><div class="sale-section-head compact"><span class="sale-section-icon sale-pay-icon">$</span><div><h2>Cobro</h2><p>Elige cómo paga el cliente.</p></div></div>${saleDescuentoHtml(cel, focusId)}${yapeSugerenciaHtml()}<div class="pay-field"><span id="d-pago-label">Método de pago</span><div class="pay-opts sale-pay-opts" role="group" aria-labelledby="d-pago-label">${MEDIOS_PAGO.map(m => `<button type="button" class="pago-${norm(m)}" data-pago="${esc(m)}" aria-pressed="${(draft.pago || PAGO_INICIAL) === m}"><i aria-hidden="true">${PAGO_ICONO[m] || "•"}</i>${esc(m)}</button>`).join("")}<button type="button" class="pago-dividido" data-pago="${PAGO_DIVIDIDO}" aria-pressed="${dividido}"><i aria-hidden="true">${PAGO_ICONO_DIVIDIDO}</i>Efectivo + Yape</button></div></div>
          ${dividido ? `<div class="split-pay"><label class="f split-ef"><span class="split-tit"><svg class="split-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.5v5M18 9.5v5"/></svg>¿Cuánto paga en efectivo?</span><span class="cash-input"><em aria-hidden="true">${esc(S.settings.moneda || "S/")}</em><input type="text" inputmode="decimal" id="d-parte-ef" value="${esc(draft.parteEf || "")}" placeholder="0.00" autocomplete="off"></span></label><div class="split-yape ${div.ok ? "ok" : ""}"><span class="split-tit"><svg class="split-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18h3"/></svg>Resto por Yape</span><b>${div.ok ? money(div.yape) : "—"}</b></div></div>${div.ok ? "" : `<p class="split-hint">${Number.isFinite(div.ef) ? "La parte en efectivo debe ser menor que el total (" + money(total) + ")." : "Escribe cuánto paga en efectivo; el resto va por Yape."}</p>`}` : ""}
          ${cobroEf !== null ? `<div class="cash-change"><label class="f cash-recibido"><span>¿Con cuánto paga el cliente?</span><span class="cash-input"><em aria-hidden="true">${esc(S.settings.moneda || "S/")}</em><input type="text" inputmode="decimal" id="d-recibido" value="${esc(draft.recibido)}" placeholder="0.00" autocomplete="off" aria-describedby="d-vuelto"></span></label><div class="cash-rapido" role="group" aria-label="Montos rápidos">${montosRapidos(cobroEf).map(v => `<button type="button" data-recibido="${v}" aria-pressed="${recibidoValido && recibido === v}">${v === round2(cobroEf) ? "Exacto" : money(v)}</button>`).join("")}</div><div class="cash-change-result ${vuelto === null ? "vacio" : vuelto < 0 ? "falta" : "ok"}" id="d-vuelto" aria-live="polite"><span>${vuelto !== null && vuelto < 0 ? "Falta" : "Vuelto"}</span><b>${vuelto === null ? "—" : money(Math.abs(vuelto))}</b></div></div>` : dividido ? "" : `<div class="sale-noncash-note">Se cobrará <b>${money(total)}</b> por ${esc(draft.pago)}.</div>`}
          ${yapeSelectorHtml()}
        </div>${cel ? `<details class="sale-obs-plegada" ${focusId === "d-obs" || draft.obs ? "open" : ""}><summary>Agregar observación</summary>` : ""}<label class="f sale-observations"><span>Observaciones</span><textarea id="d-obs" placeholder="Ej. Entrega a domicilio">${esc(draft.obs)}</textarea></label>${cel ? "</details>" : ""}` : `<div class="sale-empty"><span>＋</span><b>Agrega productos a la venta</b><small>Busca arriba o toca un producto del catálogo.</small></div>`}
        <div class="sale-total-card"><span>Total a cobrar</span><b id="d-total">${money(total)}</b><small>${draft.items.reduce((n,i)=>n+itemUnits(i),0)} unidades${descuento && !descMal ? " · descuento " + money(descuento) : ""} · ${esc(pagoTxt)}</small></div>
        </div>
        <div class="actions sale-actions">
          ${cel ? "" : vaciarBtn}
          <div class="r"><button class="btn primary sale-emit" id="d-emit" ${draft.items.some(i => n2(i.cant) > 0) && !pagoInvalido && !compAviso ? "" : "disabled"}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg><span>${comp === "nota" ? "Emitir venta" : "Emitir " + COMP_TIPOS[comp].corto.toLowerCase()}</span>${total ? `<b>${money(total)}</b>` : ""}</button>${draft.items.length && !pagoInvalido && compAviso ? `<small class="sale-emit-falta">${esc(compAviso)}</small>` : ""}${draft.items.length && pagoInvalido ? `<small class="sale-emit-falta">${descMal ? "El descuento es muy grande: revísalo para emitir." : dividido && !div.ok ? "Escribe cuánto paga en efectivo para emitir." : recibidoValido ? "Falta efectivo: revisa el monto recibido." : cel ? "Toca «Exacto» o el monto con que paga." : "Escribe con cuánto paga el cliente para emitir."}</small>` : ""}</div>
        </div>
        </div></div>
        <details class="sale-preview"><summary>Vista previa de la nota</summary>${ticketHtml({ folio: nextFolio(), fecha: new Date().toISOString(), cliente: draft.cliente, doc: draft.doc, ...(comp !== "nota" ? { comprobante: { tipo: COMP_TIPOS[comp].codigo, serie: compSerie(comp), numero: corrSiguiente(compSerie(comp)) }, dirCliente: comp === "factura" ? draft.dirCliente : "" } : {}), obs: draft.obs, pago: pagoTxt, ...(dividido && div.ok ? { pagos: [{ medio: "Efectivo", monto: div.ef }, { medio: "Yape", monto: div.yape }] } : {}), recibido: cobroEf !== null && recibidoValido ? recibido : null, vuelto: cobroEf !== null && recibidoValido && vuelto >= 0 ? vuelto : null, items: [...draft.items.filter(i => n2(i.cant) > 0), ...(descuento && !descMal ? [lineaDescuento(descuento)] : [])], total }, true)}</details>
      </section>
    </div>
    ${saleFloatHtml(total, pagoInvalido || !!compAviso, recibidoValido, compAviso)}`;
  saleFloatObservar();
  if (cobroScroll) { const c = $("#d-cobro .cobro-cuerpo"); if (c) c.scrollTop = cobroScroll; }
  if (panelScroll) { const pn = $("#v-venta .sale-checkout"); if (pn) pn.scrollTop = panelScroll; }
  if (focusId && document.getElementById(focusId)) { const i = document.getElementById(focusId); i.focus(); try { i.setSelectionRange(caret, caret); } catch {} }
}
// buscador de productos de Nueva venta y de Cotizaciones
// `max`: cuántos devolver; los parecidos (no exactos) solo completan hasta 8
function productMatches(text, max = 8) {
  const q = norm(text), palabras = palabrasDe(text);
  if (!q) return [];
  const res = [], otros = [];
  S.products.forEach(p => {
    const hay = productoTexto(p);
    if (tieneTodas(hay, palabras)) res.push({ p, s: 1 + (hay.startsWith(q) ? 0.5 : 0) + (hay.includes(q) ? 0.2 : 0) });
    else otros.push(p);
  });
  // el parecido (errores de tipeo) solo se calcula si hace falta y el catálogo no es enorme
  if (res.length < 8 && S.products.length <= CATALOGO_GRANDE) {
    const parecidos = [];
    otros.forEach(p => {
      const s = similarity({ nombre: text }, p);
      if (s >= 0.35) parecidos.push({ p, s });
    });
    res.push(...parecidos.sort((a, b) => b.s - a.s).slice(0, 8 - res.length));
  }
  return res.sort((a, b) => b.s - a.s).slice(0, max);
}
// Cotizaciones, Ingreso y Traslado: los primeros resultados y, si hay más, un botón que los muestra todos
const busquedaAbierta = {}; // lugar → texto del que se pidió ver todo
function busquedaLista(lugar, texto) {
  const todos = productMatches(texto, Infinity);
  const res = busquedaAbierta[lugar] === texto ? todos : todos.slice(0, SALE_VISIBLES);
  return { res, mas: todos.length > res.length ? `<button type="button" class="btn ghost busq-mas" data-busq-mas="${lugar}">Ver todos los resultados (${todos.length})</button>` : "" };
}
// `redibujar` vuelve a armar la lista; se conserva hasta dónde se había deslizado
function busquedaAbrir(lugar, texto, caja, redibujar) {
  const y = $(caja)?.scrollTop || 0;
  busquedaAbierta[lugar] = texto;
  redibujar();
  const c = $(caja); if (c) c.scrollTop = y;
}
function pickerResultsHtml(res, quickLabel) {
  const fotos = anyFoto(), th = p => fotos ? thumbHtml(p, "sm") : "";
  const variantBtn = (p, v) => `<button data-addline="${esc(p.id)}" data-variant="${esc(v.id)}">${th(p)}<span>${esc(p.nombre)} – ${esc([v.talla, v.color].filter(Boolean).join(" / "))}</span><span class="num">${money(v.precio ?? p.precio)}</span><small>${esc(v.codigo || p.codigo || "")}</small><small class="num">stock ${qty(v.stock)} ${esc(p.unidad || "und")}</small></button>`;
  const productBtn = p => `<button data-addline="${esc(p.id)}">${th(p)}<span>${esc(p.nombre)}</span><span class="num">${money(p.precio)}</span><small>${esc(p.categoria || "Sin categoría")}</small><small class="num">stock ${qty(p.stock)} ${esc(p.unidad || "und")}</small></button>`;
  const rows = res.map(x => x.p.variantes && x.p.variantes.length ? x.p.variantes.map(v => variantBtn(x.p, v)).join("") : productBtn(x.p)).join("");
  return `<div class="results${fotos ? " with-thumb" : ""}">${rows || `<div style="padding:10px" class="muted">Sin coincidencias. <button class="btn ghost" data-quickadd="1" style="padding:2px 6px">${quickLabel}</button></div>`}</div>`;
}
// línea de venta o cotización a partir de un producto (y su variante, si tiene)
function itemFromProduct(p, variant) {
  return { productId: p.id, ...(variant ? { variantId: variant.id, talla: variant.talla || "", color: variant.color || "" } : {}), nombre: p.nombre + (variant ? " – " + [variant.talla, variant.color].filter(Boolean).join(" / ") : ""), unidad: p.unidad || "und", cant: 1, precio: n2(variant && variant.precio != null ? variant.precio : p.precio) };
}
function addLine(p, variant) {
  if(p.variantes&&p.variantes.length&&!variant)return;
  const ex = draft.items.find(i => i.productId === p.id && i.variantId === (variant&&variant.id));
  if (ex) ex.cant = n2(ex.cant) + 1;
  else draft.items.push(itemFromProduct(p, variant));
  saleUltimoNombre = (ex || draft.items[draft.items.length - 1]).nombre;
  salePickProductId = null; pickQ = ""; saveDraft(); renderVenta(); $("#d-pick").focus();
}
$("#v-venta").addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.view) return go(t.dataset.view);
  if (t.dataset.saleCategory !== undefined) { saleCategory = t.dataset.saleCategory; saleShowAll = false; salePickProductId = null; return renderVenta(); }
  if (t.hasAttribute("data-sale-more")) { saleShowAll = true; return renderVenta(); }
  if (t.dataset.saleProduct) { salePickProductId = t.dataset.saleProduct; renderVenta(); $("#v-venta .sale-variant-picker")?.scrollIntoView({ block: "nearest" }); return; }
  if (t.hasAttribute("data-sale-variants-close")) { salePickProductId = null; return renderVenta(); }
  if (t.dataset.addline) { const p = S.products.find(x => x.id === t.dataset.addline); if (p) addLine(p,t.dataset.variant&&p.variantes&&p.variantes.find(v=>v.id===t.dataset.variant)); return; }
  if (t.dataset.qty) { const it = draft.items[+t.dataset.qty]; if (it) { const c = n2(it.cant); it.cant = Math.max(c < 1 ? c : 1, c + n2(t.dataset.d)); saveDraft(); renderVenta(); } return; }
  if (t.dataset.rmline) { draft.items.splice(+t.dataset.rmline, 1); saveDraft(); return renderVenta(); }
  if (t.dataset.quickadd) { const name = pickQ; pickQ = ""; openProduct(null); $("#p-nombre").value = name; showSimilar(); return; }
  if (t.dataset.pago) { const antes = draft.pago; draft.pago = t.dataset.pago; if (draft.pago !== antes) draft.recibido = ""; if (draft.pago !== PAGO_DIVIDIDO) draft.parteEf = ""; if (!draftUsaYape()) draft.yapeId = null; else if (yapeSesion) yapeProgramar(0); saveDraft(); return renderVenta(); }
  if (t.dataset.comp) { draft.comp = t.dataset.comp; saveDraft(); return renderVenta(); }
  if (t.dataset.recibido) { draft.recibido = t.dataset.recibido; saveDraft(); return renderVenta(); }
  if (t.id === "d-scan") return abrirEscaner(ventaCodigo, "Apunta la cámara a cada producto. Se agregan solos; toca Listo al terminar.");
  if (t.id === "d-clear") { draft = blankDraft(); saveDraft(); return renderVenta(); }
  if (t.id === "d-emit") return emitNote(t);
  if (t.hasAttribute("data-float-ver")) return saleIrA("#v-venta .sale-checkout");
  if (t.hasAttribute("data-cobro-abrir")) return cobroAbrir();
  if (t.hasAttribute("data-cobro-cerrar")) return cobroCerrar();
  if (t.hasAttribute("data-cobro-datos")) {
    cobroCerrar();
    if (!compEmisorListo()) return saleIrA("#v-venta .sale-checkout .comp-aviso");
    const det = $("#v-venta .sale-customer"); if (det) det.open = true;
    return saleIrA(docTipo(draft.doc) === "RUC" || (draft.comp !== "factura" && docTipo(draft.doc)) ? "#d-cliente" : "#d-doc");
  }
  if (t.hasAttribute("data-float-emit")) {
    const emit = $("#d-emit");
    if (emit && !emit.disabled) return emitNote(emit);
    if (draftDescMal() && $("#d-descuento")) return saleIrA("#d-descuento");
    if (draft.items.some(i => n2(i.cant) > 0)) { if (compFalta(draft.comp, draft.cliente, draft.doc, draftTotal()) && $(".comp-aviso")) return saleIrA(compEmisorListo() ? (docTipo(draft.doc) === "RUC" || (draft.comp !== "factura" && docTipo(draft.doc)) ? "#d-cliente" : "#d-doc") : ".comp-aviso"); if (draft.pago === PAGO_DIVIDIDO && !draftDividido(draftTotal()).ok && $("#d-parte-ef")) return saleIrA("#d-parte-ef"); if ($("#d-recibido")) return saleIrA("#d-recibido"); }
    return saleIrA("#v-venta .sale-cart-lines");
  }
});
$("#v-venta").addEventListener("input", e => {
  const t = e.target;
  if (t.id === "d-pick") {
    pickQ = t.value;
    saleShowAll = false;
    salePickProductId = null;
    clearTimeout(pickTimer);
    pickTimer = 0;
    if (S.products.length <= SEMEJANZA_MAX) return renderVenta();
    pickTimer = setTimeout(() => { pickTimer = 0; renderVenta(); }, 120);
    return;
  }
  if (t.id === "d-cliente") { draft.cliente = t.value; saveDraft(); return renderVenta(); }
  if (t.id === "d-doc") { draft.doc = t.value; saveDraft(); return renderVenta(); }
  if (t.id === "d-dir") { draft.dirCliente = t.value; saveDraft(); return renderVenta(); }
  if (t.id === "d-obs") { draft.obs = t.value; saveDraft(); return renderVenta(); }
  if (t.id === "d-descuento") {
    const v = t.value.replace(",", ".").replace(/[^0-9.]/g, ""); if (v !== t.value) t.value = v;
    if (montoTxt(draft.recibido) === draftTotal()) draft.recibido = ""; // era el monto exacto del total anterior
    draft.descuento = v;
    saveDraft(); return renderVenta();
  }
  if (t.id === "d-recibido") { draft.recibido = t.value; saveDraft(); return renderVenta(); }
  if (t.id === "d-parte-ef") { draft.parteEf = t.value; saveDraft(); return renderVenta(); }
  if (t.dataset.cant) { const v = t.value.replace(",", ".").replace(/[^0-9.]/g, ""); if (v !== t.value) t.value = v; draft.items[+t.dataset.cant].cant = v === "" ? "" : n2(v); saveDraft(); return renderVenta(); }
});
$("#v-venta").addEventListener("keydown", e => {
  if (e.target.id === "d-pick" && e.key === "Enter") {
    e.preventDefault();
    if (pickTimer) { clearTimeout(pickTimer); pickTimer = 0; renderVenta(); }
    const t = pickQ.trim(), hit = buscarCodigo(t);
    if (hit) { const m = ventaCodigo(t); if (hit.v || !hit.p.variantes || !hit.p.variantes.length) return; return toast(m); }
    // un código que no existe no debe agregar el producto más parecido
    if (pareceCodigo(t) && !productMatches(t).some(x => x.s >= 1)) {
      pickQ = ""; renderVenta();
      return toast("No hay ningún producto con el código " + t);
    }
    const b = $("#v-venta [data-sale-product], #v-venta [data-addline], #v-venta [data-quickadd]");
    if (b) b.click();
  }
});
// una sola emisión a la vez: si la pantalla se redibuja mientras tanto, el botón nuevo no vende otra vez
let ventaEmitiendo = false;
async function emitNote(btn) {
  if (ventaEmitiendo) return;
  ventaEmitiendo = true;
  try { return await emitirVenta(btn); } finally { ventaEmitiendo = false; }
}
async function emitirVenta(btn) {
  if (!exigir("venta.crear", "crear ventas")) return;
  const items = draft.items.filter(i => n2(i.cant) > 0).map(i => {
    const linea = { ...i, cant: n2(i.cant), precio: n2(i.precio) };
    // el costo se guarda con la venta: si después cambia, la ganancia de esta venta no se mueve
    const p = i.productId && S.products.find(x => x.id === i.productId);
    if (p && tieneCosto(p)) linea.costo = n2(p.costo); else delete linea.costo;
    if (p) linea.igv = p.igv || "gravado"; // afectación del IGV al vender (la boleta o factura no cambia si después se edita el producto)
    return linea;
  });
  if (!items.length) return;
  const desc = draftDescuento();
  if (desc) {
    if (desc >= round2(items.reduce((a, i) => a + i.cant * i.precio, 0))) return toast("El descuento debe ser menor que el total de la venta.");
    items.push(lineaDescuento(desc));
  }
  const totalCobro = round2(items.reduce((a, i) => a + i.cant * i.precio, 0));
  const esEfectivo = (draft.pago || PAGO_INICIAL) === PAGO_INICIAL;
  const dividido = draft.pago === PAGO_DIVIDIDO, div = draftDividido(totalCobro);
  if (dividido && !div.ok) return toast("Escribe cuánto paga en efectivo. Debe ser menor que el total; el resto va por Yape.");
  const cobroEf = esEfectivo ? totalCobro : dividido ? div.ef : null;
  const recibido = cobroEf !== null ? montoTxt(draft.recibido) : null;
  if (cobroEf !== null && (!Number.isFinite(recibido) || recibido < cobroEf)) return toast("Ingresa el efectivo recibido. Debe ser igual o mayor a " + money(cobroEf) + ".");
  const comp = COMP_TIPOS[draft.comp] ? draft.comp : "nota";
  { const aviso = compFalta(comp, draft.cliente, draft.doc, totalCobro); if (aviso) return toast(aviso); }
  const fromQuote = draft.cotizacionId;
  const note = {
    id: uid(), folio: nextFolio(), fecha: new Date().toISOString(),
    cliente: draft.cliente.trim(), doc: draft.doc.trim(), docTipo: docTipo(draft.doc), obs: draft.obs.trim(), pago: dividido ? PAGO_DIVIDIDO_TXT : (draft.pago || PAGO_INICIAL),
    ...(dividido ? { pagos: [{ medio: "Efectivo", monto: round2(div.ef) }, { medio: "Yape", monto: div.yape }] } : {}),
    ...(comp !== "nota" ? { comprobante: { tipo: COMP_TIPOS[comp].codigo, serie: compSerie(comp), numero: corrSiguiente(compSerie(comp)) }, ...(comp === "factura" && String(draft.dirCliente || "").trim() ? { dirCliente: draft.dirCliente.trim() } : {}) } : {}),
    items, total: totalCobro, ...(cobroEf !== null ? { recibido: round2(recibido), vuelto: round2(recibido - cobroEf) } : {}), estado: "emitida",
  };
  // la caja que este equipo ve abierta; el servidor la revisa y, si otro equipo ya la cerró, la corrige o la marca
  { const cj = cajaAbierta(); if (cj) note.cajaId = cj.id; }
  // sin ventana de confirmación: se emite al tocar el botón, que se bloquea para no vender dos veces
  btn.disabled = true;
  // Yape elegido: se aparta antes de vender, así dos trabajadores no usan el mismo pago
  const yapePago = await yapeApartarParaVenta(dividido ? div.yape : totalCobro, note.folio);
  if (yapePago === false) { btn.disabled = false; return; }
  if (yapePago) { note.yapeId = yapePago.id; note.yapeNombre = yapePago.nombre || ""; note.yapeMonto = n2(yapePago.monto); if (yapePago.nota) note.yapeNota = yapePago.nota; }
  let guardada = false; // la venta ya quedó en la base: un error de pantalla después NO es una venta fallida
  try {
    await flushPendingStock();
    note.vendedorId = usuarioActual()?.id;
    note.vendedorNombre = usuarioActual()?.nombre;
    if (usaTransacciones()) {
      const r = await fbMovimiento({ deltas: deltasDe(items, -1), nota: note });
      note.id = r.id; note.folio = r.folio;
    } else {
      const freshNotes = await readNotes();
      note.folio = nextFreeFolio(freshNotes);
      saleAdjusting = true;
      const changed = await adjustStock(items, -1);
      try {
        const latestNotes = await readNotes();
        if (latestNotes.some(n => n2(n.folio) === n2(note.folio))) note.folio = nextFreeFolio(latestNotes);
        await putNote(note);
      }
      catch (err) {
        await restoreProducts(changed);
        try { await deleteNote(note.id); } catch {}
        throw err;
      }
      saleAdjusting = false;
    }
    guardada = true;
    // la cotización de la que salió la venta queda marcada como vendida
    if (fromQuote) { try { await patchQuote(fromQuote, { estado: "vendida", notaId: note.id, notaFolio: note.folio }); } catch {} }
    if (note.comprobante) corrUsar(note.comprobante.serie, note.comprobante.numero);
    draft = blankDraft(); saveDraft();
    S.selNote = note.id;
    toast((note.comprobante ? COMP_TIPOS[comp].corto + " " + compNumTxt(note.comprobante) : "Nota " + folioTxt(note.folio)) + " emitida" + (yapePago ? " · Yape de " + (yapePago.nombre || "cliente") + " marcado como usado" : ""));
    if (yapePago) yapeConsultar();
    go("notas");
  } catch (err) {
    saleAdjusting = false;
    if (guardada) {
      // Se guardó (stock y nota): no se devuelve el Yape ni se deja la venta para cobrarla otra vez.
      console.error("Venta guardada, pero falló la pantalla:", err);
      draft = blankDraft(); saveDraft(); S.selNote = note.id;
      toast("Nota " + folioTxt(note.folio) + " emitida. La pantalla tuvo un problema al actualizarse (" + String(err && err.message || err).slice(0, 100) + ").");
      try { go("notas"); } catch (e) { console.error(e); }
      return;
    }
    toast("No se pudo emitir la nota; se revirtieron los cambios. " + failMsg(err)); btn.disabled = false; await yapeDevolver(yapePago); }
}
async function readNotes() {
  if (db && db.lastNotes) return db.lastNotes();
  if (db) { const snap = await db.collection("notes").get(); return snap.docs.map(d => ({ id: d.id, ...d.data() })); }
  return [...mem.notes.values()].map(n => ({ ...n }));
}
function nextFreeFolio(notes) {
  const used = new Set(notes.map(n => n2(n.folio)));
  let folio = notes.reduce((m, n) => Math.max(m, n2(n.folio)), 0) + 1;
  while (used.has(folio)) folio++;
  return folio;
}
async function restoreProducts(snapshots) {
  for (const p of snapshots) {
    const body = { ...p }; delete body.id;
    if (db) await db.collection("products").doc(p.id).set(body);
    else { mem.products.set(p.id, { ...p }); syncMem(); }
  }
}
async function adjustStock(items, sign) {
  const byKey = {};
  items.forEach(i => { if (i.productId) {const key=i.productId+":"+(i.variantId||"");byKey[key]=(byKey[key]||0)+n2(i.cant);} });
  const snapshots = [];
  for (const key of Object.keys(byKey)) {
    const [id, vid] = key.split(":"), p = await readProduct(id);
    if (!p || (vid && !(p.variantes || []).some(v => v.id === vid))) throw new Error("Producto o variante no disponible");
  }
  try {
    for (const [key, c] of Object.entries(byKey)) {
      const [id, vid] = key.split(":"), p = await readProduct(id);
      snapshots.push(structuredClone(p));
      if (vid) {
        const v = p.variantes.find(x => x.id === vid);
        v.stock = Math.round((n2(v.stock) + sign * c) * 1000) / 1000; p.stock = totalStock(p);
        await patchProduct(id, { variantes: p.variantes, stock: p.stock, actualizado: new Date().toISOString() });
      } else {
        p.stock = Math.round((n2(p.stock) + sign * c) * 1000) / 1000;
        await patchProduct(id, { stock: p.stock, actualizado: new Date().toISOString() });
      }
    }
  } catch (err) { await restoreProducts(snapshots); throw err; }
  return snapshots;
}

// ---------- Firebase: venta, anulación y conteo, todo junto o nada ----------
// Con internet va en una transacción: si otro equipo cambió el mismo producto o tomó el mismo folio,
// Firebase la repite con los datos nuevos, así nunca se pisan el stock ni se repite el número de nota.
// Sin internet no hay transacciones: va en un lote, que también se guarda entero o nada y se envía al volver la conexión.
const usaTransacciones = () => !!(fbMode && fb && fb.negocioId && db);
const sinRed = e => !navigator.onLine || /unavailable|deadline-exceeded/.test(String((e && e.code) || ""));
const FOLIO_ID = folio => "folio-" + folio;
function deltasDe(items, sign) {
  const deltas = new Map();
  items.forEach(i => {
    if (!i.productId) return;
    const key = i.productId + ":" + (i.variantId || "");
    deltas.set(key, (deltas.get(key) || 0) + sign * n2(i.cant));
  });
  return deltas;
}
// agrupa los cambios por producto: Map(id → [{ vid, d }])
function deltasPorProducto(deltas) {
  const porId = new Map();
  for (const [key, d] of deltas) {
    const [id, vid] = key.split(":");
    if (!porId.has(id)) porId.set(id, []);
    porId.get(id).push({ vid, d });
  }
  return porId;
}
// calcula el stock nuevo de un producto leído; piso0 = el conteo manual no baja de cero
function parcheStock(p, cambios, piso0) {
  const r = x => Math.round(x * 1000) / 1000;
  const ajusta = (actual, d) => piso0 ? Math.max(0, r(n2(actual) + d)) : r(n2(actual) + d);
  const patch = { actualizado: new Date().toISOString() };
  if (cambios.some(c => c.vid)) {
    const variantes = (p.variantes || []).map(v => ({ ...v }));
    for (const c of cambios) {
      const v = variantes.find(x => x.id === c.vid);
      if (!v) throw new Error("Producto o variante no disponible");
      v.stock = ajusta(v.stock, c.d);
    }
    patch.variantes = variantes;
    patch.stock = totalStock({ variantes });
  } else {
    patch.stock = ajusta(p.stock, cambios.reduce((a, c) => a + c.d, 0));
  }
  return patch;
}
// deltas: Map("producto:variante" → cambio). nota: venta nueva. anular: nota que se anula.
// Devuelve el id y el folio con que quedó guardada la venta.
async function fbMovimiento({ deltas, nota = null, anular = null, piso0 = false, soloEnLinea = false }) {
  if (soloEnLinea && !navigator.onLine) throw Object.assign(new Error("Sin conexión"), { code: "unavailable" });
  if (anular && anular.estado === "anulada") throw Object.assign(new Error("Ya anulada"), { aviso: "Esa nota ya estaba anulada." });
  // Cimiento: el stock, la nota con su folio y la anulación se guardan juntos dentro de la base.
  const lista = [...deltas].map(([key, d]) => { const [id, vid] = key.split(":"); return { id, variantId: vid || null, delta: Math.round(d * 1000) / 1000 }; });
  // El folio lo da el servidor; el de este equipo solo se usa si la venta se hizo sin internet.
  const notaEnvio = nota ? { ...nota, folio: n2(nota.folio) || nextFolio() } : null;
  const desde = Math.max(0, ...S.notes.map(n => n2(n.folio))) + 1;
  try {
    const r = await fb.F.rpc("movimiento", { negocio: fb.negocioId, deltas: lista, nota: notaEnvio, anular: anular ? anular.id : null, piso0, desde });
    return r || { id: nota ? nota.id : null, folio: notaEnvio ? notaEnvio.folio : 0 };
  } catch (e) {
    // Los mensajes de la base (falta stock, nota ya anulada) están escritos para quien atiende la caja.
    if (e && (e.code === "invalid-argument" || e.code === "already-exists") && e.message) e.aviso = e.message;
    throw e;
  }
}
// cola de cambios de stock por talla hechos sin internet (sobrevive si se cierra la app)
const PEND_KEY = "mostrador.stockPendiente";
function pendLeer() { try { return JSON.parse(localStorage.getItem(PEND_KEY) || "[]"); } catch { return []; } }
function pendGuardar(lista) { try { localStorage.setItem(PEND_KEY, JSON.stringify(lista)); } catch {} }
let pendEnviando = false;
async function stockPendienteEnviar() {
  if (pendEnviando || !usaTransacciones() || !navigator.onLine) return;
  pendEnviando = true;
  try {
    for (const m of pendLeer()) {
      if (m.nid !== fb.negocioId) continue;
      try { await fbMovimiento({ deltas: new Map(m.deltas), piso0: m.piso0, soloEnLinea: true }); }
      catch (e) {
        // sin red o sin permiso: queda en la cola para el próximo intento
        if (sinRed(e) || String(e && e.code).includes("permission")) break;
        // el producto o la talla ya no existe: no hay a qué aplicarlo
      }
      pendGuardar(pendLeer().filter(x => x.id !== m.id));
    }
  } finally { pendEnviando = false; }
}
addEventListener("online", () => setTimeout(stockPendienteEnviar, 1500));

