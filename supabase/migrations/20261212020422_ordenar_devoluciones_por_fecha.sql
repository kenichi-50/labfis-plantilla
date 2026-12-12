CREATE FUNCTION sigelab_conexion.listar_devoluciones(p_registradas boolean, p_busqueda text, p_pagina integer, p_ascendente boolean)
 RETURNS TABLE(devolucion_id uuid, reserva_id uuid, solicitante text, equipo text, codigo_inventario text, fin_previsto timestamp with time zone, devuelto_en timestamp with time zone, condicion text, observaciones text, tardia boolean, restriccion_id uuid, restringido_hasta date, restriccion_vigente boolean, total bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  if p_registradas is null or p_ascendente is null or p_pagina is null or p_pagina<1 then
    raise exception using errcode='22023', message='Filtros de devolución inválidos.';
  end if;
  return query with filas as (
    select null::uuid as devolucion_id,r.id as reserva_id,r.solicitante_nombre as solicitante,
      e.nombre as equipo,a.codigo_inventario,r.fin as fin_previsto,
      null::timestamptz as devuelto_en,null::text as condicion,null::text as observaciones,
      r.fin<statement_timestamp() as tardia,null::uuid as restriccion_id,
      null::date as restringido_hasta,false as restriccion_vigente
    from public.reservas_entregas a join public.reservas r on r.id=a.reserva_id
    join public.reservas_equipos e on e.id=r.equipo_id
    where not p_registradas and r.estado='ACTIVA'
      and not exists(select 1 from public.reservas_devoluciones d where d.reserva_id=r.id)
    union all
    select d.id,d.reserva_id,coalesce(r.solicitante_nombre,u.nombre),d.equipo_nombre,d.codigo_inventario,d.fin_previsto,d.devuelto_en,d.condicion,
      d.observaciones,d.tardia,x.id,(x.hasta at time zone 'America/Guayaquil')::date-1,
      coalesce(x.levantada_en is null and x.hasta>statement_timestamp(),false)
    from public.reservas_devoluciones d join public.reservas_usuarios u on u.usuario_id=d.usuario_id
    left join public.reservas r on r.id=d.reserva_id
    left join public.reservas_restricciones x on x.devolucion_id=d.id
    where p_registradas
  )
  select f.*,count(*) over() from filas f
  where coalesce(btrim(p_busqueda),'')='' or strpos(
    translate(lower(concat_ws(' ',f.solicitante,f.equipo,f.codigo_inventario)),'áéíóúüñ','aeiouun'),
    translate(lower(btrim(p_busqueda)),'áéíóúüñ','aeiouun')
  )>0
  order by
    case when p_ascendente then coalesce(f.devuelto_en,f.fin_previsto) end asc,
    case when not p_ascendente then coalesce(f.devuelto_en,f.fin_previsto) end desc,
    f.fin_previsto,f.devolucion_id,f.reserva_id
  limit 20 offset ((p_pagina::bigint-1)*20);
end;
$function$;

CREATE OR REPLACE FUNCTION sigelab_conexion.listar_devoluciones(p_registradas boolean, p_busqueda text, p_pagina integer)
 RETURNS TABLE(devolucion_id uuid, reserva_id uuid, solicitante text, equipo text, codigo_inventario text, fin_previsto timestamp with time zone, devuelto_en timestamp with time zone, condicion text, observaciones text, tardia boolean, restriccion_id uuid, restringido_hasta date, restriccion_vigente boolean, total bigint)

 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select * from sigelab_conexion.listar_devoluciones(p_registradas,p_busqueda,p_pagina,not p_registradas);
$function$;

CREATE FUNCTION public.reservas_listar_devoluciones_por_fecha(p_registradas boolean, p_busqueda text, p_pagina integer, p_ascendente boolean)
 RETURNS TABLE(devolucion_id uuid, reserva_id uuid, solicitante text, equipo text, codigo_inventario text, fin_previsto timestamp with time zone, devuelto_en timestamp with time zone, condicion text, observaciones text, tardia boolean, restriccion_id uuid, restringido_hasta date, restriccion_vigente boolean, total bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select * from sigelab_conexion.listar_devoluciones(p_registradas,p_busqueda,p_pagina,p_ascendente); $function$;

revoke all on function sigelab_conexion.listar_devoluciones(boolean,text,integer,boolean),
  public.reservas_listar_devoluciones_por_fecha(boolean,text,integer,boolean) from public,anon,authenticated;
grant execute on function sigelab_conexion.listar_devoluciones(boolean,text,integer,boolean),
  public.reservas_listar_devoluciones_por_fecha(boolean,text,integer,boolean) to authenticated;

notify pgrst, 'reload schema';
