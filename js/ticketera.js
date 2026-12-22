// Ticketera conectada directo (ESC/POS) por USB, Bluetooth o puerto COM.
// Se guarda SOLO en este equipo (localStorage), no en la configuración de la tienda.
// Si no hay ticketera conectada, o el usuario eligió «Ventana del navegador», se imprime como siempre.
const TKT_CLAVE = "mostrador.ticketera";
const TKT_VIAS = {
  windows: { nombre: "USB", ayuda: "La ticketera conectada a esta computadora con cable USB." },
  usb: { nombre: "USB", ayuda: "Con cable USB." },
  ble: { nombre: "Bluetooth", ayuda: "Ticketeras Bluetooth (también desde el celular Android)." },
  serial: { nombre: "Puerto COM", ayuda: "Si en Windows tu ticketera aparece como «COM» (por cable o Bluetooth emparejado)." }
};
// Servicios Bluetooth que usan las ticketeras más comunes (Xprinter, GOOJPRT, MTP, PT-210, etc.)
const TKT_BLE_SERVICIOS = [0x18f0, 0xff00, 0xffe0, 0xfff0, 0xae30, 0xae00, 0xffb0,
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2", "49535343-fe7d-4ae5-8fa9-9fafd205e455"];
let tktCfg = tktLeer();
let tktCon = null;        // conexión abierta: { via, nombre, escribir(bytes), cerrar() }
const TKT_WIN = /Windows NT/.test(navigator.userAgent);
const TKT_PUENTE = "http://127.0.0.1:17980"; // Ayudante de impresora (ayudante-impresora/Ayudante.cs)
let tktAyuda = null;      // Windows: { falta, bloqueado } si no responde el ayudante, o { lista } para elegir impresora
let tktOcupada = false;   // evita imprimir dos veces con doble toque

function tktLeer() {
  let c = {};
  try { c = JSON.parse(localStorage.getItem(TKT_CLAVE) || "{}") || {}; } catch {}
  return { modo: "directa", tildes: "850", cortar: true, logo: true, baud: 9600, ...c };
}
function tktGuardar() { try { localStorage.setItem(TKT_CLAVE, JSON.stringify(tktCfg)); } catch {} }
function tktSoporta(via) {
  if (!window.isSecureContext) return false;
  // En Windows el controlador de la impresora no deja usarla por WebUSB: se imprime por el ayudante.
  if (via === "windows") return TKT_WIN;
  if (via === "usb" && TKT_WIN && tktCfg.via !== "usb") return false;
  return via === "usb" ? !!navigator.usb : via === "ble" ? !!navigator.bluetooth : via === "serial" ? !!navigator.serial : false;
}
function tktAlgunaVia() { return Object.keys(TKT_VIAS).some(tktSoporta); }
// true = al tocar «Imprimir» va directo a la ticketera
function ticketeraActiva() { return tktCfg.modo === "directa" && !!tktCfg.via && tktSoporta(tktCfg.via); }
function tktPapel() { return (tktCfg.papel || S.settings.papel) === "58" ? "58" : "80"; }
function tktColumnas() { return tktPapel() === "58" ? 32 : 48; }
function tktPuntos() { return tktPapel() === "58" ? 384 : 576; }

// ---------- Armar el ticket en ESC/POS ----------
// Letras con tilde según la «página de códigos» de la ticketera.
const TKT_CP850 = { "á": 0xa0, "é": 0x82, "í": 0xa1, "ó": 0xa2, "ú": 0xa3, "ñ": 0xa4, "Ñ": 0xa5, "ü": 0x81, "Ü": 0x9a, "Á": 0xb5, "É": 0x90, "Í": 0xd6, "Ó": 0xe0, "Ú": 0xe9, "¿": 0xa8, "¡": 0xad, "ª": 0xa6, "º": 0xa7, "°": 0xf8, "×": 0x9e, "·": 0xfa };
function tktBytesTexto(txt) {
  const out = [];
  for (const ch of String(txt)) {
    const c = ch.codePointAt(0);
    if (c >= 32 && c < 127) { out.push(c); continue; }
    if (ch === "\n") { out.push(10); continue; }
    if (tktCfg.tildes === "850" && TKT_CP850[ch] != null) { out.push(TKT_CP850[ch]); continue; }
    if (tktCfg.tildes === "1252" && c >= 0xa0 && c <= 0xff) { out.push(c); continue; }
    const base = ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
    const simple = { "¿": "?", "¡": "!", "º": "o", "ª": "a", "°": "o", "×": "x", "·": ".", "…": "...", "–": "-", "—": "-", "“": '"', "”": '"', "‘": "'", "’": "'", " ": " " }[ch];
    const r = simple || (base.length === 1 && base.codePointAt(0) < 127 ? base : "?");
    for (const x of r) out.push(x.codePointAt(0));
  }
  return out;
}
// lineas: [{ t: "texto", b: negrita, g: grande (doble alto), c: centrar }]
async function tktArmar(lineas, conLogo) {
  const B = [0x1b, 0x40]; // reiniciar la ticketera
  B.push(0x1b, 0x74, tktCfg.tildes === "1252" ? 16 : 2); // página de códigos: 2 = PC850, 16 = Windows-1252
  if (conLogo && tktCfg.logo !== false && S.settings.logo) {
    try { const img = await tktLogo(S.settings.logo); B.push(0x1b, 0x61, 1, ...img, 0x0a, 0x1b, 0x61, 0); } catch {}
  }
  for (const l of lineas) {
    if (l.c) B.push(0x1b, 0x61, 1);
    if (l.b) B.push(0x1b, 0x45, 1);
    if (l.g) B.push(0x1d, 0x21, 0x01);
    B.push(...tktBytesTexto(l.c ? String(l.t).trim() : l.t), 0x0a);
    if (l.g) B.push(0x1d, 0x21, 0x00);
    if (l.b) B.push(0x1b, 0x45, 0);
    if (l.c) B.push(0x1b, 0x61, 0);
  }
  B.push(0x1b, 0x64, 4); // avanzar el papel para poder cortarlo
  if (tktCfg.cortar !== false) B.push(0x1d, 0x56, 0x42, 0x00);
  return new Uint8Array(B);
}
// Logo en blanco y negro (comando GS v 0), centrado, hasta 60 % del ancho.
async function tktLogo(src) {
  const img = new Image(); img.src = src; await img.decode();
  let w = Math.min(Math.floor(tktPuntos() * 0.6), img.naturalWidth), h = Math.round(img.naturalHeight * w / img.naturalWidth);
  if (h > 160) { h = 160; w = Math.round(img.naturalWidth * h / img.naturalHeight); }
  w = Math.max(8, Math.ceil(w / 8) * 8);
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, fila = w / 8, datos = new Array(fila * h).fill(0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    if (lum < 128) datos[y * fila + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return [0x1d, 0x76, 0x30, 0, fila & 255, fila >> 8, h & 255, h >> 8, ...datos];
}
// Nota de venta: el mismo texto de «Copiar texto», al ancho de la ticketera.
function tktLineasNota(n) {
  return ticketText(n, tktColumnas()).split("\n").map((t, i) => ({ t, b: i === 0 || /^TOTAL\s/.test(t), g: i === 0 || /^TOTAL\s/.test(t) }));
}
// Convierte un ticket en HTML (como el cierre de caja) a líneas de texto.
function tktLineasHtml(html) {
  const W = tktColumnas(), L = [];
  const pad = (l, r) => { const sp = W - l.length - r.length; return sp >= 1 ? l + " ".repeat(sp) + r : l + "\n" + " ".repeat(Math.max(0, W - r.length)) + r; };
  const limpio = el => el.textContent.replace(/\s+/g, " ").trim();
  const caja = document.createElement("div"); caja.innerHTML = html;
  const recorrer = el => {
    for (const h of el.children) {
      if (h.tagName === "HR") { L.push({ t: "-".repeat(W) }); continue; }
      const neg = h.classList.contains("tot") || /font-weight:\s*700/.test(h.getAttribute("style") || "") || (h.children.length === 1 && h.firstElementChild.tagName === "B");
      const sangria = /padding-left/.test(h.getAttribute("style") || "") ? "  " : "";
      if (h.classList.contains("tr")) {
        const sp = h.querySelectorAll(":scope > span");
        pad(sangria + limpio(sp[0] || h), sp.length > 1 ? limpio(sp[sp.length - 1]) : "").split("\n").forEach(t => L.push({ t, b: neg }));
        continue;
      }
      if ([...h.children].some(x => x.tagName === "DIV" || x.tagName === "HR")) { recorrer(h); continue; }
      let t = limpio(h); if (!t) continue;
      if (h.classList.contains("biz")) t = t.toUpperCase();
      const centro = h.classList.contains("c");
      L.push({ t: sangria + t, c: centro, b: neg || h.classList.contains("biz"), g: h.classList.contains("biz") });
    }
  };
  recorrer(caja.querySelector(".ticket") || caja);
  return L;
}
function tktLineasPrueba() {
  const W = tktColumnas(), s = S.settings || {};
  const regla = "1234567890".repeat(6).slice(0, W);
  return [
    { t: (s.negocio || "Mi negocio").toUpperCase(), c: true, b: true, g: true },
    { t: "PRUEBA DE TICKETERA", c: true, b: true },
    { t: "-".repeat(W) },
    { t: "Fecha: " + fmtDate(new Date().toISOString()) },
    { t: "Papel: " + tktPapel() + " mm (" + W + " letras por línea)" },
    { t: "Esta fila debe ocupar una sola línea:" },
    { t: regla },
    { t: "Tildes: á é í ó ú  Ñ ñ  ¿ ¡" },
    { t: "-".repeat(W) },
    { t: "TOTAL" + " ".repeat(Math.max(1, W - 5 - money(12.5).length)) + money(12.5), b: true, g: true },
    { t: "-".repeat(W) },
    { t: "Si ves bien esta hoja, ya está lista.", c: true }
  ];
}

// ---------- Conectarse ----------
function tktUsbId(d) { return [d.vendorId, d.productId, d.serialNumber || ""].join(":"); }
async function tktAbrirUsb(dev) {
  try {
    if (!dev.opened) await dev.open();
    if (!dev.configuration) await dev.selectConfiguration(1);
    let el = null;
    for (const itf of dev.configuration.interfaces) for (const alt of itf.alternates) {
      const ep = alt.endpoints.find(e => e.direction === "out" && e.type === "bulk");
      if (ep && (!el || (alt.interfaceClass === 7 && el.clase !== 7))) el = { itf: itf.interfaceNumber, alt: alt.alternateSetting, ep: ep.endpointNumber, clase: alt.interfaceClass };
    }
    if (!el) throw tktError("Este aparato USB no parece una ticketera (no tiene por dónde recibir datos).");
    if (!dev.configuration.interfaces.find(i => i.interfaceNumber === el.itf).claimed) await dev.claimInterface(el.itf);
    if (el.alt) await dev.selectAlternateInterface(el.itf, el.alt);
    return {
      via: "usb", nombre: dev.productName || "Ticketera USB",
      escribir: async b => { for (let i = 0; i < b.length; i += 4096) await dev.transferOut(el.ep, b.slice(i, i + 4096)); },
      cerrar: () => dev.close().catch(() => {})
    };
  } catch (e) {
    if (e.ticketera) throw e;
    if (/access denied|unable to claim|securityerror/i.test(e.name + " " + e.message))
      throw tktError("Windows está usando esta ticketera con su propio programa (controlador), así que no deja conectarla por USB. Prueba «Puerto COM», o deja «Ventana del navegador».");
    throw e;
  }
}
// ---------- Windows: ayudante de impresora ----------
async function tktPuente(ruta, bytes) {
  let r;
  try { r = await fetch(TKT_PUENTE + ruta, bytes ? { method: "POST", body: new Blob([bytes]), cache: "no-store", credentials: "omit" } : { cache: "no-store", credentials: "omit" }); }
  catch { const e = tktError("El ayudante de impresora no responde. Toca «Impresora» → «USB» para activarlo."); e.puente = true; throw e; }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw tktError(d.error || "La ticketera no respondió.");
  return d;
}
// true si el navegador tiene bloqueado hablar con programas de esta computadora
async function tktPuenteBloqueado() {
  for (const name of ["loopback-network", "local-network-access"]) {
    try { if ((await navigator.permissions.query({ name })).state === "denied") return true; } catch {}
  }
  return false;
}
function tktConWindows(nombre) {
  return { via: "windows", nombre, escribir: b => tktPuente("/imprimir?impresora=" + encodeURIComponent(nombre), b), cerrar: () => {} };
}
// Busca las impresoras de Windows; si hay una sola por USB la elige, si no muestra la lista.
async function tktBuscarWindows() {
  let d;
  try { d = await tktPuente("/impresoras"); }
  catch (e) { if (!e.puente) throw e; tktAyuda = { falta: true, bloqueado: await tktPuenteBloqueado() }; return null; }
  const lista = (d.impresoras || []).filter(p => !/^(nul:|PORTPROMPT:|FILE:|SHRFAX:|Microsoft\.)/i.test(p.puerto) && !/onenote|pdf|xps|^fax$/i.test(p.nombre));
  const usb = lista.filter(p => /^(USB|DOT4)/i.test(p.puerto) && !p.apagada);
  if (usb.length === 1) return tktUsarWindows(usb[0].nombre);
  tktAyuda = { lista };
  return null;
}
function tktUsarWindows(nombre) {
  if (tktCon) tktCon.cerrar();
  tktAyuda = null; tktCon = tktConWindows(nombre);
  Object.assign(tktCfg, { via: "windows", id: nombre, nombre, modo: "directa" });
  tktGuardar();
  return tktCon;
}
function tktAyudaHtml() {
  if (!tktAyuda) return "";
  if (tktAyuda.lista) return `<div class="tkt-ayuda"><b>${tktAyuda.lista.length ? "¿Cuál es tu ticketera?" : "Windows no tiene ninguna impresora instalada"}</b>
      ${tktAyuda.lista.length ? `<div class="tkt-vias">${tktAyuda.lista.map(p => `<button type="button" class="btn" data-tkt-win="${esc(p.nombre)}"><b>${esc(p.nombre)}</b><small>${p.apagada ? "Apagada o desconectada" : /^USB/i.test(p.puerto) ? "Por cable USB" : "Lista"}</small></button>`).join("")}</div>`
        : `<p>Conecta el cable USB, prende la ticketera e instala su programa (el CD o la página de la marca). Luego toca «USB» otra vez.</p>`}</div>`;
  return `<div class="tkt-ayuda"><b>Falta un paso, solo la primera vez</b>
      <p>Windows no presta la ticketera USB al navegador. Instala este ayudante pequeño en esta computadora:</p>
      <ol><li>Descárgalo y ábrelo. Si Windows avisa que no lo conoce: «Más información» → «Ejecutar de todas formas».</li><li>Toca <b>Aceptar</b> para instalarlo.</li><li>Vuelve aquí y toca «Ya lo instalé». Si el navegador pide permiso, toca <b>Permitir</b>.</li></ol>
      <div class="row-actions"><a class="btn primary" href="./app/AyudanteImpresora.exe" download>Descargar ayudante</a> <button type="button" class="btn" data-tkt-conectar="windows">Ya lo instalé</button></div>
      ${tktAyuda.bloqueado ? `<p><b>¿Ya lo instalaste y sigue sin conectar?</b> Puede ser el permiso del navegador: toca el ícono a la izquierda de la dirección de la página → permisos del sitio → <b>«Acceso a la red local»</b> (o «Aplicaciones del dispositivo») → <b>Permitir</b>, y recarga.</p>` : ""}</div>`;
}
async function tktAbrirSerial(port) {
  if (!port.writable) await port.open({ baudRate: Number(tktCfg.baud) || 9600 });
  const info = port.getInfo ? port.getInfo() : {};
  return {
    via: "serial", nombre: info.bluetoothServiceClassId ? "Ticketera Bluetooth (COM)" : "Ticketera (puerto COM)",
    escribir: async b => { const w = port.writable.getWriter(); try { await w.write(b); } finally { w.releaseLock(); } },
    cerrar: () => port.close().catch(() => {})
  };
}
async function tktAbrirBle(dev) {
  const srv = await dev.gatt.connect();
  let car = null;
  for (const s of await srv.getPrimaryServices()) {
    for (const c of await s.getCharacteristics().catch(() => [])) {
      if (c.properties.write || c.properties.writeWithoutResponse) { car = c; break; }
    }
    if (car) break;
  }
  if (!car) { dev.gatt.disconnect(); throw tktError("Ese aparato Bluetooth no acepta impresiones. Revisa que sea la ticketera y que esté encendida."); }
  dev.addEventListener("gattserverdisconnected", () => { if (tktCon && tktCon.dev === dev) tktCon = null; }, { once: true });
  const conRespuesta = !!car.properties.write;
  return {
    via: "ble", nombre: dev.name || "Ticketera Bluetooth", dev,
    escribir: async b => {
      for (let i = 0; i < b.length; i += 100) {
        const trozo = b.slice(i, i + 100);
        if (conRespuesta) await car.writeValueWithResponse(trozo);
        else { await car.writeValueWithoutResponse(trozo); await new Promise(r => setTimeout(r, 20)); }
      }
    },
    cerrar: () => { try { dev.gatt.disconnect(); } catch {} }
  };
}
function tktError(msg) { const e = new Error(msg); e.ticketera = true; return e; }
// Elegir una ticketera nueva (abre la lista del navegador; necesita un toque del usuario).
async function tktElegir(via) {
  let con;
  tktAyuda = null;
  if (via === "windows") return tktBuscarWindows();
  if (via === "usb") {
    const dev = await navigator.usb.requestDevice({ filters: [] });
    con = await tktAbrirUsb(dev); tktCfg.id = tktUsbId(dev);
  } else if (via === "serial") {
    const port = await navigator.serial.requestPort();
    con = await tktAbrirSerial(port); tktCfg.id = JSON.stringify(port.getInfo ? port.getInfo() : {});
  } else {
    const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: TKT_BLE_SERVICIOS });
    con = await tktAbrirBle(dev); tktCfg.id = dev.id;
  }
  if (tktCon && tktCon !== con) tktCon.cerrar();
  tktCon = con;
  Object.assign(tktCfg, { via, nombre: con.nombre, modo: "directa" });
  tktGuardar();
  return con;
}
// Volver a conectar la ticketera ya elegida (al abrir la app de nuevo).
async function tktConectar() {
  if (tktCon && tktCon.via === tktCfg.via) return tktCon;
  const via = tktCfg.via;
  if (via === "windows") return (tktCon = tktConWindows(tktCfg.id));
  if (via === "usb") {
    const dev = (await navigator.usb.getDevices()).find(d => tktUsbId(d) === tktCfg.id);
    if (dev) return (tktCon = await tktAbrirUsb(dev));
  } else if (via === "serial") {
    const ports = await navigator.serial.getPorts();
    const port = ports.find(p => JSON.stringify(p.getInfo ? p.getInfo() : {}) === tktCfg.id) || (ports.length === 1 ? ports[0] : null);
    if (port) return (tktCon = await tktAbrirSerial(port));
  } else if (via === "ble" && navigator.bluetooth.getDevices) {
    const dev = (await navigator.bluetooth.getDevices().catch(() => [])).find(d => d.id === tktCfg.id);
    if (dev) { try { return (tktCon = await tktAbrirBle(dev)); } catch {} }
  }
  // El navegador no la recuerda (o está apagada): se vuelve a pedir que la elijan.
  return tktElegir(via);
}

// ---------- Imprimir ----------
// alternativa(): la impresión de siempre (ventana del navegador), si la ticketera falla.
async function ticketeraImprimir(armarLineas, conLogo, boton, alternativa) {
  if (tktOcupada) return;
  tktOcupada = true; if (boton) boton.disabled = true;
  try {
    const bytes = await tktArmar(armarLineas(), conLogo);
    const con = await tktConectar();
    try { await con.escribir(bytes); }
    catch (e) { if (e.ticketera) throw e; // conexión vieja: se reconecta una vez
      tktCon = null; try { con.cerrar(); } catch {}
      await (await tktConectar()).escribir(bytes);
    }
    toast("Enviado a la ticketera");
    return true;
  } catch (e) {
    tktCon = null;
    const motivo = e.ticketera ? e.message : e.name === "NotFoundError" ? "No se eligió ninguna ticketera." : "La ticketera no respondió. Revisa que esté encendida y conectada.";
    toast(motivo + (alternativa ? " Se abre la impresión del navegador." : ""));
    if (alternativa) alternativa();
    return false;
  } finally {
    tktOcupada = false; if (boton) boton.disabled = false;
    tktRedibujar();
  }
}
function ticketeraNota(n, boton, alternativa) { return ticketeraImprimir(() => tktLineasNota(n), true, boton, alternativa); }
function ticketeraHtml(html, boton, alternativa) { return ticketeraImprimir(() => tktLineasHtml(html), false, boton, alternativa); }

// ---------- Pantalla: tarjeta «Ticketera» (Configuración y ventana desde Notas) ----------
function ticketeraCardHtml() {
  const vias = Object.keys(TKT_VIAS).filter(tktSoporta);
  const c = tktCfg, tiene = !!c.via && tktSoporta(c.via);
  if (!vias.length) return `<div class="config-card tkt-card">
      <h2>Ticketera</h2>
      <p class="muted">Este navegador no puede conectarse directo a la ticketera. Usa <b>Chrome</b> o <b>Edge</b> en la computadora, o la app en un celular <b>Android</b>. Mientras tanto, «Imprimir» abre la ventana de impresión, donde eliges tu ticketera.</p>
    </div>`;
  const estado = !tiene ? `<div class="tkt-estado"><span class="tkt-punto"></span><span><b>Sin ticketera conectada.</b> Al tocar «Imprimir» se abre la ventana de impresión del navegador, como siempre.</span></div>`
    : `<div class="tkt-estado ok"><span class="tkt-punto"></span><span><b>${esc(c.nombre || "Ticketera")}</b> · ${esc(TKT_VIAS[c.via].nombre)}${tktCon ? " · conectada" : " · se conecta sola al imprimir"}</span></div>`;
  const seg = (op, valor, opciones) => `<div class="seg">${opciones.map(([v, t]) => `<button type="button" data-tkt-op="${op}" data-tkt-val="${v}" aria-pressed="${String(valor) === String(v)}">${t}</button>`).join("")}</div>`;
  return `<div class="config-card tkt-card">
      <h2>Ticketera</h2>
      <p class="muted">Conecta tu ticketera para que el ticket salga directo, sin la ventana de impresión. Se guarda solo en este equipo (en cada computadora o celular se conecta una vez).</p>
      ${estado}
      <span class="f-label">${tiene ? "Cambiar de ticketera" : "Conectar ticketera"}</span>
      <div class="tkt-vias">${vias.map(v => `<button type="button" class="btn${!tiene && v === vias[0] ? " primary" : ""}" data-tkt-conectar="${v}"><b>${TKT_VIAS[v].nombre}</b><small>${TKT_VIAS[v].ayuda}</small></button>`).join("")}</div>
      ${tktAyudaHtml()}
      ${tiene ? `
      <span class="f-label">Al tocar «Imprimir»</span>
      ${seg("modo", c.modo, [["directa", "Directo a la ticketera"], ["navegador", "Ventana del navegador"]])}
      <span class="f-label">Papel de esta ticketera</span>
      ${seg("papel", tktPapel(), [["58", "58 mm"], ["80", "80 mm"]])}
      <label class="f"><span>Tildes y ñ</span>
        <select data-tkt-op="tildes">
          ${[["850", "Normal (la mayoría de ticketeras)"], ["1252", "Otra opción (si salen letras raras)"], ["no", "Sin tildes (á sale como a)"]].map(([v, t]) => `<option value="${v}" ${c.tildes === v ? "selected" : ""}>${t}</option>`).join("")}
        </select></label>
      ${c.via === "serial" ? `<label class="f"><span>Velocidad del puerto COM</span>
        <select data-tkt-op="baud">${[9600, 19200, 38400, 57600, 115200].map(v => `<option value="${v}" ${Number(c.baud) === v ? "selected" : ""}>${v}</option>`).join("")}</select></label>` : ""}
      <label class="check"><input type="checkbox" data-tkt-op="cortar" ${c.cortar !== false ? "checked" : ""}> Cortar el papel al terminar</label>
      <label class="check"><input type="checkbox" data-tkt-op="logo" ${c.logo !== false ? "checked" : ""}> Imprimir el logo${S.settings.logo ? "" : " (aún no hay logo)"}</label>
      <div class="row-actions"><button type="button" class="btn primary" data-tkt-prueba>Imprimir prueba</button> <button type="button" class="btn" data-tkt-olvidar>Quitar ticketera</button></div>` : ""}
    </div>`;
}
function tktRedibujar() {
  document.querySelectorAll(".tkt-card").forEach(el => { el.outerHTML = ticketeraCardHtml(); });
}
function abrirTicketera() {
  let d = $("#tktDlg");
  if (!d) {
    d = document.createElement("dialog"); d.id = "tktDlg"; d.className = "tkt-dlg";
    d.addEventListener("click", e => { if (e.target === d || e.target.closest("[data-tkt-cerrar]")) d.close(); });
    document.body.append(d);
  }
  d.innerHTML = `<div class="tkt-dlg-head"><b>Ticketera de este equipo</b><button type="button" class="btn sm" data-tkt-cerrar aria-label="Cerrar">✕</button></div>${ticketeraCardHtml()}`;
  d.showModal();
}
document.addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.hasAttribute("data-tkt-abrir")) { setMobileMenu(false); return abrirTicketera(); }
  if (t.dataset.tktConectar) {
    t.disabled = true;
    try { if (await tktElegir(t.dataset.tktConectar)) toast("Ticketera conectada. Toca «Imprimir prueba» para revisar."); }
    catch (err) { if (err.name !== "NotFoundError") toast(err.ticketera ? err.message : "No se pudo conectar: " + (err.message || err.name)); }
    t.disabled = false; tktRedibujar();
    return;
  }
  if (t.dataset.tktWin) { tktUsarWindows(t.dataset.tktWin); toast("Ticketera elegida. Toca «Imprimir prueba» para revisar."); return tktRedibujar(); }
  if (t.hasAttribute("data-tkt-prueba")) return ticketeraImprimir(tktLineasPrueba, true, t, null);
  if (t.hasAttribute("data-tkt-olvidar")) {
    if (tktCon) tktCon.cerrar(); tktCon = null;
    delete tktCfg.via; delete tktCfg.id; delete tktCfg.nombre; tktGuardar();
    toast("Ticketera quitada. Se usará la ventana de impresión.");
    return tktRedibujar();
  }
  if (t.dataset.tktOp) {
    tktCfg[t.dataset.tktOp] = t.dataset.tktVal; tktGuardar(); tktRedibujar();
  }
});
document.addEventListener("change", e => {
  const el = e.target.closest("select[data-tkt-op], input[data-tkt-op]"); if (!el) return;
  const op = el.dataset.tktOp;
  tktCfg[op] = el.type === "checkbox" ? el.checked : el.value;
  if (op === "baud" && tktCon && tktCon.via === "serial") { tktCon.cerrar(); tktCon = null; }
  tktGuardar();
});
