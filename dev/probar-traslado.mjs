// Pruebas del traslado entre tiendas contra un PostgreSQL REAL en este equipo (no toca Neon).
//   node dev/probar-traslado.mjs
// Carga el esquema de Mostrador y cimiento/*.sql; cada «equipo» es una conexión con el rol api_user y su usuario.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(AQUI, "..");
const SB = process.env.SUPERBASE_DIR || path.join(APP, "..", "superbase");
const requireSB = createRequire(path.join(SB, "package.json"));
const EmbeddedPostgres = requireSB("embedded-postgres").default;
const pg = requireSB("pg");

const PUERTO = Number(process.env.PG_TRASLADO_PUERTO || 54362);
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "pg-traslado-"));
const ADMIN = "cimiento_admin", CLAVE = "clavePruebaTraslado1";
const URL = `postgres://${ADMIN}:${CLAVE}@localhost:${PUERTO}/cimiento`;
const servidor = new EmbeddedPostgres({ databaseDir: DIR, user: ADMIN, password: CLAVE, port: PUERTO, persistent: false, onLog: () => {}, onError: () => {} });

const conexiones = [];
async function conectar() {
  const c = new pg.Client({ connectionString: URL });
  c.on("error", () => {});
  await c.connect();
  conexiones.push(c);
  return c;
}
let admin;
async function equipo(uid) {
  const c = await conectar();
  const como = async (sql, args = []) => {
    await c.query("BEGIN");
    try {
      await c.query("SET LOCAL ROLE api_user");
      await c.query("SELECT set_config('request.uid', $1, true)", [uid]);
      const r = await c.query(sql, args);
      await c.query("COMMIT");
      return r.rows;
    } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
  };
  return {
    como,
    tiendas: () => como("SELECT mis_tiendas() AS r").then(x => x[0].r),
    trasladar: (o, d, items, { op = randomUUID(), simular = false } = {}) =>
      como("SELECT trasladar_stock($1, $2, $3, $4::jsonb, $5, 'Dueña') AS r", [o, d, op, JSON.stringify(items), simular]).then(x => x[0].r),
    recientes: n => como("SELECT traslados_recientes($1) AS r", [n]).then(x => x[0].r),
  };
}
const prod = async (n, id) => (await admin.query("SELECT data FROM products WHERE key = $1", [n + "/" + id])).rows[0]?.data;
async function falla(promesa, re) {
  try { await promesa; } catch (e) { if (re) assert.match(String(e.message), re); return e; }
  assert.fail("se esperaba un error");
}

const DUENA = randomUUID(), VENDE = randomUUID(), OTRA = randomUUID();
let tn = 0;
async function tienda(nombre, miembros) {
  const n = "t" + (++tn);
  await admin.query("INSERT INTO negocios (key, id, data) VALUES ($1, $1, $2)", [n, JSON.stringify({ nombre })]);
  for (const [u, rol] of miembros) await admin.query("INSERT INTO miembros (key, negocio_id, id, data) VALUES ($1, $2, $3, $4)", [n + "/" + u, n, u, JSON.stringify({ rol, activo: true, nombre: "x" })]);
  return n;
}
const poner = (n, id, data) => admin.query("INSERT INTO products (key, negocio_id, id, data) VALUES ($1, $2, $3, $4)", [n + "/" + id, n, id, JSON.stringify(data)]);
const nombre = (n, clave, pid) => admin.query("INSERT INTO nombres (key, negocio_id, id, data) VALUES ($1, $2, $3, $4)", [n + "/" + clave, n, clave, JSON.stringify({ productId: pid })]);

const pruebas = [];
const prueba = (t, fn) => pruebas.push({ t, fn });

let A, B, C, duena, vende;
prueba("mis_tiendas lista las tiendas de la cuenta con su rol", async () => {
  const t = await duena.tiendas();
  assert.deepEqual(t.map(x => x.nombre), ["Obbsesion Centro", "Obbsesion Norte"]);
  assert.deepEqual(t.map(x => x.rol), ["admin", "admin"]);
  const v = await vende.tiendas();
  assert.deepEqual(v.map(x => [x.nombre, x.rol]), [["Obbsesion Centro", "vendedor"]]);
});
prueba("producto simple que existe en las dos (por código): baja en una y sube en la otra", async () => {
  await poner(A, "a1", { nombre: "Polo azul", codigo: "775001", precio: 20, stock: 10 });
  await poner(B, "b1", { nombre: "Polo azul (B)", codigo: "775001", precio: 22, stock: 3 });
  const sim = await duena.trasladar(A, B, [{ id: "a1", cant: 4, clave: "polo azul" }], { simular: true });
  assert.equal(sim.simulado, true);
  assert.equal(sim.items[0].accion, "suma");
  assert.equal((await prod(A, "a1")).stock, 10, "simular no cambia nada");
  const r = await duena.trasladar(A, B, [{ id: "a1", cant: 4, clave: "polo azul" }]);
  assert.equal(r.unidades, 4);
  assert.equal((await prod(A, "a1")).stock, 6);
  assert.equal((await prod(B, "b1")).stock, 7);
  assert.equal((await prod(B, "b1")).precio, 22, "no cambia el precio de la otra tienda");
});
prueba("busca por nombre reservado si no hay código", async () => {
  await poner(A, "a2", { nombre: "Gorra", precio: 15, stock: 5 });
  await poner(B, "b2", { nombre: "Gorra", precio: 15, stock: 1 });
  await nombre(B, "gorra", "b2");
  await duena.trasladar(A, B, [{ id: "a2", cant: 2, clave: "gorra" }]);
  assert.equal((await prod(B, "b2")).stock, 3);
});
prueba("producto que no existe en el destino: se crea igual, con tallas/colores en 0 salvo lo trasladado", async () => {
  await poner(A, "a3", { nombre: "Casaca", precio: 90, costo: 50, stock: 7, variantes: [
    { id: "v1", talla: "M", color: "Negro", stock: 4 }, { id: "v2", talla: "L", color: "Negro", stock: 3 }] });
  const r = await duena.trasladar(A, B, [{ id: "a3", variantId: "v1", cant: 2, clave: "casaca" }, { id: "a3", variantId: "v2", cant: 1, clave: "casaca" }]);
  assert.deepEqual(r.items.map(x => x.accion), ["nuevo", "suma"]);
  const b = await prod(B, "a3");
  assert.equal(b.nombre, "Casaca"); assert.equal(b.precio, 90); assert.equal(b.costo, 50);
  assert.deepEqual(b.variantes.map(v => [v.id, v.stock]), [["v1", 2], ["v2", 1]]);
  assert.equal(b.stock, 3);
  assert.equal((await prod(A, "a3")).stock, 4);
  const res = await admin.query("SELECT data FROM nombres WHERE key = $1", [B + "/casaca"]);
  assert.equal(res.rows[0].data.productId, "a3", "el nombre queda reservado en la otra tienda");
});
prueba("talla/color que falta en el destino: se agrega a ese producto", async () => {
  await poner(A, "a4", { nombre: "Short", stock: 5, variantes: [{ id: "x1", talla: "S", color: "Rojo", stock: 5 }] });
  await poner(B, "b4", { nombre: "Short", stock: 2, variantes: [{ id: "y1", talla: "M", color: "Rojo", stock: 2 }] });
  await nombre(B, "short", "b4");
  const r = await duena.trasladar(A, B, [{ id: "a4", variantId: "x1", cant: 3, clave: "short" }]);
  assert.equal(r.items[0].accion, "variante_nueva");
  const b = await prod(B, "b4");
  assert.deepEqual(b.variantes.map(v => [v.talla, v.color, v.stock]), [["M", "Rojo", 2], ["S", "Rojo", 3]]);
  assert.equal(b.stock, 5);
  // la segunda vez ya la encuentra (por id) y suma
  const r2 = await duena.trasladar(A, B, [{ id: "a4", variantId: "x1", cant: 1, clave: "short" }]);
  assert.equal(r2.items[0].accion, "suma");
  assert.equal((await prod(B, "b4")).variantes.find(v => v.talla === "S").stock, 4);
});
prueba("talla/color con el mismo nombre en el destino: suma ahí", async () => {
  await poner(A, "a5", { nombre: "Media", stock: 6, variantes: [{ id: "m1", talla: "Única", color: "Blanco", stock: 6 }] });
  await poner(B, "b5", { nombre: "Media", stock: 1, variantes: [{ id: "n1", talla: "única ", color: "blanco", stock: 1 }] });
  await duena.trasladar(A, B, [{ id: "a5", variantId: "m1", cant: 5, clave: "media" }]);
  assert.equal((await prod(B, "b5")).variantes[0].stock, 6);
  assert.equal((await prod(A, "a5")).variantes[0].stock, 1);
});
prueba("no deja trasladar más de lo que hay, y no cambia nada", async () => {
  await poner(A, "a6", { nombre: "Correa", stock: 2 });
  await falla(duena.trasladar(A, B, [{ id: "a1", cant: 1 }, { id: "a6", cant: 3, clave: "correa" }]), /No alcanza el stock de «Correa»: hay 2/);
  assert.equal((await prod(A, "a6")).stock, 2);
  assert.equal((await prod(A, "a1")).stock, 6, "lo demás tampoco se movió");
  assert.equal(await prod(B, "a6"), undefined, "no se creó en el destino");
});
prueba("la vendedora, o una admin de una sola tienda, no puede trasladar", async () => {
  await falla(vende.trasladar(A, B, [{ id: "a1", cant: 1 }]), /administrador de las dos tiendas/);
  const otra = await equipo(OTRA);
  await falla(otra.trasladar(C, A, [{ id: "c1", cant: 1 }]), /administrador de las dos tiendas/);
  await falla(duena.trasladar(A, C, [{ id: "a1", cant: 1 }]), /administrador de las dos tiendas/);
  assert.equal((await prod(A, "a1")).stock, 6);
});
prueba("repetir la misma operación (respuesta perdida) no traslada dos veces", async () => {
  const op = randomUUID();
  await duena.trasladar(A, B, [{ id: "a1", cant: 1 }], { op });
  const r = await duena.trasladar(A, B, [{ id: "a1", cant: 1 }], { op });
  assert.equal(r.repetido, true);
  assert.equal((await prod(A, "a1")).stock, 5);
  assert.equal((await prod(B, "b1")).stock, 8);
});
prueba("dos traslados a la vez del último stock: solo pasa uno", async () => {
  await poner(A, "a7", { nombre: "Llavero", codigo: "LL1", stock: 3 });
  const e2 = await equipo(DUENA);
  const rs = await Promise.allSettled([duena.trasladar(A, B, [{ id: "a7", cant: 2 }]), e2.trasladar(A, B, [{ id: "a7", cant: 2 }])]);
  assert.deepEqual(rs.map(r => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal((await prod(A, "a7")).stock, 1);
  assert.equal((await prod(B, "a7")).stock, 2);
});
prueba("queda el registro en las dos tiendas; cada una ve solo los suyos", async () => {
  const ra = await duena.recientes(A), rb = await duena.recientes(B);
  assert.ok(ra.length >= 7);
  assert.ok(ra.every(x => x.tipo === "salida" && x.origenNombre === "Obbsesion Centro" && x.destinoNombre === "Obbsesion Norte"));
  assert.ok(rb.every(x => x.tipo === "entrada"));
  assert.equal(ra[0].porNombre, "Dueña");
  assert.deepEqual(await vende.recientes(A), [], "la vendedora no ve traslados");
  const lee = await vende.como("SELECT count(*)::int n FROM traslados WHERE negocio_id = $1", [C]);
  assert.equal(lee[0].n, 0);
  await falla(duena.como("INSERT INTO traslados (key, negocio_id, id, data) VALUES ('x','" + A + "','x','{}')"), /permission denied|permiso/);
});
prueba("producto con tallas en un lado y sin tallas en el otro: avisa y no mueve", async () => {
  await poner(A, "a8", { nombre: "Bolso", stock: 4 });
  await poner(B, "b8", { nombre: "Bolso", stock: 0, variantes: [{ id: "z", color: "Negro", stock: 0 }] });
  await falla(duena.trasladar(A, B, [{ id: "a8", cant: 1, clave: "bolso" }]), /tiene tallas o colores y aquí no/);
  assert.equal((await prod(A, "a8")).stock, 4);
});

async function apagar() {
  for (const c of conexiones) await c.end().catch(() => {});
  if (process.platform === "win32") {
    const pgCtl = path.join(SB, "node_modules", "@embedded-postgres", "windows-x64", "native", "bin", "pg_ctl.exe");
    spawnSync(pgCtl, ["stop", "-D", DIR, "-m", "fast", "-w", "-t", "10"], { stdio: "ignore", timeout: 15000, windowsHide: true });
  }
  await Promise.race([servidor.stop().catch(() => {}), new Promise(r => setTimeout(r, 15000))]);
  fs.rmSync(DIR, { recursive: true, force: true });
}

let bien = 0, fallos = 0;
try {
  await servidor.initialise();
  await servidor.start();
  await servidor.createDatabase("cimiento");
  admin = await conectar();
  // Roles y funciones base de Cimiento (los mismos archivos que usa su servidor), luego Mostrador y esta app.
  for (const rol of ["cimiento_api", "cimiento_panel"]) await admin.query(`CREATE ROLE ${rol} LOGIN PASSWORD 'x'`);
  const mig = path.join(SB, "db", "migrations");
  for (const f of fs.readdirSync(mig).filter(x => x.endsWith(".sql")).sort()) await admin.query(fs.readFileSync(path.join(mig, f), "utf8"));
  await admin.query(fs.readFileSync(path.join(SB, "ejemplos", "mostrador", "esquema.sql"), "utf8"));
  const archivos = fs.readdirSync(path.join(APP, "cimiento")).filter(x => x.endsWith(".sql")).sort();
  for (const f of archivos) await admin.query(fs.readFileSync(path.join(APP, "cimiento", f), "utf8"));
  await admin.query(fs.readFileSync(path.join(APP, "cimiento", "003_traslados.sql"), "utf8")); // dos veces no falla
  A = await tienda("Obbsesion Centro", [[DUENA, "admin"], [VENDE, "vendedor"]]);
  B = await tienda("Obbsesion Norte", [[DUENA, "admin"]]);
  C = await tienda("Otra tienda", [[OTRA, "admin"]]);
  await admin.query("INSERT INTO settings (key, negocio_id, id, data) VALUES ($1, $2, 'app', $3)", [B + "/app", B, JSON.stringify({ negocio: "Obbsesion Norte" })]);
  duena = await equipo(DUENA); vende = await equipo(VENDE);
  for (const p of pruebas) {
    try { await p.fn(); bien++; console.log("ok  ", p.t); }
    catch (e) { fallos++; console.log("MAL ", p.t, "\n     ", e.stack || e); }
  }
} catch (e) {
  fallos++; console.log("No se pudo preparar la base de prueba:", e.stack || e);
} finally {
  await apagar();
}
console.log(fallos ? `${fallos} prueba(s) fallaron, ${bien} bien` : `${bien} pruebas bien`);
process.exit(fallos ? 1 : 0);
