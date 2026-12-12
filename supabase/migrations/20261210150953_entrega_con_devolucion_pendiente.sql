create or replace function sigelab_conexion.confirmar_entrega(p_reserva_id uuid, p_codigo text)
returns public.reservas_entregas
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  reserva public.reservas;
  codigo text;
  entrega public.reservas_entregas;
begin
  select * into reserva from public.reservas where id=p_reserva_id for update;
  if not found or reserva.estado <> 'ACTIVA' then
    raise exception using errcode='22023', message='La reserva no existe o no está activa.';
  end if;
  select codigo_inventario into codigo from public.reservas_equipos where id=reserva.equipo_id for share;
  if p_codigo is null or lower(btrim(p_codigo)) <> lower(btrim(codigo)) then
    raise exception using errcode='22023', message='El código escaneado no corresponde al equipo reservado.';
  end if;
  select * into entrega from public.reservas_entregas where reserva_id=reserva.id;
  if found then return entrega; end if;
  if reserva.inicio > statement_timestamp() or reserva.fin <= statement_timestamp() then
    raise exception using errcode='22023', message='Confirma la entrega dentro del horario de la reserva.';
  end if;
  -- Serializa entregas y devoluciones de la misma unidad.
  perform pg_advisory_xact_lock(hashtextextended(reserva.equipo_id::text,89102));
  if exists (
    select 1 from public.reservas_entregas a
    join public.reservas anterior on anterior.id=a.reserva_id
    where anterior.equipo_id=reserva.equipo_id and anterior.id<>reserva.id
      and not exists(select 1 from public.reservas_devoluciones d where d.reserva_id=a.reserva_id)
  ) then
    raise exception using errcode='22023', message='El equipo sigue pendiente de devolución de un préstamo anterior. La reserva mantiene su horario; registra la devolución antes de confirmar esta entrega.';
  end if;
  insert into public.reservas_entregas(reserva_id,codigo_inventario,entregado_por)
  values(reserva.id,codigo,actor) returning * into entrega;
  insert into public.reservas_auditoria_admin(actor_id,accion,entidad_id,detalle)
  values(actor,'EQUIPO_ENTREGADO',reserva.id,jsonb_build_object('equipo_id',reserva.equipo_id,'codigo',codigo));
  return entrega;
end;
$$;

create or replace function sigelab_conexion.registrar_devolucion(p_reserva_id uuid,p_codigo text,p_condicion text,p_observaciones text)
returns public.reservas_devoluciones
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  reserva public.reservas;
  entrega public.reservas_entregas;
  devolucion public.reservas_devoluciones;
  nombre_equipo text;
  observaciones_limpias text := btrim(coalesce(p_observaciones,''));
begin
  select r.* into reserva from public.reservas r where r.id=p_reserva_id for update;
  if not found or reserva.estado <> 'ACTIVA' then
    raise exception using errcode='22023', message='La reserva no existe o no está activa.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(reserva.equipo_id::text,89102));
  select e.* into entrega from public.reservas_entregas e where e.reserva_id=reserva.id;
  if not found then raise exception using errcode='22023', message='Primero registra la entrega del equipo.'; end if;
  if p_codigo is null or lower(btrim(p_codigo)) <> lower(btrim(entrega.codigo_inventario)) then
    raise exception using errcode='22023', message='La etiqueta escaneada no corresponde a la unidad entregada.';
  end if;

  select d.* into devolucion from public.reservas_devoluciones d where d.reserva_id=reserva.id;
  if found then return devolucion; end if;
  if p_condicion is null or p_condicion not in ('BUENO','MAL_ESTADO')
    or char_length(observaciones_limpias)>1000 or (p_condicion='MAL_ESTADO' and observaciones_limpias='') then
    raise exception using errcode='22023', message='Selecciona el estado del equipo y describe los daños si corresponde.';
  end if;

  select e.nombre into strict nombre_equipo from public.reservas_equipos e where e.id=reserva.equipo_id;
  insert into public.reservas_devoluciones(reserva_id,usuario_id,equipo_nombre,codigo_inventario,fin_previsto,devuelto_en,recibido_por,condicion,observaciones)
  values(reserva.id,reserva.usuario_id,nombre_equipo,entrega.codigo_inventario,reserva.fin,clock_timestamp(),actor,p_condicion,observaciones_limpias)
  returning * into devolucion;
  insert into public.reservas_auditoria_admin(actor_id,accion,entidad_id,detalle)
  values(actor,'EQUIPO_DEVUELTO',reserva.id,jsonb_build_object('devolucion_id',devolucion.id,'codigo',devolucion.codigo_inventario,
    'condicion',devolucion.condicion,'tardia',devolucion.tardia,'devuelto_en',devolucion.devuelto_en));
  return devolucion;
end;
$$;

create or replace function sigelab_conexion.validar_duracion_y_entrega()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare regla public.reservas_reglas_tipo; limite integer; entrega_activa boolean; tipo_actual text;
begin
  if tg_op in ('UPDATE','DELETE') then
    entrega_activa := old.estado='ACTIVA' and exists (
      select 1 from public.reservas_entregas r where r.reserva_id=old.id
    ) and not exists (
      select 1 from public.reservas_devoluciones d where d.reserva_id=old.id
    );
    if tg_op='DELETE' then
      if entrega_activa then raise exception using errcode='22023', message='El equipo está pendiente de devolución. Registra la devolución antes de eliminar la reserva.'; end if;
      return old;
    end if;
    if entrega_activa and (new.estado <> 'ACTIVA' or new.inicio <> old.inicio or new.equipo_id <> old.equipo_id or new.fin < old.fin) then
      raise exception using errcode='22023', message='El equipo está pendiente de devolución. Solo se puede extender una reserva todavía vigente.';
    end if;
    if (new.equipo_id,new.inicio,new.fin,new.solicitante_rol) is not distinct from (old.equipo_id,old.inicio,old.fin,old.solicitante_rol) then
      return new;
    end if;
  end if;
  if new.estado <> 'ACTIVA' then return new; end if;
  select e.tipo into tipo_actual from public.reservas_equipos e where e.id=new.equipo_id;
  perform 1 from public.reservas_tipos t where t.codigo=tipo_actual for share;
  select * into regla from public.reservas_reglas_tipo r where r.tipo=tipo_actual and r.rol=new.solicitante_rol;
  if not found then return new; end if;
  limite := regla.minutos_base;
  if tg_op='UPDATE' then
    if old.estado='ACTIVA' and new.inicio=old.inicio and new.equipo_id=old.equipo_id then
      limite := limite + regla.minutos_extra;
    end if;
  end if;
  if new.fin-new.inicio > make_interval(mins=>limite) then
    raise exception using errcode='22023', message=format('El límite para este tipo de producto y rol es de %s minutos para esta operación.',limite);
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';
