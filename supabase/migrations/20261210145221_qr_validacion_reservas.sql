create function sigelab_conexion.coincide_reserva(p_id uuid,p_nombre text,p_validacion text)
returns boolean
language sql immutable strict security invoker set search_path = ''
as $$
  select case when lower(btrim(p_validacion)) like 'sigelab:reserva:%'
    then lower(btrim(p_validacion)) = 'sigelab:reserva:' || p_id::text
    else char_length(btrim(p_validacion)) between 2 and 200 and
      strpos(translate(lower(p_nombre),'áéíóúüñ','aeiouun'),
        translate(lower(btrim(p_validacion)),'áéíóúüñ','aeiouun')) > 0
    end;
$$;

create function sigelab_conexion.buscar_recepcion(p_busqueda text,p_devolucion boolean)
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
  where r.estado='ACTIVA' and sigelab_conexion.coincide_reserva(r.id,r.solicitante_nombre,p_busqueda)
    and ((p_devolucion and a.reserva_id is not null and not exists (
      select 1 from public.reservas_devoluciones d where d.reserva_id=r.id
    )) or (not p_devolucion and a.reserva_id is null and r.fin>statement_timestamp()))
  order by r.inicio,r.id limit 30;
end;
$$;

create function sigelab_conexion.validar_reserva_en_recepcion(p_reserva_id uuid,p_validacion text)
returns public.reservas
language plpgsql security invoker set search_path = ''
as $$
declare reserva public.reservas;
begin
  perform sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  select r.* into reserva from public.reservas r where r.id=p_reserva_id for update;
  if not found or reserva.estado<>'ACTIVA'
    or not coalesce(sigelab_conexion.coincide_reserva(reserva.id,reserva.solicitante_nombre,p_validacion),false) then
    raise exception using errcode='22023', message='El nombre o QR no corresponde a la reserva seleccionada.';
  end if;
  return reserva;
end;
$$;

create function sigelab_conexion.entregar_por_reserva(p_reserva_id uuid,p_validacion text)
returns public.reservas_entregas
language plpgsql security definer set search_path = ''
as $$
declare reserva public.reservas; codigo text;
begin
  reserva := sigelab_conexion.validar_reserva_en_recepcion(p_reserva_id,p_validacion);
  select e.codigo_inventario into strict codigo from public.reservas_equipos e where e.id=reserva.equipo_id for share;
  return sigelab_conexion.confirmar_entrega(reserva.id,codigo);
end;
$$;

create function sigelab_conexion.devolver_por_reserva(p_reserva_id uuid,p_validacion text,p_condicion text,p_observaciones text)
returns public.reservas_devoluciones
language plpgsql security definer set search_path = ''
as $$
declare reserva public.reservas; codigo text;
begin
  reserva := sigelab_conexion.validar_reserva_en_recepcion(p_reserva_id,p_validacion);
  select a.codigo_inventario into codigo from public.reservas_entregas a where a.reserva_id=reserva.id;
  return sigelab_conexion.registrar_devolucion(reserva.id,codigo,p_condicion,p_observaciones);
end;
$$;

create function public.reservas_buscar_recepcion(p_busqueda text,p_devolucion boolean)
returns table(reserva_id uuid,solicitante text,rol text,equipo text,codigo_inventario text,inicio timestamptz,fin timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from sigelab_conexion.buscar_recepcion(p_busqueda,p_devolucion); $$;
create function public.reservas_entregar_por_reserva(p_reserva_id uuid,p_validacion text)
returns public.reservas_entregas language sql security invoker set search_path = ''
as $$ select sigelab_conexion.entregar_por_reserva(p_reserva_id,p_validacion); $$;
create function public.reservas_devolver_por_reserva(p_reserva_id uuid,p_validacion text,p_condicion text,p_observaciones text)
returns public.reservas_devoluciones language sql security invoker set search_path = ''
as $$ select sigelab_conexion.devolver_por_reserva(p_reserva_id,p_validacion,p_condicion,p_observaciones); $$;

revoke all on function sigelab_conexion.coincide_reserva(uuid,text,text),
  sigelab_conexion.validar_reserva_en_recepcion(uuid,text) from public, anon, authenticated;
revoke all on function sigelab_conexion.buscar_recepcion(text,boolean),sigelab_conexion.entregar_por_reserva(uuid,text),
  sigelab_conexion.devolver_por_reserva(uuid,text,text,text),public.reservas_buscar_recepcion(text,boolean),
  public.reservas_entregar_por_reserva(uuid,text),public.reservas_devolver_por_reserva(uuid,text,text,text)
  from public, anon, authenticated;
grant execute on function sigelab_conexion.buscar_recepcion(text,boolean),sigelab_conexion.entregar_por_reserva(uuid,text),
  sigelab_conexion.devolver_por_reserva(uuid,text,text,text),public.reservas_buscar_recepcion(text,boolean),
  public.reservas_entregar_por_reserva(uuid,text),public.reservas_devolver_por_reserva(uuid,text,text,text) to authenticated;
notify pgrst, 'reload schema';
