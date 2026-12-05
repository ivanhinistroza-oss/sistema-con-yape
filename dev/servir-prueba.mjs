// Servidor de PRUEBAS (solo esta PC): node dev/servir-prueba.mjs
// - Sirve la app en http://localhost:8769 en modo local (datos en el navegador, sin Cimiento real).
// - Las llamadas /rest/v1/rpc/yape_* van al servidor de pruebas del panel de Yapes (puerto 8788),
//   que tiene Yapes falsos (trabajadores Iván, Rosa, Miguel; PIN 1234). No toca la tienda real.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUERTO = Number(process.env.PUERTO || 8769);
const YAPES = process.env.YAPES_PRUEBA || "http://127.0.0.1:8788";
const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon" };

http.createServer(async (req, res) => {
  const ruta = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const m = ruta.match(/^\/rest\/v1\/rpc\/(yape_[a-z_]+)$/);
  if (m && req.method === "POST") {
    const partes = []; for await (const p of req) partes.push(p);
    try {
      const r = await fetch(YAPES + "/api/rpc/" + m[1], { method: "POST", headers: { "Content-Type": "application/json" }, body: Buffer.concat(partes) });
      res.writeHead(r.status, { "Content-Type": "application/json" }).end(await r.text());
    } catch { res.writeHead(502).end(JSON.stringify({ error: "Servidor de Yapes de prueba apagado (puerto 8788)." })); }
    return;
  }
  if (ruta === "/sw.js") return res.writeHead(404).end(); // sin caché en pruebas
  const archivo = path.normalize(path.join(RAIZ, ruta === "/" ? "mostrador.html" : ruta));
  if (!archivo.startsWith(RAIZ) || !fs.existsSync(archivo) || fs.statSync(archivo).isDirectory()) return res.writeHead(404).end("No existe");
  res.writeHead(200, { "Content-Type": TIPOS[path.extname(archivo)] || "application/octet-stream", "Cache-Control": "no-store" });
  if (archivo.endsWith("mostrador.html")) {
    // modo local: sin Cimiento ni cuentas, los datos quedan en este navegador
    return res.end(fs.readFileSync(archivo, "utf8").replace("<title>", "<script>window.claude = {};</script><title>"));
  }
  fs.createReadStream(archivo).pipe(res);
}).listen(PUERTO, "127.0.0.1", () => console.log("Sistema con Yape (prueba) en http://localhost:" + PUERTO));
