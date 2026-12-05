# Sistema con Yape — contexto para Claude

- Copia de `superbase/publicar/mostrador` (commit b5ab89b + `cimiento-sdk/nucleo.js` sin commit) hecha el 2026-12-04, con Yapes de `yape-captador`. Iván no programa: explicar en español simple. Iván pidió no usar subagentes.
- No tocar `superbase/publicar/mostrador` ni `yape-captador`. No cambiar Neon sin permiso. No publicar sin que Iván lo pida.
- Nombre visible: "Sistema con Yape" (título, menú, manifest, textos de login). Archivos siguen llamándose `mostrador.html`, claves `mostrador.*` en localStorage.
- `js/yapes.js` (carga después de `ingreso.js`): llama directo a Cimiento `/rest/v1/rpc/yape_*` (CORS de Cimiento solo acepta `ivanhinistroza-oss.github.io`; en localhost usa el mismo origen). Sesión de Yapes aparte (PIN del panel) en `localStorage["mostrador.yape.sesion"]`. Consulta cada 4 s si se mira Yapes o se cobra con Yape, 15 s si no, 60 s oculto.
- `venta.js`: `yapeSelectorHtml()` en el bloque Cobro; `draft.yapeId`. En `emitNote`, `yapeApartarParaVenta` llama `yape_usar` ANTES de vender (evita doble uso); si la venta falla, `yapeDevolver` libera (solo si la sesión de Yapes es admin). La nota guarda `yapeId`, `yapeNombre`, `yapeMonto`.
- Vista "yapes" en `navegacion.js` (VIEWS, renderAll), `ventas.js` (mobileViewTitles), `mostrador.html` (pestaña y `#v-yapes`), `sw.js` (caché `mostrador-yapes-20261204a`). Estilos: bloque final "Yapes" de `css/estilos.css`.
- Pruebas: `dev/servir-prueba.mjs` (puerto 8769, modo local con `window.claude = {}`) + servidor falso de Yapes `yape-captador/panel/dev/servidor-prueba.mjs --puerto=8788` (PIN 1234). Probado 2026-12-04: entrar, lista, aviso de Yape nuevo, venta con Yape (queda usado con la nota), doble uso bloqueado, vista celular.
- Publicado 2026-12-04: https://ivanhinistroza-oss.github.io/sistema-con-yape/ (repo ivanhinistroza-oss/sistema-con-yape, GitHub Pages desde main /). Para publicar cambios: subir CACHE_NAME en sw.js, commit y git push (no hay gh; el repo se creó desde el navegador). Verificado en vivo: carga sin errores, llega a yape_trabajadores de Cimiento real.
- Comparte origen con Mostrador (github.io): comparte localStorage (borrador de venta, sesión de Cimiento, sesión de Yapes).
- Pendiente: el ticket impreso aún no muestra el nombre del Yape.
