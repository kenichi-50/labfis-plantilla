
-- Una confirmación anterior sin entrega conserva su turno y vuelve a esperar una unidad.
alter table public.reservas disable trigger zzz_reservas_cupo;
update public.reservas r
set equipo_id=null,confirmado_por=null,estado='PENDIENTE',actualizado_en=clock_timestamp()
where r.estado='ACTIVA' and not exists (select 1 from public.reservas_entregas a where a.reserva_id=r.id);
alter table public.reservas enable trigger zzz_reservas_cupo;

-- La asignación y la entrega deben estar registradas al terminar la misma transacción.
create function sigelab_privado.exigir_entrega_reserva_activa() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_reserva_id uuid;
begin
  if tg_table_name='reservas' then v_reserva_id:=new.id;
  else v_reserva_id:=old.reserva_id;
  end if;
  if exists (select 1 from public.reservas r where r.id=v_reserva_id and r.estado='ACTIVA'
    and not exists (select 1 from public.reservas_entregas a where a.reserva_id=r.id)) then
    raise exception using errcode='23514',message='La unidad se asigna en la misma operación que registra la entrega.';
  end if;
  return null;
end $$;
revoke all on function sigelab_privado.exigir_entrega_reserva_activa() from public,anon,authenticated;
create constraint trigger reservas_activas_con_entrega
after insert or update of estado,equipo_id on public.reservas
deferrable initially deferred for each row when (new.estado='ACTIVA')
execute function sigelab_privado.exigir_entrega_reserva_activa();
create constraint trigger entregas_requeridas_por_reserva
after delete or update of reserva_id on public.reservas_entregas
deferrable initially deferred for each row
execute function sigelab_privado.exigir_entrega_reserva_activa();

create function sigelab_conexion.unidades_para_entrega(p_reserva_id uuid)
returns table(id uuid,codigo_inventario text)
language plpgsql stable security definer set search_path='' as $$
begin
  perform sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  return query
  select e.id,e.codigo_inventario from public.reservas r
  join public.reservas_productos p on p.id=r.producto_id
  join public.reservas_equipos e on e.producto_id=p.id
  where r.id=p_reserva_id and r.estado='PENDIENTE' and p.habilitado and e.habilitado
    and r.fin>statement_timestamp()
    and not exists (
      select 1 from public.reservas otra
      where otra.equipo_id=e.id and otra.estado='ACTIVA' and otra.id<>r.id
        and tstzrange(otra.inicio,otra.fin,'[)') && tstzrange(r.inicio,r.fin,'[)')
    )
    and not exists (
      select 1 from public.reservas_entregas a join public.reservas anterior on anterior.id=a.reserva_id
      where anterior.equipo_id=e.id and not exists (
        select 1 from public.reservas_devoluciones d where d.reserva_id=a.reserva_id
      )
    )
  order by e.codigo_inventario,e.id;
end $$;

create function sigelab_conexion.entregar_por_reserva(p_reserva_id uuid,p_validacion text,p_unidad_id uuid)
returns public.reservas_entregas
language plpgsql security definer set search_path='' as $$
declare
  v_reserva public.reservas;
  v_codigo text;
begin
  perform sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  select * into v_reserva from public.reservas where id=p_reserva_id for update;
  if not found or v_reserva.estado not in ('PENDIENTE','ACTIVA') or not coalesce(
    sigelab_conexion.coincide_reserva(v_reserva.id,v_reserva.usuario_id,v_reserva.solicitante_nombre,p_validacion),false
  ) then
    raise exception using errcode='22023',message='El nombre o QR no corresponde a la reserva seleccionada.';
  end if;

  if v_reserva.estado='PENDIENTE' then
    if v_reserva.inicio>statement_timestamp() or v_reserva.fin<=statement_timestamp() then
      raise exception using errcode='22023',message='Registra la entrega dentro del horario de la reserva.';
    end if;
    v_reserva:=sigelab_conexion.confirmar_solicitud(p_reserva_id,p_unidad_id);
  elsif v_reserva.equipo_id is distinct from p_unidad_id then
    raise exception using errcode='22023',message='La entrega ya se registró con otra unidad.';
  end if;

  select e.codigo_inventario into strict v_codigo from public.reservas_equipos e where e.id=v_reserva.equipo_id for share;
  -- Si el equipo no volvió de un préstamo anterior, también se deshace la asignación.
  return sigelab_conexion.confirmar_entrega(v_reserva.id,v_codigo);
end $$;

create function public.reservas_unidades_para_entrega(p_reserva_id uuid)
returns table(id uuid,codigo_inventario text)
language sql stable set search_path='' as $$
  select * from sigelab_conexion.unidades_para_entrega(p_reserva_id)
$$;

create function public.reservas_entregar_por_reserva(p_reserva_id uuid,p_validacion text,p_unidad_id uuid)
returns public.reservas_entregas language sql set search_path='' as $$
  select sigelab_conexion.entregar_por_reserva(p_reserva_id,p_validacion,p_unidad_id)
$$;

revoke all on function public.reservas_confirmar_solicitud(uuid,uuid),
  sigelab_conexion.confirmar_solicitud(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function sigelab_conexion.unidades_para_entrega(uuid),sigelab_conexion.entregar_por_reserva(uuid,text,uuid),
  public.reservas_unidades_para_entrega(uuid),public.reservas_entregar_por_reserva(uuid,text,uuid)
from public,anon,authenticated;
grant execute on function sigelab_conexion.unidades_para_entrega(uuid),sigelab_conexion.entregar_por_reserva(uuid,text,uuid),
  public.reservas_unidades_para_entrega(uuid),public.reservas_entregar_por_reserva(uuid,text,uuid)
to authenticated;

CREATE OR REPLACE FUNCTION sigelab_conexion.buscar_recepcion(p_busqueda text, p_devolucion boolean)
 RETURNS TABLE(reserva_id uuid, solicitante text, rol text, equipo text, codigo_inventario text, inicio timestamp with time zone, fin timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  if p_devolucion is null or p_busqueda is null or char_length(btrim(p_busqueda)) not between 2 and 200 then
    raise exception using errcode='22023', message='Escribe al menos dos letras del nombre o escanea el QR de la reserva.';
  end if;
  return query
  select r.id,r.solicitante_nombre,r.solicitante_rol,p.nombre,coalesce(a.codigo_inventario,e.codigo_inventario),r.inicio,r.fin
  from public.reservas r
  join public.reservas_productos p on p.id=r.producto_id
  left join public.reservas_equipos e on e.id=r.equipo_id
  left join public.reservas_entregas a on a.reserva_id=r.id
  where r.estado in ('PENDIENTE','ACTIVA') and sigelab_conexion.coincide_reserva(r.id,r.usuario_id,r.solicitante_nombre,p_busqueda)
    and ((p_devolucion and r.estado='ACTIVA' and a.reserva_id is not null and not exists (
      select 1 from public.reservas_devoluciones d where d.reserva_id=r.id
    )) or (not p_devolucion and a.reserva_id is null and r.fin>statement_timestamp()))
  order by r.inicio,r.id limit 30;
end;
$function$;

notify pgrst, 'reload schema';
