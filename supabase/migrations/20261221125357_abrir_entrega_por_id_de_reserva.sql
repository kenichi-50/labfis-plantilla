CREATE OR REPLACE FUNCTION sigelab_conexion.buscar_recepcion(p_busqueda text, p_devolucion boolean)
 RETURNS TABLE(reserva_id uuid, solicitante text, rol text, equipo text, codigo_inventario text, inicio timestamp with time zone, fin timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform sigelab_privado.exigir_rol_en_modulo(array['PERSONAL','ADMINISTRADOR'],'gestion');
  if p_devolucion is null or p_busqueda is null or char_length(btrim(p_busqueda)) not between 2 and 200 then
    raise exception using errcode='22023', message='Escribe el nombre, el ID de la reserva o escanea su QR.';
  end if;
  return query
  select r.id,r.solicitante_nombre,r.solicitante_rol,p.nombre,coalesce(a.codigo_inventario,e.codigo_inventario),r.inicio,r.fin
  from public.reservas r
  join public.reservas_productos p on p.id=r.producto_id
  left join public.reservas_equipos e on e.id=r.equipo_id
  left join public.reservas_entregas a on a.reserva_id=r.id
  where r.estado in ('PENDIENTE','ACTIVA') and (
    case when not p_devolucion and btrim(p_busqueda) ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then lower(btrim(p_busqueda))=r.id::text
      else sigelab_conexion.coincide_reserva(r.id,r.usuario_id,r.solicitante_nombre,p_busqueda)
    end
  )
    and ((p_devolucion and r.estado='ACTIVA' and a.reserva_id is not null and not exists (
      select 1 from public.reservas_devoluciones d where d.reserva_id=r.id
    )) or (not p_devolucion and a.reserva_id is null and r.fin>statement_timestamp()))
  order by r.inicio,r.id limit 30;
end;
$function$;

CREATE OR REPLACE FUNCTION sigelab_conexion.entregar_por_reserva(p_reserva_id uuid, p_validacion text, p_unidad_id uuid)
 RETURNS reservas_entregas
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reserva public.reservas;
  v_codigo text;
begin
  perform sigelab_privado.exigir_rol_en_modulo(array['PERSONAL','ADMINISTRADOR'],'gestion');
  select * into v_reserva from public.reservas where id=p_reserva_id for update;
  if not found or v_reserva.estado not in ('PENDIENTE','ACTIVA') or not coalesce(
    case when btrim(p_validacion) ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then lower(btrim(p_validacion))=v_reserva.id::text
      else sigelab_conexion.coincide_reserva(v_reserva.id,v_reserva.usuario_id,v_reserva.solicitante_nombre,p_validacion)
    end,false
  ) then
    raise exception using errcode='22023',message='El nombre, ID o QR no corresponde a la reserva seleccionada.';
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
end $function$;
