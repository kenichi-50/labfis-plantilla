create table sigelab_privado.configuracion_reservas (
  unica boolean primary key default true check (unica),
  minutos_bloqueo integer not null check (minutos_bloqueo > 0)
);
alter table sigelab_privado.configuracion_reservas enable row level security;
revoke all on sigelab_privado.configuracion_reservas from public, anon, authenticated;
insert into sigelab_privado.configuracion_reservas (minutos_bloqueo) values (360);

alter table public.reservas
  add column minutos_bloqueo integer not null default 0 check (minutos_bloqueo >= 0),
  add column creada_por uuid references public.usuarios(id) on delete set null;
update public.reservas set minutos_bloqueo = 360 where bloqueo_anticipado;

create function sigelab_privado.minutos_bloqueo_reservas()
returns integer language sql stable set search_path = '' as $$
  select minutos_bloqueo from sigelab_privado.configuracion_reservas where unica
$$;

create function sigelab_privado.fin_bloqueo(p_inicio timestamptz, p_fin timestamptz, p_minutos integer)
returns timestamptz language sql immutable set search_path = '' as $$
  select greatest(p_fin, p_inicio + make_interval(mins => p_minutos))
$$;

CREATE OR REPLACE FUNCTION sigelab_privado.fin_ocupacion(r reservas)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case
    -- La interfaz y la validación permiten reservar desde el minuto actual.
    when r.liberado_en is not null then date_trunc('minute', r.liberado_en)
    when r.estado = 'ACTIVA' and b.fin <= statement_timestamp() then 'infinity'::timestamptz
    else b.fin
  end
  from (select sigelab_privado.fin_bloqueo(r.inicio, r.fin, r.minutos_bloqueo) as fin) b
$function$;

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
begin
  if tg_op='INSERT' then
    new.liberado_en := null;
    new.creada_por := auth.uid();
    new.bloqueo_anticipado := new.inicio > date_trunc('minute',statement_timestamp());
    new.minutos_bloqueo := case when new.bloqueo_anticipado then sigelab_privado.minutos_bloqueo_reservas() else 0 end;
  end if;
  if new.estado='CANCELADA' then return new; end if;
  if tg_op='UPDATE' then
    if new.producto_id is distinct from old.producto_id or new.usuario_id is distinct from old.usuario_id then
      raise exception using errcode='22023',message='El producto y el solicitante de la reserva son inmutables.';
    end if;
    if new.inicio is distinct from old.inicio then
      new.bloqueo_anticipado := new.inicio > date_trunc('minute',statement_timestamp());
      new.minutos_bloqueo := case when new.bloqueo_anticipado then sigelab_privado.minutos_bloqueo_reservas() else 0 end;
    else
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
        then sigelab_privado.minutos_bloqueo_reservas() else 0 end))>0
  from public.reservas_equipos e join public.reservas_productos p on p.id=e.producto_id
  where v_rol=any(p.roles_permitidos) and (p_tipo is null or e.tipo=p_tipo) and (nullif(btrim(p_busqueda),'') is null or strpos(lower(e.nombre),lower(btrim(p_busqueda)))>0 or strpos(lower(e.codigo_inventario),lower(btrim(p_busqueda)))>0)
  order by e.nombre,e.codigo_inventario;
end;
$function$;

drop function sigelab_privado.fin_bloqueo(timestamptz,timestamptz,boolean);

create function sigelab_conexion.configuracion_bloqueo_reservas()
returns integer language plpgsql stable security definer set search_path = '' as $$
begin
  if not (sigelab_privado.tiene_modulo('reservas') or sigelab_privado.tiene_modulo('gestion')) then
    raise exception using errcode='42501',message='Tu cuenta no tiene acceso a la configuración de reservas.';
  end if;
  return sigelab_privado.minutos_bloqueo_reservas();
end
$$;

create function sigelab_conexion.guardar_bloqueo_reservas(p_minutos integer, p_anterior integer)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  perform sigelab_privado.exigir_rol_en_modulo(array['ADMINISTRADOR'],'gestion');
  if p_minutos is null or p_minutos < 1 then
    raise exception using errcode='22023',message='Ingresa una duración de bloqueo mayor que cero.';
  end if;
  update sigelab_privado.configuracion_reservas set minutos_bloqueo = p_minutos
  where unica and minutos_bloqueo = p_anterior;
  if not found then
    raise exception using errcode='40001',message='La duración cambió. Actualiza la configuración antes de guardar.';
  end if;
  return p_minutos;
end
$$;

create function sigelab_conexion.buscar_usuarios_reserva_inmediata(p_busqueda text, p_pagina integer)
returns table(usuario_id uuid, nombre text, rol text, codigo text, total bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_busqueda text := lower(btrim(coalesce(p_busqueda,'')));
begin
  perform sigelab_privado.exigir_rol_en_modulo(array['PERSONAL','ADMINISTRADOR'],'gestion');
  if v_busqueda = '' then return; end if;
  return query
    select p.usuario_id,p.nombre,p.rol,u.codigo_unico,count(*) over()
    from public.reservas_usuarios p join public.usuarios u on u.id=p.usuario_id
    where p.autorizado and u.estado='ACTIVO'
      and (strpos(lower(p.nombre),v_busqueda)>0 or strpos(lower(u.codigo_unico),v_busqueda)>0)
    order by p.nombre,p.usuario_id
    limit 10 offset ((greatest(coalesce(p_pagina,1),1)::bigint-1)*10);
end
$$;

create function sigelab_conexion.productos_reserva_inmediata(p_usuario_id uuid, p_minutos integer)
returns table(producto_id uuid, nombre text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_inicio timestamptz := date_trunc('minute',statement_timestamp());
  v_fin timestamptz := v_inicio + make_interval(mins => p_minutos);
begin
  perform sigelab_privado.exigir_rol_en_modulo(array['PERSONAL','ADMINISTRADOR'],'gestion');
  if p_minutos is null or p_minutos < 1 then
    raise exception using errcode='22023',message='Ingresa una duración de préstamo mayor que cero.';
  end if;
  return query
    select p.id,p.nombre
    from public.reservas_usuarios u join public.usuarios cuenta on cuenta.id=u.usuario_id
    join public.rol_productos rp on rp.id_rol=u.rol and rp.estado='ACTIVO'
    join public.reservas_productos p on p.id=rp.id_producto
    left join public.reservas_reglas_tipo regla on regla.tipo=p.tipo and regla.rol=u.rol
    where u.usuario_id=p_usuario_id and u.autorizado and cuenta.estado='ACTIVO'
      and p.habilitado and (regla.minutos_base is null or p_minutos<=regla.minutos_base)
      and (rp.disponible_desde is null or v_inicio >= (rp.disponible_desde::timestamp at time zone 'America/Guayaquil'))
      and (rp.disponible_hasta is null or v_fin <= ((rp.disponible_hasta+1)::timestamp at time zone 'America/Guayaquil'))
      and not exists (select 1 from public.reservas_restricciones x
        where x.usuario_id=u.usuario_id and x.levantada_en is null and x.hasta>statement_timestamp())
      and sigelab_privado.cupo_producto(p.id,v_inicio,v_fin)>0
    order by p.nombre,p.id;
end
$$;

create function sigelab_conexion.crear_reserva_inmediata(
  p_usuario_id uuid, p_producto_id uuid, p_minutos integer, p_actividad text
) returns public.reservas
language plpgsql security definer set search_path = '' as $$
declare
  v_inicio timestamptz := date_trunc('minute',statement_timestamp());
  v_reserva public.reservas;
begin
  perform sigelab_privado.exigir_rol_en_modulo(array['PERSONAL','ADMINISTRADOR'],'gestion');
  if p_minutos is null or p_minutos < 1 then
    raise exception using errcode='22023',message='Ingresa una duración de préstamo mayor que cero.';
  end if;
  if p_actividad is null or char_length(btrim(p_actividad)) not between 1 and 500 then
    raise exception using errcode='22023',message='La actividad debe tener entre 1 y 500 caracteres.';
  end if;

  insert into public.reservas(usuario_id,producto_id,solicitante_nombre,solicitante_rol,actividad,inicio,fin)
  select u.usuario_id,p_producto_id,u.nombre,u.rol,btrim(p_actividad),v_inicio,v_inicio+make_interval(mins => p_minutos)
  from public.reservas_usuarios u where u.usuario_id=p_usuario_id and u.autorizado
  returning * into v_reserva;
  if not found then
    raise exception using errcode='42501',message='La cuenta seleccionada no está autorizada para reservar.';
  end if;
  return v_reserva;
end
$$;

create function public.reservas_configuracion_bloqueo()
returns integer language sql stable security invoker set search_path = '' as $$
  select sigelab_conexion.configuracion_bloqueo_reservas()
$$;

create function public.admin_guardar_bloqueo_reservas(p_minutos integer, p_anterior integer)
returns integer language sql security invoker set search_path = '' as $$
  select sigelab_conexion.guardar_bloqueo_reservas(p_minutos,p_anterior)
$$;

create function public.gestion_buscar_usuarios_reserva_inmediata(p_busqueda text, p_pagina integer)
returns table(usuario_id uuid, nombre text, rol text, codigo text, total bigint)
language sql stable security invoker set search_path = '' as $$
  select * from sigelab_conexion.buscar_usuarios_reserva_inmediata(p_busqueda,p_pagina)
$$;

create function public.gestion_productos_reserva_inmediata(p_usuario_id uuid, p_minutos integer)
returns table(producto_id uuid, nombre text)
language sql stable security invoker set search_path = '' as $$
  select * from sigelab_conexion.productos_reserva_inmediata(p_usuario_id,p_minutos)
$$;

create function public.gestion_crear_reserva_inmediata(p_usuario_id uuid, p_producto_id uuid, p_minutos integer, p_actividad text)
returns public.reservas language sql security invoker set search_path = '' as $$
  select * from sigelab_conexion.crear_reserva_inmediata(p_usuario_id,p_producto_id,p_minutos,p_actividad)
$$;

revoke all on function sigelab_privado.minutos_bloqueo_reservas(), sigelab_privado.fin_bloqueo(timestamptz,timestamptz,integer) from public, anon, authenticated;

revoke all on function public.reservas_configuracion_bloqueo(),
  sigelab_conexion.configuracion_bloqueo_reservas(),
  public.admin_guardar_bloqueo_reservas(integer,integer),
  sigelab_conexion.guardar_bloqueo_reservas(integer,integer),
  public.gestion_buscar_usuarios_reserva_inmediata(text,integer),
  sigelab_conexion.buscar_usuarios_reserva_inmediata(text,integer),
  public.gestion_productos_reserva_inmediata(uuid,integer),
  sigelab_conexion.productos_reserva_inmediata(uuid,integer),
  public.gestion_crear_reserva_inmediata(uuid,uuid,integer,text),
  sigelab_conexion.crear_reserva_inmediata(uuid,uuid,integer,text)
from public, anon, authenticated;
grant execute on function public.reservas_configuracion_bloqueo(),
  sigelab_conexion.configuracion_bloqueo_reservas(),
  public.admin_guardar_bloqueo_reservas(integer,integer),
  sigelab_conexion.guardar_bloqueo_reservas(integer,integer),
  public.gestion_buscar_usuarios_reserva_inmediata(text,integer),
  sigelab_conexion.buscar_usuarios_reserva_inmediata(text,integer),
  public.gestion_productos_reserva_inmediata(uuid,integer),
  sigelab_conexion.productos_reserva_inmediata(uuid,integer),
  public.gestion_crear_reserva_inmediata(uuid,uuid,integer,text),
  sigelab_conexion.crear_reserva_inmediata(uuid,uuid,integer,text)
to authenticated;
