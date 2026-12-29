const CACHE_NAME = "mostrador-importarcopia-20261228d";
// librerías de Firebase: se guardan para poder abrir la app sin internet
const SDK_ORIGIN = "https://www.gstatic.com";
const APP_FILES = [
  "./index.html",
  "./mostrador.html",
  "./pedido.html",
  "./css/estilos.css",
  "./css/rediseno.css",
  "./js/base.js",
  "./js/inventario.js",
  "./js/copias.js",
  "./js/producto.js",
  "./js/codigos.js",
  "./js/venta.js",
  "./js/impresion.js",
  "./js/ticketera.js",
  "./js/comprobantes.js",
  "./js/notas.js",
  "./js/cotizaciones.js",
  "./js/excel.js",
  "./js/reportes.js",
  "./js/usuarios.js",
  "./js/resumen.js",
  "./js/ventas.js",
  "./js/caja-reglas.js",
  "./js/caja.js",
  "./js/pedidos.js",
  "./js/ingreso.js",
  "./js/portal-pedido.js",
  "./js/inicio.js",
  "./js/tiendas.js",
  "./js/navegacion.js",
  "./js/firebase.js",
  "./js/web.js",
  "./js/cuentas.js",
  "./js/arranque.js",
  "./js/yapes.js",
  "./cimiento-sdk/nucleo.js",
  "./cimiento-sdk/firebase-firestore.js",
  "./cimiento-sdk/firebase-auth.js",
  "./cimiento-sdk/firebase-app.js",
  "./cimiento-sdk/config.js",
  "./cimiento-sdk/fuera-de-linea.js",
  "./manifest.json",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // "reload": baja cada archivo del servidor, no de la caché del navegador (GitHub Pages la guarda 10 minutos)
    await cache.addAll(APP_FILES.map(file => new Request(file, { cache: "reload" })));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith("mostrador-") && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  const sdk = url.origin === SDK_ORIGIN && url.pathname.startsWith("/firebasejs/");
  const lector = /^https:\/\/(cdn|fastly)\.jsdelivr\.net$/.test(url.origin) && /^\/npm\/(barcode-detector|zxing-wasm|qrcode)@/.test(url.pathname);
  if (/\.(apk|exe)$/.test(url.pathname)) return; // la app de Android se baja siempre directo, nunca de la copia guardada
  if (request.method !== "GET" || (url.origin !== self.location.origin && !sdk && !lector)) return;
  // la página, sus estilos y su código: primero la red (para recibir cambios), sin internet la copia guardada
  if (request.mode === "navigate" || (url.origin === self.location.origin && /\.(?:html|js|css)$/.test(url.pathname))) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        // "no-cache": siempre pregunta al servidor si hay una versión nueva, así la página y su código nunca se mezclan
        const response = await fetch(request, { cache: "no-cache" });
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return await cache.match(request) || await cache.match("./mostrador.html");
      }
    })());
    return;
  }
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  })());
});

// ---------- Aviso de Yape con la app cerrada ----------
// El panel de Yapes manda un aviso (push) sin datos cuando llega un Yape. Aquí se pide el último Yape
// con la sesión que la app dejó en la caché "yape-sesion" y se muestra la notificación.
const YAPE_CACHE_SESION = "yape-sesion";
const yapeClave = n => new URL("./__yape-" + n, self.registration.scope).href;
const yapeSoles = n => "S/ " + Number(n).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
async function yapeLeer(cache, n) {
  try { const r = await cache.match(yapeClave(n)); return r ? await r.json() : null; } catch { return null; }
}
async function yapeMostrarAviso() {
  let titulo = "💜 ¡Llegó un Yape!", cuerpo = "Toca para verlo.", tag = "yape", data = {};
  try {
    const cache = await caches.open(YAPE_CACHE_SESION);
    const s = await yapeLeer(cache, "sesion");
    if (s && s.sesion && s.url) {
      const r = await fetch(s.url + "/rest/v1/rpc/yape_listar", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ p_sesion: s.sesion }), cache: "no-store", credentials: "omit",
      });
      if (r.ok) {
        const d = await r.json();
        const vistos = (await yapeLeer(cache, "vistos")) || [];
        const pagos = Array.isArray(d.pagos) ? d.pagos : [];
        const p = pagos.find(x => !x.usado_en && !vistos.includes(x.id)) || pagos.find(x => !x.usado_en);
        if (p) {
          const varias = Array.isArray(d.captadores) && d.captadores.length > 1;
          titulo = "💜 Yape recibido " + yapeSoles(p.monto);
          cuerpo = (p.nombre || "Cliente") + (varias && p.tienda_nombre ? " · " + p.tienda_nombre : "") + "\nToca para cobrar";
          tag = "yape-" + p.id; data = { yapeId: p.id };
          if (!vistos.includes(p.id)) await cache.put(yapeClave("vistos"), new Response(JSON.stringify([p.id, ...vistos].slice(0, 100))));
        }
      }
    }
  } catch { /* igual se avisa, sin detalle */ }
  await self.registration.showNotification(titulo, {
    body: cuerpo, tag, renotify: true, requireInteraction: true, silent: false, data,
    icon: "./icons/icon-192.png", badge: "./icons/icon-192.png", vibrate: [500, 150, 500, 150, 500, 150, 1000],
  });
}
self.addEventListener("push", event => {
  event.waitUntil((async () => {
    let ventanas = [];
    try { ventanas = await self.clients.matchAll({ type: "window", includeUncontrolled: true }); } catch {}
    // la app abierta consulta al instante; si está a la vista, ella misma suena con su cha-ching y voz
    for (const c of ventanas) { try { c.postMessage({ tipo: "yape-nuevo" }); } catch {} }
    if (ventanas.some(c => c.visibilityState === "visible" && c.url.includes("/mostrador.html"))) return;
    await yapeMostrarAviso();
  })());
});

// al tocar el aviso de un Yape: abre la app (o la trae al frente) lista para cobrar con ese Yape
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const id = event.notification.data && event.notification.data.yapeId;
  event.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const app = ventanas.find(c => c.url.includes("/mostrador.html"));
    if (app) { await app.focus(); if (id) app.postMessage({ tipo: "yape-cobrar", yapeId: id }); return; }
    await self.clients.openWindow("./mostrador.html" + (id ? "#yape-cobrar-" + id : ""));
  })());
});
