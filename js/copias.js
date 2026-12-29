// ---------- «Importar copia» → Reemplazar todo ----------
// El servidor acepta como mucho 1 MB por envío, así que una copia no entra en una sola operación. Para que un corte
// (internet, app cerrada, error) nunca deje la tienda incompleta, el orden es: primero se sube TODA la copia y solo al
// final se borra lo que no está en ella. Cada envío es todo o nada y se puede repetir, así que basta volver a empezar.
const COPIA_ENVIO_MAX = 400 * 1024, COPIA_ENVIO_OPS = 100;
const copiaPeso = o => new TextEncoder().encode(JSON.stringify(o)).length;
// Decide qué subir y qué borrar. hoy: lo que hay en el servidor; copia: el archivo. Sin pantalla ni red (dev/probar-copia.mjs).
// Devuelve { subir, borrar }: listas de grupos; cada grupo va entero en un mismo envío.
function planReemplazo(nid, hoy, copia) {
  const lista = x => (Array.isArray(x) ? x : []).filter(y => y && y.id);
  const set = (t, x) => { const { id, ...d } = x; return { o: "set", t, n: nid, k: nid + "/" + id, i: id, d }; };
  const del = (t, id) => ({ o: "delete", t, n: nid, k: nid + "/" + id, i: id });
  const c = { products: lista(copia.products), notes: lista(copia.notes), quotes: lista(copia.quotes), cajas: lista(copia.cajas) };
  const h = { products: lista(hoy.products), notes: lista(hoy.notes), quotes: lista(hoy.quotes), cajas: lista(hoy.cajas) };
  const abiertas = c.cajas.filter(x => x.estado === "abierta");
  if (abiertas.length > 1) throw Object.assign(new Error("copia"), { aviso: "La copia tiene más de una caja abierta y no se puede importar. No se cambió nada." });
  const conFolio = new Map(c.notes.filter(n => n.folio != null).map(n => [n.id, Number(n.folio)]));
  if (new Set(conFolio.values()).size !== conFolio.size) throw Object.assign(new Error("copia"), { aviso: "La copia tiene dos ventas con el mismo número y no se puede importar. No se cambió nada." });
  const abierta = abiertas[0] || null;
  const subir = [], alFinal = [], yaBorradas = new Set();
  c.products.forEach(p => subir.push([set("products", p)]));
  c.quotes.forEach(q => subir.push([set("quotes", q)]));

  // Notas: el número (folio) no se puede repetir. Si hoy lo tiene otra nota, esa sale en el mismo envío en que entra la de la copia.
  const porId = new Map(c.notes.map(n => [n.id, n])), dueno = new Map(h.notes.filter(n => n.folio != null).map(n => [Number(n.folio), n.id]));
  const vistas = new Set(), sueltas = [];
  c.notes.forEach(n => {
    if (vistas.has(n.id)) return;
    const pila = [n.id], fuera = [], dentro = [];
    vistas.add(n.id);
    while (pila.length) {
      const x = porId.get(pila.pop()), ocupa = x.folio != null ? dueno.get(Number(x.folio)) : null;
      dentro.push(set("notes", x));
      if (!ocupa || ocupa === x.id) continue;
      fuera.push(del("notes", ocupa)); yaBorradas.add(ocupa);
      if (porId.has(ocupa) && !vistas.has(ocupa)) { vistas.add(ocupa); pila.push(ocupa); }
    }
    (fuera.length ? alFinal : sueltas).push([...fuera, ...dentro]);
  });
  // Las ventas de cajas ya cerradas entran antes que esas cajas (si no, el servidor las marcaría como «llegó tarde»);
  // las de la caja abierta, después de ella, para que queden unidas.
  const deAbierta = g => !!abierta && g.some(o => o.d && o.d.cajaId === abierta.id);
  subir.push(...sueltas.filter(g => !deAbierta(g)));

  // Cajas: un cierre no se modifica y solo puede haber una abierta en la tienda.
  const cajaHoy = new Map(h.cajas.map(x => [x.id, x])), cajasFuera = new Set();
  c.cajas.filter(x => x !== abierta).forEach(x => {
    const y = cajaHoy.get(x.id);
    if (y && y.estado === "cerrada") return; // ya está, con su cierre
    subir.push(y ? [del("cajas", x.id), set("cajas", x)] : [set("cajas", x)]);
  });
  if (abierta) {
    const y = cajaHoy.get(abierta.id), grupo = [];
    h.cajas.filter(x => x.estado === "abierta" && x.id !== abierta.id && !c.cajas.some(z => z.id === x.id)).forEach(x => { grupo.push(del("cajas", x.id)); cajasFuera.add(x.id); });
    if (y && y.estado !== "abierta") grupo.push(del("cajas", abierta.id));
    subir.push([...grupo, set("cajas", abierta)]);
  }
  subir.push(...sueltas.filter(deAbierta), ...alFinal);
  if (copia.settings) subir.push([set("settings", { ...copia.settings, id: "app" })]);

  const borrar = [];
  for (const t of ["products", "quotes", "notes", "cajas"]) {
    const quedan = new Set(c[t].map(x => x.id));
    h[t].forEach(x => { if (!quedan.has(x.id) && !(t === "notes" && yaBorradas.has(x.id)) && !cajasFuera.has(x.id)) borrar.push([del(t, x.id)]); });
  }
  return { subir, borrar };
}
// junta grupos en envíos que el servidor acepta, sin partir ningún grupo
function copiaEnvios(grupos) {
  const envios = [];
  let ops = [], peso = 0;
  for (const g of grupos) {
    const p = copiaPeso(g);
    if (ops.length && (peso + p > COPIA_ENVIO_MAX || ops.length + g.length > COPIA_ENVIO_OPS)) { envios.push(ops); ops = []; peso = 0; }
    ops.push(...g); peso += p;
  }
  if (ops.length) envios.push(ops);
  return envios;
}
// Sube todo y después borra. enviar(ops) es una operación todo o nada. avance(hechos, total, etapa)
async function ejecutarReemplazo(plan, enviar, avance = () => {}, espera = ms => new Promise(r => setTimeout(r, ms))) {
  const subir = copiaEnvios(plan.subir), borrar = copiaEnvios(plan.borrar), total = subir.length + borrar.length;
  let hechos = 0;
  for (const [etapa, envios] of [["subir", subir], ["borrar", borrar]]) for (const ops of envios) {
    avance(hechos, total, etapa);
    for (let intento = 1; ; intento++) {
      // si se perdió la respuesta, repetir el mismo envío deja lo mismo
      try { await enviar(ops); break; }
      catch (e) { if (!e || e.code !== "unavailable" || intento >= 4) throw e; await espera(intento * 2000); }
    }
    hechos++;
  }
  avance(hechos, total, "fin");
}

// ---------- pantalla ----------
const COPIA_A_MEDIAS = () => tiendaClave("mostrador.importacionAMedias");
const copiaAvisoHtml = () => store.get(COPIA_A_MEDIAS())
  ? `<p class="warnline" id="copiaAMedias">Una importación con «Reemplazar todo» quedó a medias en este equipo. Vuelve a importar la misma copia con «Reemplazar todo» para terminarla.</p>` : "";
function bajarCopia(data, nombre) {
  const texto = JSON.stringify({ version: 1, ...data }, null, 2);
  if (downloads) return saveFile(nombre, texto);
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([texto], { type: "application/json" })); a.download = nombre; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const copiaCuenta = d => `${qty((d.products || []).length)} productos, ${qty((d.notes || []).length)} ventas y ${qty((d.quotes || []).length)} cotizaciones`;
const copiaPregunta = (copia, hoy) => confirm(`La copia tiene ${copiaCuenta(copia)}.\nHoy la tienda tiene ${copiaCuenta(hoy)}.\n\nTodo lo que no esté en la copia se borrará. ${db ? "Antes se descargará una copia de lo que hay hoy. " : ""}¿Reemplazar todo?`);
// lo que hay AHORA en el servidor; si solo se pudo leer la copia de este equipo, no sirve para decidir qué borrar
async function copiaLeerServidor() {
  const { F, fs } = fb, base = "negocios/" + fb.negocioId + "/", r = {};
  for (const t of ["products", "notes", "quotes", "cajas"]) {
    const snap = await F.getDocsFromServer(F.collection(fs, base + t));
    if (snap.metadata && snap.metadata.fromCache) throw Object.assign(new Error("sin red"), { code: "unavailable" });
    r[t] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  }
  return r;
}
let copiaEnCurso = false;
const copiaSalir = e => { e.preventDefault(); e.returnValue = ""; };
function copiaVentana(html) {
  let d = $("#copiaDlg");
  if (!d) {
    d = document.createElement("dialog"); d.id = "copiaDlg";
    d.addEventListener("cancel", e => { if (copiaEnCurso) e.preventDefault(); });
    document.body.append(d);
  }
  d.innerHTML = `<div style="padding:20px">${html}</div>`;
  if (!d.open) d.showModal();
  return d;
}
async function reemplazarTodo(copia, preguntar = true) {
  if (copiaEnCurso) return;
  const nid = fb.negocioId, F = fb.F;
  const mismaTienda = () => { if (!fb || fb.negocioId !== nid) throw Object.assign(new Error("tienda"), { aviso: "Se cambió de tienda durante la importación." }); };
  if (!navigator.onLine) return toast("Para reemplazar todo necesitas internet. No se cambió nada.");
  let tocado = false;
  copiaEnCurso = true;
  addEventListener("beforeunload", copiaSalir);
  try {
    copiaVentana(`<h2>Importar copia</h2><p>Leyendo lo que hay hoy en la tienda…</p>`);
    await flushPendingStock();
    if (F.escriturasPendientes && await F.escriturasPendientes(nid)) {
      F.enviarPendientes && void F.enviarPendientes();
      throw Object.assign(new Error("cola"), { aviso: "Este equipo tiene ventas o cambios sin enviar. Espera un momento y vuelve a intentar." });
    }
    const hoy = await copiaLeerServidor(), plan = planReemplazo(nid, hoy, copia);
    if (preguntar) {
      if (!copiaPregunta(copia, hoy)) { $("#copiaDlg").close(); return; }
      bajarCopia({ ...hoy, settings: S.settings }, "mostrador-antes-de-reemplazar-" + isoDay(new Date()) + ".json");
    }
    mismaTienda();
    store.set(COPIA_A_MEDIAS(), true);
    tocado = true;
    await ejecutarReemplazo(plan, ops => { mismaTienda(); return F.rpc("lote", { ops }); }, (hechos, total, etapa) => {
      copiaVentana(`<h2>Importando la copia</h2><p>${etapa === "subir" ? "Paso 1 de 2: subiendo la copia. Todavía no se borra nada." : "Paso 2 de 2: quitando lo que no está en la copia."}</p><progress max="${total || 1}" value="${hechos}" style="width:100%"></progress><p class="muted">No cierres la app ni vendas hasta que termine.</p>`);
    });
    try { localStorage.removeItem(COPIA_A_MEDIAS()); localStorage.setItem(NOMBRES_REVISAR, nid); } catch {}
    nombresReservarExistentes(); // los productos importados no tienen su nombre reservado
    $("#copiaDlg").close();
    configDraft = null;
    toast("Copia importada");
    if (S.view === "config") renderConfig();
  } catch (e) {
    const d = copiaVentana(`<h2>${tocado ? "La importación quedó a medias" : "No se importó la copia"}</h2><p>${tocado ? "Lo que falta se puede terminar: toca «Seguir importando», o vuelve a importar la misma copia más tarde. " : "No se cambió nada en la tienda. "}${esc(failMsg(e))}</p>
      <div class="actions"><button class="btn" data-copia-cerrar>Cerrar</button>${tocado ? `<button class="btn primary" data-copia-seguir>Seguir importando</button>` : ""}</div>`);
    d.querySelector("[data-copia-cerrar]").onclick = () => { d.close(); if (S.view === "config") renderConfig(); };
    if (tocado) d.querySelector("[data-copia-seguir]").onclick = () => reemplazarTodo(copia, false);
  } finally { copiaEnCurso = false; removeEventListener("beforeunload", copiaSalir); }
}
