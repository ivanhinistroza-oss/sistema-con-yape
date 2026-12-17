// Pruebas de la caja con dos equipos y sin conexión, contra un PostgreSQL REAL en este equipo
// (no toca Neon). Usa el PostgreSQL de prueba que ya trae la carpeta superbase (solo lo lee).
//   node dev/probar-caja.mjs
// Carga el esquema de Mostrador, cimiento/001 y cimiento/002, y simula equipos: cada uno es una
// conexión propia con el rol api_user y su usuario (igual que hace la API de Cimiento en cada petición).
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
const ctx = { navigator: { onLine: true } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(APP, "js", "caja-reglas.js"), "utf8") + "\nthis.CajaReglas = CajaReglas;", ctx);
const R = ctx.CajaReglas;

// ---------- PostgreSQL de prueba ----------
const PUERTO = Number(process.env.PG_CAJA_PUERTO || 54361);
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "pg-caja-"));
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
prueba("aperturas simultáneas: dos equipos abren a la vez y solo queda una caja", async () => {
  const n = await tienda();
  const a = await equipo(DUENO), b = await equipo(VENDE);
  const [ra, rb] = await Promise.all([a.abrir(n, "caja-a", 100), b.abrir(n, "caja-b", 50)]);
  const resultados = [ra.resultado, rb.resultado].sort();
  assert.deepEqual(resultados, ["abierta", "otra_abierta"]);
  assert.equal(await abiertas(n), 1);
  const perdio = ra.resultado === "otra_abierta" ? ra : rb;
  const gano = ra.resultado === "abierta" ? ra : rb;
  assert.equal(perdio.caja.id, gano.caja.id, "al que perdió se le dice cuál caja está abierta");
  assert.equal(R.leerApertura(gano).ok, true);
  assert.match(R.leerApertura(perdio).aviso, /Ya hay una caja abierta/);
  // repetir la misma apertura (respuesta perdida) no abre otra
  assert.equal((await (gano === ra ? a : b).abrir(n, gano.caja.id, 100)).resultado, "ya_estaba");
  // una versión vieja de la app, o un lote hecho sin internet, que inserta la caja directo: la base no la acepta
  await falla(a.lote([{ o: "set", t: "cajas", n, k: n + "/vieja", i: "vieja", d: { estado: "abierta", abiertaEn: new Date().toISOString(), abiertaPorId: DUENO, montoInicial: 0 } }]), /duplicate|único|unique/i);
  assert.equal(await abiertas(n), 1);
  // diez equipos a la vez
  const n2 = await tienda();
  const equipos = await Promise.all(Array.from({ length: 10 }, (_, i) => equipo(i % 2 ? VENDE : DUENO)));
  const rs = await Promise.all(equipos.map((e, i) => e.abrir(n2, "c" + i, i)));
  assert.equal(rs.filter(r => r.resultado === "abierta").length, 1);
  assert.equal(await abiertas(n2), 1);
});

prueba("cada venta queda unida a su caja, la diga o no el equipo", async () => {
  const n = await tienda();
  const a = await equipo(DUENO), v = await equipo(VENDE);
  const { caja: c } = await a.abrir(n, "c1", 100);
  const r1 = await v.vender(n, venta(VENDE, 10, { cajaId: "c1" }));
  const r2 = await v.vender(n, venta(VENDE, 20)); // app vieja: sin cajaId
  const r3 = await v.vender(n, venta(VENDE, 30, { cajaId: "no-existe" }));
  for (const r of [r1, r2, r3]) assert.equal((await nota(n, r.id)).cajaId, c.id);
  // la app no puede sacar una venta de su caja al reescribir la nota
  const d = await nota(n, r1.id); delete d.cajaId;
  await a.lote([{ o: "set", t: "notes", n, k: n + "/" + r1.id, i: r1.id, d }]);
  assert.equal((await nota(n, r1.id)).cajaId, c.id);
  // sin caja abierta la venta no tiene caja (como antes: «esta venta no entrará en ningún cierre»)
  const n2 = await tienda();
  const r4 = await v.vender(n2, venta(VENDE, 5));
  assert.equal((await nota(n2, r4.id)).cajaId, undefined);
});

prueba("cierre simultáneo: dos equipos cierran a la vez y vale uno solo", async () => {
  const n = await tienda();
  const a = await equipo(DUENO), v = await equipo(VENDE);
  await a.abrir(n, "c1", 100);
  await v.vender(n, venta(VENDE, 25, { cajaId: "c1" }));
  await v.vender(n, venta(VENDE, 40, { cajaId: "c1", pago: "Efectivo + Yape", pagos: [{ medio: "Efectivo", monto: 15 }, { medio: "Yape", monto: 25 }] }));
  await v.vender(n, venta(VENDE, 12, { cajaId: "c1", pago: "Yape" }));
  const anulada = await v.vender(n, venta(VENDE, 99, { cajaId: "c1" }));
  await a.como("SELECT movimiento($1, $2, '[]'::jsonb, NULL, $3)", [n, randomUUID(), anulada.id]);
  const opA = randomUUID();
  const [ra, rv] = await Promise.all([a.cerrar(n, "c1", 140, opA), v.cerrar(n, "c1", 999)]);
  assert.deepEqual([ra.resultado, rv.resultado].sort(), ["cerrada", "ya_cerrada"]);
  const guardada = await caja(n, "c1");
  const gano = ra.resultado === "cerrada" ? ra : rv;
  assert.equal(guardada.contado, gano.caja.contado, "el cierre que vale es el primero; el otro no lo pisa");
  assert.equal(guardada.estado, "cerrada");
  // los totales los calculó el servidor con TODAS las ventas de la caja
  assert.equal(guardada.efectivo, 40);          // 25 + 15 (parte en efectivo del dividido)
  assert.equal(guardada.esperado, 140);         // 100 inicial + 40
  assert.equal(guardada.ventasCount, 3);
  assert.equal(guardada.ventasTotal, 77);
  assert.equal(guardada.anuladas, 1);
  assert.deepEqual(guardada.pagos.map(p => [p.label, p.count, p.total]), [["Efectivo", 2, 40], ["Yape", 2, 37]]);
  assert.equal(guardada.vendedores[0].count, 3);
  assert.equal(guardada.cierreServidor, true);
  const perdio = ra.resultado === "ya_cerrada" ? ra : rv;
  assert.match(R.leerCierre(perdio).aviso, /ya la cerró/);
  // repetir el MISMO cierre (se perdió la respuesta) devuelve ese cierre, sin cambiar nada
  if (gano === ra) {
    const otra = await a.cerrar(n, "c1", 1, opA);
    assert.equal(otra.resultado, "cerrada");
    assert.equal((await caja(n, "c1")).contado, 140);
  }
  // la app vieja ya no puede cerrar ni cambiar un cierre por su cuenta
  await falla(a.lote([{ o: "update", t: "cajas", n, k: n + "/c1", i: "c1", d: { contado: 1 } }]), /ya se cerró/);
  await a.abrir(n, "c2", 0);
  await falla(a.lote([{ o: "update", t: "cajas", n, k: n + "/c2", i: "c2", d: { estado: "cerrada", contado: 0 } }]), /Actualiza la app/);
  assert.equal((await caja(n, "c2")).estado, "abierta");
  // la vendedora también cierra (antes el campo «vendedores» se lo impedía)
  const rc = await v.cerrar(n, "c2", 0);
  assert.equal(rc.resultado, "cerrada");
});

prueba("venta durante el cierre: o entra completa en el cierre, o queda marcada como tardía", async () => {
  const n = await tienda();
  const a = await equipo(DUENO), v = await equipo(VENDE), cierra = await equipo(DUENO);
  await a.abrir(n, "c1", 0);
  // 1) La venta se está guardando cuando otro equipo toca «Cerrar caja»: el cierre la espera y la cuenta.
  await v.empezar();
  const r = (await v.c.query("SELECT movimiento($1, $2, $3::jsonb, $4::jsonb, NULL, false, true, 1) AS r",
    [n, randomUUID(), JSON.stringify([{ id: "p1", variantId: null, delta: -1 }]), JSON.stringify(venta(VENDE, 50, { cajaId: "c1" }))])).rows[0].r;
  const cierre = cierra.cerrar(n, "c1", 50);
  assert.equal(await sigueEsperando(cierre), true, "el cierre espera a la venta que se está guardando");
  await v.terminar();
  const rc = await cierre;
  assert.equal(rc.resultado, "cerrada");
  assert.equal(rc.caja.ventasCount, 1);
  assert.equal(rc.caja.efectivo, 50);
  assert.equal((await nota(n, r.id)).cajaTarde, undefined);

  // 2) El cierre se está guardando cuando llega una venta: la venta espera y queda marcada como tardía.
  await a.abrir(n, "c2", 0);
  await cierra.empezar();
  await cierra.c.query("SELECT cerrar_caja($1, 'c2', 0, $2, '', '')", [n, randomUUID()]);
  const vendiendo = v.vender(n, venta(VENDE, 30, { cajaId: "c2" }));
  assert.equal(await sigueEsperando(vendiendo), true, "la venta espera a que termine el cierre");
  await cierra.terminar();
  const rv = await vendiendo;
  const nv = await nota(n, rv.id);
  assert.equal(nv.cajaId, "c2");
  assert.equal(nv.cajaTarde, true);
  const c2 = await caja(n, "c2");
  assert.equal(c2.ventasCount, 0, "el cierre ya hecho no cambia");
  const res = await a.resumen(n, "c2");
  assert.equal(res.tardias.count, 1);
  assert.equal(Number(res.tardias.total), 30);
  // la app lo muestra en ese cierre
  const av = R.avisosTrasCierre({ id: "c2", ...c2 }, [nv]);
  assert.deepEqual({ ...av }, { tardias: 1, total: 30, cambios: 0 });

  // 3) Anular una venta de una caja ya cerrada: queda marcada (el cierre no cambia)
  await a.como("SELECT movimiento($1, $2, '[]'::jsonb, NULL, $3)", [n, randomUUID(), r.id]);
  assert.equal((await nota(n, r.id)).cambioTrasCierre, true);
  assert.equal((await caja(n, "c1")).ventasCount, 1);
});

prueba("cierre sin conexión: no se cierra sin internet ni con ventas sin enviar; lo que llega tarde se ve", async () => {
  // La app no intenta cerrar sin internet, ni si este equipo tiene ventas en cola.
  assert.match(R.puedeCerrar({ servidor: true, enLinea: false }), /Sin internet no se puede cerrar/);
  assert.match(R.puedeCerrar({ servidor: true, enLinea: true, pendientes: 2 }), /2 ventas que aún no llegan/);
  assert.equal(R.puedeCerrar({ servidor: true, enLinea: true, pendientes: 0 }), null);
  assert.match(R.puedeAbrir({ servidor: true, enLinea: false, abierta: false }), /hace falta internet/);
  // Si la respuesta del cierre no llega, se trata como «no confirmado» (la caja sigue abierta en pantalla).
  assert.equal(R.esDeRed({ code: "unavailable" }), true);
  assert.equal(R.esDeRed({ code: "invalid-argument" }), false);
  // Servidor sin la migración: la app lo reconoce y usa el camino anterior (avisando).
  assert.equal(R.faltaFuncion({ code: "permission-denied", message: "No tienes permiso sobre esta función." }), true);

  // Equipo A vende SIN internet (la venta queda en su cola) mientras el equipo B cierra la caja.
  const n = await tienda();
  const a = await equipo(VENDE), b = await equipo(DUENO);
  await b.abrir(n, "c1", 10);
  // La caja se abrió hace 10 minutos; A vendió hace 5 (sin internet, su venta quedó en cola).
  const hace = min => new Date(Date.now() - min * 60000).toISOString();
  await admin.query("UPDATE cajas SET data = data || jsonb_build_object('abiertaEn', $2::text) WHERE key = $1", [n + "/c1", hace(10)]);
  const enCola = venta(VENDE, 15, { cajaId: "c1", fecha: hace(5) });
  const rc = await b.cerrar(n, "c1", 10);
  assert.equal(rc.caja.ventasCount, 0);
  // Mientras tanto otro equipo ya abrió la caja siguiente.
  await b.abrir(n, "c2", 0);
  // Vuelve internet en A y su cola se envía (movimiento con en_linea=false, igual que la cola del SDK).
  const r = await a.vender(n, { ...enCola, folio: 7 }, true);
  const nv = await nota(n, r.id);
  assert.equal(nv.cajaId, "c1", "se hizo con la caja anterior abierta: no se mete en la caja nueva");
  assert.equal(nv.cajaTarde, true, "no se pierde en silencio: queda marcada en su caja");
  assert.equal((await caja(n, "c1")).ventasCount, 0, "el cierre que ya se hizo no cambia");
  assert.equal((await b.resumen(n, "c1")).tardias.count, 1);
  // Un equipo con internet que aún no se enteró del cierre vende «en c1»: la venta es de ahora y entra en c2.
  const r2 = await a.vender(n, venta(VENDE, 8, { cajaId: "c1" }));
  const n2 = await nota(n, r2.id);
  assert.equal(n2.cajaId, "c2");
  assert.equal(n2.cajaTarde, undefined);
  // Lo mismo aunque el reloj de ese celular esté 1 minuto atrasado.
  const r2b = await a.vender(n, venta(VENDE, 8, { cajaId: "c1", fecha: hace(1) }));
  assert.equal((await nota(n, r2b.id)).cajaId, "c2");
  // Una venta vieja (antes de abrir c1) que llega sin cajaId no se mete en ninguna caja.
  const r3 = await a.vender(n, venta(VENDE, 3, { fecha: "2020-01-01T00:00:00.000Z" }), true);
  assert.equal((await nota(n, r3.id)).cajaId, undefined);
});

prueba("permisos: solo miembros activos de la tienda abren, cierran o ven el resumen", async () => {
  const n = await tienda();
  const ajeno = await equipo(OTRO);
  await falla(ajeno.abrir(n, "x", 0), /permiso/);
  const a = await equipo(DUENO);
  await a.abrir(n, "c1", 0);
  await falla(ajeno.cerrar(n, "c1", 0), /permiso/);
  await falla(ajeno.resumen(n, "c1"), /permiso/);
  // las funciones internas no se pueden llamar desde la app
  await falla(a.como("SELECT caja_calcular($1, 'c1', 0)", [n]), /permission|permiso/i);
  await falla(a.abrir(n, "c9", -5), /monto inicial/);
});

// ---------- correr ----------
async function cargarEsquema() {
  // Roles y funciones base de Cimiento (los mismos archivos que usa su servidor), luego Mostrador y esta app.
  for (const rol of ["cimiento_api", "cimiento_panel"]) await admin.query(`CREATE ROLE ${rol} LOGIN PASSWORD 'x'`);
  const mig = path.join(SB, "db", "migrations");
  for (const f of fs.readdirSync(mig).filter(x => x.endsWith(".sql")).sort()) await admin.query(fs.readFileSync(path.join(mig, f), "utf8"));
  await admin.query(fs.readFileSync(path.join(SB, "ejemplos", "mostrador", "esquema.sql"), "utf8"));
  const archivos = fs.readdirSync(path.join(APP, "cimiento")).filter(x => x.endsWith(".sql")).sort();
  const leer = f => fs.readFileSync(path.join(APP, "cimiento", f), "utf8");
  for (const f of archivos.filter(x => x < "002")) await admin.query(leer(f));
  // Datos como los que ya hay en Neon antes de la migración: una caja abierta con ventas sin cajaId.
  const vieja = "tienda-vieja", hace = min => new Date(Date.now() - min * 60000).toISOString();
  await admin.query("INSERT INTO negocios (key, id, data) VALUES ($1, $1, $2)", [vieja, JSON.stringify({ nombre: vieja, dueno: DUENO })]);
  await admin.query("INSERT INTO cajas (key, negocio_id, id, data) VALUES ($1, $2, 'ab', $3)", [vieja + "/ab", vieja, JSON.stringify({ estado: "abierta", abiertaEn: hace(60), montoInicial: 0 })]);
  for (const [id, min] of [["antes", 120], ["dentro", 30]]) {
    await admin.query("INSERT INTO notes (key, negocio_id, id, data) VALUES ($1, $2, $3, $4)", [vieja + "/" + id, vieja, id, JSON.stringify({ folio: min, fecha: hace(min), estado: "emitida", total: 5 })]);
  }
  // Una tienda con DOS cajas abiertas: la migración se detiene con un mensaje claro y no cambia nada.
  await admin.query("INSERT INTO cajas (key, negocio_id, id, data) VALUES ('dos/x', 'dos', 'x', '{\"estado\":\"abierta\",\"abiertaEn\":\"2026-01-01T00:00:00.000Z\"}'), ('dos/y', 'dos', 'y', '{\"estado\":\"abierta\",\"abiertaEn\":\"2026-01-02T00:00:00.000Z\"}')");
  await admin.query("BEGIN");
  await assert.rejects(admin.query(leer("002_caja_unica.sql")), /más de una caja abierta/);
  await admin.query("ROLLBACK");
  await admin.query("DELETE FROM cajas WHERE negocio_id = 'dos'");
  for (const f of archivos.filter(x => x >= "002")) await admin.query(leer(f));
  // Aplicarla dos veces no debe fallar (scripts/aplicar-neon.mjs vuelve a correr todos los archivos).
  await admin.query(leer("002_caja_unica.sql"));
  assert.equal((await nota(vieja, "dentro")).cajaId, "ab", "las ventas de la caja abierta quedan unidas a ella");
  assert.equal((await nota(vieja, "antes")).cajaId, undefined);
  console.log("ok   la migración se aplica sobre datos existentes (y dos veces)");
  bien++;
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
