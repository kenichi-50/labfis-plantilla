-- Las reservas anteriores no guardaban un indicador de extensión.
alter table public.reservas add column extension_registrada boolean;
alter table public.reservas alter column extension_registrada set default false;

create function sigelab_privado.proteger_reserva_entregada()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.reservas_entregas e where e.reserva_id = old.id) then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    raise exception using errcode = '22023', message = 'Una reserva entregada no se puede eliminar.';
  end if;

  if (new.estado, new.producto_id, new.equipo_id, new.inicio, new.actividad, new.usuario_id,
      new.solicitante_nombre, new.solicitante_rol) is distinct from
     (old.estado, old.producto_id, old.equipo_id, old.inicio, old.actividad, old.usuario_id,
      old.solicitante_nombre, old.solicitante_rol)
    or ((new.fin, new.extension_registrada) is distinct from (old.fin, old.extension_registrada)
      and not (new.fin > old.fin and new.extension_registrada is true
        and old.estado = 'ACTIVA' and old.fin > statement_timestamp() and old.liberado_en is null))
  then
    raise exception using errcode = '22023', message = 'La reserva ya fue entregada y no se puede modificar.';
  end if;
  return new;
end;
$$;
revoke all on function sigelab_privado.proteger_reserva_entregada() from public, anon, authenticated;
create trigger reservas_proteger_entregada before update or delete on public.reservas
for each row execute function sigelab_privado.proteger_reserva_entregada();

create function sigelab_privado.editar_reserva_pendiente(
  p_reserva_id uuid, p_inicio timestamptz, p_fin timestamptz, p_actividad text, p_usuario_id uuid
)
returns public.reservas language plpgsql set search_path = '' as $$
declare
  v_reserva public.reservas;
begin
  select r.* into v_reserva from public.reservas r
  where r.id = p_reserva_id and (p_usuario_id is null or r.usuario_id = p_usuario_id)
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'Reserva inexistente o sin permiso para modificarla.';
  end if;
  if v_reserva.estado <> 'PENDIENTE' then
    raise exception using errcode = '22023', message = 'Solo se pueden modificar reservas pendientes de entrega.';
  end if;
  if p_actividad is not null and char_length(btrim(p_actividad)) not between 1 and 500 then
    raise exception using errcode = '22023', message = 'La actividad académica debe tener entre 1 y 500 caracteres.';
  end if;

  if (v_reserva.inicio, v_reserva.fin) is distinct from (p_inicio, p_fin) then
    perform sigelab_privado.validar_periodo(p_inicio, p_fin);
  end if;
  update public.reservas r
  set inicio = p_inicio, fin = p_fin, actividad = coalesce(btrim(p_actividad), r.actividad),
      actualizado_en = clock_timestamp()
  where r.id = v_reserva.id returning r.* into v_reserva;
  return v_reserva;
end;
$$;
revoke all on function sigelab_privado.editar_reserva_pendiente(uuid,timestamptz,timestamptz,text,uuid)
  from public, anon, authenticated;

create or replace function public.reservas_modificar(p_reserva_id uuid, p_inicio timestamptz, p_fin timestamptz)
returns public.reservas language plpgsql security definer set search_path = '' as $$
declare
  v_usuario uuid := sigelab_privado.exigir_rol(array['ESTUDIANTE','DOCENTE','PERSONAL','ADMINISTRADOR']);
begin
  return sigelab_privado.editar_reserva_pendiente(p_reserva_id, p_inicio, p_fin, null, v_usuario);
end;
$$;

create function sigelab_conexion.gestion_modificar_reserva(
  p_reserva_id uuid, p_inicio timestamptz, p_fin timestamptz, p_actividad text
)
returns public.reservas language plpgsql security definer set search_path = '' as $$
begin
  perform sigelab_privado.exigir_rol_en_modulo(array['PERSONAL','ADMINISTRADOR'], 'gestion');
  return sigelab_privado.editar_reserva_pendiente(p_reserva_id, p_inicio, p_fin, p_actividad, null);
end;
$$;

create function public.gestion_modificar_reserva(
  p_reserva_id uuid, p_inicio timestamptz, p_fin timestamptz, p_actividad text
)
returns public.reservas language sql security invoker set search_path = '' as $$
  select sigelab_conexion.gestion_modificar_reserva(p_reserva_id, p_inicio, p_fin, p_actividad)
$$;

create or replace function sigelab_conexion.eliminar(p_reserva_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid;
  v_reserva public.reservas;
begin
  if sigelab_privado.tiene_modulo('gestion') then
    v_actor := sigelab_privado.exigir_rol_en_modulo(array['PERSONAL','ADMINISTRADOR'], 'gestion');
  else
    v_actor := sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  end if;
  delete from public.reservas where id = p_reserva_id returning * into v_reserva;
  if not found then
    raise exception using errcode = '22023', message = 'Esta reserva ya no existe.';
  end if;
  insert into public.reservas_auditoria_admin (actor_id, accion, entidad_id, detalle)
  values (v_actor, 'RESERVA_ELIMINADA', v_reserva.id, jsonb_build_object(
    'equipo_id', v_reserva.equipo_id, 'inicio', v_reserva.inicio, 'fin', v_reserva.fin, 'estado', v_reserva.estado
  ));
  return v_reserva.id;
end;
$$;

create or replace function sigelab_conexion.extender(p_reserva_id uuid, p_fin timestamptz)
returns public.reservas language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := sigelab_privado.exigir_rol(array['ESTUDIANTE','DOCENTE','PERSONAL','ADMINISTRADOR']);
  reserva public.reservas;
begin
  select r.* into reserva from public.reservas r where r.id = p_reserva_id and r.usuario_id = actor for update;
  if not found then
    raise exception using errcode = '42501', message = 'Reserva inexistente o sin permiso para extenderla.';
  end if;
  if reserva.estado <> 'ACTIVA' or reserva.liberado_en is not null or reserva.fin <= statement_timestamp()
    or p_fin is null or not isfinite(p_fin) or p_fin <= reserva.fin
    or (p_fin at time zone 'America/Guayaquil')::date <> (reserva.inicio at time zone 'America/Guayaquil')::date
  then
    raise exception using errcode = '22023', message = 'Elige un fin posterior para un préstamo vigente, dentro del mismo día de Ecuador.';
  end if;
  update public.reservas r set fin = p_fin, extension_registrada = true, actualizado_en = clock_timestamp()
  where r.id = reserva.id returning r.* into reserva;
  return reserva;
exception when exclusion_violation then
  raise exception using errcode = '23P01', message = 'El equipo tiene otra reserva durante la extensión solicitada.';
end;
$$;

create function sigelab_conexion.reservas_del_dia(p_fecha date, p_pagina integer, p_tamano integer)
returns table (
  id uuid, solicitante_nombre text, creada_por_nombre text, equipo_nombre text, codigo_inventario text,
  actividad text, inicio timestamptz, fin timestamptz, estado text, entregado_en timestamptz,
  liberado_en timestamptz, extension_registrada boolean, total bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sigelab_privado.exigir_rol_en_modulo(array['PERSONAL','ADMINISTRADOR'], 'gestion');
  if p_fecha is null or not isfinite(p_fecha) or p_pagina is null or p_pagina < 1
    or p_tamano is null or p_tamano not between 1 and 100 then
    raise exception using errcode = '22023', message = 'Fecha o paginación inválida.';
  end if;

  return query
  select r.id, r.solicitante_nombre,
    coalesce(nullif(btrim(concat_ws(' ', u.nombres, u.apellidos)), ''),
      case when r.creada_por = r.usuario_id then r.solicitante_nombre end, u.correo),
    p.nombre, e.codigo_inventario, r.actividad, r.inicio, r.fin, r.estado, e.entregado_en,
    r.liberado_en, r.extension_registrada, count(*) over ()
  from public.reservas r
  join public.reservas_productos p on p.id = r.producto_id
  left join public.usuarios u on u.id = r.creada_por
  left join public.reservas_entregas e on e.reserva_id = r.id
  where r.inicio < ((p_fecha + 1)::timestamp at time zone 'America/Guayaquil')
    and r.fin > (p_fecha::timestamp at time zone 'America/Guayaquil')
  order by r.inicio, r.id
  limit p_tamano offset ((p_pagina::bigint - 1) * p_tamano);
end;
$$;

create function public.gestion_reservas_del_dia(p_fecha date, p_pagina integer, p_tamano integer)
returns table (
  id uuid, solicitante_nombre text, creada_por_nombre text, equipo_nombre text, codigo_inventario text,
  actividad text, inicio timestamptz, fin timestamptz, estado text, entregado_en timestamptz,
  liberado_en timestamptz, extension_registrada boolean, total bigint
)
language sql stable security invoker set search_path = '' as $$
  select * from sigelab_conexion.reservas_del_dia(p_fecha, p_pagina, p_tamano)
$$;

revoke all on function sigelab_conexion.gestion_modificar_reserva(uuid,timestamptz,timestamptz,text),
  public.gestion_modificar_reserva(uuid,timestamptz,timestamptz,text),
  sigelab_conexion.reservas_del_dia(date,integer,integer), public.gestion_reservas_del_dia(date,integer,integer)
  from public, anon, authenticated;
grant execute on function sigelab_conexion.gestion_modificar_reserva(uuid,timestamptz,timestamptz,text),
  public.gestion_modificar_reserva(uuid,timestamptz,timestamptz,text),
  sigelab_conexion.reservas_del_dia(date,integer,integer), public.gestion_reservas_del_dia(date,integer,integer)
  to authenticated;

-- El listado personal debe distinguir los préstamos ya devueltos.
drop function public.reservas_consultar(uuid, uuid, date, date, text, integer, integer, boolean, text);

CREATE OR REPLACE FUNCTION public.reservas_consultar(p_equipo_id uuid DEFAULT NULL::uuid, p_solicitante_id uuid DEFAULT NULL::uuid, p_desde date DEFAULT NULL::date, p_hasta date DEFAULT NULL::date, p_estado text DEFAULT NULL::text, p_pagina integer DEFAULT 1, p_tamano integer DEFAULT 20, p_historial boolean DEFAULT false, p_tipo text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, usuario_id uuid, solicitante_nombre text, solicitante_rol text, equipo_id uuid, equipo_nombre text, codigo_inventario text, tipo text, actividad text, inicio timestamp with time zone, fin timestamp with time zone, estado text, creado_en timestamp with time zone, actualizado_en timestamp with time zone, cancelado_en timestamp with time zone, total bigint, liberado_en timestamptz)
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
    r.estado, r.creado_en, r.actualizado_en, r.cancelado_en, count(*) over (), r.liberado_en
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

revoke all on function public.reservas_consultar(uuid, uuid, date, date, text, integer, integer, boolean, text) from public, anon, authenticated;
grant execute on function public.reservas_consultar(uuid, uuid, date, date, text, integer, integer, boolean, text) to authenticated;

notify pgrst, 'reload schema';
