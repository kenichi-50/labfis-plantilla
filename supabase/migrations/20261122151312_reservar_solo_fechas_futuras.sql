-- Reservas desde mañana, según la fecha civil de Ecuador.
-- No modifica reservas existentes ni impide cancelarlas o consultar el historial.
create or replace function sigelab_privado.validar_periodo(p_inicio timestamptz,p_fin timestamptz)
returns void language plpgsql set search_path = '' as $$
begin
  if p_inicio is null or p_fin is null or not isfinite(p_inicio) or not isfinite(p_fin) or p_inicio>=p_fin then
    raise exception using errcode='22023',message='Ingresa fecha y horas válidas; la hora final debe ser posterior a la inicial.';
  end if;
  if (p_inicio at time zone 'America/Guayaquil')::date <= (clock_timestamp() at time zone 'America/Guayaquil')::date then
    raise exception using errcode='22023',message='La fecha de reserva debe ser posterior a hoy. Selecciona desde mañana, en horario de Ecuador.';
  end if;
end;
$$;
revoke all on function sigelab_privado.validar_periodo(timestamptz,timestamptz) from public,anon,authenticated;
create or replace function sigelab_privado.validar_reserva_producto()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_producto public.reservas_productos; v_equipo public.reservas_equipos; v_rol text;
begin
  if new.estado<>'ACTIVA' then return new; end if;
  perform sigelab_privado.validar_periodo(new.inicio,new.fin);
  -- Orden de bloqueo compartido con las RPC: producto, luego unidad.
  select p.* into v_producto from public.reservas_productos p join public.reservas_equipos e on e.producto_id=p.id where e.id=new.equipo_id for share of p;
  if not found then raise exception using errcode='22023',message='El producto no existe.'; end if;
  select e.* into v_equipo from public.reservas_equipos e where e.id=new.equipo_id for share;
  if not v_producto.habilitado or not v_equipo.habilitado then raise exception using errcode='22023',message='El producto o la unidad no están habilitados.'; end if;
  select u.rol into v_rol from public.reservas_usuarios u where u.usuario_id=new.usuario_id and u.autorizado;
  if v_rol is null or not(v_rol=any(v_producto.roles_permitidos)) then
    raise exception using errcode='42501',message='El rol de tu cuenta no está habilitado para reservar este producto.';
  end if;
  if (v_producto.disponible_desde is not null and new.inicio<(v_producto.disponible_desde::timestamp at time zone 'America/Guayaquil'))
    or (v_producto.disponible_hasta is not null and new.fin>((v_producto.disponible_hasta+1)::timestamp at time zone 'America/Guayaquil')) then
    raise exception using errcode='22023',message='El período está fuera de las fechas de disponibilidad del producto.';
  end if;
  return new;
end;
$$;
notify pgrst,'reload schema';
