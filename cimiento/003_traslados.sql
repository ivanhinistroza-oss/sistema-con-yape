-- Traslado de mercadería entre tiendas (sucursales) y lista de tiendas de cada cuenta.
--
-- Qué hace:
--   * mis_tiendas(): las tiendas donde la cuenta está activa, con su nombre y rol (para «Cambiar de tienda»).
--   * trasladar_stock(origen, destino, operacion, items, simular): mueve unidades de una tienda a otra
--     en UNA sola transacción: baja en el origen (sin dejarlo bajo cero) y sube en el destino.
--     Solo puede hacerlo quien es ADMINISTRADOR activo de las dos tiendas.
--     El producto se busca en el destino por: mismo id (traslado anterior) -> mismo código -> mismo nombre.
--     Si no existe, se crea igual al del origen (precio, costo, fotos, tallas y colores) con stock 0.
--     Una talla/color que falta en el destino se agrega a ese producto.
--     Con simular = true no cambia nada: solo dice qué pasaría (para que la app lo muestre antes).
--     Repetir la misma operación (respuesta perdida) no traslada dos veces.
--   * traslados: registro de cada traslado, una fila en cada tienda (salida y entrada).
--   * traslados_recientes(negocio): los últimos traslados de una tienda.
-- Se aplica con: node scripts/aplicar-neon.mjs   (--solo-revisar no cambia nada). Se puede aplicar dos veces.

CREATE TABLE IF NOT EXISTS traslados (key text PRIMARY KEY, negocio_id text NOT NULL, id text NOT NULL, data jsonb NOT NULL,
  actualizado timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS traslados_negocio_idx ON traslados (negocio_id, actualizado DESC);
ALTER TABLE traslados ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON traslados FROM PUBLIC, api_anon, api_user;
GRANT SELECT ON traslados TO api_user;
DROP POLICY IF EXISTS lee ON traslados;
CREATE POLICY lee ON traslados FOR SELECT TO api_user USING (negocio_id IN (SELECT mis_negocios()));

CREATE OR REPLACE FUNCTION mis_tiendas() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', m.negocio_id, 'nombre', COALESCE(NULLIF(btrim(s.data->>'negocio'), ''), n.data->>'nombre', m.negocio_id),
      'rol', m.rol) ORDER BY lower(COALESCE(NULLIF(btrim(s.data->>'negocio'), ''), n.data->>'nombre', m.negocio_id))), '[]'::jsonb)
  FROM miembros m
  JOIN negocios n ON n.key = m.negocio_id
  LEFT JOIN settings s ON s.key = m.negocio_id || '/app'
  WHERE m.user_id = cimiento.uid() AND m.activo
$$;

CREATE OR REPLACE FUNCTION traslado_nombre_tienda(nid text) RETURNS text LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT COALESCE(NULLIF(btrim((SELECT data->>'negocio' FROM settings WHERE key = nid || '/app')), ''),
                  (SELECT data->>'nombre' FROM negocios WHERE key = nid), nid)
$$;

-- items: [{id, variantId, cant, clave}]   clave = nombre normalizado del producto (el mismo de la reserva de nombres)
CREATE OR REPLACE FUNCTION trasladar_stock(origen text, destino text, operacion uuid, items jsonb,
  simular boolean DEFAULT false, nombre text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  it jsonb; po jsonb; vo jsonb; pd jsonb; vd jsonb; vs jsonb;
  pid_d text; vid_d text; accion text; cant numeric; stock_o numeric; clave text;
  plan jsonb := '[]'; menos jsonb := '[]'; mas jsonb := '[]'; previo jsonb; reg jsonb;
  unidades numeric := 0;
  ahora text := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  tid text := 'tr-' || operacion::text;
BEGIN
  IF cimiento.uid() IS NULL OR NOT es_admin(origen) OR NOT es_admin(destino) THEN
    RAISE EXCEPTION 'Para trasladar tienes que ser administrador de las dos tiendas.' USING ERRCODE = '42501';
  END IF;
  IF origen = destino THEN RAISE EXCEPTION 'Elige otra tienda de destino.' USING HINT = 'aviso'; END IF;
  IF jsonb_typeof(items) IS DISTINCT FROM 'array' OR jsonb_array_length(items) = 0 THEN
    RAISE EXCEPTION 'No hay nada para trasladar.' USING HINT = 'aviso';
  END IF;

  IF NOT simular THEN
    -- Mismo traslado repetido (la respuesta se perdió): se devuelve el que ya se hizo.
    SELECT data INTO previo FROM traslados WHERE key = origen || '/' || tid;
    IF previo IS NOT NULL THEN RETURN previo || jsonb_build_object('repetido', true); END IF;
    -- Dos traslados a la vez entre las mismas tiendas van en fila (en orden, para no trabarse).
    PERFORM pg_advisory_xact_lock(hashtextextended('traslado:' || least(origen, destino), 0));
    PERFORM pg_advisory_xact_lock(hashtextextended('traslado:' || greatest(origen, destino), 0));
  END IF;

  FOR it IN SELECT value FROM jsonb_array_elements(items) ORDER BY value->>'id', value->>'variantId' LOOP
    cant := CASE WHEN btrim(COALESCE(it->>'cant', '')) ~ '^[0-9]+(\.[0-9]+)?$' THEN round((it->>'cant')::numeric, 3) ELSE 0 END;
    IF cant <= 0 THEN RAISE EXCEPTION 'Revisa las cantidades: deben ser mayores que cero.' USING HINT = 'aviso'; END IF;
    unidades := unidades + cant;

    SELECT data INTO po FROM products WHERE key = origen || '/' || (it->>'id');
    IF po IS NULL THEN RAISE EXCEPTION 'Un producto ya no existe en esta tienda. Actualiza y vuelve a intentar.' USING HINT = 'aviso'; END IF;
    vo := NULL;
    IF COALESCE(it->>'variantId', '') <> '' THEN
      SELECT v INTO vo FROM jsonb_array_elements(COALESCE(po->'variantes', '[]')) v WHERE v->>'id' = it->>'variantId' LIMIT 1;
      IF vo IS NULL THEN RAISE EXCEPTION 'Una talla o color de «%» ya no existe.', po->>'nombre' USING HINT = 'aviso'; END IF;
      stock_o := COALESCE((vo->>'stock')::numeric, 0);
    ELSE
      IF jsonb_array_length(COALESCE(po->'variantes', '[]')) > 0 THEN
        RAISE EXCEPTION 'Elige la talla o color de «%».', po->>'nombre' USING HINT = 'aviso';
      END IF;
      stock_o := COALESCE((po->>'stock')::numeric, 0);
    END IF;
    IF stock_o < cant THEN
      RAISE EXCEPTION 'No alcanza el stock de «%»: hay %.', po->>'nombre' || COALESCE(' ' || NULLIF(concat_ws(' / ', vo->>'talla', vo->>'color'), ''), ''), trim_scale(stock_o)
        USING HINT = 'aviso';
    END IF;

    -- ¿Qué producto es en el destino? mismo id -> mismo código -> mismo nombre
    pid_d := NULL; pd := NULL;
    SELECT id, data INTO pid_d, pd FROM products WHERE key = destino || '/' || (it->>'id');
    IF pd IS NULL AND COALESCE(btrim(po->>'codigo'), '') <> '' THEN
      SELECT id, data INTO pid_d, pd FROM products
        WHERE negocio_id = destino AND lower(btrim(data->>'codigo')) = lower(btrim(po->>'codigo')) ORDER BY key LIMIT 1;
    END IF;
    clave := NULLIF(btrim(COALESCE(it->>'clave', '')), '');
    IF pd IS NULL AND clave IS NOT NULL THEN
      SELECT p.id, p.data INTO pid_d, pd FROM nombres r JOIN products p ON p.key = destino || '/' || (r.data->>'productId')
        WHERE r.key = destino || '/' || clave;
    END IF;
    IF pd IS NULL THEN
      SELECT id, data INTO pid_d, pd FROM products
        WHERE negocio_id = destino AND lower(btrim(data->>'nombre')) = lower(btrim(po->>'nombre')) ORDER BY key LIMIT 1;
    END IF;

    vid_d := NULL;
    IF pd IS NULL THEN
      accion := 'nuevo'; pid_d := it->>'id'; vid_d := NULLIF(it->>'variantId', '');
    ELSIF vo IS NULL THEN
      IF jsonb_array_length(COALESCE(pd->'variantes', '[]')) > 0 THEN
        RAISE EXCEPTION 'En la otra tienda «%» tiene tallas o colores y aquí no. Corrígelo antes de trasladar.', pd->>'nombre' USING HINT = 'aviso';
      END IF;
      accion := 'suma';
    ELSE
      IF jsonb_array_length(COALESCE(pd->'variantes', '[]')) = 0 AND COALESCE((pd->>'stock')::numeric, 0) <> 0 THEN
        RAISE EXCEPTION 'En la otra tienda «%» no tiene tallas ni colores y ya tiene stock. Corrígelo antes de trasladar.', pd->>'nombre' USING HINT = 'aviso';
      END IF;
      SELECT v->>'id' INTO vid_d FROM jsonb_array_elements(COALESCE(pd->'variantes', '[]')) v WHERE v->>'id' = vo->>'id' LIMIT 1;
      IF vid_d IS NULL AND COALESCE(btrim(vo->>'codigo'), '') <> '' THEN
        SELECT v->>'id' INTO vid_d FROM jsonb_array_elements(COALESCE(pd->'variantes', '[]')) v
          WHERE lower(btrim(v->>'codigo')) = lower(btrim(vo->>'codigo')) LIMIT 1;
      END IF;
      IF vid_d IS NULL THEN
        SELECT v->>'id' INTO vid_d FROM jsonb_array_elements(COALESCE(pd->'variantes', '[]')) v
          WHERE lower(btrim(COALESCE(v->>'talla', ''))) = lower(btrim(COALESCE(vo->>'talla', '')))
            AND lower(btrim(COALESCE(v->>'color', ''))) = lower(btrim(COALESCE(vo->>'color', ''))) LIMIT 1;
      END IF;
      accion := CASE WHEN vid_d IS NULL THEN 'variante_nueva' ELSE 'suma' END;
    END IF;

    plan := plan || jsonb_build_array(jsonb_build_object(
      'id', it->>'id', 'variantId', NULLIF(it->>'variantId', ''), 'cant', cant,
      'nombre', po->>'nombre', 'variante', NULLIF(concat_ws(' / ', vo->>'talla', vo->>'color'), ''),
      'costo', COALESCE(po->'costo', 'null'::jsonb), 'accion', accion,
      'destinoNombre', COALESCE(pd->>'nombre', po->>'nombre'), 'destinoId', pid_d));

    IF NOT simular THEN
      IF accion = 'nuevo' THEN
        -- Igual al del origen, sin stock (el traslado lo suma después). Si ese id ya se usa, uno nuevo.
        IF EXISTS (SELECT 1 FROM products WHERE key = destino || '/' || pid_d) THEN pid_d := pid_d || '-' || substr(md5(operacion::text), 1, 6); END IF;
        SELECT COALESCE(jsonb_agg(v || jsonb_build_object('stock', 0) ORDER BY ord), '[]') INTO vs
          FROM jsonb_array_elements(COALESCE(po->'variantes', '[]')) WITH ORDINALITY e(v, ord);
        INSERT INTO products (key, negocio_id, id, data) VALUES (destino || '/' || pid_d, destino, pid_d,
          po || jsonb_build_object('stock', 0, 'actualizado', ahora, 'trasladadoDe', origen)
             || CASE WHEN po ? 'variantes' THEN jsonb_build_object('variantes', vs) ELSE '{}'::jsonb END);
        IF clave IS NOT NULL THEN
          INSERT INTO nombres (key, negocio_id, id, data) VALUES (destino || '/' || clave, destino, clave, jsonb_build_object('productId', pid_d))
            ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data;
        END IF;
      ELSIF accion = 'variante_nueva' THEN
        vid_d := vo->>'id';
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(pd->'variantes', '[]')) v WHERE v->>'id' = vid_d) THEN
          vid_d := vid_d || '-' || substr(md5(operacion::text), 1, 6);
        END IF;
        UPDATE products SET data = data || jsonb_build_object('actualizado', ahora,
            'variantes', COALESCE(data->'variantes', '[]') || jsonb_build_array(vo || jsonb_build_object('id', vid_d, 'stock', 0)))
          WHERE key = destino || '/' || pid_d;
        pd := NULL;
      END IF;
      menos := menos || jsonb_build_array(jsonb_build_object('id', it->>'id', 'variantId', NULLIF(it->>'variantId', ''), 'delta', -cant));
      mas := mas || jsonb_build_array(jsonb_build_object('id', pid_d, 'variantId', vid_d, 'delta', cant));
    END IF;
  END LOOP;

  reg := jsonb_build_object('id', tid, 'fecha', ahora, 'origen', origen, 'origenNombre', traslado_nombre_tienda(origen),
    'destino', destino, 'destinoNombre', traslado_nombre_tienda(destino), 'items', plan, 'unidades', unidades,
    'porId', cimiento.uid()::text, 'porNombre', NULLIF(btrim(COALESCE(nombre, '')), ''));
  IF simular THEN RETURN reg || jsonb_build_object('simulado', true); END IF;

  -- Origen: no puede quedar bajo cero (en_linea = true). Destino: solo suma.
  PERFORM ajustar_stock(origen, menos, operacion, true);
  PERFORM ajustar_stock(destino, mas, md5('destino:' || operacion::text)::uuid, true);
  INSERT INTO traslados (key, negocio_id, id, data) VALUES
    (origen || '/' || tid, origen, tid, reg || jsonb_build_object('tipo', 'salida')),
    (destino || '/' || tid, destino, tid, reg || jsonb_build_object('tipo', 'entrada'));
  RETURN reg;
END $$;

CREATE OR REPLACE FUNCTION traslados_recientes(negocio text, cuantos integer DEFAULT 30) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT COALESCE(jsonb_agg(d ORDER BY f DESC), '[]'::jsonb) FROM (
    SELECT data AS d, data->>'fecha' AS f FROM traslados
    WHERE negocio_id = negocio AND negocio IN (SELECT mis_negocios_admin())
    ORDER BY data->>'fecha' DESC LIMIT LEAST(GREATEST(COALESCE(cuantos, 30), 1), 200)) x
$$;

REVOKE ALL ON FUNCTION mis_tiendas(), traslado_nombre_tienda(text), trasladar_stock(text, text, uuid, jsonb, boolean, text),
  traslados_recientes(text, integer) FROM PUBLIC, api_anon, api_user;
GRANT EXECUTE ON FUNCTION mis_tiendas(), trasladar_stock(text, text, uuid, jsonb, boolean, text), traslados_recientes(text, integer) TO api_user;
