-- Caja: una sola abierta por tienda, el cierre lo calcula y guarda el servidor una sola vez,
-- y cada venta queda unida a su caja (cajaId), sellada dentro de la base.
--
-- Por qué: antes dos equipos podían abrir dos cajas a la vez, el cierre se calculaba con las
-- ventas que tenía cargadas ESE equipo, y una venta que llegaba tarde (equipo sin internet)
-- no entraba en ningún cierre sin que nadie se enterara.
--
-- Qué hace:
--   * cajas_una_abierta: índice único; la base no acepta una segunda caja abierta en la tienda,
--     venga de la app nueva, de una versión vieja o de un lote sin conexión.
--   * abrir_caja / cerrar_caja: funciones con candado por tienda. Abrir dos a la vez: una abre,
--     la otra recibe «otra_abierta». Cerrar dos a la vez: una cierra, la otra recibe «ya_cerrada».
--     Los totales del cierre salen de las ventas guardadas en el servidor con ese cajaId.
--   * notas_con_caja (disparador): toda venta nueva recibe el cajaId de su caja. Si su caja ya
--     estaba cerrada (venta hecha sin internet que llegó después), queda marcada cajaTarde=true:
--     no cambia el cierre ya hecho, pero se ve en la app. Anular o cambiar una venta de una caja
--     cerrada la marca cambioTrasCierre=true.
--   * cajas_cierre_unico (disparador): una caja solo pasa a cerrada dentro de cerrar_caja, y una
--     caja cerrada ya no se modifica desde la app.
--
-- ORDEN: publicar primero la app que usa abrir_caja/cerrar_caja y DESPUÉS aplicar esto. La app
-- vieja cierra la caja con un cambio directo, que este archivo ya no permite.
-- Se aplica con: node scripts/aplicar-neon.mjs   (--solo-revisar no cambia nada)

-- Si ya hay dos cajas abiertas en una tienda, el índice único no se puede crear: hay que cerrar una antes.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cajas WHERE data->>'estado' = 'abierta' GROUP BY negocio_id HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Hay tiendas con más de una caja abierta. Cierra las que sobran y vuelve a aplicar esta migración.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS cajas_una_abierta ON cajas (negocio_id) WHERE data->>'estado' = 'abierta';

-- Columna para sumar las ventas de una caja con índice (igual que folio y fecha).
ALTER TABLE notes ADD COLUMN IF NOT EXISTS caja_id text GENERATED ALWAYS AS (data->>'cajaId') STORED;
CREATE INDEX IF NOT EXISTS notes_caja_idx ON notes (negocio_id, caja_id) WHERE caja_id IS NOT NULL;

-- Las ventas de la caja que está abierta ahora quedan unidas a ella (las anteriores a esta migración no tenían cajaId).
UPDATE notes n SET data = n.data || jsonb_build_object('cajaId', c.id)
  FROM cajas c
  WHERE c.negocio_id = n.negocio_id AND c.data->>'estado' = 'abierta'
    AND n.fecha >= c.abierta_en AND NOT (n.data ? 'cajaId');

-- ---------- ayudas ----------
-- Número de un valor JSON; lo que no sea número cuenta 0 (como n2() en la app).
CREATE OR REPLACE FUNCTION caja_num(v jsonb) RETURNS numeric LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN jsonb_typeof(v) = 'number' THEN (v #>> '{}')::numeric
    WHEN jsonb_typeof(v) = 'string' AND btrim(v #>> '{}') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN btrim(v #>> '{}')::numeric
    ELSE 0 END
$$;

CREATE OR REPLACE FUNCTION caja_ahora() RETURNS text LANGUAGE sql VOLATILE SET search_path = public, pg_temp AS $$
  SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;

-- Un candado por tienda: abrir, cerrar y guardar ventas de la misma tienda van en fila.
CREATE OR REPLACE FUNCTION caja_candado(negocio text) RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('caja:' || negocio, 0));
END $$;

-- Totales de una caja con las ventas guardadas en el servidor. Mismas reglas que cajaResumen y
-- pagoResumen de la app: las anuladas no suman; un pago dividido suma cada parte en su medio.
CREATE OR REPLACE FUNCTION caja_calcular(negocio text, caja text, inicial numeric, solo_tardias boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH n AS (
    SELECT data AS d, data->>'estado' = 'anulada' AS anulada, data->>'fecha' AS fecha,
           COALESCE(NULLIF(btrim(data->>'vendedorNombre'), ''), 'Sin nombre') AS vend
    FROM notes
    WHERE negocio_id = negocio AND caja_id = caja
      AND (NOT solo_tardias OR (data->>'cajaTarde')::boolean IS TRUE)
  ), partes AS (
    SELECT n.vend, x.medio, x.monto FROM n
    CROSS JOIN LATERAL (
      SELECT COALESCE(NULLIF(p->>'medio', ''), 'Sin registrar') AS medio, caja_num(p->'monto') AS monto
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(n.d->'pagos') = 'array' THEN n.d->'pagos' ELSE '[]'::jsonb END) p
      UNION ALL
      SELECT COALESCE(NULLIF(n.d->>'pago', ''), 'Sin registrar'), caja_num(n.d->'total')
        WHERE NOT COALESCE(jsonb_typeof(n.d->'pagos') = 'array' AND jsonb_array_length(n.d->'pagos') > 0, false)
    ) x
    WHERE NOT n.anulada
  ), por_medio AS (
    SELECT medio, count(*) AS c, round(sum(monto), 2) AS t FROM partes GROUP BY medio
  ), por_vend_medio AS (
    SELECT vend, medio, count(*) AS c, round(sum(monto), 2) AS t FROM partes GROUP BY vend, medio
  ), vend AS (
    SELECT jsonb_build_object(
      'nombre', g.vend,
      'count', count(*) FILTER (WHERE NOT g.anulada),
      'total', COALESCE(round(sum(caja_num(g.d->'total')) FILTER (WHERE NOT g.anulada), 2), 0),
      'anuladas', count(*) FILTER (WHERE g.anulada),
      'pagos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('label', p.medio, 'count', p.c, 'total', p.t) ORDER BY p.t DESC, p.medio), '[]'::jsonb)
                FROM por_vend_medio p WHERE p.vend = g.vend),
      'ventas', jsonb_agg(jsonb_build_object(
          'folio', g.d->'folio', 'fecha', g.fecha, 'pago', COALESCE(NULLIF(g.d->>'pago', ''), 'Sin registrar'),
          'total', round(caja_num(g.d->'total'), 2), 'anulada', g.anulada) ORDER BY g.fecha)
    ) AS v
    FROM n g GROUP BY g.vend
  ), ef AS (
    SELECT COALESCE(round(sum(monto), 2), 0) AS ef FROM partes WHERE medio = 'Efectivo'
  )
  SELECT jsonb_build_object(
    'pagos', (SELECT COALESCE(jsonb_agg(jsonb_build_object('label', medio, 'count', c, 'total', t) ORDER BY t DESC, medio), '[]'::jsonb) FROM por_medio),
    'efectivo', (SELECT ef FROM ef),
    'esperado', round(COALESCE(inicial, 0) + (SELECT ef FROM ef), 2),
    'ventasCount', (SELECT count(*) FROM n WHERE NOT anulada),
    'ventasTotal', (SELECT COALESCE(round(sum(caja_num(d->'total')), 2), 0) FROM n WHERE NOT anulada),
    'anuladas', (SELECT count(*) FROM n WHERE anulada),
    'vendedores', (SELECT COALESCE(jsonb_agg(v ORDER BY (v->>'total')::numeric DESC, v->>'nombre'), '[]'::jsonb) FROM vend))
$$;

-- ---------- abrir ----------
-- caja: id que inventa el equipo (repetir la llamada con el mismo id no abre otra).
-- Devuelve {resultado: 'abierta' | 'ya_estaba' | 'otra_abierta', caja: {id, ...}}.
CREATE OR REPLACE FUNCTION abrir_caja(negocio text, caja text, monto numeric, obs text DEFAULT '', nombre text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  yo uuid := cimiento.uid();
  previa cajas;
  quien text;
BEGIN
  IF yo IS NULL OR negocio NOT IN (SELECT mis_negocios()) THEN
    RAISE EXCEPTION 'No tienes permiso para abrir la caja de esta tienda.' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(btrim(caja), '') = '' OR caja ~ '/' THEN RAISE EXCEPTION 'Falta el código de la caja.'; END IF;
  IF monto IS NULL OR monto < 0 OR monto > 99999999 THEN RAISE EXCEPTION 'Escribe un monto inicial válido.' USING HINT = 'aviso'; END IF;
  PERFORM caja_candado(negocio);
  SELECT * INTO previa FROM cajas WHERE key = negocio || '/' || caja;
  IF previa.key IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'ya_estaba', 'caja', previa.data || jsonb_build_object('id', previa.id));
  END IF;
  SELECT * INTO previa FROM cajas WHERE negocio_id = negocio AND data->>'estado' = 'abierta' ORDER BY abierta_en DESC LIMIT 1;
  IF previa.key IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'otra_abierta', 'caja', previa.data || jsonb_build_object('id', previa.id));
  END IF;
  SELECT COALESCE(NULLIF(btrim(m.data->>'nombre'), ''), NULLIF(btrim(nombre), ''), '') INTO quien
    FROM miembros m WHERE m.key = negocio || '/' || yo;
  INSERT INTO cajas (key, negocio_id, id, data) VALUES (negocio || '/' || caja, negocio, caja, jsonb_build_object(
    'estado', 'abierta', 'abiertaEn', caja_ahora(), 'abiertaPorId', yo::text, 'abiertaPorNombre', COALESCE(quien, btrim(nombre), ''),
    'montoInicial', round(monto, 2), 'obsApertura', left(btrim(COALESCE(obs, '')), 500)))
    RETURNING * INTO previa;
  RETURN jsonb_build_object('resultado', 'abierta', 'caja', previa.data || jsonb_build_object('id', previa.id));
END $$;

-- ---------- cerrar ----------
-- operacion: la elige el equipo; si la respuesta se perdió y se repite, devuelve el mismo cierre.
-- Devuelve {resultado: 'cerrada' | 'ya_cerrada', caja: {id, ...}}. 'ya_cerrada' = la cerró otro equipo antes.
CREATE OR REPLACE FUNCTION cerrar_caja(negocio text, caja text, contado numeric, operacion uuid, obs text DEFAULT '', nombre text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  yo uuid := cimiento.uid();
  d jsonb;
  res jsonb;
  quien text;
  k text := negocio || '/' || caja;
BEGIN
  IF yo IS NULL OR negocio NOT IN (SELECT mis_negocios()) THEN
    RAISE EXCEPTION 'No tienes permiso para cerrar la caja de esta tienda.' USING ERRCODE = '42501';
  END IF;
  IF contado IS NULL OR contado < 0 OR contado > 99999999 THEN RAISE EXCEPTION 'Escribe el efectivo contado.' USING HINT = 'aviso'; END IF;
  IF operacion IS NULL THEN RAISE EXCEPTION 'Falta el código de la operación.'; END IF;
  -- El mismo candado que toma cada venta: una venta que se está guardando termina antes, o espera al cierre.
  PERFORM caja_candado(negocio);
  SELECT data INTO d FROM cajas WHERE key = k FOR UPDATE;
  IF d IS NULL THEN RAISE EXCEPTION 'Esa caja ya no existe.' USING HINT = 'aviso'; END IF;
  IF d->>'estado' = 'cerrada' THEN
    RETURN jsonb_build_object('resultado', CASE WHEN d->>'cierreOperacion' = operacion::text THEN 'cerrada' ELSE 'ya_cerrada' END,
      'caja', d || jsonb_build_object('id', caja));
  END IF;
  IF d->>'estado' IS DISTINCT FROM 'abierta' THEN RAISE EXCEPTION 'Esa caja no está abierta.' USING HINT = 'aviso'; END IF;
  SELECT COALESCE(NULLIF(btrim(m.data->>'nombre'), ''), NULLIF(btrim(nombre), ''), '') INTO quien
    FROM miembros m WHERE m.key = negocio || '/' || yo;
  res := caja_calcular(negocio, caja, caja_num(d->'montoInicial'));
  res := res || jsonb_build_object(
    'estado', 'cerrada', 'cerradaEn', caja_ahora(), 'cerradaPorId', yo::text, 'cerradaPorNombre', COALESCE(quien, btrim(nombre), ''),
    'contado', round(contado, 2), 'diferencia', round(contado - (res->>'esperado')::numeric, 2),
    'obsCierre', left(btrim(COALESCE(obs, '')), 500), 'cierreServidor', true, 'cierreOperacion', operacion::text);
  -- Solo dentro de esta función una caja puede pasar a cerrada (lo revisa cajas_cierre_unico).
  PERFORM set_config('mostrador.cierre_caja', k, true);
  UPDATE cajas SET data = data || res WHERE key = k RETURNING data INTO d;
  PERFORM set_config('mostrador.cierre_caja', '', true);
  RETURN jsonb_build_object('resultado', 'cerrada', 'caja', d || jsonb_build_object('id', caja));
END $$;

-- ---------- ver los totales del servidor ----------
-- Caja abierta: lo que se espera ahora. Caja cerrada: además, las ventas que llegaron después del cierre.
CREATE OR REPLACE FUNCTION resumen_caja(negocio text, caja text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d jsonb;
  tarde jsonb;
  cambios integer;
BEGIN
  IF cimiento.uid() IS NULL OR negocio NOT IN (SELECT mis_negocios()) THEN
    RAISE EXCEPTION 'No tienes permiso.' USING ERRCODE = '42501';
  END IF;
  SELECT data INTO d FROM cajas WHERE key = negocio || '/' || caja;
  IF d IS NULL THEN RAISE EXCEPTION 'Esa caja ya no existe.' USING HINT = 'aviso'; END IF;
  IF d->>'estado' = 'abierta' THEN
    RETURN jsonb_build_object('estado', 'abierta') || caja_calcular(negocio, caja, caja_num(d->'montoInicial'));
  END IF;
  tarde := caja_calcular(negocio, caja, 0, true);
  SELECT count(*) INTO cambios FROM notes
    WHERE negocio_id = negocio AND caja_id = caja AND (data->>'cambioTrasCierre')::boolean IS TRUE;
  RETURN jsonb_build_object('estado', d->>'estado',
    'tardias', jsonb_build_object('count', (tarde->>'ventasCount')::integer, 'total', tarde->'ventasTotal', 'efectivo', tarde->'efectivo'),
    'cambiosTrasCierre', cambios);
END $$;

-- ---------- cada venta con su caja ----------
CREATE OR REPLACE FUNCTION notas_con_caja() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  pedida text;
  fecha text := NEW.data->>'fecha';
  c_id text; c_estado text; c_cierre text;
  momento text;
  o_id text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- La caja de una venta la pone el servidor: la app no la cambia ni la borra al reescribir la nota.
    IF cimiento.uid() IS NOT NULL THEN
      NEW.data := NEW.data - 'cajaId' - 'cajaTarde' - 'cambioTrasCierre'
        || jsonb_strip_nulls(jsonb_build_object('cajaId', OLD.data->'cajaId', 'cajaTarde', OLD.data->'cajaTarde', 'cambioTrasCierre', OLD.data->'cambioTrasCierre'));
    END IF;
    IF NEW.data->>'cajaId' IS NOT NULL AND (
         NEW.data->'estado' IS DISTINCT FROM OLD.data->'estado' OR NEW.data->'total' IS DISTINCT FROM OLD.data->'total'
      OR NEW.data->'pagos' IS DISTINCT FROM OLD.data->'pagos' OR NEW.data->'pago' IS DISTINCT FROM OLD.data->'pago') THEN
      PERFORM caja_candado(NEW.negocio_id);
      SELECT data->>'estado' INTO c_estado FROM cajas WHERE key = NEW.negocio_id || '/' || (NEW.data->>'cajaId');
      IF c_estado = 'cerrada' THEN NEW.data := NEW.data || jsonb_build_object('cambioTrasCierre', true); END IF;
    END IF;
    RETURN NEW;
  END IF;

  PERFORM caja_candado(NEW.negocio_id);
  -- Cuándo se vendió, para compararlo con la apertura y el cierre (hora del servidor). Una venta que
  -- llega al momento (con internet) usa la hora del servidor: el reloj del celular puede estar
  -- adelantado o atrasado. Una que llega tarde (se hizo sin internet) solo tiene la hora del equipo.
  momento := caja_ahora();
  IF fecha ~ '^\d{4}-\d{2}-\d{2}T' THEN
    BEGIN
      IF abs(extract(epoch FROM (clock_timestamp() - fecha::timestamptz))) > 120 THEN momento := fecha; END IF;
    EXCEPTION WHEN others THEN NULL;
    END;
  END IF;
  pedida := NULLIF(btrim(COALESCE(NEW.data->>'cajaId', '')), '');
  NEW.data := NEW.data - 'cajaId' - 'cajaTarde' - 'cambioTrasCierre';
  IF pedida IS NOT NULL THEN
    SELECT id, data->>'estado', data->>'cerradaEn' INTO c_id, c_estado, c_cierre FROM cajas WHERE key = NEW.negocio_id || '/' || pedida;
  END IF;
  IF c_id IS NOT NULL AND c_estado = 'cerrada' AND momento >= c_cierre THEN
    -- Se vendió después de que esa caja se cerró en otro equipo: va a la caja abierta, si ya había una.
    SELECT id INTO o_id FROM cajas WHERE negocio_id = NEW.negocio_id AND data->>'estado' = 'abierta' AND abierta_en <= momento;
    IF o_id IS NOT NULL THEN c_id := o_id; c_estado := 'abierta'; END IF;
  END IF;
  IF c_id IS NULL THEN
    -- El equipo no dijo su caja (versión vieja): la que estaba abierta cuando se vendió.
    SELECT id, data->>'estado', data->>'cerradaEn' INTO c_id, c_estado, c_cierre FROM cajas
      WHERE negocio_id = NEW.negocio_id AND abierta_en <= momento ORDER BY abierta_en DESC LIMIT 1;
    -- Una caja cerrada solo cuenta si la venta se hizo antes de su cierre.
    IF c_estado = 'cerrada' AND NOT (momento < c_cierre) THEN c_id := NULL; END IF;
    IF c_estado NOT IN ('abierta', 'cerrada') THEN c_id := NULL; END IF;
  END IF;
  IF c_id IS NOT NULL THEN
    NEW.data := NEW.data || jsonb_build_object('cajaId', c_id);
    -- Su caja ya está cerrada: no cambia ese cierre, pero la app la muestra como venta que llegó tarde.
    IF c_estado = 'cerrada' THEN NEW.data := NEW.data || jsonb_build_object('cajaTarde', true); END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS caja ON notes;
CREATE TRIGGER caja BEFORE INSERT OR UPDATE ON notes FOR EACH ROW EXECUTE FUNCTION notas_con_caja();

-- ---------- una caja se cierra una sola vez, y solo con cerrar_caja ----------
CREATE OR REPLACE FUNCTION cajas_cierre_unico() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF cimiento.uid() IS NULL THEN RETURN NEW; END IF; -- llave de servicio o mantenimiento
  IF OLD.data->>'estado' = 'cerrada' THEN
    IF (NEW.data - 'actualizado') IS DISTINCT FROM (OLD.data - 'actualizado') THEN
      RAISE EXCEPTION 'Esta caja ya se cerró; su cierre no se puede cambiar.' USING HINT = 'aviso';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.data->>'estado' IS DISTINCT FROM OLD.data->>'estado'
     AND COALESCE(current_setting('mostrador.cierre_caja', true), '') <> NEW.key THEN
    RAISE EXCEPTION 'Actualiza la app para cerrar la caja (el cierre ahora lo calcula el servidor).' USING HINT = 'aviso';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS reglas3_cierre ON cajas;
CREATE TRIGGER reglas3_cierre BEFORE UPDATE ON cajas FOR EACH ROW EXECUTE FUNCTION cajas_cierre_unico();

-- El vendedor cierra con cerrar_caja: el cierre ahora también guarda el detalle por vendedora y la operación.
DROP TRIGGER IF EXISTS reglas ON cajas;
CREATE TRIGGER reglas BEFORE UPDATE ON cajas FOR EACH ROW EXECUTE FUNCTION reglas_de_cambio('estado', 'cerradaEn', 'cerradaPorId', 'cerradaPorNombre', 'contado', 'diferencia', 'esperado', 'efectivo', 'ventasTotal', 'ventasCount', 'anuladas', 'pagos', 'obsCierre', 'vendedores', 'cierreServidor', 'cierreOperacion');

-- ---------- permisos ----------
REVOKE ALL ON FUNCTION caja_num(jsonb), caja_ahora(), caja_candado(text), caja_calcular(text, text, numeric, boolean),
  notas_con_caja(), cajas_cierre_unico() FROM PUBLIC, api_anon, api_user;
REVOKE ALL ON FUNCTION abrir_caja(text, text, numeric, text, text), cerrar_caja(text, text, numeric, uuid, text, text), resumen_caja(text, text) FROM PUBLIC, api_anon;
GRANT EXECUTE ON FUNCTION abrir_caja(text, text, numeric, text, text), cerrar_caja(text, text, numeric, uuid, text, text), resumen_caja(text, text) TO api_user;
