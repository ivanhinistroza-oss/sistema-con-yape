const VIEWS = ["inicio", "inventario", "ingreso", "venta", "yapes", "pedidos", "notas", "caja", "cotizaciones", "ventas", "reportes", "resumen", "usuarios", "config"];
function go(view) {
  const needed = view === "ventas" ? (puede("estadisticas.ver") ? "estadisticas.ver" : "ventas.hoy") : view === "resumen" || view === "reportes" ? "estadisticas.ver"
    : view === "usuarios" ? "usuarios.gestionar" : view === "config" ? "ajustes.editar" : view === "cotizaciones" ? "cotizacion.ver" : view === "caja" ? "caja.usar" : view === "pedidos" ? "pedido.ver" : view === "ingreso" ? "stock.ajustar" : null;
  if (needed && !exigir(needed, "abrir " + view)) view = "inventario";
  if (!puede("inventario.ver") && view === "inventario") return;
  S.view = view;
  if (view !== "venta") cobroCerrar(); // la ventana «Cobrar» del celular no queda abierta en otra pantalla
  configDraft = null; // lo no guardado en Configuración se descarta al cambiar de vista
  document.querySelectorAll("nav.tabs button").forEach(b => b.setAttribute("aria-selected", b.dataset.view === view));
  $("#mobileTitle").textContent = mobileViewTitles[view] || "Sistema con Yape";
  setMobileMenu(false);
  VIEWS.forEach(v => $("#v-" + v).hidden = v !== view);
  try { history.replaceState(null, "", "#" + view); } catch {}
  renderAll();
  window.scrollTo({ top: 0 });
}
function renderAll() {
  cargarBorradoresCuenta();
  $("#bizName").textContent = S.settings.negocio;
  if (S.view === "inicio") renderInicio();
  else if (S.view === "inventario") renderInventario();
  else if (S.view === "venta") renderVenta();
  else if (S.view === "ingreso") renderIngreso();
  else if (S.view === "yapes") renderYapes();
  else if (S.view === "resumen") renderResumen();
  else if (S.view === "ventas") renderVentas();
  else if (S.view === "pedidos") renderPedidos();
  else if (S.view === "cotizaciones") renderCotizaciones();
  else if (S.view === "caja") renderCaja();
  else if (S.view === "reportes") renderReportes();
  else if (S.view === "usuarios") renderUsuarios();
  else if (S.view === "config") renderConfig();
  else renderNotas();
}


// ---- Menú: «Ingreso de mercadería» plegable (se recuerda en este equipo) ----
let ingresoAbierto = (() => { try { return localStorage.getItem("mostrador.menu.ingreso") === "abierto"; } catch { return false; } })();
function pintarIngresoMenu() {
  const nav = document.querySelector("nav.tabs"), b = $("#ingresoToggle");
  if (!nav || !b) return;
  nav.classList.toggle("sub-cerrado", !ingresoAbierto);
  const txt = (ingresoAbierto ? "Ocultar" : "Mostrar") + " Ingreso de mercadería";
  b.setAttribute("aria-expanded", String(ingresoAbierto));
  b.setAttribute("aria-label", txt);
  b.title = txt;
}
$("#ingresoToggle").addEventListener("click", e => {
  e.stopPropagation();
  ingresoAbierto = !ingresoAbierto;
  try { localStorage.setItem("mostrador.menu.ingreso", ingresoAbierto ? "abierto" : "cerrado"); } catch {}
  pintarIngresoMenu();
});
pintarIngresoMenu();

// Sin zoom dentro de la app: el iPhone ignora user-scalable=no, así que se frenan los gestos de pellizco
["gesturestart", "gesturechange"].forEach(ev => document.addEventListener(ev, e => e.preventDefault(), { passive: false }));
document.addEventListener("touchmove", e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
