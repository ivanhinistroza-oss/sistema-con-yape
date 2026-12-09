-- Sistema con Yape: el vendedor puede anular SUS ventas de HOY (hora de Lima).
-- movimiento() corre con los permisos de quien llama y la regla de "notes" solo deja cambiar notas a los
-- administradores. Esta función hace lo mismo que movimiento(anular) para ese caso, con estas condiciones:
--   - quien llama es miembro activo del negocio;
--   - la nota la hizo él (vendedorId) y es de hoy;
--   - el stock que se devuelve sale de la propia nota (no lo manda el equipo).
-- No cambia tablas, reglas ni funciones existentes. Se puede correr las veces que haga falta.
CREATE OR REPLACE FUNCTION public.anular_venta_propia(negocio text, operacion uuid, nota text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  yo uuid := cimiento.uid();
  previa jsonb;
  deltas jsonb;
BEGIN
  IF yo IS NULL OR NOT EXISTS (SELECT 1 FROM miembros m WHERE m.negocio_id = negocio AND m.user_id = yo AND m.activo) THEN
    RAISE EXCEPTION 'No tienes permiso.' USING ERRCODE = '42501';
  END IF;
  SELECT data INTO previa FROM notes WHERE key = negocio || '/' || nota FOR UPDATE;
  IF previa IS NULL THEN RAISE EXCEPTION 'Esa nota ya no existe.' USING HINT = 'aviso'; END IF;
  IF previa->>'estado' = 'anulada' THEN
    RAISE EXCEPTION 'Esa nota ya fue anulada en otro equipo; el stock no se devolvió dos veces.' USING HINT = 'aviso';
  END IF;
  IF previa->>'vendedorId' IS DISTINCT FROM yo::text THEN
    RAISE EXCEPTION 'Solo puedes anular tus propias ventas. Pide al administrador que la anule.' USING HINT = 'aviso';
  END IF;
  IF ((previa->>'fecha')::timestamptz AT TIME ZONE 'America/Lima')::date <> (now() AT TIME ZONE 'America/Lima')::date THEN
    RAISE EXCEPTION 'Solo puedes anular ventas de hoy. Pide al administrador que la anule.' USING HINT = 'aviso';
  END IF;
  -- lo vendido vuelve al stock: una línea por producto/talla, con la cantidad de la nota
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', pid, 'variantId', vid, 'delta', total)), '[]') INTO deltas
  FROM (SELECT i->>'productId' AS pid, nullif(i->>'variantId', '') AS vid, sum(coalesce((i->>'cant')::numeric, 0)) AS total
        FROM jsonb_array_elements(coalesce(previa->'items', '[]')) i
        WHERE coalesce(i->>'productId', '') <> ''
        GROUP BY 1, 2) x
  WHERE total <> 0;
  IF NOT ajustar_stock(negocio, deltas, operacion, false, false) THEN
    RETURN jsonb_build_object('ok', true, 'repetida', true); -- esa misma anulación ya se había aplicado
  END IF;
  UPDATE notes SET data = data || jsonb_build_object('estado', 'anulada',
    'anulada', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    WHERE key = negocio || '/' || nota;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.anular_venta_propia(text, uuid, text) FROM PUBLIC, api_anon;
GRANT EXECUTE ON FUNCTION public.anular_venta_propia(text, uuid, text) TO api_user;
