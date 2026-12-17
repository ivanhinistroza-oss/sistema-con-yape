// ---------- caja: reglas sin pantalla ----------
// Las usa js/caja.js y también las pruebas (dev/probar-caja.mjs), por eso no tocan la página.
// La protección de verdad está en el servidor (cimiento/002_caja_unica.sql): aquí solo se decide
// qué pedirle, cuándo no intentarlo y cómo explicar la respuesta.
const CajaReglas = (() => {
  const num = x => { const v = Number(x); return Number.isFinite(v) ? v : 0; };
  const r2 = x => Math.round(num(x) * 100) / 100;

  // Ventas que cuentan para una caja: las que el servidor selló con su cajaId (menos las que llegaron
  // después del cierre). Las ventas viejas, sin cajaId, cuentan por fecha, como antes.
  function notasDeCaja(caja, notes) {
    if (!caja) return [];
    return (notes || []).filter(n => n.cajaId
      ? n.cajaId === caja.id && !n.cajaTarde
      : String(n.fecha) >= String(caja.abiertaEn) && (!caja.cerradaEn || String(n.fecha) < String(caja.cerradaEn)));
  }

  // Lo que pasó con una caja ya cerrada: ventas hechas mientras estaba abierta que llegaron después
  // (un equipo sin internet) y ventas que se anularon o cambiaron después del cierre.
  function avisosTrasCierre(caja, notes) {
    if (!caja || caja.estado !== "cerrada") return null;
    const deCaja = (notes || []).filter(n => n.cajaId === caja.id);
    const tarde = deCaja.filter(n => n.cajaTarde && n.estado !== "anulada");
    const cambios = deCaja.filter(n => n.cambioTrasCierre).length;
    if (!tarde.length && !cambios) return null;
    return { tardias: tarde.length, total: r2(tarde.reduce((a, n) => a + num(n.total), 0)), cambios };
  }

  // servidor: la tienda usa Cimiento (varias cajas pueden escribir a la vez).
  function puedeAbrir({ servidor, enLinea, abierta }) {
    if (abierta) return "Ya hay una caja abierta";
    if (servidor && !enLinea) return "Para abrir la caja hace falta internet: así dos equipos no abren dos cajas a la vez.";
    return null;
  }

  // pendientes: ventas de este equipo que aún no llegan al servidor.
  // faltanVentas: (sin protección del servidor) este equipo aún no cargó todas las ventas.
  function puedeCerrar({ servidor, enLinea, pendientes = 0, faltanVentas = false }) {
    if (servidor) {
      if (!enLinea) return "Sin internet no se puede cerrar la caja: el cierre tiene que incluir las ventas de todos los equipos. La caja sigue abierta; ciérrala cuando vuelva la conexión.";
      if (pendientes > 0) return "Este equipo tiene " + pendientes + (pendientes === 1 ? " venta que aún no llega" : " ventas que aún no llegan") + " al servidor. Espera a que se envíen y vuelve a tocar «Cerrar caja».";
      return null;
    }
    if (faltanVentas) return "Faltan ventas por cargar. Inténtalo cuando haya internet.";
    return null;
  }

  const horaDe = iso => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" }); };

  // Respuesta de abrir_caja → { ok, aviso }
  function leerApertura(r) {
    if (!r || !r.caja) return { ok: false, aviso: "El servidor no confirmó la apertura. Vuelve a intentarlo." };
    if (r.resultado === "abierta" || r.resultado === "ya_estaba") return { ok: true };
    const c = r.caja;
    return { ok: false, aviso: "Ya hay una caja abierta" + (c.abiertaPorNombre ? " por " + c.abiertaPorNombre : "") + (c.abiertaEn ? " desde las " + horaDe(c.abiertaEn) : "") + " (en otro equipo). Usa esa caja o ciérrala antes de abrir otra." };
  }

  // Respuesta de cerrar_caja → { ok, aviso }. 'ya_cerrada' = otro equipo la cerró antes: ese cierre vale.
  function leerCierre(r) {
    if (!r || !r.caja) return { ok: false, aviso: "El servidor no confirmó el cierre. La caja sigue abierta: vuelve a intentarlo." };
    if (r.resultado === "cerrada") return { ok: true };
    const c = r.caja;
    return { ok: false, aviso: "Esta caja ya la cerró " + (c.cerradaPorNombre || "otra persona") + (c.cerradaEn ? " a las " + horaDe(c.cerradaEn) : "") + " en otro equipo. Su cierre es el que vale; tu conteo no se guardó." };
  }

  // El servidor aún no tiene abrir_caja/cerrar_caja (migración sin aplicar): Cimiento responde así.
  const faltaFuncion = e => !!e && e.code === "permission-denied" && /esta funci[oó]n/i.test(String(e.message || ""));
  // No se sabe si llegó: sin internet o el servidor no respondió.
  const esDeRed = e => !!e && (e.code === "unavailable" || (typeof navigator !== "undefined" && navigator.onLine === false));

  return { notasDeCaja, avisosTrasCierre, puedeAbrir, puedeCerrar, leerApertura, leerCierre, faltaFuncion, esDeRed };
})();
