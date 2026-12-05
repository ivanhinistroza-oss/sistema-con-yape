// ---------- Yapes de la tienda ----------
// Muestra los Yapes que registra el celular de la tienda (app Yape Captador) y deja usarlos al cobrar.
// Usa las funciones yape_* de Cimiento (las mismas del panel de Yapes). Cada trabajador entra con su
// nombre y PIN de Yapes; la sesión se recuerda en este equipo (Cimiento la alarga sola, 14 días).
const YAPE_CLAVE = "mostrador.yape.sesion";
// en la PC de pruebas (localhost) se usa el servidor de pruebas; en la tienda, Cimiento directo
const YAPE_URL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? location.origin : "https://cimiento.sala-workerd.workers.dev";
const YAPE_SIN_AVISO_MIN = 10; // si el celular no se reporta en este tiempo, se avisa en rojo

let yapeSesion = null;
try { yapeSesion = JSON.parse(localStorage.getItem(YAPE_CLAVE) || "null"); } catch {}
if (!yapeSesion || typeof yapeSesion.sesion !== "string") yapeSesion = null;
let yapeDatos = null;          // última respuesta de yape_listar del día
let yapeError = "";
let yapeTrabajadores = null;   // para elegir nombre al entrar
let yapeElegido = null;        // id del trabajador elegido en la pantalla de PIN
let yapeTimer = 0, yapeConsultando = false, yapeVistos = null, yapeFiltro = "todos";

function yapeGuardarSesion(s) {
  yapeSesion = s;
  try { s ? localStorage.setItem(YAPE_CLAVE, JSON.stringify(s)) : localStorage.removeItem(YAPE_CLAVE); } catch {}
}
async function yapeRpc(nombre, args = {}) {
  let r;
  try {
    r = await fetch(YAPE_URL + "/rest/v1/rpc/" + nombre, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args), cache: "no-store", credentials: "omit",
    });
  } catch { throw new Error("No hay conexión. Revisa el internet e intenta de nuevo."); }
  let d = null;
  try { d = await r.json(); } catch {}
  if (!r.ok) {
    const msg = (d && typeof d.error === "string" && d.error) || "Error del servidor (" + r.status + "). Intenta de nuevo.";
    if (msg.startsWith("sesion_invalida")) {
      yapeGuardarSesion(null); yapeDatos = null;
      throw new Error("Tu sesión de Yapes terminó. Vuelve a ingresar tu PIN.");
    }
    throw new Error(msg.replace(/^[a-z_]+:\s*/, ""));
  }
  return d;
}

// ---- consulta periódica: rápida si se está mirando Yapes o cobrando con Yape, lenta si no ----
function yapeMirando() {
  return !document.hidden && (S.view === "yapes" || (S.view === "venta" && (draft.pago || PAGO_INICIAL) === "Yape" && draft.items.length > 0));
}
function yapeProgramar(ms) {
  clearTimeout(yapeTimer);
  if (!yapeSesion) return;
  yapeTimer = setTimeout(yapeConsultar, ms ?? (yapeMirando() ? 4000 : document.hidden ? 60000 : 15000));
}
async function yapeConsultar() {
  if (!yapeSesion || yapeConsultando) return yapeProgramar();
  yapeConsultando = true;
  try {
    const d = await yapeRpc("yape_listar", { p_sesion: yapeSesion.sesion });
    const antes = yapeDatos ? JSON.stringify(yapeDatos.pagos) + JSON.stringify(yapeDatos.captador) : "";
    yapeDatos = d; yapeError = "";
    yapeAvisarNuevos(d.pagos || []);
    if (antes !== JSON.stringify(d.pagos) + JSON.stringify(d.captador)) yapeRedibujar();
  } catch (e) {
    const cambio = yapeError !== e.message;
    yapeError = e.message;
    if (cambio) yapeRedibujar();
  } finally { yapeConsultando = false; yapeProgramar(); }
}
function yapeRedibujar() {
  yapeBadge();
  if (S.view === "yapes") renderYapes();
  // en Nueva venta solo se redibuja el bloque del Yape, para no mover lo que se está escribiendo
  else if (S.view === "venta") { const box = $("#d-yape"); if (box) box.outerHTML = yapeSelectorHtml(); }
}
function yapeBadge() {
  const b = document.querySelector('nav.tabs button[data-view="yapes"] .yape-badge'); if (!b) return;
  const n = yapeDatos ? (yapeDatos.pagos || []).filter(p => !p.usado_en).length : 0;
  b.textContent = n; b.hidden = !n;
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && yapeSesion) yapeProgramar(300); });

// ---- aviso cuando llega un Yape nuevo: sonido (caja registradora corta) y mensaje ----
function yapeAvisarNuevos(pagos) {
  const ids = new Set(pagos.map(p => p.id));
  if (yapeVistos === null) { yapeVistos = ids; return; } // primera carga: no avisar de lo que ya estaba
  const nuevos = pagos.filter(p => !yapeVistos.has(p.id) && !p.usado_en);
  yapeVistos = ids;
  if (!nuevos.length) return;
  yapeSonar();
  const p = nuevos[0];
  toast("💜 Llegó un Yape: " + money(p.monto) + " de " + (p.nombre || "cliente") + (nuevos.length > 1 ? " (y " + (nuevos.length - 1) + " más)" : ""));
}
let yapeAudio = null;
function yapeSonar() {
  try {
    yapeAudio = yapeAudio || new (window.AudioContext || window.webkitAudioContext)();
    const t0 = yapeAudio.currentTime;
    [[1318, 0], [1760, 0.09], [2637, 0.18]].forEach(([f, d]) => {
      const o = yapeAudio.createOscillator(), g = yapeAudio.createGain();
      o.type = "triangle"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(0.35, t0 + d + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.35);
      o.connect(g).connect(yapeAudio.destination); o.start(t0 + d); o.stop(t0 + d + 0.4);
    });
  } catch {}
  try { navigator.vibrate && navigator.vibrate([200, 80, 200]); } catch {}
}
// el navegador solo deja sonar después de un toque: se "despierta" el audio con el primer clic
document.addEventListener("pointerdown", () => { try { if (yapeAudio && yapeAudio.state === "suspended") yapeAudio.resume(); else if (!yapeAudio && yapeSesion) yapeAudio = new (window.AudioContext || window.webkitAudioContext)(); } catch {} }, { passive: true });

// ---- textos ----
const yapeHora = iso => new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
function yapeCaptadorHtml() {
  const c = yapeDatos && yapeDatos.captador;
  if (!yapeDatos) return "";
  if (!c) return `<div class="yape-estado bad">No hay celular de Yape vinculado. Vincúlalo desde el panel de Yapes (Admin).</div>`;
  const min = c.ultimo_contacto ? (new Date(yapeDatos.ahora || Date.now()) - new Date(c.ultimo_contacto)) / 60000 : Infinity;
  if (min > YAPE_SIN_AVISO_MIN) return `<div class="yape-estado bad"><b>El celular de Yape no se reporta</b> desde ${c.ultimo_contacto ? "las " + yapeHora(c.ultimo_contacto) : "hace mucho"}. Revisa que esté encendido y con internet. Los Yapes no se pierden: llegan cuando vuelva la conexión.</div>`;
  return `<div class="yape-estado ok"><span class="yape-dot"></span>Celular de Yape conectado${c.pendientes ? " · " + c.pendientes + " por enviar" : ""}</div>`;
}

// ---- pantalla de entrada (nombre y PIN de Yapes) ----
function yapeEntrarHtml() {
  if (!yapeTrabajadores) {
    yapeRpc("yape_trabajadores").then(t => { yapeTrabajadores = t || []; if (yapeTrabajadores.length === 1) yapeElegido = yapeTrabajadores[0].id; renderYapes(); })
      .catch(e => { yapeError = e.message; yapeTrabajadores = []; renderYapes(); });
    return `<div class="panel yape-entrar"><p class="muted">Cargando…</p></div>`;
  }
  const t = yapeTrabajadores.find(x => x.id === yapeElegido);
  return `<div class="panel yape-entrar">
    <h2>Entrar a Yapes</h2>
    <p class="muted">Usa el mismo nombre y PIN del panel de Yapes. Se recuerda en este equipo.</p>
    ${yapeError ? `<p class="yape-error" role="alert">${esc(yapeError)}</p>` : ""}
    ${!yapeTrabajadores.length ? `<p class="muted">No se pudo cargar la lista de trabajadores.</p><button class="btn" data-yape-recargar>Intentar de nuevo</button>`
    : !t ? `<div class="yape-nombres">${yapeTrabajadores.map(x => `<button class="btn" data-yape-quien="${x.id}">${esc(x.nombre)}</button>`).join("")}</div>`
    : `<form id="yape-pin-form" class="yape-pin">
        <p>Hola, <b>${esc(t.nombre)}</b>${yapeTrabajadores.length > 1 ? ` · <button type="button" class="linklike" data-yape-quien="">No soy yo</button>` : ""}</p>
        <label class="f"><span>PIN</span><input id="yape-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" required autofocus></label>
        <button class="btn primary">Entrar</button>
      </form>`}
  </div>`;
}

// ---- pantalla Yapes ----
function renderYapes() {
  const el = $("#v-yapes");
  if (!yapeSesion) { el.innerHTML = `<div class="toolbar"><div class="rv-head"><h1>Yapes</h1><p class="rv-sub">Los Yapes que llegan al celular de la tienda.</p></div></div>` + yapeEntrarHtml(); const i = $("#yape-pin"); if (i) i.focus(); return; }
  if (!yapeDatos && !yapeError) { el.innerHTML = `<div class="view-head"><h1>Yapes</h1></div><p class="muted">Cargando Yapes…</p>`; yapeProgramar(0); return; }
  const pagos = (yapeDatos && yapeDatos.pagos) || [];
  const libres = pagos.filter(p => !p.usado_en), usados = pagos.filter(p => p.usado_en);
  const suma = a => a.reduce((s, p) => s + n2(p.monto), 0);
  const lista = yapeFiltro === "libres" ? libres : yapeFiltro === "usados" ? usados : pagos;
  el.innerHTML = `
    <div class="toolbar yape-head"><div class="rv-head"><h1>Yapes de hoy</h1><p class="rv-sub">Suenan aquí apenas llegan al celular de la tienda.</p></div>
      <div class="yape-quien">${esc(yapeSesion.nombre)} · <button class="linklike" data-yape-salir>Salir de Yapes</button></div></div>
    ${yapeCaptadorHtml()}
    ${yapeError ? `<p class="yape-error" role="alert">${esc(yapeError)}</p>` : ""}
    <div class="yape-franja">
      <div><span>Recibido hoy</span><b>${money(suma(pagos))}</b><small>${pagos.length} Yape${pagos.length === 1 ? "" : "s"}</small></div>
      <div><span>Disponibles</span><b>${money(suma(libres))}</b><small>${libres.length} sin usar</small></div>
      <div><span>Usados en ventas</span><b>${money(suma(usados))}</b><small>${usados.length}</small></div>
    </div>
    <div class="pay-opts yape-filtros" role="group" aria-label="Mostrar">
      ${[["todos", "Todos"], ["libres", "Disponibles"], ["usados", "Usados"]].map(([k, t]) => `<button type="button" data-yape-filtro="${k}" aria-pressed="${yapeFiltro === k}">${t}</button>`).join("")}
    </div>
    <div class="yape-lista">
      ${lista.length ? lista.map(yapeTicketHtml).join("") : `<p class="muted yape-vacio">${pagos.length ? "No hay Yapes en esta vista." : "Todavía no llegó ningún Yape hoy. Cuando llegue, sonará aquí."}</p>`}
    </div>`;
}
function yapeTicketHtml(p) {
  const usado = !!p.usado_en;
  return `<article class="yape-ticket${usado ? " usado" : ""}">
    <div class="yape-t-main"><b class="yape-monto">${money(p.monto)}</b><span class="yape-nombre">${esc(p.nombre || "Sin nombre")}</span><small>${yapeHora(p.recibido_en)}${p.origen && p.origen !== "yape" ? " · " + esc(p.origen) : ""}</small></div>
    <div class="yape-t-side">${usado
      ? `<span class="yape-sello">Usado</span><small>${esc(p.usado_por || "")} · ${yapeHora(p.usado_en)}${p.nota ? "<br>" + esc(p.nota) : ""}</small>${yapeSesion && yapeSesion.admin ? `<button class="btn sm" data-yape-liberar="${p.id}">Liberar</button>` : ""}`
      : `<span class="yape-libre">Disponible</span>${puede("venta.crear") ? `<button class="btn primary sm" data-yape-vender="${p.id}">Cobrar con este Yape</button>` : ""}`}</div>
  </article>`;
}

$("#v-yapes").addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.yapeQuien !== undefined) { yapeElegido = t.dataset.yapeQuien ? Number(t.dataset.yapeQuien) : null; yapeError = ""; return renderYapes(); }
  if (t.hasAttribute("data-yape-recargar")) { yapeTrabajadores = null; yapeError = ""; return renderYapes(); }
  if (t.dataset.yapeFiltro) { yapeFiltro = t.dataset.yapeFiltro; return renderYapes(); }
  if (t.hasAttribute("data-yape-salir")) {
    const s = yapeSesion; yapeGuardarSesion(null); yapeDatos = null; yapeVistos = null; yapeError = ""; clearTimeout(yapeTimer);
    try { if (s) await yapeRpc("yape_salir", { p_sesion: s.sesion }); } catch {}
    yapeBadge(); return renderYapes();
  }
  if (t.dataset.yapeVender) {
    // lleva a Nueva venta con Yape como medio de pago y este Yape ya elegido
    draft.pago = "Yape"; draft.recibido = ""; draft.yapeId = Number(t.dataset.yapeVender); saveDraft();
    toast("Agrega los productos y emite la venta. El Yape quedará marcado como usado.");
    return go("venta");
  }
  if (t.dataset.yapeLiberar) {
    if (!confirm("¿Liberar este Yape? Volverá a quedar disponible para otra venta.")) return;
    t.disabled = true;
    try { await yapeRpc("yape_liberar", { p_sesion: yapeSesion.sesion, p_id: Number(t.dataset.yapeLiberar) }); toast("Yape liberado"); }
    catch (err) { toast(err.message); }
    return yapeConsultar();
  }
});
$("#v-yapes").addEventListener("submit", async e => {
  if (e.target.id !== "yape-pin-form") return;
  e.preventDefault();
  const pin = $("#yape-pin").value.trim(), btn = e.target.querySelector("button.primary");
  if (!pin) return;
  btn.disabled = true;
  try {
    const r = await yapeRpc("yape_entrar", { p_trabajador: yapeElegido, p_pin: pin });
    if (!r || !r.ok) { yapeError = (r && r.error) || "PIN incorrecto."; return renderYapes(); }
    yapeGuardarSesion({ sesion: r.sesion, id: r.id, nombre: r.nombre, admin: !!r.admin });
    yapeError = ""; yapeDatos = null; yapeVistos = null;
    renderAll();
  } catch (err) { yapeError = err.message; renderYapes(); }
});

// ---- en Nueva venta: elegir el Yape que pagó esta venta ----
function yapeDeVenta() {
  if (!draft.yapeId || !yapeDatos) return null;
  return (yapeDatos.pagos || []).find(p => p.id === draft.yapeId) || null;
}
function yapeSelectorHtml() {
  if ((draft.pago || PAGO_INICIAL) !== "Yape") return `<div id="d-yape" hidden></div>`;
  const total = round2(draft.items.reduce((a, i) => a + n2(i.cant) * n2(i.precio), 0));
  if (!yapeSesion) return `<div id="d-yape" class="yape-venta"><p>Para marcar el Yape del cliente como usado, <button type="button" class="linklike" data-view="yapes">entra a Yapes</button> con tu PIN.</p></div>`;
  if (!yapeDatos) return `<div id="d-yape" class="yape-venta"><p class="muted">${yapeError ? esc(yapeError) : "Cargando Yapes…"}</p></div>`;
  const libres = (yapeDatos.pagos || []).filter(p => !p.usado_en);
  const elegido = yapeDeVenta();
  // los que coinciden con el total van primero
  const orden = [...libres].sort((a, b) => (Math.abs(n2(a.monto) - total) < 0.005 ? 0 : 1) - (Math.abs(n2(b.monto) - total) < 0.005 ? 0 : 1));
  const aviso = elegido && elegido.usado_en ? `<p class="yape-error">Ese Yape ya lo usó ${esc(elegido.usado_por || "otra persona")} a las ${yapeHora(elegido.usado_en)}. Elige otro.</p>`
    : elegido && Math.abs(n2(elegido.monto) - total) >= 0.005 ? `<p class="yape-warn">El Yape es de <b>${money(elegido.monto)}</b> y la venta es de <b>${money(total)}</b>. Revisa antes de emitir.</p>` : "";
  return `<div id="d-yape" class="yape-venta">
    <div class="yape-venta-head"><b>Yape del cliente</b>${yapeCaptadorHtml().includes("bad") ? `<span class="yape-mini-bad">Celular de Yape sin conexión</span>` : ""}</div>
    ${aviso}
    ${orden.length || elegido ? `<div class="yape-elegir" role="radiogroup" aria-label="Yape del cliente">
      ${orden.slice(0, 12).map(p => {
        const coincide = Math.abs(n2(p.monto) - total) < 0.005;
        return `<button type="button" role="radio" aria-checked="${draft.yapeId === p.id}" data-yape-elegir="${p.id}" class="${coincide ? "coincide" : ""}"><b>${money(p.monto)}</b><span>${esc(p.nombre || "Sin nombre")}</span><small>${yapeHora(p.recibido_en)}${coincide ? " · igual al total" : ""}</small></button>`;
      }).join("")}
    </div>` : `<p class="muted">No hay Yapes disponibles de hoy. Cuando llegue el del cliente aparecerá aquí solo.</p>`}
    ${draft.yapeId ? `<button type="button" class="linklike" data-yape-elegir="">Quitar Yape elegido</button>` : `<p class="muted yape-nota">Si no eliges uno, la venta se emite igual como Yape, sin marcar ningún pago.</p>`}
  </div>`;
}
$("#v-venta").addEventListener("click", e => {
  const t = e.target.closest("button[data-yape-elegir]"); if (!t) return;
  e.stopPropagation();
  draft.yapeId = t.dataset.yapeElegir ? Number(t.dataset.yapeElegir) : null; saveDraft();
  const box = $("#d-yape"); if (box) box.outerHTML = yapeSelectorHtml();
}, true);

// Antes de emitir: aparta el Yape (si otro trabajador ya lo usó, se avisa y no se vende).
// Devuelve el pago apartado, null si no hay Yape elegido, o false si no se debe emitir.
async function yapeApartarParaVenta(totalCobro, folio) {
  if ((draft.pago || PAGO_INICIAL) !== "Yape" || !draft.yapeId) return null;
  if (!yapeSesion) { toast("Entra a Yapes para marcar el pago, o quita el Yape elegido."); return false; }
  try {
    return await yapeRpc("yape_usar", { p_sesion: yapeSesion.sesion, p_id: draft.yapeId, p_nota: "Venta " + folioTxt(folio) + " · " + money(totalCobro) });
  } catch (err) {
    toast(err.message);
    yapeConsultar();
    return false;
  }
}
// si la venta falló después de apartar el Yape, se intenta dejarlo libre otra vez (solo admin puede)
async function yapeDevolver(pago) {
  if (!pago) return;
  if (yapeSesion && yapeSesion.admin) { try { await yapeRpc("yape_liberar", { p_sesion: yapeSesion.sesion, p_id: pago.id }); return; } catch {} }
  toast("El Yape quedó marcado como usado. Pide al administrador que lo libere en Yapes.");
}

// arranca la consulta si ya había sesión de Yapes guardada
if (yapeSesion) yapeProgramar(1500);
