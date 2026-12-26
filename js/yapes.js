// ---------- Yapes de la tienda ----------
// Muestra los Yapes que registra el celular de la tienda (app Yape Captador) y deja usarlos al cobrar.
// Usa las funciones yape_* del servidor del panel de Yapes (él sabe en qué base viven). Cada trabajador entra con su
// nombre y PIN de Yapes; la sesión se recuerda en este equipo (Cimiento la alarga sola, 14 días).
const YAPE_CLAVE = "mostrador.yape.sesion";
// en la PC de pruebas (localhost) se usa el servidor de pruebas; en la tienda, el servidor del panel de Yapes
const YAPE_URL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? location.origin : "https://yapes-tienda.sala-workerd.workers.dev";
// el celular se reporta cada 15 min; igual que el panel de Yapes, se avisa en rojo recién pasados 20 min
const YAPE_SIN_AVISO_MIN = 20;
let yapeDesfase = 0; // diferencia entre la hora del servidor y la de este equipo

let yapeSesion = null;         // la de la tienda abierta: la carga yapeCargarTienda
let yapeTodo = null;           // última respuesta de yape_listar del día (el administrador recibe todas las tiendas)
let yapeDatos = null;          // lo mismo, solo con la tienda que se está mirando en la pantalla Yapes
let yapeError = "";
let yapeTrabajadores = null;   // para elegir nombre al entrar
let yapeElegido = null;        // id del trabajador elegido en la pantalla de PIN
let yapeTimer = 0, yapeConsultando = false, yapeVistos = null, yapeFiltro = "todos";

// ---- varias tiendas: cada trabajador ve los Yapes de su tienda; el administrador puede elegir una o ver todas ----
const YAPE_CLAVE_TIENDA = "mostrador.yape.tienda"; // solo admin: tienda que está mirando (vacío = todas)
let yapeTienda = null;
try { const v = Number(localStorage.getItem(YAPE_CLAVE_TIENDA)); if (Number.isInteger(v) && v > 0) yapeTienda = v; } catch {}
function yapeElegirTienda(id) {
  yapeTienda = Number.isInteger(id) ? id : null;
  try { yapeTienda === null ? localStorage.removeItem(YAPE_CLAVE_TIENDA) : localStorage.setItem(YAPE_CLAVE_TIENDA, String(yapeTienda)); } catch {}
}
// lo que se ve en la pantalla Yapes: todo, o solo la tienda que eligió el administrador
function yapeVista(d) {
  if (!d || !yapeSesion || !yapeSesion.admin || yapeTienda === null) return d;
  const mia = x => x.tienda === yapeTienda;
  return { ...d, pagos: (d.pagos || []).filter(mia), ...(Array.isArray(d.captadores) ? { captadores: d.captadores.filter(mia) } : {}) };
}

// ---- cada tienda del sistema cobra solo con SUS Yapes ----
// La sesión de Yapes se guarda por tienda: al usar «Cambiar de tienda» no se arrastra la de la otra.
// El administrador de Yapes ve todas las tiendas, así que elige una vez (por equipo) con cuál se cobra aquí.
const YAPE_CLAVE_COBRO = "mostrador.yape.tiendaCobro";
let yapeTiendaDe = null, yapeCobroTienda = null;
function yapeCargarTienda() { // la llama cargarBorradoresCuenta (base.js) al abrir una tienda
  if (fbMode && !(typeof fb !== "undefined" && fb && fb.negocioId)) return; // todavía no se sabe qué tienda es
  const k = tiendaClave(YAPE_CLAVE);
  if (k === yapeTiendaDe) return;
  yapeTiendaDe = k;
  const leer = c => { try { const s = JSON.parse(localStorage.getItem(c) || "null"); return s && typeof s.sesion === "string" ? s : null; } catch { return null; } };
  let s = leer(k);
  // antes había una sola sesión para todo el equipo: se queda en la primera tienda que se abra
  const vieja = leer(YAPE_CLAVE);
  if (!s && vieja) { s = vieja; try { localStorage.setItem(k, JSON.stringify(s)); } catch {} }
  try { localStorage.removeItem(YAPE_CLAVE); } catch {}
  yapeSesion = s; yapeTodo = yapeDatos = null; yapeVistos = null; yapeError = "";
  yapeEquipo = null;
  try { const q = JSON.parse(localStorage.getItem(tiendaClave(YAPE_CLAVE_EQUIPO)) || "null"); if (q && typeof q.equipo === "string") yapeEquipo = q; } catch {}
  yapeIrEntrada(yapeEquipo ? "tienda" : "libre");
  let c = 0; try { c = Number(localStorage.getItem(tiendaClave(YAPE_CLAVE_COBRO))); } catch {}
  yapeCobroTienda = Number.isInteger(c) && c > 0 ? c : null;
  clearTimeout(yapeTimer); yapeSesionParaAvisos(); yapeBadge();
  if (yapeSesion) { yapeProgramar(1500); setTimeout(yapeSuscribirPush, 3000); }
}
function yapeElegirCobro(id) {
  yapeCobroTienda = id || null;
  try { const k = tiendaClave(YAPE_CLAVE_COBRO); yapeCobroTienda ? localStorage.setItem(k, String(yapeCobroTienda)) : localStorage.removeItem(k); } catch {}
}
// tiendas entre las que hay que elegir (solo un administrador de Yapes con más de una)
const yapeTiendasCobro = () => { const t = (yapeSesion && yapeSesion.admin && yapeTodo && yapeTodo.tiendas) || []; return t.length > 1 ? t : []; };
const yapeCobroElegida = () => yapeTiendasCobro().find(t => t.id === yapeCobroTienda) || null;
// los Yapes con los que se puede cobrar en esta tienda
function yapePagosCobro() {
  const pagos = (yapeTodo && yapeTodo.pagos) || [];
  if (!yapeTiendasCobro().length) return pagos;
  const t = yapeCobroElegida();
  return t ? pagos.filter(p => p.tienda === t.id) : [];
}
// admin mirando todas las tiendas a la vez: cada Yape dice de qué tienda es
function yapeMostrarTienda() {
  return !!(yapeDatos && yapeSesion && yapeSesion.admin && yapeTienda === null && (yapeDatos.tiendas || []).length > 1);
}
const yapeDeTienda = p => yapeMostrarTienda() && p.tienda_nombre ? " · " + esc(p.tienda_nombre) : "";

function yapeGuardarSesion(s) {
  yapeSesion = s;
  const k = yapeTiendaDe || tiendaClave(YAPE_CLAVE);
  try { s ? localStorage.setItem(k, JSON.stringify(s)) : localStorage.removeItem(k); } catch {}
  yapeSesionParaAvisos();
}
// error.red = no se sabe si el servidor llegó a hacerlo (se cortó el internet, tardó demasiado o falló)
const yapeErrorRed = m => Object.assign(new Error(m), { red: true });
const YAPE_ESPERA = 12000;
async function yapeRpc(nombre, args = {}) {
  let r, d = null;
  const corte = new AbortController(), reloj = setTimeout(() => corte.abort(), YAPE_ESPERA);
  try {
    r = await fetch(YAPE_URL + "/rest/v1/rpc/" + nombre, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args), cache: "no-store", credentials: "omit", signal: corte.signal,
    });
    const texto = await r.text();
    try { d = JSON.parse(texto); } catch { if (r.ok) throw new Error("respuesta incompleta"); }
  } catch { throw yapeErrorRed("No hay conexión. Revisa el internet e intenta de nuevo."); }
  finally { clearTimeout(reloj); }
  if (!r.ok) {
    const msg = (d && typeof d.error === "string" && d.error) || "Error del servidor (" + r.status + "). Intenta de nuevo.";
    if (msg.startsWith("sesion_invalida")) {
      if (yapeSesion && yapeSesion.sesion === args.p_sesion) { yapeGuardarSesion(null); yapeTodo = yapeDatos = null; }
      throw new Error("Tu sesión de Yapes terminó. Vuelve a ingresar tu PIN.");
    }
    throw Object.assign(new Error(msg.replace(/^[a-z_]+:\s*/, "")), { red: r.status >= 500, equipo: msg.startsWith("equipo_invalido") });
  }
  return d;
}

// ---- consulta periódica: rápida si se está mirando Yapes o cobrando con Yape, lenta si no ----
function yapeMirando() {
  return !document.hidden && (S.view === "yapes" || (S.view === "venta" && draftUsaYape() && draft.items.length > 0));
}
function yapeProgramar(ms) {
  clearTimeout(yapeTimer);
  if (!yapeSesion) return;
  yapeTimer = setTimeout(yapeConsultar, ms ?? (yapeMirando() ? 4000 : document.hidden ? 15000 : 6000));
}
async function yapeConsultar() {
  if (!yapeSesion || yapeConsultando) return yapeProgramar();
  yapeConsultando = true;
  const sesion = yapeSesion.sesion;
  try {
    const d = await yapeRpc("yape_listar", { p_sesion: sesion });
    if (!yapeSesion || yapeSesion.sesion !== sesion) return; // se salió o se cambió de tienda mientras se consultaba
    const antes = yapeTodo ? JSON.stringify([yapeTodo.pagos, yapeTodo.tiendas]) + yapeCaptadorHtml() : "";
    // la tienda que se miraba ya no existe: se vuelve a "Todas"
    if (yapeSesion.admin && yapeTienda !== null && !(d.tiendas || []).some(t => t.id === yapeTienda)) { yapeElegirTienda(null); yapeVistos = null; }
    yapeTodo = d; yapeDatos = yapeVista(d); yapeError = "";
    if (d.ahora) yapeDesfase = new Date(d.ahora).getTime() - Date.now();
    yapeAvisarNuevos(yapeDatos.pagos || []);
    if (antes !== JSON.stringify([d.pagos, d.tiendas]) + yapeCaptadorHtml()) yapeRedibujar();
  } catch (e) {
    const cambio = yapeError !== e.message;
    yapeError = e.message;
    if (cambio) yapeRedibujar();
  } finally { yapeConsultando = false; yapeProgramar(); }
}
function yapeRedibujar() {
  yapeBadge();
  if (S.view === "notas") yapeNotaRedibujar();
  if (S.view === "yapes") renderYapes();
  else if (S.view === "inicio") renderInicio();
  // en Nueva venta solo se redibuja el bloque del Yape, para no mover lo que se está escribiendo
  else if (S.view === "venta") { const box = $("#d-yape"); if (box) box.outerHTML = yapeSelectorHtml(); const sug = $("#d-yape-sug"); if (sug) sug.outerHTML = yapeSugerenciaHtml(); }
}
function yapeBadge() {
  const b = document.querySelector('nav.tabs button[data-view="yapes"] .yape-badge'); if (!b) return;
  const n = yapeDatos ? (yapeDatos.pagos || []).filter(p => !p.usado_en).length : 0;
  b.textContent = n; b.hidden = !n;
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && yapeSesion) yapeProgramar(300); });

// ---- aviso cuando llega un Yape nuevo ----
// Cartel grande con botón para cobrar, sonido de caja registradora, voz con monto y nombre,
// vibración, título que parpadea y aviso de Windows / del celular si la app está en segundo plano.
const YAPE_AJUSTES = "mostrador.yape.avisos";
let yapeAjustes = { voz: true, sonido: true };
try { yapeAjustes = { ...yapeAjustes, ...JSON.parse(localStorage.getItem(YAPE_AJUSTES) || "{}") }; } catch {}
const yapeGuardarAjustes = () => { try { localStorage.setItem(YAPE_AJUSTES, JSON.stringify(yapeAjustes)); } catch {} };

function yapeAvisarNuevos(pagos) {
  const ids = new Set(pagos.map(p => p.id));
  if (yapeVistos === null) { yapeVistos = ids; return; } // primera carga: no avisar de lo que ya estaba
  const nuevos = pagos.filter(p => !yapeVistos.has(p.id) && !p.usado_en);
  yapeVistos = ids;
  if (!nuevos.length) return;
  const p = nuevos[0], extra = nuevos.length - 1;
  const sono = yapeAjustes.sonido && yapeSonar(2);
  try { navigator.vibrate && navigator.vibrate([500, 150, 500, 150, 800]); } catch {}
  if (yapeAjustes.voz) yapeDecir(p, extra, sono ? 2400 : 100);
  nuevos.slice().reverse().forEach(n => yapeCartel(n, !sono));
  if (document.hidden || !document.hasFocus()) nuevos.slice(0, 3).forEach(yapeNotificar);
  yapeParpadear("💜 Yape " + money(p.monto) + (extra ? " +" + extra : ""));
}

// cartel fijo arriba a la derecha, uno por Yape; se cierra solo a los 60 s o al tocar Cerrar
function yapeCartel(p, sinSonido) {
  let caja = $("#yape-avisos");
  if (!caja) { caja = document.createElement("div"); caja.id = "yape-avisos"; caja.setAttribute("aria-live", "assertive"); document.body.appendChild(caja); }
  caja.querySelectorAll(".yape-aviso").forEach((c, i) => { if (i >= 3) c.remove(); }); // como máximo 4 a la vez
  const c = document.createElement("div");
  c.className = "yape-aviso"; c.dataset.id = p.id;
  c.innerHTML = `<div class="yape-aviso-top"><span class="yape-aviso-chip">Yape recibido</span><small>${yapeHora(p.recibido_en)}</small><button type="button" class="yape-aviso-x" aria-label="Cerrar">✕</button></div>
    <b class="yape-aviso-monto">${money(p.monto)}</b>
    <div class="yape-aviso-nombre">${esc(p.nombre || "Sin nombre")}${yapeDeTienda(p)}</div>
    ${sinSonido ? `<p class="yape-aviso-mudo">🔇 No sonó: toca la pantalla una vez para activar el sonido.</p>` : ""}
    <div class="yape-aviso-acc">${puede("venta.crear") ? `<button type="button" class="yape-aviso-cobrar">Cobrar con este Yape</button>` : ""}<button type="button" class="yape-aviso-ver">Ver Yapes</button></div>
    <div class="yape-aviso-barra"></div>`;
  caja.prepend(c);
  const cerrar = () => { c.classList.add("sale"); setTimeout(() => c.remove(), 250); };
  const t = setTimeout(cerrar, 60000);
  c.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    clearTimeout(t); cerrar();
    if (b.classList.contains("yape-aviso-cobrar")) yapeCobrar(p.id);
    else if (b.classList.contains("yape-aviso-ver")) go("yapes");
  });
}
function yapeCobrar(id) {
  // si la venta en curso ya suma exactamente ese Yape, se cobra y emite de una vez
  const p = yapeTodo && (yapeTodo.pagos || []).find(x => x.id === Number(id));
  // un Yape de otra tienda no paga una venta de esta
  if (p && yapeTiendasCobro().length && !yapePagosCobro().includes(p)) {
    const t = yapeCobroElegida();
    if (t) return toast("Ese Yape es de " + (p.tienda_nombre || "otra tienda") + ". Aquí se cobra con los de " + t.nombre + ".");
    draft.pago = "Yape"; draft.recibido = ""; draft.yapeId = null; saveDraft();
    if (S.view === "venta") renderVenta(); else go("venta");
    if (draft.items.length) cobroAbrir();
    return toast("Primero elige con los Yapes de qué tienda se cobra aquí.");
  }
  if (p && !p.usado_en && draft.items.length && draft.pago !== PAGO_DIVIDIDO && Math.abs(n2(p.monto) - draftTotal()) < 0.005) {
    if (S.view !== "venta") go("venta");
    return yapeCobrarYa(id);
  }
  draft.pago = "Yape"; draft.recibido = ""; draft.yapeId = Number(id); draft.yapeAuto = false; saveDraft();
  if (S.view === "venta") renderVenta(); else go("venta");
  if (draft.items.length) cobroAbrir();
  toast("Yape elegido. Agrega los productos y emite la venta.");
}

let yapeAudio = null;
function yapeAudioListo() { return !!yapeAudio && yapeAudio.state === "running"; }
function yapeDespertarAudio() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const refrescar = () => { const aj = document.querySelector(".yape-ajustes"); if (aj) aj.outerHTML = yapeAjustesHtml(); };
    if (!yapeAudio) { yapeAudio = new AC(); if (yapeAudio.state === "running") return refrescar(); }
    if (yapeAudio.state !== "running") yapeAudio.resume().then(refrescar).catch(() => {});
    else { const o = yapeAudio.createOscillator(), g = yapeAudio.createGain(); g.gain.value = 0; o.connect(g).connect(yapeAudio.destination); o.start(); o.stop(yapeAudio.currentTime + 0.01); }
  } catch {}
}
// el navegador solo deja sonar después de un toque: se "despierta" el audio con cada toque
document.addEventListener("pointerdown", () => { if (yapeSesion && !yapeAudioListo()) yapeDespertarAudio(); }, { passive: true });
document.addEventListener("keydown", () => { if (yapeSesion && !yapeAudioListo()) yapeDespertarAudio(); });

// "¡cha-ching!" de caja registradora, fuerte y claro (igual que el panel de Yapes)
function yapeSonar(veces = 2) {
  if (!yapeAudio) return false;
  if (yapeAudio.state !== "running") { yapeAudio.resume().catch(() => {}); if (yapeAudio.state !== "running") return false; }
  const ctx = yapeAudio;
  const salida = ctx.createDynamicsCompressor();
  salida.threshold.value = -30; salida.knee.value = 6; salida.ratio.value = 12; salida.attack.value = 0.002; salida.release.value = 0.15;
  const maestro = ctx.createGain(); maestro.gain.value = 2.2;
  salida.connect(maestro).connect(ctx.destination);
  const tono = (f, ini, dur, tipo, vol) => {
    vol = Math.min(0.95, vol * 2.4);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = tipo; o.frequency.setValueAtTime(f, ini);
    g.gain.setValueAtTime(0.0001, ini); g.gain.exponentialRampToValueAtTime(vol, ini + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, ini + dur);
    o.connect(g).connect(salida); o.start(ini); o.stop(ini + dur + 0.02);
  };
  let t = ctx.currentTime + 0.03;
  for (let i = 0; i < veces; i++) {
    tono(2637, t, 0.07, "square", 0.18); tono(3520, t + 0.01, 0.06, "triangle", 0.15);
    tono(1318.5, t + 0.10, 0.35, "square", 0.32); tono(2637, t + 0.10, 0.35, "sine", 0.22);
    tono(1760, t + 0.32, 0.75, "square", 0.34); tono(3520, t + 0.32, 0.75, "sine", 0.22);
    t += 1.15;
  }
  return true;
}
// dice en voz alta el monto y quién pagó
function yapeDecir(p, extra, retraso) {
  try {
    if (!("speechSynthesis" in window) || !p) return;
    const m = Number(p.monto) || 0, ent = Math.floor(m), cen = Math.round((m - ent) * 100);
    let texto = `Yape recibido. ${ent} ${ent === 1 ? "sol" : "soles"}${cen ? " con " + cen : ""}, de ${p.nombre || "cliente"}.`;
    if (extra) texto += ` Y ${extra} ${extra === 1 ? "pago más" : "pagos más"}.`;
    setTimeout(() => {
      const v = new SpeechSynthesisUtterance(texto);
      v.lang = "es-PE"; v.volume = 1; v.rate = 0.95;
      const voces = speechSynthesis.getVoices();
      const es = voces.find(x => /^es[-_]PE/i.test(x.lang)) || voces.find(x => /^es/i.test(x.lang));
      if (es) v.voice = es;
      speechSynthesis.cancel(); speechSynthesis.speak(v);
    }, retraso);
  } catch {}
}
// aviso de Windows o del celular (solo con la app abierta en segundo plano y con permiso)
async function yapeNotificar(p) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const titulo = "💜 Yape recibido " + money(p.monto);
  const op = { body: (p.nombre || "Cliente") + (yapeMostrarTienda() && p.tienda_nombre ? " · " + p.tienda_nombre : "") + " · " + yapeHora(p.recibido_en) + "\nToca para cobrar", tag: "yape-" + p.id, renotify: true, requireInteraction: true,
    icon: "./icons/icon-192.png", badge: "./icons/icon-192.png", vibrate: [500, 150, 500, 150, 800], data: { yapeId: p.id } };
  try {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (reg && reg.showNotification) return void await reg.showNotification(titulo, op);
  } catch {}
  try { const n = new Notification(titulo, op); n.onclick = () => { window.focus(); yapeCobrar(p.id); n.close(); }; } catch {}
}
// al tocar el aviso, el service worker abre la app y le pide cobrar con ese Yape
if (navigator.serviceWorker) navigator.serviceWorker.addEventListener("message", e => {
  if (e.data && e.data.tipo === "yape-cobrar" && e.data.yapeId) yapeCobrar(e.data.yapeId);
  // llegó el aviso de un Yape nuevo: se consulta al instante (sin esperar la próxima vuelta)
  if (e.data && e.data.tipo === "yape-nuevo" && yapeSesion) yapeProgramar(0);
});
{ const m = location.hash.match(/^#yape-cobrar-(\d+)$/); if (m) setTimeout(() => yapeCobrar(m[1]), 2500); }
async function yapePedirPermiso() {
  if (!("Notification" in window)) return toast("Este navegador no permite avisos.");
  const r = await Notification.requestPermission();
  toast(r === "granted" ? "Avisos activados." : "No se activaron los avisos. Puedes permitirlos en la configuración del navegador.");
  renderYapes();
  if (r === "granted") yapeSuscribirPush();
}
const YAPE_TITULO = document.title;
let yapeTituloTimer = 0;
function yapeParpadear(texto) {
  clearInterval(yapeTituloTimer);
  let n = 0;
  document.title = texto;
  yapeTituloTimer = setInterval(() => {
    n++; document.title = n % 2 ? YAPE_TITULO : texto;
    if (n > 40 || (!document.hidden && n > 8)) { clearInterval(yapeTituloTimer); document.title = YAPE_TITULO; }
  }, 900);
}
// barra de ajustes de avisos en la pantalla Yapes
function yapeAjustesHtml() {
  const permiso = "Notification" in window ? Notification.permission : "no";
  return `<div class="yape-ajustes">
    <span class="yape-aj-t">Avisos:</span>
    <button type="button" class="yape-aj" data-yape-aj="sonido" aria-pressed="${yapeAjustes.sonido}">🔔 Sonido</button>
    <button type="button" class="yape-aj" data-yape-aj="voz" aria-pressed="${yapeAjustes.voz}">🗣️ Decir monto</button>
    ${permiso === "default" ? `<button type="button" class="yape-aj destacar" data-yape-permiso>Activar avisos de ${/Android|iPhone|iPad/i.test(navigator.userAgent) ? "celular" : "Windows"}</button>`
      : permiso === "granted" ? `<span class="yape-aj-ok">${yapePushActivo ? "✓ Avisos aunque la app esté cerrada" : "✓ Avisos con la app en segundo plano"}</span>` : permiso === "denied" ? `<span class="yape-aj-no">Avisos bloqueados en el navegador</span>` : ""}
    <button type="button" class="yape-aj" data-yape-probar>Probar aviso</button>
    ${yapeAjustes.sonido && !yapeAudioListo() ? `<span class="yape-aj-no">🔇 Toca cualquier parte de la pantalla para activar el sonido</span>` : ""}
  </div>`;
}

// ---- textos ----
const yapeHora = iso => new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
function yapeHace(min) {
  if (min < 1) return "hace un momento";
  if (min < 60) return "hace " + Math.round(min) + " min";
  const h = Math.floor(min / 60); return "hace " + h + (h === 1 ? " hora" : " horas");
}
// estado del celular de una tienda: sin celular, sin reportarse, o conectado
function yapeCelEstado(c) {
  if (c.vinculado === false) return { mal: true, sin: true };
  // último contacto: el reporte del celular o el último Yape de su tienda que registró (lo que sea más reciente)
  let ult = c.ultimo_contacto ? new Date(c.ultimo_contacto).getTime() : 0;
  (yapeTodo.pagos || []).forEach(p => {
    if (c.tienda != null && p.tienda != null && p.tienda !== c.tienda) return;
    const t = new Date(p.creado_en || 0).getTime(); if (t > ult) ult = t;
  });
  const min = ult ? (Date.now() + yapeDesfase - ult) / 60000 : Infinity;
  return { mal: min > YAPE_SIN_AVISO_MIN, ult, min };
}
const yapeDesde = e => e.ult ? "desde las " + yapeHora(new Date(e.ult).toISOString()) + " (" + yapeHace(e.min) + ")" : "todavía";
function yapeCaptadorHtml() {
  if (!yapeDatos) return "";
  const lista = Array.isArray(yapeDatos.captadores) ? yapeDatos.captadores : yapeDatos.captador ? [yapeDatos.captador] : [];
  const sinCel = `Vincúlalo desde el panel de Yapes (Admin → la tienda → Vincular celular).`;
  const revisar = `Revisa que esté encendido, con internet y con la app Yape Captador abierta. Los Yapes no se pierden: llegan cuando vuelva la conexión.`;
  if (!lista.length) return `<div class="yape-estado bad">No hay celular de Yape vinculado. ${sinCel}</div>`;
  if (lista.length === 1) {
    const c = lista[0], e = yapeCelEstado(c);
    const deTienda = yapeSesion && yapeSesion.admin && c.tienda_nombre && (yapeDatos.tiendas || []).length > 1 ? " de " + esc(c.tienda_nombre) : "";
    if (e.sin) return `<div class="yape-estado bad">No hay celular de Yape vinculado${deTienda}. ${sinCel}</div>`;
    if (e.mal) return `<div class="yape-estado bad"><b>El celular de Yape${deTienda} no se reporta</b> ${yapeDesde(e)}. ${revisar}</div>`;
    return `<div class="yape-estado ok"><span class="yape-dot"></span>Celular de Yape${deTienda} conectado · ${yapeHace(e.min)}${c.pendientes ? " · " + c.pendientes + " por enviar" : ""}</div>`;
  }
  // admin mirando todas las tiendas: un resumen y, si algo falla, en qué tienda
  const malos = lista.map(c => [c, yapeCelEstado(c)]).filter(([, e]) => e.mal);
  if (!malos.length) return `<div class="yape-estado ok"><span class="yape-dot"></span>Celulares de Yape conectados · ${lista.length} tiendas</div>`;
  return `<div class="yape-estado bad"><b>${malos.length === 1 ? "Problema en " + esc(malos[0][0].tienda_nombre || "una tienda") : "Problema en " + malos.length + " tiendas"}</b>
    <ul class="yape-estado-lista">${malos.map(([c, e]) => `<li>${esc(c.tienda_nombre || "Tienda")}: ${e.sin ? "no tiene celular de Yape vinculado" : "el celular no se reporta " + yapeDesde(e)}.</li>`).join("")}</ul>
    ${malos.some(([, e]) => e.sin) ? sinCel : revisar}</div>`;
}
// botones para que el administrador elija qué tienda mirar (solo si hay más de una)
function yapeTiendasHtml() {
  const ts = (yapeSesion && yapeSesion.admin && yapeDatos && yapeDatos.tiendas) || [];
  if (ts.length < 2) return "";
  return `<div class="pay-opts yape-filtros yape-tiendas" role="group" aria-label="Tienda">
    ${[[null, "Todas las tiendas"], ...ts.map(t => [t.id, t.nombre])].map(([id, n]) => `<button type="button" data-yape-tienda="${id ?? ""}" aria-pressed="${yapeTienda === id}">${esc(n)}</button>`).join("")}
  </div>`;
}

// ---- pantalla de entrada (nombre y PIN de Yapes) ----
// Las tiendas con usuario y contraseña en el panel de Yapes no salen en la lista general: se escriben una vez en este
// equipo y desde ahí se ven los nombres de esa tienda. La contraseña no se guarda; se guarda el permiso que da el
// servidor ("equipo"), que solo sirve para ver los nombres y poner el PIN. También es por tienda del sistema.
const YAPE_CLAVE_EQUIPO = "mostrador.yape.equipo";
let yapeEquipo = null;       // { equipo, usuario, tienda_nombre }
let yapeEntrada = "libre";   // "libre": administradores y tiendas sin contraseña · "tienda": nombres de yapeEquipo · "clave": usuario y contraseña
function yapeGuardarEquipo(e) {
  yapeEquipo = e;
  try { const k = tiendaClave(YAPE_CLAVE_EQUIPO); e ? localStorage.setItem(k, JSON.stringify(e)) : localStorage.removeItem(k); } catch {}
}
function yapeIrEntrada(modo, error = "") {
  yapeEntrada = modo === "tienda" && !yapeEquipo ? "libre" : modo;
  yapeTrabajadores = null; yapeElegido = null; yapeError = error;
}
// el permiso de este equipo venció o cambiaron la contraseña de la tienda
function yapeOlvidarEquipo(mensaje) {
  const usuario = yapeEquipo && yapeEquipo.usuario;
  yapeGuardarEquipo(null); yapeIrEntrada("clave", mensaje.charAt(0).toUpperCase() + mensaje.slice(1)); renderYapes();
  const u = $("#yape-usuario"); if (u && usuario) { u.value = usuario; $("#yape-clave").focus(); }
}
function yapeCargarNombres() {
  const modo = yapeEntrada, equipo = yapeEquipo, vigente = () => !yapeSesion && yapeEntrada === modo && yapeEquipo === equipo;
  yapeRpc("yape_trabajadores", modo === "tienda" ? { p_equipo: equipo.equipo } : {})
    .then(t => { if (!vigente()) return; yapeTrabajadores = t || []; if (yapeTrabajadores.length === 1) yapeElegido = yapeTrabajadores[0].id; yapeEntradaRedibujar(); })
    .catch(e => { if (!vigente()) return; if (e.equipo) return yapeOlvidarEquipo(e.message); yapeError = e.message; yapeTrabajadores = []; yapeEntradaRedibujar(); });
}
const yapeEntradaRedibujar = () => { if (S.view === "yapes") renderYapes(); };
function yapeEntrarHtml() {
  const error = yapeError ? `<p class="yape-error" role="alert">${esc(yapeError)}</p>` : "";
  const ir = (modo, texto) => `<button type="button" class="linklike" data-yape-entrada="${modo}">${texto}</button>`;
  if (yapeEntrada === "clave") return `<div class="panel yape-entrar">
    <h2>Entrar con la cuenta de la tienda</h2>
    <p class="muted">Es el usuario y la contraseña que la tienda tiene en el panel de Yapes. Se escriben una sola vez en este equipo; después cada trabajador entra con su nombre y PIN.</p>
    ${error}
    <form id="yape-tienda-form" class="yape-pin yape-cuenta">
      <label class="f"><span>Usuario de la tienda</span><input id="yape-usuario" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="30" required></label>
      <label class="f"><span>Contraseña</span><input id="yape-clave" type="password" autocomplete="off" maxlength="72" required></label>
      <button class="btn primary">Continuar</button>
    </form>
    <p>${ir(yapeEquipo ? "tienda" : "libre", "Volver a los nombres")}</p>
  </div>`;
  if (!yapeTrabajadores) { yapeCargarNombres(); return `<div class="panel yape-entrar"><p class="muted">Cargando…</p></div>`; }
  const enTienda = yapeEntrada === "tienda";
  const t = yapeTrabajadores.find(x => x.id === yapeElegido);
  const variasTiendas = !enTienda && new Set(yapeTrabajadores.map(x => x.tienda).filter(Boolean)).size > 1;
  return `<div class="panel yape-entrar">
    <h2>Entrar a Yapes${enTienda && yapeEquipo.tienda_nombre ? " · " + esc(yapeEquipo.tienda_nombre) : ""}</h2>
    <p class="muted">Usa el mismo nombre y PIN del panel de Yapes. Se recuerda en este equipo.</p>
    ${error}
    ${!yapeTrabajadores.length ? (enTienda && !yapeError ? `<p class="muted">Esta tienda todavía no tiene trabajadores. Créalos en el panel de Yapes (Admin).</p>` : `<p class="muted">No se pudo cargar la lista de trabajadores.</p>`) + `<button class="btn" data-yape-recargar>Intentar de nuevo</button>`
    : !t ? `<div class="yape-nombres">${yapeTrabajadores.map(x => `<button class="btn" data-yape-quien="${x.id}">${esc(x.nombre)}${variasTiendas && x.tienda ? `<small>${esc(x.tienda)}</small>` : ""}</button>`).join("")}</div>`
    : `<form id="yape-pin-form" class="yape-pin">
        <p>Hola, <b>${esc(t.nombre)}</b>${yapeTrabajadores.length > 1 ? ` · <button type="button" class="linklike" data-yape-quien="">No soy yo</button>` : ""}</p>
        <label class="f"><span>PIN</span><input id="yape-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" required autofocus></label>
        <button class="btn primary">Entrar</button>
      </form>`}
    <p>${enTienda ? ir("libre", "Soy administrador") + " · " + ir("clave", "Cambiar de tienda") : yapeEquipo ? ir("tienda", "Volver a " + esc(yapeEquipo.tienda_nombre || "mi tienda")) : "¿No está tu nombre? " + ir("clave", "Entrar con la cuenta de la tienda")}</p>
  </div>`;
}

// ---- pantalla Yapes ----
function renderYapes() {
  const el = $("#v-yapes");
  if (!yapeSesion) {
    // si la pantalla se redibuja sola (llegó una venta de otro equipo), no se pierde lo que se estaba escribiendo
    const ids = ["yape-pin", "yape-usuario", "yape-clave"], antes = ids.map(id => [id, $("#" + id)?.value || ""]), foco = document.activeElement?.id, quien = el.dataset.quien;
    el.innerHTML = `<div class="toolbar"><div class="rv-head"><h1>Yapes</h1><p class="rv-sub">Los Yapes que llegan al celular de la tienda.</p></div></div>` + yapeEntrarHtml();
    el.dataset.quien = yapeEntrada + ":" + (yapeElegido || "");
    if (quien === el.dataset.quien) antes.forEach(([id, v]) => { const i = $("#" + id); if (i && v) i.value = v; });
    const u = $("#yape-usuario"), i = (ids.includes(foco) && $("#" + foco)) || $("#yape-pin") || (u && (u.value ? $("#yape-clave") : u));
    if (i) i.focus();
    return;
  }
  delete el.dataset.quien;
  if (!yapeDatos && !yapeError) { el.innerHTML = `<div class="view-head"><h1>Yapes</h1></div><p class="muted">Cargando Yapes…</p>`; yapeProgramar(0); return; }
  const pagos = (yapeDatos && yapeDatos.pagos) || [];
  const libres = pagos.filter(p => !p.usado_en), usados = pagos.filter(p => p.usado_en);
  const suma = a => a.reduce((s, p) => s + n2(p.monto), 0);
  const lista = yapeFiltro === "libres" ? libres : yapeFiltro === "usados" ? usados : pagos;
  el.innerHTML = `
    <div class="toolbar yape-head"><div class="rv-head"><h1>Yapes de hoy</h1><p class="rv-sub">Suenan aquí apenas llegan al celular de la tienda.</p></div>
      <div class="yape-quien">${esc(yapeSesion.nombre)} · <button class="linklike" data-yape-salir>Salir de Yapes</button></div></div>
    ${yapeTiendasHtml()}
    ${yapeCaptadorHtml()}
    ${yapeAjustesHtml()}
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
    <div class="yape-t-main"><b class="yape-monto">${money(p.monto)}</b><span class="yape-nombre">${esc(p.nombre || "Sin nombre")}</span><small>${yapeHora(p.recibido_en)}${p.origen && p.origen !== "yape" ? " · " + esc(p.origen) : ""}${yapeDeTienda(p)}</small></div>
    <div class="yape-t-side">${usado
      ? `<span class="yape-sello">Usado</span><small>${esc(p.usado_por || "")} · ${yapeHora(p.usado_en)}${p.nota ? "<br>" + esc(p.nota) : ""}</small>${yapeSesion && yapeSesion.admin ? `<button class="btn sm" data-yape-liberar="${p.id}">Liberar</button>` : ""}`
      : `<span class="yape-libre">Disponible</span>${puede("venta.crear") ? `<button class="btn primary sm" data-yape-vender="${p.id}">Cobrar con este Yape</button>` : ""}`}</div>
  </article>`;
}

$("#v-yapes").addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.yapeQuien !== undefined) { yapeElegido = t.dataset.yapeQuien ? Number(t.dataset.yapeQuien) : null; yapeError = ""; return renderYapes(); }
  if (t.dataset.yapeEntrada) { yapeIrEntrada(t.dataset.yapeEntrada); return renderYapes(); }
  if (t.hasAttribute("data-yape-recargar")) { yapeTrabajadores = null; yapeError = ""; return renderYapes(); }
  if (t.dataset.yapeAj) { yapeAjustes[t.dataset.yapeAj] = !yapeAjustes[t.dataset.yapeAj]; yapeGuardarAjustes(); yapeDespertarAudio(); return renderYapes(); }
  if (t.hasAttribute("data-yape-permiso")) return yapePedirPermiso();
  if (t.hasAttribute("data-yape-probar")) { yapeDespertarAudio(); setTimeout(() => { const p = { id: 0, monto: 12.5, nombre: "Cliente de prueba", recibido_en: new Date().toISOString() }; const sono = yapeAjustes.sonido && yapeSonar(1); if (yapeAjustes.voz) yapeDecir(p, 0, sono ? 1300 : 100); yapeCartel(p, yapeAjustes.sonido && !sono); yapeNotificar(p); }, 150); return; }
  if (t.dataset.yapeFiltro) { yapeFiltro = t.dataset.yapeFiltro; return renderYapes(); }
  if (t.dataset.yapeTienda !== undefined) {
    const id = t.dataset.yapeTienda ? Number(t.dataset.yapeTienda) : null;
    if (id === yapeTienda) return;
    yapeElegirTienda(id); yapeDatos = yapeVista(yapeTodo); yapeVistos = null; // lo que aparece al cambiar de tienda no es "nuevo": no suena
    renderYapes(); return yapeProgramar(0);
  }
  if (t.hasAttribute("data-yape-salir")) {
    const s = yapeSesion; yapeGuardarSesion(null); yapeTodo = yapeDatos = null; yapeVistos = null; yapeError = ""; clearTimeout(yapeTimer);
    try { if (s) await yapeRpc("yape_salir", { p_sesion: s.sesion }); } catch {}
    yapeIrEntrada(yapeEquipo ? "tienda" : "libre"); yapeBadge(); return renderYapes();
  }
  if (t.dataset.yapeVender) return yapeCobrar(t.dataset.yapeVender);
  if (t.dataset.yapeLiberar) {
    if (!confirm("¿Liberar este Yape? Volverá a quedar disponible para otra venta.")) return;
    t.disabled = true;
    try { await yapeRpc("yape_liberar", { p_sesion: yapeSesion.sesion, p_id: Number(t.dataset.yapeLiberar) }); toast("Yape liberado"); }
    catch (err) { toast(err.message); }
    return yapeConsultar();
  }
});
$("#v-yapes").addEventListener("submit", async e => {
  if (e.target.id !== "yape-tienda-form") return;
  e.preventDefault();
  const usuario = $("#yape-usuario").value.trim(), clave = $("#yape-clave").value, btn = e.target.querySelector("button.primary");
  if (!usuario || !clave || btn.disabled) return;
  btn.disabled = true;
  const de = yapeTiendaDe;
  try {
    const r = await yapeRpc("yape_tienda_entrar", { p_usuario: usuario, p_clave: clave });
    if (r && r.sesion) yapeRpc("yape_salir", { p_sesion: r.sesion }).catch(() => {}); // aquí no se usa la sesión de encargado: cada uno entra con su PIN
    if (yapeSesion || de !== yapeTiendaDe) return;
    if (!r || !r.ok) { const k = $("#yape-clave"); if (k) k.value = ""; yapeError = (r && r.error) || "Usuario o contraseña incorrectos."; return renderYapes(); }
    yapeGuardarEquipo({ equipo: r.equipo, usuario: r.usuario, tienda_nombre: r.tienda_nombre });
    yapeIrEntrada("tienda"); renderYapes();
  } catch (err) { yapeError = err.message; renderYapes(); }
});
$("#v-yapes").addEventListener("submit", async e => {
  if (e.target.id !== "yape-pin-form") return;
  e.preventDefault();
  const pin = $("#yape-pin").value.trim(), btn = e.target.querySelector("button.primary");
  if (!pin) return;
  btn.disabled = true;
  try {
    const r = await yapeRpc("yape_entrar", { p_trabajador: yapeElegido, p_pin: pin, ...(yapeEntrada === "tienda" && yapeEquipo ? { p_equipo: yapeEquipo.equipo } : {}) });
    if (!r || !r.ok) { const i = $("#yape-pin"); if (i) i.value = ""; yapeError = (r && r.error) || "PIN incorrecto."; return renderYapes(); }
    yapeDespertarAudio();
    yapeGuardarSesion({ sesion: r.sesion, id: r.id, nombre: r.nombre, admin: !!r.admin });
    yapeError = ""; yapeTodo = yapeDatos = null; yapeVistos = null;
    renderAll();
    yapeSuscribirPush(); // si ya dio permiso de avisos, quedan atados a esta sesión
  } catch (err) {
    if (err.equipo) return yapeOlvidarEquipo(err.message);
    if (/Elige tu nombre/.test(err.message)) yapeIrEntrada(yapeEntrada, "La lista de nombres cambió. Elige tu nombre otra vez o entra con la cuenta de la tienda.");
    else yapeError = err.message;
    renderYapes();
  }
});

// ---- en Nueva venta: cobrar con Yape en un toque ----
// Si llegó un Yape libre por EXACTAMENTE el total en los últimos minutos, se muestra grande arriba del cobro con un
// botón que elige ese Yape y emite la venta. Y si se elige «Yape» y hay uno solo así, queda elegido solo.
const YAPE_SUGERIR_MIN = 30;
function yapeSugeridos(total) {
  if (!yapeSesion || !yapeTodo || !(total > 0)) return [];
  const ahora = Date.now() + yapeDesfase;
  return yapePagosCobro().filter(p => yapeLibre(p) && Math.abs(n2(p.monto) - total) < 0.005)
    .filter(p => { const t = new Date(p.recibido_en).getTime(); return Number.isFinite(t) && ahora - t <= YAPE_SUGERIR_MIN * 60000 && ahora - t > -300000; })
    .sort((a, b) => new Date(b.recibido_en) - new Date(a.recibido_en));
}
function yapeHaceDe(p) {
  const min = Math.max(0, Math.round((Date.now() + yapeDesfase - new Date(p.recibido_en).getTime()) / 60000));
  return min < 1 ? "recién" : "hace " + min + " min";
}
function yapeSugerenciaHtml() {
  const vacio = `<div id="d-yape-sug" hidden></div>`;
  yapeAutoElegir(); // si ya quedó elegido solo, no hace falta la tarjeta
  if (!draft.items.length || draft.pago === PAGO_DIVIDIDO || (draft.pago === "Yape" && draft.yapeId)) return vacio;
  const total = draftTotal(), lista = yapeSugeridos(total).slice(0, 3);
  if (!lista.length) return vacio;
  return `<div id="d-yape-sug" class="yape-sug" role="status">
    <div class="yape-sug-tit"><span class="yape-sug-ico" aria-hidden="true">📱</span><div><b>${lista.length === 1 ? "Llegó un Yape por el total" : "Llegaron " + lista.length + " Yapes por el total"}</b><small>Toca el del cliente y la venta queda cobrada y emitida.</small></div></div>
    ${lista.map(p => `<button type="button" class="yape-sug-btn" data-yape-cobrar="${p.id}"><span class="yape-sug-quien"><b>${esc(p.nombre || "Sin nombre")}</b><small>${yapeHaceDe(p)} · ${yapeHora(p.recibido_en)}${yapeDeTienda(p)}</small></span><span class="yape-sug-accion">Cobrar ${money(p.monto)}</span></button>`).join("")}
  </div>`;
}
// al elegir «Yape»: si hay un solo Yape reciente por el total, se elige solo
// Y si el total cambió (o ese Yape ya se usó), se suelta el que se había elegido solo: era de otro monto.
function yapeAutoElegir() {
  if (ventaEmitiendo) return; // a mitad de una venta no se cambia de Yape
  if (draft.yapeAuto && draft.yapeId && yapeTodo) {
    const p = yapeDeVenta();
    if (!yapeEsPropio(p) && (draft.pago !== "Yape" || !p || p.usado_en || Math.abs(n2(p.monto) - draftTotal()) >= 0.005)) { draft.yapeId = null; draft.yapeAuto = false; saveDraft(); }
  }
  if (draft.pago !== "Yape" || draft.yapeId || !draft.items.length) return;
  const lista = yapeSugeridos(draftTotal());
  if (lista.length === 1) { draft.yapeId = lista[0].id; draft.yapeAuto = true; saveDraft(); }
}
async function yapeCobrarYa(id) {
  draft.pago = "Yape"; draft.recibido = ""; draft.yapeId = Number(id); draft.yapeAuto = false; saveDraft();
  renderVenta();
  const b = $("#d-emit");
  if (!b || b.disabled) return toast("Yape elegido. Revisa lo que falta y emite la venta.");
  await emitNote(b);
}
$("#v-venta").addEventListener("click", e => {
  const t = e.target.closest("button[data-yape-cobrar]"); if (!t) return;
  e.stopPropagation(); t.disabled = true;
  yapeCobrarYa(t.dataset.yapeCobrar).finally(() => { t.disabled = false; });
}, true);

// ---- en Nueva venta: elegir el Yape que pagó esta venta ----
function yapeDeVenta() {
  if (!draft.yapeId || !yapeTodo) return null;
  return yapePagosCobro().find(p => p.id === draft.yapeId) || null;
}
// ¿lo apartó esta misma venta en un intento que no terminó? (la nota del Yape lleva el código de la venta)
function yapeEsPropio(p) {
  const a = draft.yapeApartado;
  return !!(p && p.usado_en && a && a.id === p.id && String(p.nota || "").endsWith("#" + a.cod)
    && !S.notes.some(n => n.yapeId === p.id && n.estado !== "anulada")); // si ya hay una venta con ese Yape, no se usa otra vez
}
const yapeLibre = p => !p.usado_en || yapeEsPropio(p);
// administrador con varias tiendas: con los Yapes de cuál se cobra aquí
function yapeCobroHtml() {
  const ts = yapeTiendasCobro(), t = yapeCobroElegida();
  if (!ts.length) { const n = yapeTodo.yo && yapeTodo.yo.tienda_nombre; return n ? `<p class="muted yape-nota">Yapes de <b>${esc(n)}</b></p>` : ""; }
  if (t) return `<p class="muted yape-nota">Yapes de <b>${esc(t.nombre)}</b> · <button type="button" class="linklike" data-yape-cobro="">Cambiar</button></p>`;
  return `<p>¿Con los Yapes de qué tienda se cobra aquí? Se recuerda en este equipo.</p>
    <div class="yape-elegir" role="group" aria-label="Tienda de los Yapes">${ts.map(x => `<button type="button" data-yape-cobro="${x.id}"><b>${esc(x.nombre)}</b></button>`).join("")}</div>`;
}
function yapeSelectorHtml() {
  if (!draftUsaYape()) return `<div id="d-yape" hidden></div>`;
  // en el pago dividido, el Yape debe ser por la parte que no se paga en efectivo
  const total = draftMontoYape() ?? round2(draft.items.reduce((a, i) => a + n2(i.cant) * n2(i.precio), 0));
  if (!yapeSesion) return `<div id="d-yape" class="yape-venta"><p>Para marcar el Yape del cliente como usado, <button type="button" class="linklike" data-view="yapes">entra a Yapes</button> con tu PIN.</p></div>`;
  if (!yapeTodo) return `<div id="d-yape" class="yape-venta"><p class="muted">${yapeError ? esc(yapeError) : "Cargando Yapes…"}</p></div>`;
  if (yapeTiendasCobro().length && !yapeCobroElegida()) return `<div id="d-yape" class="yape-venta"><div class="yape-venta-head"><b>Yape del cliente</b></div>${yapeCobroHtml()}</div>`;
  yapeAutoElegir();
  const pagosCobro = yapePagosCobro(), libres = pagosCobro.filter(yapeLibre);
  const elegido = yapeDeVenta(), propio = yapeEsPropio(elegido);
  const captadores = Array.isArray(yapeTodo.captadores) ? yapeTodo.captadores : yapeTodo.captador ? [yapeTodo.captador] : [];
  const celMal = yapeTiendasCobro().length ? captadores.filter(c => c.tienda === yapeCobroTienda) : captadores;
  const sinCel = !celMal.length || celMal.some(c => yapeCelEstado(c).mal);
  // los que coinciden con el total van primero
  const orden = [...libres].sort((a, b) => (Math.abs(n2(a.monto) - total) < 0.005 ? 0 : 1) - (Math.abs(n2(b.monto) - total) < 0.005 ? 0 : 1));
  const aviso = elegido && elegido.usado_en && !propio ? `<p class="yape-error">Ese Yape ya lo usó ${esc(elegido.usado_por || "otra persona")} a las ${yapeHora(elegido.usado_en)}. Elige otro.</p>`
    : elegido && Math.abs(n2(elegido.monto) - total) >= 0.005 ? `<p class="yape-warn">El Yape es de <b>${money(elegido.monto)}</b> y la venta es de <b>${money(total)}</b>. Revisa antes de emitir.</p>` : "";
  return `<div id="d-yape" class="yape-venta">
    <div class="yape-venta-head"><b>Yape del cliente</b>${sinCel ? `<span class="yape-mini-bad">Celular de Yape sin conexión</span>` : ""}</div>
    ${yapeCobroHtml()}
    ${propio ? `<p class="yape-warn">Este Yape ya quedó apartado para esta venta, que todavía no se guardó. Toca <b>Emitir</b> otra vez. Si no la vas a hacer, pide al administrador que lo libere en Yapes.</p>` : ""}
    ${aviso}
    ${elegido && draft.yapeAuto && !aviso && !propio ? `<p class="yape-auto">✔ Elegido solo: es el único Yape por ${money(total)} de los últimos ${YAPE_SUGERIR_MIN} min.</p>` : ""}
    ${orden.length || elegido ? `<div class="yape-elegir" role="radiogroup" aria-label="Yape del cliente">
      ${orden.slice(0, 12).map(p => {
        const coincide = Math.abs(n2(p.monto) - total) < 0.005;
        return `<button type="button" role="radio" aria-checked="${draft.yapeId === p.id}" data-yape-elegir="${p.id}" class="${coincide ? "coincide" : ""}"><b>${money(p.monto)}</b><span>${esc(p.nombre || "Sin nombre")}</span><small>${yapeHora(p.recibido_en)}${yapeDeTienda(p)}${coincide ? " · igual al total" : ""}</small></button>`;
      }).join("")}
    </div>` : `<p class="muted">No hay Yapes disponibles de hoy. Cuando llegue el del cliente aparecerá aquí solo.</p>`}
    ${draft.yapeId ? `<button type="button" class="linklike" data-yape-elegir="">Quitar Yape elegido</button>` : `<p class="muted yape-nota">Si no eliges uno, la venta se emite igual como Yape, sin marcar ningún pago.</p>`}
  </div>`;
}
$("#v-venta").addEventListener("click", e => {
  const t = e.target.closest("button[data-yape-cobro]"); if (!t) return;
  e.stopPropagation(); if (ventaEmitiendo) return;
  yapeElegirCobro(Number(t.dataset.yapeCobro)); draft.yapeId = null; draft.yapeAuto = false; saveDraft();
  yapeRedibujar();
}, true);
$("#v-venta").addEventListener("click", e => {
  const t = e.target.closest("button[data-yape-elegir]"); if (!t) return;
  e.stopPropagation();
  draft.yapeId = t.dataset.yapeElegir ? Number(t.dataset.yapeElegir) : null; draft.yapeAuto = false; saveDraft();
  const box = $("#d-yape"); if (box) box.outerHTML = yapeSelectorHtml();
}, true);

// Antes de emitir: aparta el Yape (si otro trabajador ya lo usó, se avisa y no se vende).
// Devuelve el pago apartado, null si no hay Yape elegido, o false si no se debe emitir.
async function yapeApartarParaVenta(totalCobro, folio) {
  if (!draftUsaYape() || !draft.yapeId) return null;
  if (!yapeSesion) { toast("Entra a Yapes para marcar el pago, o quita el Yape elegido."); return false; }
  if (yapeSesion.admin) { // el servidor le deja usar los de cualquier tienda: se revisa aquí
    if (!yapeTodo) { toast("Espera un momento: se están cargando los Yapes."); yapeProgramar(0); return false; }
    if (yapeTiendasCobro().length && !yapeDeVenta()) { toast("Ese Yape no es de hoy o no es de la tienda con que se cobra aquí. Elige otro."); return false; }
  }
  // La nota lleva un código propio de esta venta, guardado en el borrador ANTES de llamar: si la respuesta se pierde,
  // el siguiente intento reconoce que el Yape lo apartó esta misma venta y sigue, en vez de decir «ya lo usó…».
  const id = draft.yapeId, sesion = yapeSesion.sesion;
  if (!draft.yapeApartado || draft.yapeApartado.id !== id) {
    const p = yapeDeVenta();
    draft.yapeApartado = { id, cod: crypto.randomUUID().slice(0, 8), dia: p ? diaLima(p.recibido_en) : null };
    saveDraft();
  }
  const ap = draft.yapeApartado, nota = "Venta " + folioTxt(folio) + " · " + money(totalCobro) + " · #" + ap.cod;
  for (let intento = 1; ; intento++) {
    try { return await yapeRpc("yape_usar", { p_sesion: sesion, p_id: id, p_nota: nota }); }
    catch (err) {
      let seguro = !err.red;
      if (err.red || /ya lo us/i.test(err.message)) {
        try {
          const d = await yapeRpc("yape_listar", { p_sesion: sesion, ...(ap.dia ? { p_dia: ap.dia } : {}) });
          const p = (d.pagos || []).find(x => x.id === id);
          if (yapeEsPropio(p)) return p;
          if (p && p.usado_en) seguro = true; // lo usó otra venta
        } catch (e) { if (!e.red) { toast(e.message); return false; } }
      }
      if (seguro) { toast(!err.red || /ya lo us/i.test(err.message) ? err.message : "Ese Yape ya se usó en otra venta. Elige otro."); yapeConsultar(); return false; }
      if (intento >= 3 || !navigator.onLine) { toast("Sin conexión con Yapes: la venta NO se emitió. Cuando vuelva el internet, toca Emitir otra vez."); return false; }
      toast("Internet lento: comprobando el Yape…");
      await new Promise(r => setTimeout(r, 1500));
    }
  }
}
// Si la venta falló después de apartar el Yape: el admin lo deja libre; si no se puede, queda apartado para esta misma
// venta (el bloque del Yape lo explica) y al emitir otra vez se usa.
async function yapeDevolver(pago) {
  if (!pago) return;
  if (yapeSesion && yapeSesion.admin) { try { await yapeRpc("yape_liberar", { p_sesion: yapeSesion.sesion, p_id: pago.id }); } catch {} }
  yapeConsultar();
}

// ---- al anular una venta pagada con un Yape ----
// El Yape sigue «usado» hasta que alguien decida: si el cliente pagará otra venta con él, se libera; si se le devolvió
// el dinero, debe quedar usado para que nadie lo cobre otra vez. Por eso se pregunta y no se libera solo.
const yapeDeNotas = new Map(); // id del Yape → cómo estaba la última vez que se revisó (para notas de otros días)
// ¿el Yape sigue marcado por ESTA venta? (si ya se liberó y se usó en otra, no se toca)
function yapeEsDeNota(p, n) {
  if (!p || !p.usado_en || p.id !== n.yapeId) return false;
  if (n.yapeNota) return p.nota === n.yapeNota;
  // ventas de antes de guardar yapeNota
  return /^Venta /.test(p.nota || "") && !/#[0-9a-f]{8}$/.test(p.nota) && !S.notes.some(x => x.id !== n.id && x.yapeId === n.yapeId && x.estado !== "anulada");
}
function yapeNotaHtml(n) {
  const vacio = '<div id="n-yape" hidden></div>';
  if (!n || n.estado !== "anulada" || !n.yapeId) return vacio;
  const de = "El Yape de <b>" + esc(n.yapeNombre || "cliente") + "</b> por <b>" + money(n.yapeMonto) + "</b>";
  if (!yapeSesion) return diaLima(n.fecha) === diaLima(Date.now())
    ? `<div id="n-yape" class="yape-venta" style="margin:0 0 12px"><p>${de} puede seguir como usado. <button type="button" class="linklike" data-view="yapes">Entra a Yapes</button> para revisarlo.</p></div>` : vacio;
  const p = ((yapeTodo && yapeTodo.pagos) || []).find(x => x.id === n.yapeId) || yapeDeNotas.get(n.yapeId);
  if (!yapeEsDeNota(p, n)) return vacio;
  return `<div id="n-yape" class="yape-venta" style="margin:0 0 12px"><p>${de} sigue como <b>usado</b>.</p>
    <p class="muted">Si el cliente pagará otra venta con él, ${yapeSesion.admin ? "libéralo" : "pide al administrador que lo libere en Yapes"}. Si le devolviste el dinero, déjalo así.</p>
    ${yapeSesion.admin ? '<div><button type="button" class="btn" data-yape-nota-liberar>Liberar Yape</button></div>' : ""}</div>`;
}
function yapeNotaRedibujar() {
  const box = $("#n-yape"); if (box) box.outerHTML = yapeNotaHtml(S.notes.find(n => n.id === S.selNote));
}
// revisa en el servidor si el Yape sigue marcado por esta venta
async function yapeRevisarNota(n) {
  const d = await yapeRpc("yape_listar", { p_sesion: yapeSesion.sesion, p_dia: diaLima(n.fecha) });
  const p = (d.pagos || []).find(x => x.id === n.yapeId);
  if (p) yapeDeNotas.set(p.id, p);
  return yapeEsDeNota(p, n) ? p : null;
}
async function yapeLiberarNota(n) {
  try {
    if (await yapeRevisarNota(n)) {
      yapeDeNotas.set(n.yapeId, await yapeRpc("yape_liberar", { p_sesion: yapeSesion.sesion, p_id: n.yapeId }));
      toast("Yape de " + (n.yapeNombre || "cliente") + " disponible otra vez.");
    } else toast("Ese Yape ya no está marcado por esta venta.");
  } catch (e) { toast("No se liberó el Yape. " + e.message); }
  await yapeConsultar(); yapeNotaRedibujar();
}
// se llama cuando la venta ya quedó anulada: un problema aquí no cambia la anulación
async function yapeTrasAnular(n) {
  if (!n.yapeId || !yapeSesion) return;
  let p;
  try { p = await yapeRevisarNota(n); }
  catch (e) { return toast("Venta anulada, pero no se pudo revisar su Yape: míralo en la pantalla Yapes."); }
  yapeNotaRedibujar();
  if (!p) return;
  if (!yapeSesion || !yapeSesion.admin) return toast("Venta anulada. Su Yape sigue como usado: solo el administrador puede liberarlo.");
  if (confirm("Venta anulada. ¿Dejar disponible el Yape de " + (n.yapeNombre || "cliente") + " por " + money(n.yapeMonto) + " para otra venta?\n\nAceptar: el cliente pagará otra venta con él.\nCancelar: le devolviste el dinero; queda como usado.")) await yapeLiberarNota(n);
}
$("#v-notas").addEventListener("click", e => {
  const t = e.target.closest("[data-yape-nota-liberar]"); if (!t) return;
  const n = S.notes.find(x => x.id === S.selNote);
  if (!n || !confirm("¿Liberar este Yape? Volverá a quedar disponible para otra venta. No lo liberes si devolviste el dinero.")) return;
  t.disabled = true; yapeLiberarNota(n);
});

// ---- avisos con la app cerrada ----
// Cuando llega un Yape, el panel de Yapes avisa (push) a cada navegador suscrito de esa tienda y a los
// administradores. El aviso llega sin datos: el service worker (sw.js) pide el último Yape con la sesión
// que se le deja en una caché (el service worker no puede leer localStorage).
const YAPE_VAPID = "BOLOCxVb4vjsjiBwKrRv5CwtlucU1_Sj6hqUA-qb_Oxub8kKbtOfeVWFG_ClhA2wkvUN31X99nq7HXx1d3c0LIw"; // clave pública del panel de Yapes
const YAPE_CACHE_SESION = "yape-sesion"; // no empieza con "mostrador-": el service worker no la borra al actualizarse
let yapePushActivo = null;
const yapePushDisponible = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
function yapeSesionParaAvisos() {
  if (!("caches" in window)) return;
  const clave = new URL("./__yape-sesion", location.href).href;
  caches.open(YAPE_CACHE_SESION).then(c => yapeSesion
    ? c.put(clave, new Response(JSON.stringify({ sesion: yapeSesion.sesion, url: YAPE_URL }), { headers: { "Content-Type": "application/json" } }))
    : c.delete(clave)).catch(() => {});
}
function yapeClaveBinaria(b64) {
  const crudo = atob((b64 + "=".repeat((4 - b64.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(crudo, c => c.charCodeAt(0));
}
function yapeMismaClave(sub) {
  try {
    const k = sub.options && sub.options.applicationServerKey; if (!k) return true;
    const a = new Uint8Array(k), b = yapeClaveBinaria(YAPE_VAPID);
    return a.length === b.length && a.every((x, i) => x === b[i]);
  } catch { return true; }
}
// suscribe este equipo a los avisos y lo ata a la sesión de Yapes; se repite cada vez que se abre la app
async function yapeSuscribirPush() {
  if (!yapeSesion || !yapePushDisponible() || Notification.permission !== "granted") { yapePushActivo = false; return false; }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg || !reg.pushManager) throw new Error("sin service worker");
    let sub = await reg.pushManager.getSubscription();
    if (sub && !yapeMismaClave(sub)) { try { await sub.unsubscribe(); } catch {} sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: yapeClaveBinaria(YAPE_VAPID) });
    await yapeRpc("yape_push_suscribir", { p_sesion: yapeSesion.sesion, p_endpoint: sub.endpoint });
    yapePushActivo = true;
  } catch { yapePushActivo = false; }
  const aj = document.querySelector(".yape-ajustes"); if (aj) aj.outerHTML = yapeAjustesHtml();
  return yapePushActivo;
}

// la consulta arranca en yapeCargarTienda, cuando ya se sabe qué tienda se abrió

// ---- primera vez con la app instalada: pedir permiso de avisos y activar el sonido ----
// Primero se pide el permiso directo (Chrome y Edge lo muestran al instante). Si el navegador exige un
// toque antes (iPhone, Firefox), se muestra una ventana con botón.
const YAPE_AVISOS_OFRECIDOS = "mostrador.avisosOfrecidos";
const yapeEsIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
// pide el permiso sin ventana previa; devuelve "granted", "denied" o "default" (no se pudo preguntar)
async function yapePedirDirecto() {
  if (!("Notification" in window) || Notification.permission !== "default" || yapeEsIOS()) return "default";
  try { return await Notification.requestPermission(); } catch { return "default"; }
}
async function yapeOfrecerAvisos(forzar) {
  if (!forzar) {
    const instalada = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
    if (!instalada || store.get(YAPE_AVISOS_OFRECIDOS)) return;
    if (!("Notification" in window) || Notification.permission !== "default") return;
    const r = await yapePedirDirecto();
    if (r !== "default") {
      store.set(YAPE_AVISOS_OFRECIDOS, true);
      if (S.view === "yapes") renderYapes();
      if (r === "granted") yapeSuscribirPush();
      return toast(r === "granted" ? "Avisos de Yape activados. Toca la pantalla una vez para que también suene." : "No se activaron los avisos. Puedes activarlos desde la pantalla Yapes.");
    }
  }
  if ($("#avisosDlg")) return;
  const celular = /Android|iPhone|iPad/i.test(navigator.userAgent);
  const dlg = document.createElement("dialog");
  dlg.id = "avisosDlg"; dlg.className = "avisos-dlg";
  dlg.innerHTML = `<div class="avisos-ico" aria-hidden="true">🔔</div>
    <h2>Activa los avisos de Yape</h2>
    <p>Así, cuando te yapeen, la app <b>suena</b>, <b>dice el monto</b> y te muestra un aviso ${celular ? "en el celular" : "en Windows"}, aunque estés en otra pantalla o con la app minimizada.</p>
    <p class="avisos-paso">Al tocar el botón, ${celular ? "el celular" : "el navegador"} te preguntará: elige <b>Permitir</b>.</p>
    <div class="avisos-botones"><button type="button" class="btn primary" data-avisos-si>Activar avisos</button><button type="button" class="btn ghost" data-avisos-no>Ahora no</button></div>`;
  document.body.appendChild(dlg);
  const cerrar = () => { store.set(YAPE_AVISOS_OFRECIDOS, true); dlg.close(); dlg.remove(); if (S.view === "yapes") renderYapes(); };
  dlg.addEventListener("cancel", cerrar);
  dlg.querySelector("[data-avisos-no]").onclick = () => { cerrar(); toast("Puedes activarlos cuando quieras desde la pantalla Yapes."); };
  dlg.querySelector("[data-avisos-si]").onclick = async () => {
    yapeDespertarAudio(); // este toque también deja sonar la caja registradora
    yapeAjustes.sonido = true; yapeGuardarAjustes();
    let r = "denied";
    try { r = await Notification.requestPermission(); } catch {}
    cerrar();
    if (r === "granted") { setTimeout(() => yapeSonar(1), 150); toast("Listo: los Yapes van a sonar y avisar."); yapeSuscribirPush(); }
    else toast(celular ? "No se activaron. Mantén presionado el ícono de la app → Información de la app → Notificaciones → Permitir." : "No se activaron. Toca el candado junto a la dirección → Notificaciones → Permitir.");
  };
  dlg.showModal();
}
