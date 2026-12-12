create table public.reservas_tipos (
  id uuid not null unique default gen_random_uuid(),
  codigo text primary key check (codigo ~ '^[A-Z][A-Z0-9_]{0,39}$'),
  nombre text not null check (char_length(btrim(nombre)) between 1 and 100)
);
create table public.reservas_reglas_tipo (
  tipo text references public.reservas_tipos(codigo) on delete cascade,
  rol text check (rol in ('ESTUDIANTE','DOCENTE','PERSONAL','ADMINISTRADOR')),
  minutos_base integer not null check (minutos_base between 1 and 1439),
  minutos_extra integer not null default 0 check (minutos_extra >= 0 and minutos_base + minutos_extra <= 1439),
  primary key (tipo, rol)
);
insert into public.reservas_tipos(codigo,nombre) values
 ('PROYECTOR','Proyectores'),('LAPTOP','Laptops'),('CAMARA','Cámaras'),('CABLE','Cables'),('ADAPTADOR','Adaptadores');
insert into public.reservas_reglas_tipo(tipo,rol,minutos_base,minutos_extra)
select codigo, tipo_rol.rol, 120, tipo_rol.extra
from public.reservas_tipos cross join (values ('ESTUDIANTE',60),('DOCENTE',120)) tipo_rol(rol,extra);

alter table public.reservas_productos drop constraint reservas_productos_tipo_check,
  add constraint reservas_productos_tipo_fkey foreign key (tipo) references public.reservas_tipos(codigo);
alter table public.reservas_equipos drop constraint reservas_equipos_tipo_check,
  add constraint reservas_equipos_tipo_fkey foreign key (tipo) references public.reservas_tipos(codigo);

create table public.reservas_entregas (
  reserva_id uuid primary key references public.reservas(id) on delete cascade,
  codigo_inventario text not null,
  entregado_por uuid not null references auth.users(id),
  entregado_en timestamptz not null default clock_timestamp()
);
alter table public.reservas_tipos enable row level security;
alter table public.reservas_reglas_tipo enable row level security;
alter table public.reservas_entregas enable row level security;
revoke all on public.reservas_tipos, public.reservas_reglas_tipo, public.reservas_entregas from public, anon, authenticated;
grant select on public.reservas_tipos, public.reservas_reglas_tipo, public.reservas_entregas to authenticated;
create policy reservas_tipos_lectura on public.reservas_tipos for select to authenticated
  using ((select sigelab_privado.rol_actual()) is not null);
create policy reservas_reglas_tipo_lectura on public.reservas_reglas_tipo for select to authenticated
  using ((select sigelab_privado.rol_actual()) is not null);
create policy reservas_entregas_lectura on public.reservas_entregas for select to authenticated
  using ((select sigelab_privado.rol_actual()) in ('PERSONAL','ADMINISTRADOR'));

CREATE OR REPLACE FUNCTION public.gestion_guardar_producto(p_producto_id uuid, p_nombre text, p_tipo text, p_desde date, p_hasta date, p_roles text[], p_codigos text[], p_habilitado boolean DEFAULT true)
 RETURNS reservas_productos
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid; v_id uuid := coalesce(p_producto_id,gen_random_uuid()); v_codigos text[]; v_lower text[]; v_producto public.reservas_productos; v_codigo text;
begin
  v_actor := sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  if p_nombre is null or char_length(btrim(p_nombre)) not between 1 and 200 or p_tipo is null or not exists (select 1 from public.reservas_tipos t where t.codigo = p_tipo) or p_habilitado is null then
    raise exception using errcode='22023',message='Nombre o tipo de producto inválido.';
  end if;
  if (p_desde is null) <> (p_hasta is null) or not isfinite(p_desde) or not isfinite(p_hasta) or p_desde>p_hasta then
    raise exception using errcode='22023',message='Define una fecha inicial y final de disponibilidad válidas.';
  end if;
  if p_roles is null or cardinality(p_roles) not between 1 and 4 or array_position(p_roles,null) is not null or not(p_roles <@ array['ESTUDIANTE','DOCENTE','PERSONAL','ADMINISTRADOR']::text[]) then
    raise exception using errcode='22023',message='Selecciona al menos un rol válido para reservar.';
  end if;
  if p_codigos is null or cardinality(p_codigos) not between 1 and 500 or exists(select 1 from unnest(p_codigos) c where c is null or char_length(btrim(c)) not between 1 and 80) then
    raise exception using errcode='22023',message='Registra entre 1 y 500 códigos de inventario válidos.';
  end if;
  select array_agg(btrim(c) order by n),array_agg(lower(btrim(c)) order by n) into v_codigos,v_lower from unnest(p_codigos) with ordinality as x(c,n);
  if cardinality(v_lower)<>(select count(distinct c) from unnest(v_lower) c) then
    raise exception using errcode='22023',message='Los códigos de inventario no pueden repetirse.';
  end if;
  if p_producto_id is not null then
    perform 1 from public.reservas_productos where id=v_id for update;
    if not found then raise exception using errcode='22023',message='El producto ya no existe.'; end if;
  end if;
  if exists(select 1 from public.reservas_equipos e where lower(btrim(e.codigo_inventario))=any(v_lower) and e.producto_id<>v_id) then
    raise exception using errcode='22023',message='Un código de inventario ya pertenece a otro producto.';
  end if;
  -- No invalida reservas futuras ya confirmadas al retirar unidades, fechas o roles.
  if exists(select 1 from public.reservas r join public.reservas_equipos e on e.id=r.equipo_id where e.producto_id=v_id and r.estado='ACTIVA' and r.fin>now()
    and (not p_habilitado or not(lower(btrim(e.codigo_inventario))=any(v_lower)) or not(r.solicitante_rol=any(p_roles))
      or r.inicio<(p_desde::timestamp at time zone 'America/Guayaquil') or r.fin>((p_hasta+1)::timestamp at time zone 'America/Guayaquil'))) then
    raise exception using errcode='22023',message='El cambio afectaría reservas futuras activas. Conserva sus unidades, fechas y roles hasta que finalicen o se cancelen.';
  end if;
  insert into public.reservas_productos(id,nombre,tipo,habilitado,disponible_desde,disponible_hasta,roles_permitidos)
  values(v_id,btrim(p_nombre),p_tipo,p_habilitado,p_desde,p_hasta,p_roles)
  on conflict(id) do update set nombre=excluded.nombre,tipo=excluded.tipo,habilitado=excluded.habilitado,
    disponible_desde=excluded.disponible_desde,disponible_hasta=excluded.disponible_hasta,roles_permitidos=excluded.roles_permitidos,actualizado_en=clock_timestamp();
  -- Las unidades retiradas se deshabilitan; conservan identificador e historial.
  update public.reservas_equipos set habilitado=false where producto_id=v_id and not(lower(btrim(codigo_inventario))=any(v_lower));
  foreach v_codigo in array v_codigos loop
    update public.reservas_equipos set nombre=btrim(p_nombre),tipo=p_tipo,habilitado=true,codigo_inventario=v_codigo
      where producto_id=v_id and lower(btrim(codigo_inventario))=lower(v_codigo);
    if not found then insert into public.reservas_equipos(producto_id,codigo_inventario,nombre,tipo,habilitado) values(v_id,v_codigo,btrim(p_nombre),p_tipo,true); end if;
  end loop;
  select * into v_producto from public.reservas_productos where id=v_id;
  insert into public.reservas_auditoria_admin(actor_id,accion,entidad_id,detalle) values(v_actor,'PRODUCTO_GUARDADO',v_id,
    jsonb_build_object('cantidad',cardinality(v_codigos),'roles',p_roles,'desde',p_desde,'hasta',p_hasta,'habilitado',p_habilitado));
  return v_producto;
exception when unique_violation then
  raise exception using errcode='22023',message='Un código ya está registrado. Actualiza el catálogo antes de reintentar.';
end;
$function$;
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
    and not exists(select 1 from public.reservas r where r.equipo_id=e.id and r.estado='ACTIVA' and tstzrange(r.inicio,r.fin,'[)') && tstzrange(p_inicio,p_fin,'[)'))
  from public.reservas_equipos e join public.reservas_productos p on p.id=e.producto_id
  where (p_tipo is null or e.tipo=p_tipo) and (nullif(btrim(p_busqueda),'') is null or strpos(lower(e.nombre),lower(btrim(p_busqueda)))>0 or strpos(lower(e.codigo_inventario),lower(btrim(p_busqueda)))>0)
  order by e.nombre,e.codigo_inventario;
end;
$function$;
CREATE OR REPLACE FUNCTION sigelab_privado.validar_reserva_producto()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_producto public.reservas_productos; v_equipo public.reservas_equipos; v_rol text;
begin
  if new.estado<>'ACTIVA' then return new; end if;
  if tg_op = 'INSERT' then
    perform sigelab_privado.validar_periodo(new.inicio,new.fin);
  elsif not (old.estado = 'ACTIVA' and new.inicio = old.inicio and new.equipo_id = old.equipo_id
      and new.fin > old.fin and old.fin > statement_timestamp()) then
    perform sigelab_privado.validar_periodo(new.inicio,new.fin);
  end if;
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
$function$;

create function sigelab_conexion.guardar_tipo(p_codigo text, p_nombre text, p_reglas jsonb, p_nuevo boolean)
returns public.reservas_tipos
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  tipo public.reservas_tipos;
begin
  if p_nuevo is null or p_codigo is null or p_codigo !~ '^[A-Z][A-Z0-9_]{0,39}$'
    or p_nombre is null or char_length(btrim(p_nombre)) not between 1 and 100
    or jsonb_typeof(p_reglas) is distinct from 'array' then
    raise exception using errcode='22023', message='Revisa el nombre, código y límites del tipo de producto.';
  end if;
  if p_nuevo then
    insert into public.reservas_tipos(codigo,nombre) values(p_codigo,btrim(p_nombre)) returning * into tipo;
  else
    update public.reservas_tipos set nombre=btrim(p_nombre) where codigo=p_codigo returning * into tipo;
    if not found then raise exception using errcode='22023', message='El tipo de producto no existe.'; end if;
  end if;
  delete from public.reservas_reglas_tipo where reservas_reglas_tipo.tipo=p_codigo;
  insert into public.reservas_reglas_tipo(tipo,rol,minutos_base,minutos_extra)
  select p_codigo, r.rol, r.minutos_base, r.minutos_extra
  from jsonb_to_recordset(p_reglas) as r(rol text,minutos_base integer,minutos_extra integer);
  insert into public.reservas_auditoria_admin(actor_id,accion,entidad_id,detalle)
  values(actor,'TIPO_PRODUCTO_GUARDADO',tipo.id,jsonb_build_object('tipo',p_codigo,'reglas',p_reglas));
  return tipo;
exception
  when unique_violation then
    raise exception using errcode='22023', message='El código del tipo o un rol ya está registrado.';
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
    raise exception using errcode='22023', message='Los límites por rol deben expresarse en minutos válidos.';
end;
$$;

create function sigelab_conexion.validar_duracion_y_entrega()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare regla public.reservas_reglas_tipo; limite integer; entrega_activa boolean; tipo_actual text;
begin
  if tg_op in ('UPDATE','DELETE') then
    entrega_activa := old.estado='ACTIVA' and old.fin > statement_timestamp() and exists (
      select 1 from public.reservas_entregas r where r.reserva_id=old.id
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
create trigger z_reservas_duracion_entrega before insert or update or delete on public.reservas
for each row execute function sigelab_conexion.validar_duracion_y_entrega();

create function sigelab_conexion.extender(p_reserva_id uuid, p_fin timestamptz)
returns public.reservas
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := sigelab_privado.exigir_rol(array['ESTUDIANTE','DOCENTE','PERSONAL','ADMINISTRADOR']);
  reserva public.reservas;
begin
  select * into reserva from public.reservas where id=p_reserva_id and usuario_id=actor for update;
  if not found then raise exception using errcode='42501', message='Reserva inexistente o sin permiso para extenderla.'; end if;
  if reserva.estado <> 'ACTIVA' or reserva.fin <= statement_timestamp() or p_fin is null or not isfinite(p_fin)
    or p_fin <= reserva.fin or (p_fin at time zone 'America/Guayaquil')::date <> (reserva.inicio at time zone 'America/Guayaquil')::date then
    raise exception using errcode='22023', message='Elige un fin posterior para una reserva activa, dentro del mismo día de Ecuador.';
  end if;
  update public.reservas set fin=p_fin, actualizado_en=clock_timestamp() where id=reserva.id returning * into reserva;
  return reserva;
exception when exclusion_violation then
  raise exception using errcode='23P01', message='El equipo tiene otra reserva durante la extensión solicitada.';
end;
$$;

create function sigelab_conexion.confirmar_entrega(p_reserva_id uuid, p_codigo text)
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
  insert into public.reservas_entregas(reserva_id,codigo_inventario,entregado_por)
  values(reserva.id,codigo,actor) returning * into entrega;
  insert into public.reservas_auditoria_admin(actor_id,accion,entidad_id,detalle)
  values(actor,'EQUIPO_ENTREGADO',reserva.id,jsonb_build_object('equipo_id',reserva.equipo_id,'codigo',codigo));
  return entrega;
end;
$$;

create function public.gestion_guardar_tipo(p_codigo text,p_nombre text,p_reglas jsonb,p_nuevo boolean)
returns public.reservas_tipos language sql security invoker set search_path = ''
as $$ select sigelab_conexion.guardar_tipo(p_codigo,p_nombre,p_reglas,p_nuevo); $$;
create function public.reservas_extender(p_reserva_id uuid,p_fin timestamptz)
returns public.reservas language sql security invoker set search_path = ''
as $$ select sigelab_conexion.extender(p_reserva_id,p_fin); $$;
create function public.reservas_confirmar_entrega(p_reserva_id uuid,p_codigo text)
returns public.reservas_entregas language sql security invoker set search_path = ''
as $$ select sigelab_conexion.confirmar_entrega(p_reserva_id,p_codigo); $$;
revoke all on function sigelab_conexion.validar_duracion_y_entrega() from public, anon, authenticated;
revoke all on function sigelab_conexion.guardar_tipo(text,text,jsonb,boolean), sigelab_conexion.extender(uuid,timestamptz),
  sigelab_conexion.confirmar_entrega(uuid,text), public.gestion_guardar_tipo(text,text,jsonb,boolean),
  public.reservas_extender(uuid,timestamptz), public.reservas_confirmar_entrega(uuid,text) from public, anon, authenticated;
grant execute on function sigelab_conexion.guardar_tipo(text,text,jsonb,boolean), sigelab_conexion.extender(uuid,timestamptz),
  sigelab_conexion.confirmar_entrega(uuid,text), public.gestion_guardar_tipo(text,text,jsonb,boolean),
  public.reservas_extender(uuid,timestamptz), public.reservas_confirmar_entrega(uuid,text) to authenticated;
notify pgrst, 'reload schema';
