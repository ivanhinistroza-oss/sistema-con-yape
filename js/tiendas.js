// ---------- Tiendas: cambiar de tienda y trasladar mercadería entre tiendas ----------
// Una cuenta puede estar en varias tiendas (sucursales). Cada pestaña recuerda la suya en sessionStorage;
// la última elegida queda en usuarios/{uid}.negocioId para la próxima vez que se abra la app.
// El traslado lo hace el servidor (trasladar_stock, cimiento/003_traslados.sql) en una sola operación:
// baja en esta tienda y sube en la otra. Solo para quien es administrador de las dos.
const TIENDA_TAB = "mostrador.tienda", OTRA_TIENDA = "mostrador.otraTienda";
let tiendasLista = null;
const tiendasHay = () => fbMode && typeof fb !== "undefined" && fb && fb.F && fb.negocioId;
async function tiendasCargar(forzar = false) {
  if (!tiendasHay()) return [];
  if (!tiendasLista || forzar) tiendasLista = (await fb.F.rpc("mis_tiendas", {})) || [];
  return tiendasLista;
}
const tiendaNombreActual = () => (S.settings && S.settings.negocio) || "Mi tienda";
function tiendaError(e) {
  const m = e && e.message;
  if (m && (e.code === "invalid-argument" || e.code === "permission-denied") && !/^[A-Za-z_]+$/.test(m)) return m;
  if (e && e.code === "permission-denied") return "No tienes permiso para esto.";
  return failMsg(e);
}

// ----- Cambiar de tienda -----
function tiendasDialogo() {
  let d = $("#tiendasDlg");
  if (!d) {
    d = document.createElement("dialog"); d.id = "tiendasDlg"; d.className = "tiendas-dlg";
    d.addEventListener("click", e => {
      if (e.target === d || e.target.closest("[data-td-cerrar]")) return d.close();
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.tiendaAbrir) return tiendaAbrir(b.dataset.tiendaAbrir, b);
      if (b.id === "tdOtra") return tiendaOtra();
    });
    document.body.append(d);
  }
  return d;
}
async function tiendasAbrirDlg() {
  if (!tiendasHay()) return;
  const d = tiendasDialogo();
  const pintar = (cuerpo) => {
    d.innerHTML = `<div class="td-head"><div><h2>Tus tiendas</h2><p class="muted">Estás en <b>${esc(tiendaNombreActual())}</b></p></div><button type="button" class="btn ghost td-x" data-td-cerrar aria-label="Cerrar">✕</button></div>
      <div class="td-cuerpo">${cuerpo}</div>
      <div class="td-pie"><button type="button" class="btn" id="tdOtra">+ Crear otra tienda o unirme con un código</button></div>`;
  };
  pintar(`<p class="muted">Cargando tus tiendas…</p>`);
  if (!d.open) d.showModal();
  try {
    const lista = await tiendasCargar(true);
    pintar(lista.length ? `<div class="td-lista">${lista.map(t => {
      const aqui = t.id === fb.negocioId;
      return `<div class="td-fila${aqui ? " aqui" : ""}"><span class="td-ico" aria-hidden="true">${esc((t.nombre || "?").trim().charAt(0).toUpperCase())}</span>
        <span class="td-nombre"><b>${esc(t.nombre)}</b><small>${t.rol === "admin" ? "Administrador" : "Vendedor"}</small></span>
        ${aqui ? `<span class="chip">Estás aquí</span>` : `<button type="button" class="btn primary" data-tienda-abrir="${esc(t.id)}">Abrir</button>`}</div>`;
    }).join("")}</div>` : `<p class="muted">No encontramos tus tiendas.</p>`);
  } catch (e) { pintar(`<p class="warnline">${esc(tiendaError(e))}</p>`); }
}
async function tiendaAbrir(nid, btn) {
  if (!navigator.onLine) return toast("Necesitas internet para cambiar de tienda.");
  if (btn) { btn.disabled = true; btn.textContent = "Abriendo…"; }
  try { sessionStorage.setItem(TIENDA_TAB, nid); sessionStorage.removeItem(OTRA_TIENDA); } catch {}
  try { await fb.F.updateDoc(fb.F.doc(fb.fs, "usuarios/" + fb.auth.currentUser.uid), { negocioId: nid }); } catch (e) { console.warn(e); }
  location.reload();
}
function tiendaOtra() {
  if (!navigator.onLine) return toast("Necesitas internet para crear otra tienda o unirte a una.");
  try { sessionStorage.setItem(OTRA_TIENDA, fb.negocioId); } catch {}
  location.reload();
}

// ----- Trasladar mercadería -----
let tr = { destino: "", q: "", items: [], plan: null, op: null, enviando: false, error: "", recientes: null, tiendas: null };
const trNum = t => { const s = String(t ?? "").trim().replace(",", "."); return /^\d+(\.\d{1,3})?$/.test(s) ? Number(s) : null; };
const trVarLabel = v => [v.talla, v.color].filter(Boolean).join(" / ") || "Variante";
function trLineas() {
  const out = [];
  tr.items.forEach(it => {
    const p = S.products.find(x => x.id === it.pid); if (!p) return;
    Object.entries(it.cant).forEach(([vid, t]) => {
      const n = trNum(t); if (!n) return;
      if (vid && !(p.variantes || []).some(v => v.id === vid)) return;
      if (!vid && (p.variantes || []).length) return;
      out.push({ id: p.id, variantId: vid || null, cant: n, clave: norm(p.nombre) });
    });
  });
  return out;
}
function trFaltaStock() {
  for (const it of tr.items) {
    const p = S.products.find(x => x.id === it.pid); if (!p) continue;
    for (const [vid, t] of Object.entries(it.cant)) {
      const n = trNum(t); if (!n) continue;
      const v = vid ? (p.variantes || []).find(x => x.id === vid) : null, hay = n2(v ? v.stock : p.stock);
      if (n > hay) return `No alcanza el stock de «${p.nombre}${v ? " " + trVarLabel(v) : ""}»: hay ${qty(hay)}.`;
    }
  }
  return "";
}
async function trasladoAbrir() {
  if (!tiendasHay()) return toast("El traslado entre tiendas funciona con tu cuenta en línea.");
  if (usuarioActual()?.rol !== "admin") return toast("Solo un administrador puede trasladar mercadería.");
  let d = $("#trasladoDlg");
  if (!d) {
    d = document.createElement("dialog"); d.id = "trasladoDlg"; d.className = "traslado-dlg";
    d.addEventListener("click", trClick);
    d.addEventListener("input", trInput);
    d.addEventListener("change", e => { if (e.target.id === "trDestino") { tr.destino = e.target.value; tr.plan = null; tr.error = ""; trPintar(); } });
    document.body.append(d);
  }
  tr.error = ""; tr.plan = null;
  trPintar();
  if (!d.open) d.showModal();
  try {
    const lista = await tiendasCargar(true);
    tr.tiendas = lista.filter(t => t.rol === "admin" && t.id !== fb.negocioId);
    if (!tr.tiendas.some(t => t.id === tr.destino)) tr.destino = tr.tiendas.length === 1 ? tr.tiendas[0].id : "";
  } catch (e) { tr.tiendas = []; tr.error = tiendaError(e); }
  trPintar();
  trRecientes();
}
async function trRecientes() {
  try { tr.recientes = (await fb.F.rpc("traslados_recientes", { negocio: fb.negocioId, cuantos: 15 })) || []; }
  catch { tr.recientes = null; }
  const el = $("#trRecientes"); if (el) el.innerHTML = trRecientesHtml();
}
function trRecientesHtml() {
  if (!tr.recientes) return "";
  if (!tr.recientes.length) return `<p class="muted">Todavía no hay traslados en esta tienda.</p>`;
  return tr.recientes.map(x => {
    const sale = x.tipo === "salida";
    return `<div class="tr-rec"><div class="tr-rec-head"><b>${sale ? "Enviado a " + esc(x.destinoNombre) : "Recibido de " + esc(x.origenNombre)}</b>
      <span class="num ${sale ? "tr-sale" : "tr-entra"}">${sale ? "−" : "+"}${qty(x.unidades)} und</span></div>
      <small class="muted">${esc(fmtDate(x.fecha))}${x.porNombre ? " · " + esc(x.porNombre) : ""}</small>
      <small>${(x.items || []).map(i => esc(i.nombre + (i.variante ? " " + i.variante : "")) + " ×" + qty(i.cant)).join(", ")}</small></div>`;
  }).join("");
}
function trResultadosHtml() {
  const q = tr.q.trim(); if (!q) return "";
  const { res, mas } = busquedaLista("traslado", q);
  if (!res.length) return `<p class="muted tr-nada">No encontramos ese producto en esta tienda.</p>`;
  return `<div class="tr-res">${res.map(({ p }) => `<button type="button" class="tr-res-row" data-tr-add="${esc(p.id)}">${thumbHtml(p, "sm")}<span><b>${esc(p.nombre)}</b><small>hay ${qty(totalStock(p))} ${esc(p.unidad || "und")}${(p.variantes || []).length ? " · " + p.variantes.length + " tallas/colores" : ""}</small></span><span class="tr-mas">${tr.items.some(i => i.pid === p.id) ? "✓" : "+"}</span></button>`).join("")}</div>${mas}`;
}
function trItemHtml(it) {
  const p = S.products.find(x => x.id === it.pid);
  if (!p) return "";
  const input = (vid, label) => `<input type="text" inputmode="decimal" data-tr-cant="${esc(p.id)}" data-variant="${esc(vid)}" value="${esc(it.cant[vid] || "")}" placeholder="0" aria-label="Cantidad a trasladar de ${esc(label)}">`;
  const vs = p.variantes || [];
  return `<div class="tr-item"><div class="tr-item-head">${thumbHtml(p, "sm")}<b>${esc(p.nombre)}</b><button type="button" class="tr-x" data-tr-rm="${esc(p.id)}" aria-label="Quitar ${esc(p.nombre)}">✕</button></div>
    ${vs.length ? `<div class="tr-vars">${vs.map(v => `<label>${v.color ? swatch(v.color) : ""}<span>${esc(trVarLabel(v))} <small>hay ${qty(v.stock)}</small></span>${input(v.id, p.nombre + " " + trVarLabel(v))}</label>`).join("")}</div>`
      : `<div class="tr-vars"><label><span>Cantidad <small>hay ${qty(p.stock)} ${esc(p.unidad || "und")}</small></span>${input("", p.nombre)}</label></div>`}
  </div>`;
}
function trPlanHtml() {
  const destino = (tr.tiendas || []).find(t => t.id === tr.destino);
  const txt = i => i.accion === "nuevo" ? `Se crea en ${esc(destino ? destino.nombre : "la otra tienda")}` :
    i.accion === "variante_nueva" ? `Se agrega a «${esc(i.destinoNombre)}»` : `Se suma a «${esc(i.destinoNombre)}»`;
  return `<div class="tr-plan"><h3>Revisa antes de trasladar</h3>
    <p>De <b>${esc(tiendaNombreActual())}</b> a <b>${esc(destino ? destino.nombre : "")}</b>: <b class="num">${qty(tr.plan.unidades)}</b> unidades.</p>
    <div class="tr-plan-lista">${tr.plan.items.map(i => `<div><span><b>${esc(i.nombre)}</b>${i.variante ? " " + esc(i.variante) : ""} <span class="num">×${qty(i.cant)}</span></span><small class="${i.accion === "suma" ? "muted" : "tr-nuevo"}">${txt(i)}</small></div>`).join("")}</div>
    ${tr.plan.items.some(i => i.accion !== "suma") ? `<p class="muted">Lo que no existe en la otra tienda se crea igual: mismo nombre, precio, costo, código, tallas y colores.</p>` : ""}
  </div>`;
}
function trPieHtml() {
  const u = trLineas().reduce((a, l) => a + l.cant, 0);
  if (tr.plan) return `<button type="button" class="btn" id="trEditar" ${tr.enviando ? "disabled" : ""}>Volver a editar</button>
    <button type="button" class="btn primary" id="trOk" ${tr.enviando ? "disabled" : ""}>${tr.enviando ? "Trasladando…" : "Trasladar " + qty(tr.plan.unidades) + " unidades"}</button>`;
  return `<span class="tr-total">Unidades: <b class="num">${qty(u)}</b></span>
    <button type="button" class="btn primary" id="trRevisar" ${u && tr.destino && !tr.enviando ? "" : "disabled"}>${tr.enviando ? "Revisando…" : "Revisar traslado"}</button>`;
}
function trPintar() {
  const d = $("#trasladoDlg"); if (!d) return;
  const foco = document.activeElement && d.contains(document.activeElement) ? document.activeElement : null;
  const focoSel = foco && (foco.id ? "#" + foco.id : foco.dataset.trCant != null ? `[data-tr-cant="${CSS.escape(foco.dataset.trCant)}"][data-variant="${CSS.escape(foco.dataset.variant || "")}"]` : "");
  const sinTiendas = tr.tiendas && !tr.tiendas.length;
  let cuerpo;
  if (!navigator.onLine) cuerpo = `<p class="warnline">Necesitas internet para trasladar mercadería.</p>`;
  else if (!tr.tiendas) cuerpo = `<p class="muted">Cargando tus tiendas…</p>`;
  else if (sinTiendas) cuerpo = `<div class="tr-vacio"><b>No tienes otra tienda donde seas administrador</b><p class="muted">Para trasladar, la misma cuenta tiene que ser administradora de las dos tiendas. Crea la otra sucursal desde «Cambiar de tienda».</p><button type="button" class="btn" id="trTiendas">Cambiar de tienda</button></div>`;
  else if (tr.plan) cuerpo = trPlanHtml();
  else cuerpo = `<label class="f"><span>¿A qué tienda va la mercadería?</span><select id="trDestino"><option value="">Elige la tienda…</option>${tr.tiendas.map(t => `<option value="${esc(t.id)}" ${t.id === tr.destino ? "selected" : ""}>${esc(t.nombre)}</option>`).join("")}</select></label>
    <label class="f"><span>Busca el producto</span><input type="search" id="trQ" value="${esc(tr.q)}" placeholder="Nombre o código" autocomplete="off"></label>
    <div id="trRes">${trResultadosHtml()}</div>
    ${tr.items.length ? `<div class="tr-items">${tr.items.map(trItemHtml).join("")}</div>` : `<p class="muted tr-nada">Agrega los productos que vas a enviar y escribe cuántos.</p>`}`;
  d.innerHTML = `<div class="td-head"><div><h2>Trasladar a otra tienda</h2><p class="muted">Sale de <b>${esc(tiendaNombreActual())}</b> y entra en la otra al instante.</p></div><button type="button" class="btn ghost td-x" data-tr-cerrar aria-label="Cerrar">✕</button></div>
    <div class="td-cuerpo">${tr.error ? `<p class="warnline" role="alert">${esc(tr.error)}</p>` : ""}${cuerpo}
      <details class="tr-hist"${tr.items.length || tr.plan ? "" : " open"}><summary>Últimos traslados</summary><div id="trRecientes">${tr.recientes ? trRecientesHtml() : `<p class="muted">Cargando…</p>`}</div></details></div>
    ${sinTiendas || !tr.tiendas ? "" : `<div class="td-pie" id="trPie">${trPieHtml()}</div>`}`;
  if (focoSel) { const el = d.querySelector(focoSel); if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch {} } }
}
function trInput(e) {
  const t = e.target;
  if (t.id === "trQ") { tr.q = t.value; $("#trRes").innerHTML = trResultadosHtml(); return; }
  if (t.dataset.trCant != null) {
    const it = tr.items.find(x => x.pid === t.dataset.trCant); if (!it) return;
    it.cant[t.dataset.variant || ""] = t.value;
    t.classList.toggle("mal", !!t.value.trim() && trNum(t.value) == null);
    tr.error = "";
    const pie = $("#trPie"); if (pie) pie.innerHTML = trPieHtml();
  }
}
async function trClick(e) {
  const d = $("#trasladoDlg");
  if (e.target === d || e.target.closest("[data-tr-cerrar]")) return d.close();
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.busqMas) return busquedaAbrir("traslado", tr.q.trim(), "#trRes .tr-res", () => { $("#trRes").innerHTML = trResultadosHtml(); });
  if (b.dataset.trAdd) {
    if (!tr.items.some(x => x.pid === b.dataset.trAdd)) tr.items.unshift({ pid: b.dataset.trAdd, cant: {} });
    tr.q = ""; trPintar();
    const p = S.products.find(x => x.id === b.dataset.trAdd), inp = d.querySelector(`[data-tr-cant="${CSS.escape(b.dataset.trAdd)}"]`);
    if (inp && p && !(p.variantes || []).length) inp.focus(); else { const q = $("#trQ"); if (q) q.focus(); }
    return;
  }
  if (b.dataset.trRm) { tr.items = tr.items.filter(x => x.pid !== b.dataset.trRm); return trPintar(); }
  if (b.id === "trTiendas") { d.close(); return tiendasAbrirDlg(); }
  if (b.id === "trEditar") { tr.plan = null; tr.op = null; return trPintar(); }
  if (b.id === "trRevisar") return trEnviar(true);
  if (b.id === "trOk") return trEnviar(false);
}
async function trEnviar(simular) {
  if (tr.enviando) return;
  if (!navigator.onLine) { tr.error = "Necesitas internet para trasladar mercadería."; return trPintar(); }
  const mal = [...document.querySelectorAll("#trasladoDlg [data-tr-cant]")].find(i => i.value.trim() && trNum(i.value) == null);
  if (mal) { tr.error = "Revisa las cantidades: usa cifras como 3 o 12."; trPintar(); return; }
  const items = trLineas();
  if (!items.length) { tr.error = "Escribe cuántas unidades vas a trasladar."; return trPintar(); }
  if (!tr.destino) { tr.error = "Elige a qué tienda va la mercadería."; return trPintar(); }
  const falta = trFaltaStock(); if (falta) { tr.error = falta; return trPintar(); }
  if (simular || !tr.op) tr.op = crypto.randomUUID();
  tr.enviando = true; tr.error = ""; trPintar();
  try {
    const r = await fb.F.rpc("trasladar_stock", { origen: fb.negocioId, destino: tr.destino, operacion: tr.op, items, simular, nombre: usuarioActual()?.nombre || "" });
    if (simular) { tr.plan = r; return; }
    const destino = (tr.tiendas || []).find(t => t.id === tr.destino);
    toast(`Listo: se trasladaron ${qty(r.unidades)} unidades a ${destino ? destino.nombre : "la otra tienda"}.`);
    tr.items = []; tr.plan = null; tr.op = null; tr.q = "";
    trRecientes();
  } catch (e) {
    tr.error = tiendaError(e);
    // si no se sabe si llegó (sin conexión), «Trasladar» otra vez usa la misma operación: no se duplica
    if (e && e.code !== "unavailable") { tr.plan = null; tr.op = null; }
  } finally { tr.enviando = false; trPintar(); }
}
document.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.id === "trasladoBtn") return trasladoAbrir();
  if (b.id === "tiendaBtn") return tiendasAbrirDlg();
});
