// Aplica en la base de Cimiento (Neon) los cambios propios de Sistema con Yape (carpeta cimiento/).
//   node scripts/aplicar-neon.mjs                 aplica cimiento/*.sql, en orden
//   node scripts/aplicar-neon.mjs --solo-revisar  solo mira, no cambia nada
// Lee DATABASE_URL_UNPOOLED de superbase/.env.local sin mostrarla nunca.
// 001 solo agrega una función. 003 (traslados) agrega la tabla traslados y las funciones mis_tiendas, trasladar_stock y traslados_recientes. 002 (caja) agrega un índice único y una columna a las tablas, dos
// disparadores y rehace el disparador «reglas» de cajas: aplicarlo DESPUÉS de publicar la app que lo usa.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SUPERBASE = 'C:/Users/IVAN/Desktop/superbase';
const require = createRequire(path.join(SUPERBASE, 'package.json'));
const pg = require('pg');
const SOLO_REVISAR = process.argv.includes('--solo-revisar');

const archivo = path.join(SUPERBASE, '.env.local');
const url = require('dotenv').parse(fs.readFileSync(archivo)).DATABASE_URL_UNPOOLED;
if (!url) throw new Error('superbase/.env.local no tiene DATABASE_URL_UNPOOLED.');
let secretos = [url];
try { const u = new URL(url); secretos.push(decodeURIComponent(u.password), u.password); } catch {}
secretos = secretos.filter((s) => s && s.length > 2);
const limpiar = (t) => secretos.reduce((x, s) => x.split(s).join('***'), String(t));

const c = new pg.Client({ connectionString: url });
c.on('error', () => {});
try {
  await c.connect();
  const q = async (sql, a) => (await c.query(sql, a)).rows;
  const info = await q(`SELECT current_user AS yo,
      (SELECT tableowner FROM pg_tables WHERE schemaname='public' AND tablename='notes') AS dueno_notes,
      (SELECT relforcerowsecurity FROM pg_class WHERE oid='public.notes'::regclass) AS rls_forzada,
      (SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure('public.ajustar_stock(text,jsonb,uuid,boolean,boolean)')) AS ajustar_definer,
      (SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure('public.movimiento(text,uuid,jsonb,jsonb,text,boolean,boolean,integer)')) AS movimiento_definer,
      to_regprocedure('public.anular_venta_propia(text,uuid,text)') IS NOT NULL AS ya_instalada,
      to_regprocedure('public.cerrar_caja(text,text,numeric,uuid,text,text)') IS NOT NULL AS caja_instalada,
      (SELECT count(*) FROM (SELECT 1 FROM cajas WHERE data->>'estado' = 'abierta' GROUP BY negocio_id HAVING count(*) > 1) x)::int AS tiendas_con_dos_cajas_abiertas`);
  console.log(info[0]);
  if (!SOLO_REVISAR) {
    for (const f of fs.readdirSync(path.join(AQUI, '..', 'cimiento')).filter((x) => x.endsWith('.sql')).sort()) {
      await c.query('BEGIN');
      await c.query(fs.readFileSync(path.join(AQUI, '..', 'cimiento', f), 'utf8'));
      await c.query('COMMIT');
      console.log('Aplicado:', f);
    }
    const p = await q(`SELECT has_function_privilege('api_user', 'public.anular_venta_propia(text,uuid,text)', 'EXECUTE') AS usuario,
      has_function_privilege('api_anon', 'public.anular_venta_propia(text,uuid,text)', 'EXECUTE') AS anonimo`);
    console.log('Permisos:', p[0]);
    const fns = ['abrir_caja(text,text,numeric,text,text)', 'cerrar_caja(text,text,numeric,uuid,text,text)', 'resumen_caja(text,text)', 'caja_calcular(text,text,numeric,boolean)'];
    for (const fn of fns) {
      const r = await q(`SELECT has_function_privilege('api_user', $1, 'EXECUTE') AS usuario, has_function_privilege('api_anon', $1, 'EXECUTE') AS anonimo`, ['public.' + fn]);
      console.log('Permisos ' + fn.split('(')[0] + ':', r[0]); // caja_calcular debe quedar sin permiso para la app
    }
  }
} catch (e) {
  try { await c.query('ROLLBACK'); } catch {}
  console.error('Error:', limpiar(e.message));
  process.exitCode = 1;
} finally { await c.end().catch(() => {}); }
