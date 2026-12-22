-- Conserva el valor vigente al inicializar los cuatro roles.
alter table sigelab_privado.configuracion_reservas
  add column id_rol text references public.roles(id);
update sigelab_privado.configuracion_reservas set id_rol='ADMINISTRADOR';
alter table sigelab_privado.configuracion_reservas drop column unica, add primary key (id_rol);
insert into sigelab_privado.configuracion_reservas(id_rol,minutos_bloqueo)
select r.id,c.minutos_bloqueo from public.roles r
cross join sigelab_privado.configuracion_reservas c
where c.id_rol='ADMINISTRADOR' and r.id<>'ADMINISTRADOR';

create function sigelab_privado.minutos_bloqueo_reservas(p_rol text)
returns integer language sql stable set search_path = '' as $$
  select c.minutos_bloqueo from sigelab_privado.configuracion_reservas c where c.id_rol=p_rol
$$;
revoke all on function sigelab_privado.minutos_bloqueo_reservas(text) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION sigelab_privado.validar_cupo_reserva()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tipo text;
  v_rol text;
  v_restriccion timestamptz;
  v_recalcular boolean := tg_op='INSERT';
begin
  if tg_op='INSERT' then
    new.liberado_en := null;
    new.creada_por := auth.uid();
  end if;
  if new.estado='CANCELADA' then return new; end if;
  if tg_op='UPDATE' then
    if new.producto_id is distinct from old.producto_id or new.usuario_id is distinct from old.usuario_id then
      raise exception using errcode='22023',message='El producto y el solicitante de la reserva son inmutables.';
    end if;
    v_recalcular := new.inicio is distinct from old.inicio;
    if not v_recalcular then
      new.bloqueo_anticipado := old.bloqueo_anticipado;
      new.minutos_bloqueo := old.minutos_bloqueo;
    end if;
    if old.liberado_en is not null
       and (new.inicio,new.fin) is distinct from (old.inicio,old.fin) then
      raise exception using errcode='22023',message='El equipo ya fue devuelto. Crea una nueva reserva.';
    end if;
    if (new.estado,new.equipo_id,new.inicio,new.fin) is not distinct from (old.estado,old.equipo_id,old.inicio,old.fin) then
      return new;
    end if;
  end if;
  select tipo into v_tipo from public.reservas_productos
    where id=new.producto_id and habilitado for share;
  if not found then raise exception using errcode='22023',message='El producto no está habilitado.'; end if;
  select u.id_rol into v_rol from public.usuarios u where u.id=new.usuario_id and u.estado='ACTIVO';
  if v_rol is null or not exists (
    select 1 from public.rol_productos rp where rp.id_producto=new.producto_id and rp.id_rol=v_rol
      and rp.estado='ACTIVO'
      and (rp.disponible_desde is null or new.inicio >= (rp.disponible_desde::timestamp at time zone 'America/Guayaquil'))
      and (rp.disponible_hasta is null or new.fin <= ((rp.disponible_hasta+1)::timestamp at time zone 'America/Guayaquil'))
  ) then
    raise exception using errcode='42501',message='El producto no está disponible para el rol y período solicitados.';
  end if;
  if v_recalcular then
    new.bloqueo_anticipado := new.inicio > date_trunc('minute',statement_timestamp());
    new.minutos_bloqueo := case when new.bloqueo_anticipado
      then sigelab_privado.minutos_bloqueo_reservas(v_rol) else 0 end;
  end if;
  if new.estado='PENDIENTE' then
    perform sigelab_privado.validar_periodo(new.inicio,new.fin);
    if exists (select 1 from public.reservas_reglas_tipo
      where tipo=v_tipo and rol=v_rol and new.fin-new.inicio > make_interval(mins=>minutos_base)) then
      raise exception using errcode='22023',message='El período supera la duración inicial para este rol y tipo de producto.';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(new.usuario_id::text,9547));
    select max(hasta) into v_restriccion from public.reservas_restricciones
      where usuario_id=new.usuario_id and levantada_en is null and hasta>clock_timestamp();
    if v_restriccion is not null then
      raise exception using errcode='22023',message='La cuenta tiene una restricción de reservas vigente.';
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.producto_id::text,642931));
  -- Confirmar mantiene el cupo ya apartado. La exclusión de unidades valida la asignación.
  if tg_op='UPDATE' and old.estado='PENDIENTE' and new.estado='ACTIVA'
     and (old.inicio,old.fin)=(new.inicio,new.fin) then
    return new;
  end if;
  if sigelab_privado.cupo_producto(new.producto_id,new.inicio,
    sigelab_privado.fin_bloqueo(new.inicio,new.fin,new.minutos_bloqueo),new.id)<1 then
    raise exception using errcode='23P01',message='El producto ya no tiene cupo durante todo el período.';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.reservas_disponibilidad(p_inicio timestamp with time zone, p_fin timestamp with time zone, p_tipo text DEFAULT NULL::text, p_busqueda text DEFAULT NULL::text)
 RETURNS TABLE(equipo_id uuid, codigo_inventario text, nombre text, tipo text, habilitado boolean, disponible boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_rol text;
begin
  perform sigelab_privado.exigir_rol(array['ESTUDIANTE','DOCENTE','PERSONAL','ADMINISTRADOR']);
  perform sigelab_privado.validar_periodo(p_inicio,p_fin);
  v_rol := sigelab_privado.rol_actual();
  if p_tipo is not null and not exists (select 1 from public.reservas_tipos t where t.codigo = p_tipo) then raise exception using errcode='22023',message='Tipo de equipo inválido.'; end if;
  return query select e.id,e.codigo_inventario,e.nombre,e.tipo,e.habilitado and p.habilitado,
    e.habilitado and p.habilitado and v_rol=any(p.roles_permitidos)
    and (p.disponible_desde is null or p_inicio>=(p.disponible_desde::timestamp at time zone 'America/Guayaquil'))
    and (p.disponible_hasta is null or p_fin<=((p.disponible_hasta+1)::timestamp at time zone 'America/Guayaquil'))
    and not exists(select 1 from public.reservas_reglas_tipo regla where regla.tipo=e.tipo and regla.rol=v_rol and p_fin-p_inicio > make_interval(mins=>regla.minutos_base))
    and sigelab_privado.cupo_producto(p.id,p_inicio,
      sigelab_privado.fin_bloqueo(p_inicio,p_fin,case when p_inicio>date_trunc('minute',statement_timestamp())
        then sigelab_privado.minutos_bloqueo_reservas(v_rol) else 0 end))>0
  from public.reservas_equipos e join public.reservas_productos p on p.id=e.producto_id
  where v_rol=any(p.roles_permitidos) and (p_tipo is null or e.tipo=p_tipo) and (nullif(btrim(p_busqueda),'') is null or strpos(lower(e.nombre),lower(btrim(p_busqueda)))>0 or strpos(lower(e.codigo_inventario),lower(btrim(p_busqueda)))>0)
  order by e.nombre,e.codigo_inventario;
end;
$function$;

CREATE OR REPLACE FUNCTION sigelab_conexion.configuracion_bloqueo_reservas()
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (sigelab_privado.tiene_modulo('reservas') or sigelab_privado.tiene_modulo('gestion')) then
    raise exception using errcode='42501',message='Tu cuenta no tiene acceso a la configuración de reservas.';
  end if;
  return sigelab_privado.minutos_bloqueo_reservas(sigelab_privado.rol_actual());
end
$function$;

create function sigelab_conexion.bloqueos_reservas_por_rol()
returns table(rol text, minutos integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform sigelab_privado.exigir_rol_en_modulo(array['ADMINISTRADOR'],'gestion');
  return query select c.id_rol,c.minutos_bloqueo
    from sigelab_privado.configuracion_reservas c order by c.id_rol;
end
$$;

create function sigelab_conexion.guardar_bloqueo_reservas(p_rol text,p_minutos integer,p_anterior integer)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  perform sigelab_privado.exigir_rol_en_modulo(array['ADMINISTRADOR'],'gestion');
  if p_minutos is null or p_minutos < 1 then
    raise exception using errcode='22023',message='Ingresa una duración de bloqueo mayor que cero.';
  end if;
  update sigelab_privado.configuracion_reservas set minutos_bloqueo=p_minutos
  where id_rol=p_rol and minutos_bloqueo=p_anterior;
  if not found then
    raise exception using errcode='40001',message='La configuración del rol cambió. Actualiza antes de guardar.';
  end if;
  return p_minutos;
end
$$;

create function public.admin_bloqueos_reservas_por_rol()
returns table(rol text,minutos integer)
language sql stable security invoker set search_path = '' as $$
  select * from sigelab_conexion.bloqueos_reservas_por_rol()
$$;

create function public.admin_guardar_bloqueo_reservas(p_rol text,p_minutos integer,p_anterior integer)
returns integer language sql security invoker set search_path = '' as $$
  select sigelab_conexion.guardar_bloqueo_reservas(p_rol,p_minutos,p_anterior)
$$;

revoke all on function sigelab_conexion.bloqueos_reservas_por_rol(), public.admin_bloqueos_reservas_por_rol(),
  sigelab_conexion.guardar_bloqueo_reservas(text,integer,integer), public.admin_guardar_bloqueo_reservas(text,integer,integer)
from public,anon,authenticated;
grant execute on function sigelab_conexion.bloqueos_reservas_por_rol(), public.admin_bloqueos_reservas_por_rol(),
  sigelab_conexion.guardar_bloqueo_reservas(text,integer,integer), public.admin_guardar_bloqueo_reservas(text,integer,integer)
to authenticated;

drop function public.admin_guardar_bloqueo_reservas(integer,integer);
drop function sigelab_conexion.guardar_bloqueo_reservas(integer,integer);
drop function sigelab_privado.minutos_bloqueo_reservas();
