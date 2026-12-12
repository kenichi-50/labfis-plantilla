create table public.reservas_devoluciones (
  id uuid primary key default gen_random_uuid(),
  reserva_id uuid unique references public.reservas(id) on delete set null,
  usuario_id uuid not null references public.reservas_usuarios(usuario_id),
  equipo_nombre text not null,
  codigo_inventario text not null,
  fin_previsto timestamptz not null,
  devuelto_en timestamptz not null,
  recibido_por uuid not null references auth.users(id),
  condicion text not null check (condicion in ('BUENO','MAL_ESTADO')),
  observaciones text not null check (char_length(observaciones) <= 1000),
  tardia boolean generated always as (devuelto_en > fin_previsto) stored,
  check (condicion <> 'MAL_ESTADO' or btrim(observaciones) <> '')
);

create table public.reservas_restricciones (
  id uuid primary key default gen_random_uuid(),
  devolucion_id uuid not null unique references public.reservas_devoluciones(id),
  usuario_id uuid not null references public.reservas_usuarios(usuario_id),
  hasta timestamptz not null check (isfinite(hasta)),
  aplicada_por uuid not null references auth.users(id),
  aplicada_en timestamptz not null default clock_timestamp(),
  levantada_por uuid references auth.users(id),
  levantada_en timestamptz,
  check ((levantada_en is null) = (levantada_por is null))
);

create index reservas_devoluciones_usuario_idx on public.reservas_devoluciones(usuario_id);
create index reservas_devoluciones_fecha_idx on public.reservas_devoluciones(devuelto_en desc);
create index reservas_restricciones_usuario_idx on public.reservas_restricciones(usuario_id,hasta desc)
  where levantada_en is null;
alter table public.reservas_devoluciones enable row level security;
alter table public.reservas_restricciones enable row level security;
revoke all on public.reservas_devoluciones, public.reservas_restricciones from public, anon, authenticated;

create function sigelab_conexion.registrar_devolucion(p_reserva_id uuid,p_codigo text,p_condicion text,p_observaciones text)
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

create function sigelab_conexion.restringir_por_devolucion(p_devolucion_id uuid,p_hasta date)
returns public.reservas_restricciones
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  devolucion public.reservas_devoluciones;
  restriccion public.reservas_restricciones;
begin
  if p_hasta is null or not isfinite(p_hasta) or p_hasta < (clock_timestamp() at time zone 'America/Guayaquil')::date then
    raise exception using errcode='22023', message='Escoge como último día de restricción hoy o una fecha posterior.';
  end if;
  select d.* into devolucion from public.reservas_devoluciones d where d.id=p_devolucion_id for update;
  if not found or (not devolucion.tardia and devolucion.condicion <> 'MAL_ESTADO') then
    raise exception using errcode='22023', message='Solo procede una restricción por devolución tardía o en mal estado.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(devolucion.usuario_id::text,9547));
  if exists(select 1 from public.reservas_restricciones x where x.devolucion_id=devolucion.id) then
    raise exception using errcode='22023', message='Esta devolución ya tiene una restricción registrada.';
  end if;
  insert into public.reservas_restricciones(devolucion_id,usuario_id,hasta,aplicada_por)
  values(devolucion.id,devolucion.usuario_id,((p_hasta+1)::timestamp at time zone 'America/Guayaquil'),actor)
  returning * into restriccion;
  insert into public.reservas_auditoria_admin(actor_id,accion,entidad_id,detalle)
  values(actor,'RESERVAS_RESTRINGIDAS',restriccion.id,jsonb_build_object('devolucion_id',devolucion.id,'hasta',p_hasta));
  return restriccion;
end;
$$;

create function sigelab_conexion.levantar_restriccion(p_id uuid)
returns public.reservas_restricciones
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  restriccion public.reservas_restricciones;
begin
  select x.* into restriccion from public.reservas_restricciones x where x.id=p_id;
  if not found then raise exception using errcode='22023', message='No se encontró la restricción.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(restriccion.usuario_id::text,9547));
  update public.reservas_restricciones x set levantada_en=clock_timestamp(),levantada_por=actor
  where x.id=p_id and x.levantada_en is null and x.hasta>clock_timestamp()
  returning * into restriccion;
  if not found then raise exception using errcode='22023', message='La restricción ya no está vigente.'; end if;
  insert into public.reservas_auditoria_admin(actor_id,accion,entidad_id,detalle)
  values(actor,'RESTRICCION_LEVANTADA',restriccion.id,jsonb_build_object('devolucion_id',restriccion.devolucion_id));
  return restriccion;
end;
$$;

create function sigelab_conexion.validar_usuario_restringido()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare limite timestamptz;
begin
  if new.estado <> 'ACTIVA' then return new; end if;
  if tg_op='UPDATE' then
    if new.usuario_id=old.usuario_id and new.equipo_id=old.equipo_id and new.inicio=old.inicio and new.fin<=old.fin then
      return new;
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.usuario_id::text,9547));
  select max(x.hasta) into limite from public.reservas_restricciones x
  where x.usuario_id=new.usuario_id and x.levantada_en is null and x.hasta>clock_timestamp();
  if limite is not null then
    raise exception using errcode='22023', message=format('Tu cuenta tiene restringidas las nuevas reservas y extensiones hasta el %s inclusive (hora de Ecuador).',
      to_char((limite at time zone 'America/Guayaquil')::date-1,'DD/MM/YYYY'));
  end if;
  return new;
end;
$$;
create trigger zz_reservas_restriccion before insert or update on public.reservas
for each row execute function sigelab_conexion.validar_usuario_restringido();

create function sigelab_conexion.listar_devoluciones(p_registradas boolean,p_busqueda text,p_pagina int)
returns table(devolucion_id uuid,reserva_id uuid,solicitante text,equipo text,codigo_inventario text,fin_previsto timestamptz,
  devuelto_en timestamptz,condicion text,observaciones text,tardia boolean,restriccion_id uuid,
  restringido_hasta date,restriccion_vigente boolean,total bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  if p_registradas is null or p_pagina is null or p_pagina<1 then
    raise exception using errcode='22023', message='Filtros de devolución inválidos.';
  end if;
  return query with filas as (
    select null::uuid as devolucion_id,r.id as reserva_id,r.solicitante_nombre as solicitante,
      e.nombre as equipo,a.codigo_inventario,r.fin as fin_previsto,
      null::timestamptz as devuelto_en,null::text as condicion,null::text as observaciones,
      r.fin<statement_timestamp() as tardia,null::uuid as restriccion_id,
      null::date as restringido_hasta,false as restriccion_vigente
    from public.reservas_entregas a join public.reservas r on r.id=a.reserva_id
    join public.reservas_equipos e on e.id=r.equipo_id
    where not p_registradas and r.estado='ACTIVA'
      and not exists(select 1 from public.reservas_devoluciones d where d.reserva_id=r.id)
    union all
    select d.id,d.reserva_id,u.nombre,d.equipo_nombre,d.codigo_inventario,d.fin_previsto,d.devuelto_en,d.condicion,
      d.observaciones,d.tardia,x.id,(x.hasta at time zone 'America/Guayaquil')::date-1,
      coalesce(x.levantada_en is null and x.hasta>statement_timestamp(),false)
    from public.reservas_devoluciones d join public.reservas_usuarios u on u.usuario_id=d.usuario_id
    left join public.reservas_restricciones x on x.devolucion_id=d.id
    where p_registradas
  )
  select f.*,count(*) over() from filas f
  where coalesce(btrim(p_busqueda),'')='' or strpos(lower(f.solicitante||' '||f.equipo||' '||f.codigo_inventario),lower(btrim(p_busqueda)))>0
  order by f.devuelto_en desc nulls last,f.fin_previsto,f.devolucion_id,f.reserva_id
  limit 20 offset ((p_pagina::bigint-1)*20);
end;
$$;

create function public.reservas_registrar_devolucion(p_reserva_id uuid,p_codigo text,p_condicion text,p_observaciones text)
returns public.reservas_devoluciones language sql security invoker set search_path = ''
as $$ select sigelab_conexion.registrar_devolucion(p_reserva_id,p_codigo,p_condicion,p_observaciones); $$;
create function public.reservas_restringir_por_devolucion(p_devolucion_id uuid,p_hasta date)
returns public.reservas_restricciones language sql security invoker set search_path = ''
as $$ select sigelab_conexion.restringir_por_devolucion(p_devolucion_id,p_hasta); $$;
create function public.reservas_levantar_restriccion(p_id uuid)
returns public.reservas_restricciones language sql security invoker set search_path = ''
as $$ select sigelab_conexion.levantar_restriccion(p_id); $$;
create function public.reservas_listar_devoluciones(p_registradas boolean,p_busqueda text,p_pagina int)
returns table(devolucion_id uuid,reserva_id uuid,solicitante text,equipo text,codigo_inventario text,fin_previsto timestamptz,
  devuelto_en timestamptz,condicion text,observaciones text,tardia boolean,restriccion_id uuid,
  restringido_hasta date,restriccion_vigente boolean,total bigint)
language sql stable security invoker set search_path = ''
as $$ select * from sigelab_conexion.listar_devoluciones(p_registradas,p_busqueda,p_pagina); $$;
revoke all on function sigelab_conexion.validar_usuario_restringido() from public, anon, authenticated;
revoke all on function sigelab_conexion.registrar_devolucion(uuid,text,text,text),
  sigelab_conexion.restringir_por_devolucion(uuid,date), sigelab_conexion.levantar_restriccion(uuid),
  sigelab_conexion.listar_devoluciones(boolean,text,int), public.reservas_registrar_devolucion(uuid,text,text,text),
  public.reservas_restringir_por_devolucion(uuid,date), public.reservas_levantar_restriccion(uuid),
  public.reservas_listar_devoluciones(boolean,text,int) from public, anon, authenticated;
grant execute on function sigelab_conexion.registrar_devolucion(uuid,text,text,text),
  sigelab_conexion.restringir_por_devolucion(uuid,date), sigelab_conexion.levantar_restriccion(uuid),
  sigelab_conexion.listar_devoluciones(boolean,text,int), public.reservas_registrar_devolucion(uuid,text,text,text),
  public.reservas_restringir_por_devolucion(uuid,date), public.reservas_levantar_restriccion(uuid),
  public.reservas_listar_devoluciones(boolean,text,int) to authenticated;
create or replace function sigelab_conexion.validar_duracion_y_entrega()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare regla public.reservas_reglas_tipo; limite integer; entrega_activa boolean; tipo_actual text;
begin
  if tg_op in ('UPDATE','DELETE') then
    entrega_activa := old.estado='ACTIVA' and old.fin > statement_timestamp() and exists (
      select 1 from public.reservas_entregas r where r.reserva_id=old.id
    ) and not exists (
      select 1 from public.reservas_devoluciones d where d.reserva_id=old.id
    );
    if tg_op='DELETE' then
      if entrega_activa then raise exception using errcode='22023', message='El equipo ya fue entregado y el préstamo aún está activo.'; end if;
      return old;
    end if;
    if entrega_activa and (new.estado <> 'ACTIVA' or new.inicio <> old.inicio or new.equipo_id <> old.equipo_id or new.fin < old.fin) then
      raise exception using errcode='22023', message='El equipo ya fue entregado. Solo se puede extender el horario mientras el préstamo esté activo.';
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
