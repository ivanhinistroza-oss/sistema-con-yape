// ---------- caja: apertura y cierre ----------
// Una sola caja abierta por negocio. Compara el efectivo esperado (monto inicial + ventas en efectivo
// desde la apertura) con el contado. Yape, Plin, tarjeta y transferencia se informan, pero no entran al efectivo.
let cajaForm = { inicial: "", contado: "", obs: "", obsApertura: "" }, cajasBlocked = false;
// Con Cimiento, abrir y cerrar pasan por el servidor (cimiento/002_caja_unica.sql): una sola caja abierta,
// el cierre se calcula allí con las ventas de todos los equipos y se guarda una sola vez.
// cajaProteccion: null = aún no se sabe, false = el servidor todavía no tiene esas funciones (se usa el camino anterior).
let cajaProteccion = null, cajaCierreOp = null;
const cajaServidor = () => usaTransacciones() && cajaProteccion !== false;
async function cajaRpc(nombre, args) {
  try {
    const r = await fb.F.rpc(nombre, { negocio: fb.negocioId, ...args });
    cajaProteccion = true;
    return r;
  } catch (e) {
    if (CajaReglas.faltaFuncion(e)) { cajaProteccion = false; return undefined; }
    if (e && e.code === "invalid-argument" && e.message) e.aviso = e.message;
    throw e;
  }
}
// ventas de esta cuenta que aún esperan en la cola del equipo (hechas sin internet)
async function cajaPendientes() {
  if (!fb || !fb.F.escriturasPendientes) return 0;
  try { await fb.F.enviarPendientes(); } catch {}
  return fb.F.escriturasPendientes(fb.negocioId);
}
// lo que respondió el servidor se ve enseguida, sin esperar al aviso en vivo
function cajaGuardarLocal(c) {
  if (!c || !c.id) return;
  S.cajas = [...S.cajas.filter(x => x.id !== c.id), { ...c }];
}
const cajaAbierta = () => S.cajas.filter(c => c.estado === "abierta").sort((a, b) => String(b.abiertaEn).localeCompare(String(a.abiertaEn)))[0] || null;
const cajasCerradas = () => S.cajas.filter(c => c.estado === "cerrada").sort((a, b) => String(b.cerradaEn).localeCompare(String(a.cerradaEn)));
// acepta 150, 150.50 o 150,50; lo demás (como 1,200) se rechaza para no leer mal el monto
function cajaMonto(txt) {
  const t = String(txt || "").trim().replace(",", ".");
  return /^\d+(\.\d{1,2})?$/.test(t) ? round2(t) : null;
}
function cajaResumen(c) {
  const notes = CajaReglas.notasDeCaja(c, S.notes);
  const ok = notes.filter(n => n.estado !== "anulada");
  const pagos = pagoResumen(notes);
  const efectivo = pagos.find(d => d.label === PAGO_INICIAL)?.total || 0;
  return {
    pagos, efectivo, esperado: round2(n2(c.montoInicial) + efectivo),
    ventasCount: ok.length, ventasTotal: round2(ok.reduce((a, n) => a + n2(n.total), 0)), anuladas: notes.length - ok.length,
    vendedores: cajaVendedores(notes),
  };
}
// detalle por vendedora: cuántas ventas, cuánto, por qué medio y cada venta (hora, nota, pago, total)
const cajaHora = iso => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" }); };
function cajaVendedores(notes) {
  const grupos = new Map();
  [...notes].sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))).forEach(n => {
    const nombre = String(n.vendedorNombre || "").trim() || "Sin nombre";
    const g = grupos.get(nombre) || { nombre, notas: [] };
    g.notas.push(n); grupos.set(nombre, g);
  });
  return [...grupos.values()].map(g => {
    const ok = g.notas.filter(n => n.estado !== "anulada");
    return {
      nombre: g.nombre, count: ok.length, total: round2(ok.reduce((a, n) => a + n2(n.total), 0)),
      anuladas: g.notas.length - ok.length, pagos: pagoResumen(g.notas),
      ventas: g.notas.map(n => ({ folio: n.folio, fecha: n.fecha, pago: n.pago || PAGO_SIN_DATO, total: round2(n2(n.total)), anulada: n.estado === "anulada" })),
    };
  }).sort((a, b) => b.total - a.total);
}
function cajaVendedoresHtml(vs) {
  if (!vs || !vs.length) return "";
  return `<div class="caja-vend">
    <div class="caja-vend-tit">Ventas por vendedora</div>
    ${vs.map(v => `<details class="caja-vend-item">
      <summary><span class="caja-vend-nom">${esc(v.nombre)} <span class="muted">(${v.count} ${v.count === 1 ? "venta" : "ventas"}${v.anuladas ? ", " + v.anuladas + " anulada" + (v.anuladas === 1 ? "" : "s") : ""})</span></span><b class="num">${money(v.total)}</b></summary>
      <div class="caja-vend-pagos">${v.pagos.map(d => `<span><i class="sw" style="background:${pagoColor(d.label)}"></i>${esc(d.label)} (${d.count}) <b class="num">${money(d.total)}</b></span>`).join("")}</div>
      <table class="caja-vend-tabla"><thead><tr><th>Hora</th><th>Nota</th><th>Pago</th><th class="num">Total</th></tr></thead>
      <tbody>${v.ventas.map(x => `<tr${x.anulada ? ' class="anulada"' : ""}><td>${cajaHora(x.fecha)}</td><td>${esc(folioTxt(x.folio))}</td><td>${esc(x.pago)}${x.anulada ? " · anulada" : ""}</td><td class="num">${money(x.total)}</td></tr>`).join("")}</tbody></table>
    </details>`).join("")}
  </div>`;
}
// Lo vendido por cada medio de pago, en grande, para cuadrar sin leer el ticket.
// Efectivo y Yape salen siempre (aunque sean 0); los demás, solo si hubo cobros. Un pago dividido suma cada parte en su medio.
function cajaMediosHtml(pagos, total, ventas) {
  const lista = pagos || [], de = m => lista.find(d => d.label === m);
  const filas = [...MEDIOS_PAGO.filter(m => m === PAGO_INICIAL || m === "Yape" || de(m)).map(m => de(m) || { label: m, count: 0, total: 0 }), ...lista.filter(d => !MEDIOS_PAGO.includes(d.label))];
  return `<div class="caja-medios">
    ${filas.map(d => `<div class="caja-medio cm-${norm(d.label).replace(/[^a-z]+/g, "-")}"><i aria-hidden="true">${PAGO_ICONO[d.label] || "•"}</i><span class="cm-txt"><span>${esc(d.label)}</span><b class="num">${money(d.total)}</b><small>${d.count === 1 ? "1 cobro" : d.count + " cobros"}</small></span></div>`).join("")}
    <div class="caja-medio cm-total"><span class="cm-txt"><span>Total vendido</span><b class="num">${money(total)}</b><small>${n2(ventas) === 1 ? "1 venta" : n2(ventas) + " ventas"}</small></span></div>
  </div>`;
}
// Último cierre: el resultado y los montos a la vista; el ticket completo queda plegado.
let cajaTicketAbierto = false;
function cajaUltimoHtml(c, aviso, conMontos) {
  const d = round2(n2(c.diferencia));
  return `<div class="caja-last"><h2>Último cierre</h2><p class="caja-last-sub">${fmtDate(c.cerradaEn)}${c.cerradaPorNombre ? " · " + esc(c.cerradaPorNombre) : ""}</p>${cajaAvisoHtml(aviso)}
    <p class="rc-dif ${d === 0 ? "cuadra" : d < 0 ? "falta" : "sobra"}">${esc(cajaDifTxt(d))}</p>
    ${conMontos ? cajaMediosHtml(c.pagos, c.ventasTotal, c.ventasCount) + `<div class="caja-lines"><div class="tr"><span>Efectivo que debía haber</span><b class="num">${money(c.esperado)}</b></div><div class="tr"><span>Efectivo contado</span><b class="num">${money(c.contado)}</b></div></div>` : ""}
    <details class="caja-ticket"${cajaTicketAbierto ? " open" : ""}><summary>Ver ticket completo</summary>${cajaTicketHtml(c)}</details>
    <div class="ticket-actions"><button class="btn" data-caja-print="${esc(c.id)}">Imprimir cierre</button></div></div>`;
}
function cajaDifTxt(d) {
  d = round2(d);
  return d === 0 ? "Efectivo cuadra" : d < 0 ? "Faltan " + money(-d) : "Sobran " + money(d);
}
function cajaTicketHtml(c) {
  const tr = (a, b, cls = "") => `<div class="tr ${cls}"><span>${esc(a)}</span><span>${esc(b)}</span></div>`;
  return `<div class="ticket">
    <div class="c biz">${esc(S.settings.negocio)}</div>
    <div class="c"><b>CIERRE DE CAJA</b></div><hr>
    ${tr("Apertura", fmtDate(c.abiertaEn))}${tr("Abrió", c.abiertaPorNombre || "")}${c.obsApertura ? `<div class="wrap">Obs. de apertura: ${esc(c.obsApertura)}</div>` : ""}
    ${tr("Cierre", fmtDate(c.cerradaEn))}${tr("Cerró", c.cerradaPorNombre || "")}<hr>
    ${tr("Monto inicial", money(c.montoInicial))}${tr("Ventas en efectivo", money(c.efectivo))}
    ${tr("Efectivo esperado", money(c.esperado))}${tr("Efectivo contado", money(c.contado))}
    ${tr(n2(c.diferencia) === 0 ? "Diferencia" : n2(c.diferencia) < 0 ? "Faltante" : "Sobrante", money(Math.abs(n2(c.diferencia))), "tot")}<hr>
    <div><b>Ventas por medio de pago</b></div>
    ${(c.pagos || []).map(d => tr(d.label + " (" + d.count + ")", money(d.total))).join("") || `<div>Sin ventas</div>`}
    ${tr("Total vendido", money(c.ventasTotal))}
    ${c.anuladas ? tr("Notas anuladas", String(c.anuladas)) : ""}
    ${(c.vendedores || []).length ? `<hr><div><b>Ventas por vendedora</b></div>${c.vendedores.map(v => `<div style="margin-top:6px">
      <div class="tr" style="font-weight:700"><span>${esc(v.nombre)} (${v.count})</span><span>${money(v.total)}</span></div>
      ${(v.pagos || []).map(d => `<div class="tr" style="padding-left:1em"><span>${esc(d.label)} (${d.count})</span><span>${money(d.total)}</span></div>`).join("")}
      ${(v.ventas || []).map(x => `<div class="tr" style="padding-left:1em;font-size:.9em${x.anulada ? ";text-decoration:line-through" : ""}"><span>${cajaHora(x.fecha)} #${esc(String(x.folio))} ${x.anulada ? "ANULADA" : esc(x.pago === PAGO_DIVIDIDO_TXT ? "Dividido" : x.pago)}</span><span style="white-space:nowrap">${money(x.total)}</span></div>`).join("")}
    </div>`).join("")}` : ""}
    ${c.obsCierre ? `<hr><div class="wrap">Obs.: ${esc(c.obsCierre)}</div>` : ""}
  </div>`;
}
// copia de seguridad: en Firebase solo se escuchan los últimos cierres; si las reglas aún no lo permiten, no bloquea la copia
async function cajasCompletas() {
  if (!db || !db.cajasServidor || cajasBlocked) return S.cajas;
  const snap = await db.cajasServidor();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}
async function putCaja(c) {
  const body = { ...c }; delete body.id;
  if (db) await db.collection("cajas").doc(c.id).set(body);
  else { mem.cajas.set(c.id, { ...c }); syncMem(); }
}
async function patchCaja(id, patch) {
  if (db) await db.collection("cajas").doc(id).update(patch);
  else { const c = mem.cajas.get(id); if (c) Object.assign(c, patch); syncMem(); }
}
function renderCaja() {
  if (!exigir("caja.usar", "usar la caja")) return;
  // con Firebase solo se escuchan las notas recientes: una caja abierta hace muchos días necesita las suyas
  const abiertaAntes = cajaAbierta();
  if (abiertaAntes) notasAsegurar(new Date(abiertaAntes.abiertaEn));
  const el = $("#v-caja");
  const focusId = document.activeElement && document.activeElement.id;
  const caret = focusId && document.activeElement.selectionStart;
  const abierta = cajaAbierta(), cerradas = cajasCerradas(), ultimo = cerradas[0], ver = puede("caja.ver");
  const abiertas = S.cajas.filter(c => c.estado === "abierta").length;
  const avisoUltimo = ultimo && CajaReglas.avisosTrasCierre(ultimo, S.notes);
  const res = abierta && cajaResumen(abierta);
  const deOtroDia = abierta && new Date(abierta.abiertaEn).toDateString() !== new Date().toDateString();
  const panel = abierta ? `
      <div class="panel">
        <h2>Cerrar caja</h2>
        ${navigator.onLine === false ? `<p class="banner">${usaTransacciones() ? "Sin conexión: para cerrar la caja hace falta internet, así el cierre incluye las ventas de todos los equipos. Las cifras de abajo son solo las de este equipo." : "Sin conexión: este cierre solo cuenta las ventas guardadas en este equipo."}</p>` : ""}
        ${abiertas > 1 ? `<p class="banner">Hay ${abiertas} cajas abiertas a la vez (quedaron de antes). Esta es la más reciente: ciérrala y luego cierra la otra.</p>` : ""}
        ${deOtroDia ? `<p class="banner">Esta caja sigue abierta desde otro día. Ciérrala para empezar la jornada con el monto correcto.</p>` : ""}
        <div class="stats caja-stats">
          <div class="stat rc-stat rs-a"><span class="rs-stat-icon">${rsIcon("plata")}</span><span class="rc-stat-body"><span>Monto inicial</span><b class="num">${money(abierta.montoInicial)}</b></span></div>
          <div class="stat rc-stat rs-b"><span class="rs-stat-icon">${rsIcon("reloj")}</span><span class="rc-stat-body"><span>Abrió ${esc(abierta.abiertaPorNombre || "")}</span><b>${fmtDate(abierta.abiertaEn)}</b></span></div>
          <div class="stat rc-stat rs-c"><span class="rs-stat-icon">${rsIcon("recibo")}</span><span class="rc-stat-body"><span>Ventas desde la apertura</span><b class="num">${res.ventasCount}</b></span></div>
        </div>
        ${ver ? `<div class="caja-debe"><span>Efectivo que debe haber en caja</span><b class="num">${money(res.esperado)}</b><small>${money(abierta.montoInicial)} para empezar + ${money(res.efectivo)} de ventas en efectivo</small></div>` : `<p class="muted">Cuenta el efectivo de la caja y escribe el total. El resultado aparece al cerrar.</p>`}
        <label class="f"><span>Efectivo contado</span><input type="text" inputmode="decimal" id="c-contado" value="${esc(cajaForm.contado)}" placeholder="0.00" autocomplete="off"></label>
        ${ver ? `<p class="muted" id="c-dif" aria-live="polite"></p>` : ""}
        ${ver ? cajaVendedoresHtml(res.vendedores) : ""}
        <label class="f"><span>Observaciones</span><textarea id="c-obs" rows="2" placeholder="Opcional">${esc(cajaForm.obs)}</textarea></label>
        <div class="caja-actions"><button class="btn primary" id="c-cerrar">Cerrar caja</button></div>
      </div>` : `
      <div class="panel">
        <span class="rc-big-icon">${rsIcon("candado")}</span><h2>Abrir caja</h2>
        <p class="muted">Cuenta el efectivo con el que empiezas, por ejemplo el sencillo para dar vuelto.</p>
        <label class="f"><span>Monto inicial en efectivo</span><input type="text" inputmode="decimal" id="c-inicial" value="${esc(cajaForm.inicial)}" placeholder="0.00" autocomplete="off"></label>
        <label class="f"><span>Observaciones de apertura</span><textarea id="c-obs-apertura" rows="2" placeholder="Ej. Fondo recibido de la encargada">${esc(cajaForm.obsApertura)}</textarea></label>
        <div class="caja-actions"><button class="btn primary" id="c-abrir">Abrir caja</button></div>
      </div>`;
  el.innerHTML = `
    <div class="toolbar"><div class="rv-head" style="margin-right:auto"><h1>Caja</h1><p class="rv-sub">Abre la caja al empezar y ciérrala contando el efectivo</p></div><span class="rc-estado ${abierta ? "abierta" : ""}"><i></i>${abierta ? "Caja abierta" : "Caja cerrada"}</span></div>
    ${usaTransacciones() && cajaProteccion === false && ver ? `<p class="banner">Falta instalar en el servidor la protección de caja (cimiento/002_caja_unica.sql): mientras tanto, dos equipos podrían abrir dos cajas y el cierre cuenta solo las ventas de este equipo.</p>` : ""}
    ${cajasBlocked ? `<p class="banner">Para guardar la caja falta actualizar las reglas de Firebase: copia el archivo <b>firestore.rules</b> en Firestore → Reglas → Publicar.</p>` : ""}
    ${notasAviso()}
    ${abierta && ver ? `<h2 class="caja-vendido">Vendido en esta caja</h2>${cajaMediosHtml(res.pagos, res.ventasTotal, res.ventasCount)}` : ""}
    <div class="caja-grid">
      ${panel}
      ${ultimo ? cajaUltimoHtml(ultimo, avisoUltimo, !abierta) : ""}
    </div>
    ${ver && cerradas.length ? `<h2 class="caja-hist">Cierres anteriores</h2><div class="summary-table-wrap"><table class="user-table caja-tabla">
      <thead><tr><th>Cierre</th><th>Cerró</th><th class="num">Esperado</th><th class="num">Contado</th><th>Resultado</th><th></th></tr></thead>
      <tbody>${cerradas.slice(0, 30).map(c => `<tr><td>${fmtDate(c.cerradaEn)}</td><td>${esc(c.cerradaPorNombre || "")}</td><td class="num">${money(c.esperado)}</td><td class="num">${money(c.contado)}</td>
        <td><span class="chip ${n2(c.diferencia) === 0 ? "ex" : n2(c.diferencia) < 0 ? "out" : "low"}">${esc(cajaDifTxt(c.diferencia))}</span>${(av => av ? ` <span class="chip low" title="Ventas que llegaron o cambiaron después de este cierre">${av.tardias ? "+" + av.tardias + " tarde" : av.cambios + " cambio" + (av.cambios === 1 ? "" : "s")}</span>` : "")(CajaReglas.avisosTrasCierre(c, S.notes))}</td>
        <td><button class="btn" data-caja-print="${esc(c.id)}">Imprimir</button></td></tr>`).join("")}</tbody>
    </table></div>${cerradas.length > 30 ? `<p class="muted">Se muestran los últimos 30 cierres.</p>` : ""}` : ""}`;
  cajaDifActualizar(res);
  if (["c-contado", "c-inicial", "c-obs", "c-obs-apertura"].includes(focusId)) {
    const i = $("#" + focusId);
    if (i) { i.focus(); i.setSelectionRange(caret, caret); }
  }
}
// ventas que llegaron (o se anularon) después de un cierre: no están en sus totales, pero se avisa
function cajaAvisoHtml(av) {
  if (!av) return "";
  const partes = [];
  if (av.tardias) partes.push((av.tardias === 1 ? "1 venta" : av.tardias + " ventas") + " (" + money(av.total) + ") de esta caja " + (av.tardias === 1 ? "llegó" : "llegaron") + " después del cierre, por ejemplo de un equipo sin internet. No " + (av.tardias === 1 ? "está" : "están") + " en los totales de este cierre.");
  if (av.cambios) partes.push((av.cambios === 1 ? "1 venta" : av.cambios + " ventas") + " de esta caja se " + (av.cambios === 1 ? "anuló o cambió" : "anularon o cambiaron") + " después del cierre.");
  return `<p class="banner">${esc(partes.join(" "))} Revísalas en Notas.</p>`;
}
function cajaDifActualizar(res) {
  const out = $("#c-dif"); if (!out || !res) return;
  const contado = cajaMonto(cajaForm.contado);
  out.textContent = contado === null ? "" : cajaDifTxt(contado - res.esperado);
}
$("#v-caja").addEventListener("toggle", e => { if (e.target.classList.contains("caja-ticket")) cajaTicketAbierto = e.target.open; }, true);
$("#v-caja").addEventListener("input", e => {
  const id = e.target.id;
  if (id === "c-inicial") cajaForm.inicial = e.target.value;
  else if (id === "c-obs-apertura") cajaForm.obsApertura = e.target.value;
  else if (id === "c-obs") cajaForm.obs = e.target.value;
  else if (id === "c-contado") {
    cajaForm.contado = e.target.value;
    const abierta = cajaAbierta();
    if (abierta) cajaDifActualizar(cajaResumen(abierta));
  }
});
$("#v-caja").addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.cajaPrint) {
    const c = S.cajas.find(x => x.id === t.dataset.cajaPrint); if (!c) return;
    if (ticketeraActiva()) return ticketeraHtml(cajaTicketHtml(c), t, () => canPrintLocally() ? printFrame(printHtml(null, false, cajaTicketHtml(c)), (S.settings.papel === "58" ? 58 : 80) + "mm", t) : saveFile("cierre-caja-" + isoDay(new Date(c.cerradaEn)) + ".html", printHtml(null, true, cajaTicketHtml(c))));
    if (canPrintLocally()) printFrame(printHtml(null, false, cajaTicketHtml(c)), (S.settings.papel === "58" ? 58 : 80) + "mm", t);
    else await saveFile("cierre-caja-" + isoDay(new Date(c.cerradaEn)) + ".html", printHtml(null, true, cajaTicketHtml(c)));
    return;
  }
  if (t.id !== "c-abrir" && t.id !== "c-cerrar") return;
  if (!exigir("caja.usar", "usar la caja")) return;
  const user = usuarioActual();
  if (t.id === "c-abrir") {
    const monto = cajaMonto(cajaForm.inicial);
    const bloqueo = CajaReglas.puedeAbrir({ servidor: cajaServidor(), enLinea: navigator.onLine !== false, abierta: !!cajaAbierta() });
    if (bloqueo) return toast(bloqueo);
    if (monto === null) return toast("Escribe el monto inicial, por ejemplo 150.50");
    t.disabled = true;
    try {
      if (cajaServidor()) {
        // el servidor abre solo si no hay otra caja abierta en la tienda (aunque otro equipo la abra al mismo tiempo)
        const r = await cajaRpc("abrir_caja", { caja: uid(), monto, obs: cajaForm.obsApertura.trim(), nombre: user.nombre || "" });
        if (r !== undefined) {
          const v = CajaReglas.leerApertura(r);
          cajaGuardarLocal(r && r.caja);
          if (!v.ok) { t.disabled = false; renderAll(); return toast(v.aviso); }
          cajaForm.inicial = ""; cajaForm.obsApertura = "";
          toast("Caja abierta con " + money(r.caja.montoInicial));
          renderAll();
          return;
        }
      }
      await putCaja({ id: uid(), estado: "abierta", abiertaEn: new Date().toISOString(), abiertaPorId: user.id, abiertaPorNombre: user.nombre || "", montoInicial: monto, obsApertura: cajaForm.obsApertura.trim() });
      cajaForm.inicial = "";
      cajaForm.obsApertura = "";
      toast("Caja abierta con " + money(monto));
      renderAll();
    } catch (err) { t.disabled = false; toast(failMsg(err)); }
    return;
  }
  const abierta = cajaAbierta(); if (!abierta) return;
  const contado = cajaMonto(cajaForm.contado);
  if (contado === null) return toast("Escribe el efectivo contado, por ejemplo 150.50");
  const enLinea = navigator.onLine !== false;
  t.disabled = true;
  let pendientes = 0;
  if (cajaServidor() && enLinea) { try { pendientes = await cajaPendientes(); } catch {} }
  t.disabled = false;
  const bloqueo = CajaReglas.puedeCerrar({ servidor: cajaServidor(), enLinea, pendientes, faltanVentas: !!(notasEscuchar && notasDesde !== notasInicio && notasDeCache) });
  if (bloqueo) return toast(bloqueo);
  // quien ve las cifras confirma con lo que espera el SERVIDOR (ventas de todos los equipos), no solo este
  let pregunta = "¿Cerrar la caja con " + money(contado) + " contados? Después no se puede reabrir.";
  if (cajaServidor() && puede("caja.ver")) {
    try {
      const rs = await cajaRpc("resumen_caja", { caja: abierta.id });
      if (rs && rs.esperado != null) pregunta = "Efectivo esperado según el servidor: " + money(rs.esperado) + " (" + rs.ventasCount + (rs.ventasCount === 1 ? " venta" : " ventas") + "). Contado: " + money(contado) + " → " + cajaDifTxt(contado - n2(rs.esperado)) + ".\n\n¿Cerrar la caja? Después no se puede reabrir.";
    } catch {}
  }
  if (!confirm(pregunta)) return;
  t.disabled = true;
  if (cajaServidor()) {
    // la misma operación si se reintenta: si el primer intento sí llegó, el servidor devuelve ese cierre
    if (!cajaCierreOp || cajaCierreOp.caja !== abierta.id) cajaCierreOp = { caja: abierta.id, op: crypto.randomUUID() };
    try {
      const r = await cajaRpc("cerrar_caja", { caja: abierta.id, contado, operacion: cajaCierreOp.op, obs: cajaForm.obs.trim(), nombre: user.nombre || "" });
      if (r !== undefined) {
        const v = CajaReglas.leerCierre(r);
        cajaGuardarLocal(r && r.caja);
        if (r && r.caja) cajaCierreOp = null;
        if (v.ok) { cajaForm.contado = ""; cajaForm.obs = ""; toast("Caja cerrada. " + cajaDifTxt(r.caja.diferencia)); }
        else toast(v.aviso);
        renderAll();
        return;
      }
    } catch (err) {
      t.disabled = false;
      // no se sabe si llegó: la caja sigue abierta en pantalla hasta que el servidor lo confirme
      return toast(CajaReglas.esDeRed(err) ? "No llegó la confirmación del cierre. La caja sigue abierta hasta que el servidor lo confirme: vuelve a tocar «Cerrar caja» cuando haya internet." : failMsg(err));
    }
  }
  const cerradaEn = new Date().toISOString(), res = cajaResumen(abierta), diferencia = round2(contado - res.esperado);
  try {
    await patchCaja(abierta.id, {
      estado: "cerrada", cerradaEn, cerradaPorId: user.id, cerradaPorNombre: user.nombre || "", contado, diferencia,
      esperado: res.esperado, efectivo: res.efectivo, ventasTotal: res.ventasTotal, ventasCount: res.ventasCount,
      anuladas: res.anuladas, pagos: res.pagos, vendedores: res.vendedores, obsCierre: cajaForm.obs.trim(),
    });
    cajaForm.contado = ""; cajaForm.obs = "";
    toast("Caja cerrada. " + cajaDifTxt(diferencia));
    renderAll();
  } catch (err) { t.disabled = false; toast(failMsg(err)); }
});

// ---- Caja con diseño nuevo (solo en el Mostrador con Cimiento; lo agrega preparar.mjs) ----
// preparar.mjs cambia el marcado de renderCaja (título, cifras, medios de pago). Aquí: la clase de la vista,
// íconos y el resultado del conteo con color (cuadra, faltan, sobran). La lógica de abrir y cerrar no cambia.
$("#v-caja").classList.add("rc");
Object.assign(RS_ICON, {
  reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  candado: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
});
function cajaDifActualizar(res) {
  const out = $("#c-dif"); if (!out || !res) return;
  const contado = cajaMonto(cajaForm.contado);
  const d = contado === null ? null : round2(contado - res.esperado);
  out.textContent = d === null ? "" : d === 0 ? "El efectivo cuadra" : (d < 0 ? "Falta efectivo: " + money(-d) : "Sobra efectivo: " + money(d));
  out.className = "rc-dif" + (d === null ? "" : d === 0 ? " cuadra" : d < 0 ? " falta" : " sobra");
}
