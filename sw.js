const CACHE_NAME = "mostrador-yapes-20261208j";
// librerías de Firebase: se guardan para poder abrir la app sin internet
const SDK_ORIGIN = "https://www.gstatic.com";
const APP_FILES = [
  "./index.html",
  "./mostrador.html",
  "./pedido.html",
  "./css/estilos.css",
  "./js/base.js",
  "./js/inventario.js",
  "./js/producto.js",
  "./js/codigos.js",
  "./js/venta.js",
  "./js/impresion.js",
  "./js/notas.js",
  "./js/cotizaciones.js",
  "./js/excel.js",
  "./js/reportes.js",
  "./js/usuarios.js",
  "./js/resumen.js",
  "./js/ventas.js",
  "./js/caja.js",
  "./js/pedidos.js",
  "./js/ingreso.js",
  "./js/portal-pedido.js",
  "./js/navegacion.js",
  "./js/firebase.js",
  "./js/web.js",
  "./js/cuentas.js",
  "./js/arranque.js",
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
  if (/\.apk$/.test(url.pathname)) return; // la app de Android se baja siempre directo, nunca de la copia guardada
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
