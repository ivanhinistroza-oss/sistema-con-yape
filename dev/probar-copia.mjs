// Pruebas de «Importar copia → Reemplazar todo» con cortes a la mitad, contra un PostgreSQL REAL en este equipo
// (no toca Neon). Usa el PostgreSQL de prueba de la carpeta superbase (solo lo lee).
//   node dev/probar-copia.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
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

// ---------- reglas de la app (las mismas que carga la página) ----------
const ctx = { TextEncoder, setTimeout };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(APP, "js", "copias.js"), "utf8") + "\nthis.C = { planReemplazo, ejecutarReemplazo, copiaEnvios };", ctx);
const { planReemplazo, ejecutarReemplazo, copiaEnvios } = ctx.C;

// ---------- PostgreSQL de prueba ----------
const PUERTO = Number(process.env.PG_COPIA_PUERTO || 54363);
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "pg-copia-"));
const ADMIN = "cimiento_admin", CLAVE = "clavePruebaCaja1";
const URL = `postgres://${ADMIN}:${CLAVE}@localhost:${PUERTO}/cimiento`;
const servidor = new EmbeddedPostgres({ databaseDir: DIR, user: ADMIN, password: CLAVE, port: PUERTO, persistent: false, onLog: () => {}, onError: () => {} });

let bien = 0;
const pruebas = [];
const prueba = (nombre, fn) => pruebas.push({ nombre, fn });
const conexiones = [];
async function conectar() {
  const c = new pg.Client({ connectionString: URL });
  c.on("error", () => {});
  await c.connect();
  conexiones.push(c);
  return c;
}
let admin;

// Un equipo: su propia conexión; cada llamada es una transacción con el usuario de ese equipo.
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
    uid, c, como,
    // transacción que queda abierta hasta que la prueba diga (para ver qué pasa "a la vez")
    async empezar() {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE api_user");
      await c.query("SELECT set_config('request.uid', $1, true)", [uid]);
    },
    terminar: () => c.query("COMMIT"),
    abrir: (negocio, caja, monto, obs = "") => como("SELECT abrir_caja($1, $2, $3, $4, '') AS r", [negocio, caja, monto, obs]).then(x => x[0].r),
    cerrar: (negocio, caja, contado, op = randomUUID()) => como("SELECT cerrar_caja($1, $2, $3, $4, '', '') AS r", [negocio, caja, contado, op]).then(x => x[0].r),
    resumen: (negocio, caja) => como("SELECT resumen_caja($1, $2) AS r", [negocio, caja]).then(x => x[0].r),
    // una venta como la hace la app: movimiento (stock + nota + folio en una transacción)
    vender: (negocio, nota, sinConexion = false) => como("SELECT movimiento($1, $2, $3::jsonb, $4::jsonb, NULL, false, $5, 1) AS r",
      [negocio, randomUUID(), JSON.stringify([{ id: "p1", variantId: null, delta: -1 }]), JSON.stringify(nota), !sinConexion]).then(x => x[0].r),
    lote: ops => como("SELECT lote($1::jsonb)", [JSON.stringify(ops)]),
  };
}
const venta = (uid, total, extra = {}) => ({ id: randomUUID(), folio: 0, fecha: new Date().toISOString(), vendedorId: uid, vendedorNombre: extra.vendedorNombre || "Vendedora", estado: "emitida", pago: "Efectivo", total, items: [{ nombre: "Polo", cant: 1, precio: total }], ...extra });
const nota = async (negocio, id) => (await admin.query("SELECT data FROM notes WHERE key = $1", [negocio + "/" + id])).rows[0]?.data;
const caja = async (negocio, id) => (await admin.query("SELECT data FROM cajas WHERE key = $1", [negocio + "/" + id])).rows[0]?.data;
const abiertas = async negocio => Number((await admin.query("SELECT count(*) AS n FROM cajas WHERE negocio_id = $1 AND data->>'estado' = 'abierta'", [negocio])).rows[0].n);
const esperarUn = ms => new Promise(r => setTimeout(r, ms));
async function falla(promesa, re) {
  try { await promesa; } catch (e) { if (re) assert.match(String(e.message), re); return e; }
  assert.fail("se esperaba un error");
}
// Promesa que todavía no termina (está esperando el candado)
async function sigueEsperando(promesa, ms = 400) {
  const marca = Symbol("esperando");
  return (await Promise.race([promesa.then(() => "terminó", () => "falló"), esperarUn(ms).then(() => marca)])) === marca;
}

const DUENO = randomUUID(), VENDE = randomUUID(), OTRO = randomUUID();
let tiendaN = 0;
async function tienda() {
  const n = "tienda-" + (++tiendaN);
  await admin.query("INSERT INTO negocios (key, id, data) VALUES ($1, $1, $2)", [n, JSON.stringify({ nombre: n, dueno: DUENO })]);
  for (const [u, rol, nombre] of [[DUENO, "admin", "Dueña"], [VENDE, "vendedor", "Vendedora"]]) {
    await admin.query("INSERT INTO miembros (key, negocio_id, id, data) VALUES ($1, $2, $3, $4)", [n + "/" + u, n, u, JSON.stringify({ rol, activo: true, nombre })]);
  }
  await admin.query("INSERT INTO products (key, negocio_id, id, data) VALUES ($1, $2, 'p1', $3)", [n + "/p1", n, JSON.stringify({ nombre: "Polo", precio: 10, stock: 1000 })]);
  return n;
}

// ---------- pruebas ----------
const TABLAS = ["products", "notes", "quotes", "cajas"];
const leerTienda = async n => {
  const r = {};
  for (const t of TABLAS) r[t] = (await admin.query(`SELECT id, data FROM ${t} WHERE negocio_id = $1 ORDER BY id`, [n])).rows.map(x => ({ id: x.id, ...x.data }));
  return JSON.parse(JSON.stringify(r));
};
const ids = l => l.map(x => x.id).sort();
const sinMarcas = l => l.map(({ cajaId, cajaTarde, cambioTrasCierre, actualizado, ...x }) => x).sort((a, b) => a.id < b.id ? -1 : 1);
const poner = (a, n, t, id, d) => a.lote([{ o: "set", t, n, k: n + "/" + id, i: id, d }]);
const FOTO = "x".repeat(90 * 1024);

// Una tienda con historia: se saca la copia y después se sigue vendiendo, se cierra esa caja y se abre otra.
async function preparar() {
  const n = await tienda(), a = await equipo(DUENO), v = await equipo(VENDE);
  for (let i = 0; i < 12; i++) await poner(a, n, "products", "foto" + i, { nombre: "Con foto " + i, precio: 1, stock: 5, foto: FOTO });
  await poner(a, n, "quotes", "q1", { numero: 1, cliente: "Ana", total: 5, estado: "pendiente" });
  await a.abrir(n, "c0", 10);
  for (let i = 0; i < 3; i++) await v.vender(n, venta(VENDE, 10, { cajaId: "c0" }));
  await a.cerrar(n, "c0", 40);
  await a.abrir(n, "cA", 20);
  for (let i = 0; i < 3; i++) await v.vender(n, venta(VENDE, 7, { cajaId: "cA" }));
  const copia = { ...await leerTienda(n), settings: { negocio: "Mi tienda", moneda: "S/" } };
  await v.vender(n, venta(VENDE, 99, { cajaId: "cA" }));
  await a.cerrar(n, "cA", 0);
  await a.abrir(n, "cB", 5);
  await v.vender(n, venta(VENDE, 88, { cajaId: "cB" }));
  await admin.query("DELETE FROM products WHERE key = $1", [n + "/foto3"]);
  await poner(a, n, "products", "foto4", { nombre: "Cambiado", precio: 2, stock: 1 });
  for (let i = 0; i < 230; i++) await admin.query("INSERT INTO products (key, negocio_id, id, data) VALUES ($1, $2, $3, $4)", [n + "/nuevo" + i, n, "nuevo" + i, JSON.stringify({ nombre: "Nuevo " + i, precio: 1, stock: 1 })]);
  await poner(a, n, "quotes", "q2", { numero: 2, cliente: "Luis", total: 9, estado: "pendiente" });
  // una venta de la copia ya no está, y su número lo tiene otra
  const perdida = copia.notes.find(x => x.folio === 5);
  await admin.query("DELETE FROM notes WHERE key = $1", [n + "/" + perdida.id]);
  await poner(a, n, "notes", "otra5", { folio: 5, fecha: new Date().toISOString(), estado: "emitida", total: 3, vendedorId: DUENO });
  return { n, a, v, copia, perdida };
}
async function igualQueLaCopia(n, copia) {
  const f = await leerTienda(n);
  assert.deepEqual(f.products, copia.products);
  assert.deepEqual(f.quotes, copia.quotes);
  assert.deepEqual(sinMarcas(f.notes), sinMarcas(copia.notes));
  assert.deepEqual(f.cajas.map(({ actualizado, ...x }) => x), copia.cajas.map(({ actualizado, ...x }) => x));
  const s = (await admin.query("SELECT data FROM settings WHERE key = $1", [n + "/app"])).rows[0].data;
  assert.equal(s.negocio, "Mi tienda");
  return f;
}
const sinEspera = async () => {};
const corte = () => Object.assign(new Error("Sin conexión."), { code: "unavailable" });

prueba("reemplazar deja la tienda igual que la copia", async () => {
  const { n, a, copia, perdida } = await preparar();
  await ejecutarReemplazo(planReemplazo(n, await leerTienda(n), copia), a.lote, () => {}, sinEspera);
  const f = await igualQueLaCopia(n, copia);
  assert.equal(await abiertas(n), 1);
  assert.equal(f.notes.find(x => x.id === perdida.id).cajaId, "cA", "la venta recuperada queda en su caja abierta");
  assert.equal((await a.resumen(n, "cA")).ventasCount, 3);
  assert.equal(f.notes.filter(x => x.cajaTarde).length, 0);
});

prueba("si se corta en CUALQUIER envío no falta nada, y al seguir termina bien", async () => {
  let cortes = 0;
  for (let k = 0; ; k++) {
    const { n, a, copia } = await preparar();
    const hoy = await leerTienda(n), plan = planReemplazo(n, hoy, copia);
    const total = copiaEnvios(plan.subir).length + copiaEnvios(plan.borrar).length;
    if (k >= total) break;
    let hechos = 0, etapa = "";
    const enviar = ops => (hechos++ >= k ? Promise.reject(Object.assign(new Error("se cerró la app"), { code: "x" })) : a.lote(ops));
    await falla(ejecutarReemplazo(plan, enviar, (h, t, e) => { etapa = e; }, sinEspera), /se cerró/);
    const medio = await leerTienda(n);
    for (const t of TABLAS) {
      const hay = new Set(ids(medio[t])), enCopia = new Set(ids(copia[t]));
      // lo que está hoy y también en la copia nunca desaparece
      for (const x of hoy[t]) if (enCopia.has(x.id)) assert.ok(hay.has(x.id), `corte ${k}: falta ${t}/${x.id}`);
      if (etapa === "subir") for (const x of hoy[t]) assert.ok(hay.has(x.id) || ["cB", "otra5"].includes(x.id), `corte ${k}: se borró ${t}/${x.id} antes de tiempo`);
      if (etapa === "borrar") for (const x of copia[t]) assert.ok(hay.has(x.id), `corte ${k}: se empezó a borrar sin tener ${t}/${x.id}`);
    }
    await ejecutarReemplazo(planReemplazo(n, medio, copia), a.lote, () => {}, sinEspera);
    await igualQueLaCopia(n, copia);
    cortes++;
  }
  assert.ok(cortes >= 5, "pocos envíos: " + cortes);
  console.log("     (" + cortes + " cortes distintos)");
});

prueba("respuesta perdida: se repite el mismo envío y queda bien", async () => {
  const { n, a, copia } = await preparar();
  let i = 0;
  await ejecutarReemplazo(planReemplazo(n, await leerTienda(n), copia), async ops => { await a.lote(ops); if (i++ % 2 === 0) throw corte(); }, () => {}, sinEspera);
  await igualQueLaCopia(n, copia);
});

prueba("una venta hecha mientras se importa no se borra", async () => {
  const { n, a, v, copia } = await preparar();
  let r = null;
  await ejecutarReemplazo(planReemplazo(n, await leerTienda(n), copia), async ops => { await a.lote(ops); r ||= await v.vender(n, venta(VENDE, 44)); }, () => {}, sinEspera);
  assert.equal((await nota(n, r.id)).total, 44);
});

prueba("restaurar en una tienda vacía", async () => {
  const { copia } = await preparar(), n = await tienda(), a = await equipo(DUENO);
  await ejecutarReemplazo(planReemplazo(n, await leerTienda(n), copia), a.lote, () => {}, sinEspera);
  const f = await igualQueLaCopia(n, copia);
  assert.equal(f.notes.filter(x => x.cajaTarde).length, 0, "no marca ventas como tardías");
  assert.equal((await a.resumen(n, "cA")).ventasCount, 3);
});

prueba("ventas que intercambiaron su número, y copias que no se pueden importar", async () => {
  const n = await tienda(), a = await equipo(DUENO);
  const x = (id, folio) => ({ id, folio, fecha: "2026-12-01T10:00:00.000Z", estado: "emitida", total: 1, vendedorId: DUENO });
  for (const y of [x("a", 1), x("b", 2), x("c", 3)]) { const { id, ...d } = y; await poner(a, n, "notes", id, d); }
  const copia = { products: [], notes: [x("a", 2), x("b", 3), x("c", 1)] };
  await ejecutarReemplazo(planReemplazo(n, await leerTienda(n), copia), a.lote, () => {}, sinEspera);
  assert.deepEqual((await leerTienda(n)).notes.map(y => y.folio), [2, 3, 1]);
  assert.throws(() => planReemplazo(n, {}, { products: [], notes: [x("a", 1), x("b", 1)] }), e => /mismo número/.test(e.aviso));
  assert.throws(() => planReemplazo(n, {}, { products: [], notes: [], cajas: [{ id: "1", estado: "abierta" }, { id: "2", estado: "abierta" }] }), e => /más de una caja/.test(e.aviso));
});

async function cargarEsquema() {
  // Roles y funciones base de Cimiento (los mismos archivos que usa su servidor), luego Mostrador y esta app.
  for (const rol of ["cimiento_api", "cimiento_panel"]) await admin.query(`CREATE ROLE ${rol} LOGIN PASSWORD 'x'`);
  const mig = path.join(SB, "db", "migrations");
  for (const f of fs.readdirSync(mig).filter(x => x.endsWith(".sql")).sort()) await admin.query(fs.readFileSync(path.join(mig, f), "utf8"));
  await admin.query(fs.readFileSync(path.join(SB, "ejemplos", "mostrador", "esquema.sql"), "utf8"));
  const archivos = fs.readdirSync(path.join(APP, "cimiento")).filter(x => x.endsWith(".sql")).sort();
  const leer = f => fs.readFileSync(path.join(APP, "cimiento", f), "utf8");
  for (const f of archivos) await admin.query(leer(f));
}

async function apagar() {
  for (const c of conexiones) await c.end().catch(() => {});
  if (process.platform === "win32") {
    const pgCtl = path.join(SB, "node_modules", "@embedded-postgres", "windows-x64", "native", "bin", "pg_ctl.exe");
    spawnSync(pgCtl, ["stop", "-D", DIR, "-m", "fast", "-w", "-t", "10"], { stdio: "ignore", timeout: 15000, windowsHide: true });
  }
  await Promise.race([servidor.stop().catch(() => {}), esperarUn(15000)]);
  fs.rmSync(DIR, { recursive: true, force: true });
}

let fallos = 0;
try {
  await servidor.initialise();
  await servidor.start();
  await servidor.createDatabase("cimiento");
  admin = await conectar();
  await cargarEsquema();
  for (const p of pruebas) {
    try { await p.fn(); bien++; console.log("ok  ", p.nombre); }
    catch (e) { fallos++; console.log("MAL ", p.nombre, "\n     ", e.stack || e); }
  }
} catch (e) {
  fallos++; console.log("No se pudo preparar la base de prueba:", e.stack || e);
} finally {
  await apagar();
}
console.log(fallos ? `${fallos} prueba(s) fallaron, ${bien} bien` : `${bien} pruebas bien`);
process.exit(fallos ? 1 : 0);
