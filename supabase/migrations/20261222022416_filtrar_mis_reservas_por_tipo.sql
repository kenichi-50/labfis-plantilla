drop function public.reservas_consultar(uuid, uuid, date, date, text, integer, integer, boolean);

CREATE OR REPLACE FUNCTION public.reservas_consultar(p_equipo_id uuid DEFAULT NULL::uuid, p_solicitante_id uuid DEFAULT NULL::uuid, p_desde date DEFAULT NULL::date, p_hasta date DEFAULT NULL::date, p_estado text DEFAULT NULL::text, p_pagina integer DEFAULT 1, p_tamano integer DEFAULT 20, p_historial boolean DEFAULT false, p_tipo text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, usuario_id uuid, solicitante_nombre text, solicitante_rol text, equipo_id uuid, equipo_nombre text, codigo_inventario text, tipo text, actividad text, inicio timestamp with time zone, fin timestamp with time zone, estado text, creado_en timestamp with time zone, actualizado_en timestamp with time zone, cancelado_en timestamp with time zone, total bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_usuario uuid;
begin
  if p_historial is null then
    raise exception using errcode = '22023', message = 'Indique el modo de consulta.';
  elsif p_historial then
    v_usuario := sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  else
    v_usuario := sigelab_privado.exigir_rol(array['ESTUDIANTE','DOCENTE','PERSONAL','ADMINISTRADOR']);
    if p_solicitante_id is not null and p_solicitante_id <> v_usuario then
      raise exception using errcode = '42501', message = 'No puede consultar las reservas de otro usuario.';
    end if;
  end if;
  if p_pagina is null or p_pagina < 1 or p_tamano is null or p_tamano not between 1 and 100
    or (p_desde is not null and not isfinite(p_desde))
    or (p_hasta is not null and not isfinite(p_hasta))
    or (p_desde is not null and p_hasta is not null and p_desde > p_hasta)
    or (p_estado is not null and p_estado not in ('ACTIVA','PENDIENTE','CANCELADA')) then
    raise exception using errcode = '22023', message = 'Filtros o paginacion invalidos.';
  end if;
  return query
  select r.id, r.usuario_id, r.solicitante_nombre, r.solicitante_rol,
    e.id, p.nombre, e.codigo_inventario, p.tipo, r.actividad, r.inicio, r.fin,
    r.estado, r.creado_en, r.actualizado_en, r.cancelado_en, count(*) over ()
  from public.reservas r join public.reservas_productos p on p.id=r.producto_id
  left join public.reservas_equipos e on e.id = r.equipo_id
  where (p_historial or r.usuario_id = v_usuario)
    and (p_equipo_id is null or r.equipo_id = p_equipo_id or (r.equipo_id is null and exists (select 1 from public.reservas_equipos filtro where filtro.id=p_equipo_id and filtro.producto_id=r.producto_id)))
    and (p_solicitante_id is null or r.usuario_id = p_solicitante_id)
    and (p_desde is null or r.inicio >= (p_desde::timestamp at time zone 'America/Guayaquil'))
    and (p_hasta is null or r.inicio < ((p_hasta + 1)::timestamp at time zone 'America/Guayaquil'))
    and (p_estado is null or r.estado = p_estado)
    and (p_tipo is null or p.tipo = p_tipo)
  order by r.inicio desc, r.id
  limit p_tamano offset ((p_pagina::bigint - 1) * p_tamano);
end;
$function$;

revoke all on function public.reservas_consultar(uuid, uuid, date, date, text, integer, integer, boolean, text)
  from public, anon, authenticated;
grant execute on function public.reservas_consultar(uuid, uuid, date, date, text, integer, integer, boolean, text)
  to authenticated;
