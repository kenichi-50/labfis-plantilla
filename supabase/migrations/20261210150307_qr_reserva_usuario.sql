create function sigelab_conexion.coincide_reserva(p_id uuid,p_usuario_id uuid,p_nombre text,p_validacion text)
returns boolean
language sql immutable strict security invoker set search_path = ''
as $$
  select case when lower(btrim(p_validacion)) like 'sigelab:reserva:%'
    then lower(btrim(p_validacion)) = 'sigelab:reserva:' || p_id::text || ':' || p_usuario_id::text
    else char_length(btrim(p_validacion)) between 2 and 200 and
      strpos(translate(lower(p_nombre),'áéíóúüñ','aeiouun'),
        translate(lower(btrim(p_validacion)),'áéíóúüñ','aeiouun')) > 0
    end;
$$;

create or replace function sigelab_conexion.buscar_recepcion(p_busqueda text,p_devolucion boolean)
returns table(reserva_id uuid,solicitante text,rol text,equipo text,codigo_inventario text,inicio timestamptz,fin timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  if p_devolucion is null or p_busqueda is null or char_length(btrim(p_busqueda)) not between 2 and 200 then
    raise exception using errcode='22023', message='Escribe al menos dos letras del nombre o escanea el QR de la reserva.';
  end if;
  return query
  select r.id,r.solicitante_nombre,r.solicitante_rol,e.nombre,coalesce(a.codigo_inventario,e.codigo_inventario),r.inicio,r.fin
  from public.reservas r
  join public.reservas_equipos e on e.id=r.equipo_id
  left join public.reservas_entregas a on a.reserva_id=r.id
  where r.estado='ACTIVA' and sigelab_conexion.coincide_reserva(r.id,r.usuario_id,r.solicitante_nombre,p_busqueda)
    and ((p_devolucion and a.reserva_id is not null and not exists (
      select 1 from public.reservas_devoluciones d where d.reserva_id=r.id
    )) or (not p_devolucion and a.reserva_id is null and r.fin>statement_timestamp()))
  order by r.inicio,r.id limit 30;
end;
$$;

create or replace function sigelab_conexion.validar_reserva_en_recepcion(p_reserva_id uuid,p_validacion text)
returns public.reservas
language plpgsql security invoker set search_path = ''
as $$
declare reserva public.reservas;
begin
  perform sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  select r.* into reserva from public.reservas r where r.id=p_reserva_id for update;
  if not found or reserva.estado<>'ACTIVA'
    or not coalesce(sigelab_conexion.coincide_reserva(reserva.id,reserva.usuario_id,reserva.solicitante_nombre,p_validacion),false) then
    raise exception using errcode='22023', message='El nombre o QR no corresponde a la reserva seleccionada.';
  end if;
  return reserva;
end;
$$;

revoke all on function sigelab_conexion.coincide_reserva(uuid,uuid,text,text) from public, anon, authenticated;
drop function sigelab_conexion.coincide_reserva(uuid,text,text);
notify pgrst, 'reload schema';
