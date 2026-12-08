create or replace function sigelab_privado.validar_periodo(p_inicio timestamptz, p_fin timestamptz)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_inicio is null or p_fin is null or not isfinite(p_inicio) or not isfinite(p_fin) or p_inicio >= p_fin then
    raise exception using errcode = '22023', message = 'La hora final debe ser posterior a la inicial.';
  end if;
  if (p_inicio at time zone 'America/Guayaquil') <
    date_trunc('minute', statement_timestamp() at time zone 'America/Guayaquil') then
    raise exception using errcode = '22023', message = 'El inicio ya pasó según la hora de Ecuador continental.';
  end if;
end;
$$;

create schema sigelab_conexion;
revoke all on schema sigelab_conexion from public, anon, authenticated;
grant usage on schema sigelab_conexion to authenticated;

-- The calendar shares occupied periods without exposing requesters or activities.
create function sigelab_conexion.horarios_ocupados()
returns table (id uuid, equipo_id uuid, inicio timestamptz, fin timestamptz)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform sigelab_privado.exigir_rol(array['ESTUDIANTE', 'DOCENTE', 'PERSONAL', 'ADMINISTRADOR']);
  return query select r.id, r.equipo_id, r.inicio, r.fin
  from public.reservas r
  where r.estado = 'ACTIVA'
    and r.fin > (date_trunc('day', statement_timestamp() at time zone 'America/Guayaquil') at time zone 'America/Guayaquil');
end;
$$;

create function sigelab_conexion.modificar(p_reserva_id uuid, p_inicio timestamptz, p_fin timestamptz, p_actividad text)
returns public.reservas
language plpgsql security definer
set search_path = ''
as $$
declare v_reserva public.reservas;
begin
  if p_actividad is null or char_length(btrim(p_actividad)) not between 1 and 500 then
    raise exception using errcode = '22023', message = 'La actividad académica debe tener entre 1 y 500 caracteres.';
  end if;
  v_reserva := public.reservas_modificar(p_reserva_id, p_inicio, p_fin);
  if v_reserva.actividad <> btrim(p_actividad) then
    update public.reservas set actividad = btrim(p_actividad)
    where id = v_reserva.id returning * into v_reserva;
  end if;
  return v_reserva;
end;
$$;

create function sigelab_conexion.eliminar(p_reserva_id uuid)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare v_actor uuid;
declare v_reserva public.reservas;
begin
  v_actor := sigelab_privado.exigir_rol(array['PERSONAL', 'ADMINISTRADOR']);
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

create function public.reservas_horarios_ocupados()
returns table (id uuid, equipo_id uuid, inicio timestamptz, fin timestamptz)
language sql stable security invoker
set search_path = ''
as $$ select * from sigelab_conexion.horarios_ocupados(); $$;

create function public.reservas_modificar(p_reserva_id uuid, p_inicio timestamptz, p_fin timestamptz, p_actividad text)
returns public.reservas
language sql security invoker
set search_path = ''
as $$ select sigelab_conexion.modificar(p_reserva_id, p_inicio, p_fin, p_actividad); $$;

create function public.reservas_eliminar(p_reserva_id uuid)
returns uuid
language sql security invoker
set search_path = ''
as $$ select sigelab_conexion.eliminar(p_reserva_id); $$;

revoke all on function sigelab_conexion.horarios_ocupados(),
  sigelab_conexion.modificar(uuid,timestamptz,timestamptz,text), sigelab_conexion.eliminar(uuid),
  public.reservas_horarios_ocupados(), public.reservas_modificar(uuid,timestamptz,timestamptz,text),
  public.reservas_eliminar(uuid) from public, anon, authenticated;
grant execute on function sigelab_conexion.horarios_ocupados(),
  sigelab_conexion.modificar(uuid,timestamptz,timestamptz,text), sigelab_conexion.eliminar(uuid),
  public.reservas_horarios_ocupados(), public.reservas_modificar(uuid,timestamptz,timestamptz,text),
  public.reservas_eliminar(uuid) to authenticated;

notify pgrst, 'reload schema';
