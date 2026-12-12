
create table public.roles (
  id text primary key,
  nombre text not null
);
insert into public.roles values
 ('ESTUDIANTE','Estudiante'),('DOCENTE','Docente'),
 ('PERSONAL','Personal de laboratorio'),('ADMINISTRADOR','Administrador');

create table public.usuarios (
  id uuid primary key references auth.users(id) on delete cascade,
  codigo_unico text not null unique check (btrim(codigo_unico) <> ''),
  nombres text,
  apellidos text,
  correo text,
  id_rol text references public.roles(id),
  estado text not null check (estado in ('PENDIENTE','ACTIVO','INACTIVO')),
  creado_en timestamptz not null default now(),
  ultimo_acceso timestamptz,
  modificado_en timestamptz not null default now()
);
insert into public.usuarios (id,codigo_unico,nombres,correo,id_rol,estado,creado_en,ultimo_acceso)
select a.id,a.id::text,u.nombre,a.email,u.rol,
  case when u.autorizado then 'ACTIVO' when u.usuario_id is null then 'PENDIENTE' else 'INACTIVO' end,
  coalesce(a.created_at,now()),a.last_sign_in_at
from auth.users a left join public.reservas_usuarios u on u.usuario_id=a.id;

create function sigelab_privado.sincronizar_usuario_auth() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.usuarios (id,codigo_unico,correo,estado,creado_en,ultimo_acceso)
  values (new.id,new.id::text,new.email,'PENDIENTE',coalesce(new.created_at,now()),new.last_sign_in_at)
  on conflict (id) do update set correo=excluded.correo,ultimo_acceso=excluded.ultimo_acceso,
    modificado_en=now();
  return new;
end $$;
revoke all on function sigelab_privado.sincronizar_usuario_auth() from public,anon,authenticated;
create trigger labfis_sincronizar_usuario_auth
after insert or update of email,last_sign_in_at on auth.users
for each row execute function sigelab_privado.sincronizar_usuario_auth();

create function sigelab_privado.sincronizar_perfil_reservas() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' then
    update public.usuarios set estado='INACTIVO',id_rol=null,modificado_en=now() where id=old.usuario_id;
    return old;
  end if;
  update public.usuarios set nombres=new.nombre,id_rol=new.rol,
    estado=case when new.autorizado then 'ACTIVO' else 'INACTIVO' end,modificado_en=now()
  where id=new.usuario_id;
  return new;
end $$;
revoke all on function sigelab_privado.sincronizar_perfil_reservas() from public,anon,authenticated;
create trigger sincronizar_perfil_reservas after insert or update or delete on public.reservas_usuarios
for each row execute function sigelab_privado.sincronizar_perfil_reservas();

alter table public.reservas_equipos add column modificado_en timestamptz not null default now(),
  add constraint reservas_equipos_id_producto_unique unique (id,producto_id);
create function sigelab_privado.tocar_unidad() returns trigger language plpgsql set search_path='' as $$
begin new.modificado_en:=clock_timestamp(); return new; end $$;
revoke all on function sigelab_privado.tocar_unidad() from public,anon,authenticated;
create trigger tocar_unidad before update on public.reservas_equipos
for each row execute function sigelab_privado.tocar_unidad();

create table public.rol_productos (
  id_rol text not null references public.roles(id),
  id_producto uuid not null references public.reservas_productos(id) on delete cascade,
  estado text not null check (estado in ('ACTIVO','INACTIVO')),
  disponible_desde date,
  disponible_hasta date,
  creado_en timestamptz not null default now(),
  modificado_en timestamptz not null default now(),
  primary key (id_rol,id_producto),
  check (disponible_hasta >= disponible_desde)
);
create index rol_productos_producto_idx on public.rol_productos(id_producto);
insert into public.rol_productos(id_rol,id_producto,estado,disponible_desde,disponible_hasta,creado_en,modificado_en)
select rol,p.id,case when p.habilitado then 'ACTIVO' else 'INACTIVO' end,
 p.disponible_desde,p.disponible_hasta,p.creado_en,p.actualizado_en
from public.reservas_productos p cross join lateral unnest(p.roles_permitidos) as x(rol);

create function sigelab_privado.sincronizar_rol_productos() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.rol_productos set estado='INACTIVO',modificado_en=now()
  where id_producto=new.id and not (id_rol=any(new.roles_permitidos)) and estado<>'INACTIVO';
  insert into public.rol_productos(id_rol,id_producto,estado,disponible_desde,disponible_hasta)
  select rol,new.id,case when new.habilitado then 'ACTIVO' else 'INACTIVO' end,
    new.disponible_desde,new.disponible_hasta from unnest(new.roles_permitidos) as x(rol)
  on conflict (id_rol,id_producto) do update set estado=excluded.estado,
    disponible_desde=excluded.disponible_desde,disponible_hasta=excluded.disponible_hasta,modificado_en=now();
  return new;
end $$;
revoke all on function sigelab_privado.sincronizar_rol_productos() from public,anon,authenticated;
create trigger sincronizar_rol_productos after insert or update of habilitado,roles_permitidos,disponible_desde,disponible_hasta
on public.reservas_productos for each row execute function sigelab_privado.sincronizar_rol_productos();

alter table public.roles enable row level security;
alter table public.usuarios enable row level security;
alter table public.rol_productos enable row level security;
revoke all on public.roles,public.usuarios,public.rol_productos from public,anon,authenticated;
grant select on public.roles,public.usuarios,public.rol_productos to authenticated;
create policy roles_select on public.roles for select to authenticated using ((select auth.uid()) is not null);
create policy usuarios_select on public.usuarios for select to authenticated
using (id=(select auth.uid()) or (select sigelab_privado.rol_actual()) in ('PERSONAL','ADMINISTRADOR'));
create policy rol_productos_select on public.rol_productos for select to authenticated
using (id_rol=(select sigelab_privado.rol_actual()) or (select sigelab_privado.rol_actual()) in ('PERSONAL','ADMINISTRADOR'));

create view public.tipos_producto with (security_invoker=true) as select id,codigo,nombre from public.reservas_tipos;
create view public.productos with (security_invoker=true) as
select p.id,p.nombre as nombre_producto,t.id as id_tipo_producto,
 case when p.habilitado then 'ACTIVO' else 'INACTIVO' end as estado,p.creado_en,p.actualizado_en as modificado_en
from public.reservas_productos p join public.reservas_tipos t on t.codigo=p.tipo;
create view public.unidades_producto with (security_invoker=true) as
select id,producto_id as id_producto,codigo_inventario,
 case when habilitado then 'ACTIVO' else 'INACTIVO' end as estado,creado_en,modificado_en
from public.reservas_equipos;
revoke all on public.tipos_producto,public.productos,public.unidades_producto from public,anon,authenticated;
grant select on public.tipos_producto,public.productos,public.unidades_producto to authenticated;

alter table public.reservas add column producto_id uuid references public.reservas_productos(id),
 add column confirmado_por uuid references public.usuarios(id);
alter table public.reservas disable trigger user;
update public.reservas r set producto_id=e.producto_id from public.reservas_equipos e where e.id=r.equipo_id;
alter table public.reservas enable trigger user;
alter table public.reservas alter column producto_id set not null, alter column equipo_id drop not null,
 alter column estado set default 'PENDIENTE',
 drop constraint reservas_estado_check, drop constraint reservas_cancelacion_valida,
 drop constraint reservas_usuario_id_fkey,
 add constraint reservas_usuario_id_fkey foreign key (usuario_id) references public.usuarios(id) on delete restrict,
 add constraint reservas_estado_check check (estado in ('PENDIENTE','ACTIVA','CANCELADA')),
 add constraint reservas_cancelacion_valida check ((estado='CANCELADA')=(cancelado_en is not null)),
 add constraint reservas_unidad_estado_check check (
   (estado <> 'PENDIENTE' or (equipo_id is null and confirmado_por is null))
   and (estado <> 'ACTIVA' or equipo_id is not null)
 ),
 add constraint reservas_unidad_producto_fkey foreign key (equipo_id,producto_id)
 references public.reservas_equipos (id,producto_id);
create index reservas_confirmado_por_idx on public.reservas(confirmado_por);
create index reservas_cupo_producto_idx on public.reservas using gist
  (producto_id,tstzrange(inicio,fin,'[)')) where estado in ('PENDIENTE','ACTIVA');

create view public.reservas_por_producto with (security_invoker=true) as
select id,usuario_id as id_usuario,producto_id as id_producto,equipo_id as id_unidad,
 confirmado_por,actividad,inicio,fin,
 case when estado='ACTIVA' then 'CONFIRMADA' else estado end as estado,
 creado_en,actualizado_en as modificado_en
from public.reservas;
revoke all on public.reservas_por_producto from public,anon,authenticated;
grant select on public.reservas_por_producto to authenticated;

-- El inicio y fin representan intervalos semiabiertos. Los cambios simultáneos se suman juntos.
create function sigelab_privado.cupo_producto(p_producto uuid,p_inicio timestamptz,p_fin timestamptz,p_ignorar uuid default null)
returns bigint language sql stable set search_path='' as $$
  with tramos as (
    select greatest(r.inicio,p_inicio) as inicio,least(r.fin,p_fin) as fin
    from public.reservas r
    where r.producto_id=p_producto and r.estado in ('PENDIENTE','ACTIVA')
      and r.id is distinct from p_ignorar and tstzrange(r.inicio,r.fin,'[)') && tstzrange(p_inicio,p_fin,'[)')
  ), cambios as (
    select inicio as momento,1 as cambio from tramos
    union all select fin,-1 from tramos
  ), ocupacion as (
    select sum(sum(cambio)) over (order by momento) as simultaneas from cambios group by momento
  )
  select greatest(0,
    (select count(*) from public.reservas_equipos where producto_id=p_producto and habilitado)
    - coalesce((select max(simultaneas) from ocupacion),0))::bigint
$$;
revoke all on function sigelab_privado.cupo_producto(uuid,timestamptz,timestamptz,uuid) from public,anon,authenticated;

create function sigelab_privado.validar_cupo_reserva() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  v_tipo text;
  v_rol text;
  v_restriccion timestamptz;
begin
  if new.estado='CANCELADA' then return new; end if;
  if tg_op='UPDATE' then
    if new.producto_id is distinct from old.producto_id or new.usuario_id is distinct from old.usuario_id then
      raise exception using errcode='22023',message='El producto y el solicitante de la reserva son inmutables.';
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
  if sigelab_privado.cupo_producto(new.producto_id,new.inicio,new.fin,new.id)<1 then
    raise exception using errcode='23P01',message='El producto ya no tiene cupo durante todo el período.';
  end if;
  return new;
end $$;
revoke all on function sigelab_privado.validar_cupo_reserva() from public,anon,authenticated;
create trigger zzz_reservas_cupo before insert or update on public.reservas
for each row execute function sigelab_privado.validar_cupo_reserva();

create function sigelab_conexion.solicitar_producto(p_producto_id uuid,p_inicio timestamptz,p_fin timestamptz,p_actividad text)
returns public.reservas language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=sigelab_privado.exigir_rol(array['ESTUDIANTE','DOCENTE','PERSONAL','ADMINISTRADOR']);
  v_reserva public.reservas;
begin
  if p_actividad is null or char_length(btrim(p_actividad)) not between 1 and 500 then
    raise exception using errcode='22023',message='La actividad debe tener entre 1 y 500 caracteres.';
  end if;
  insert into public.reservas (usuario_id,producto_id,solicitante_nombre,solicitante_rol,actividad,inicio,fin)
  select v_actor,p_producto_id,u.nombre,u.rol,btrim(p_actividad),p_inicio,p_fin from public.reservas_usuarios u
  where u.usuario_id=v_actor returning * into v_reserva;
  return v_reserva;
end $$;

create function sigelab_conexion.confirmar_solicitud(p_reserva_id uuid,p_unidad_id uuid)
returns public.reservas language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  v_reserva public.reservas;
begin
  select * into v_reserva from public.reservas where id=p_reserva_id for update;
  if not found then raise exception using errcode='22023',message='No se encontró la solicitud.'; end if;
  if v_reserva.estado='ACTIVA' and v_reserva.equipo_id=p_unidad_id then return v_reserva; end if;
  if v_reserva.estado<>'PENDIENTE' or v_reserva.fin<=statement_timestamp() then
    raise exception using errcode='22023',message='Solo se puede confirmar una solicitud pendiente cuyo turno no terminó.';
  end if;
  if not exists (select 1 from public.reservas_equipos where id=p_unidad_id and producto_id=v_reserva.producto_id and habilitado) then
    raise exception using errcode='22023',message='Selecciona una unidad habilitada del producto solicitado.';
  end if;
  update public.reservas set estado='ACTIVA',equipo_id=p_unidad_id,confirmado_por=v_actor,actualizado_en=clock_timestamp()
  where id=p_reserva_id returning * into v_reserva;
  return v_reserva;
exception when exclusion_violation then
  raise exception using errcode='23P01',message='La unidad seleccionada ya está asignada durante ese período.';
end $$;

create function public.reservas_solicitar_producto(p_producto_id uuid,p_inicio timestamptz,p_fin timestamptz,p_actividad text)
returns public.reservas language sql set search_path='' as $$
 select sigelab_conexion.solicitar_producto(p_producto_id,p_inicio,p_fin,p_actividad)
$$;
create function public.reservas_confirmar_solicitud(p_reserva_id uuid,p_unidad_id uuid)
returns public.reservas language sql set search_path='' as $$
 select sigelab_conexion.confirmar_solicitud(p_reserva_id,p_unidad_id)
$$;
revoke all on function sigelab_conexion.solicitar_producto(uuid,timestamptz,timestamptz,text),
 sigelab_conexion.confirmar_solicitud(uuid,uuid),public.reservas_solicitar_producto(uuid,timestamptz,timestamptz,text),
 public.reservas_confirmar_solicitud(uuid,uuid) from public,anon,authenticated;
grant execute on function sigelab_conexion.solicitar_producto(uuid,timestamptz,timestamptz,text),
 sigelab_conexion.confirmar_solicitud(uuid,uuid),public.reservas_solicitar_producto(uuid,timestamptz,timestamptz,text),
 public.reservas_confirmar_solicitud(uuid,uuid) to authenticated;

create or replace function public.reservas_crear(p_equipo_id uuid,p_inicio timestamptz,p_fin timestamptz,p_actividad text)
returns public.reservas language plpgsql security definer set search_path='' as $$
declare v_producto uuid;
begin
  perform sigelab_privado.exigir_rol(array['ESTUDIANTE','DOCENTE','PERSONAL','ADMINISTRADOR']);
  select producto_id into v_producto from public.reservas_equipos where id=p_equipo_id and habilitado;
  if not found then raise exception using errcode='22023',message='El equipo no existe o no está habilitado.'; end if;
  return sigelab_conexion.solicitar_producto(v_producto,p_inicio,p_fin,p_actividad);
end $$;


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
  elsif old.estado = 'PENDIENTE' and new.estado = 'ACTIVA' then
    if new.fin <= statement_timestamp() then
      raise exception using errcode='22023',message='El turno de la solicitud ya terminó.';
    end if;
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

CREATE OR REPLACE FUNCTION public.reservas_cancelar(p_reserva_id uuid)
 RETURNS reservas
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_usuario uuid; v_reserva public.reservas;
begin
  v_usuario := sigelab_privado.exigir_rol(array['ESTUDIANTE','DOCENTE','PERSONAL','ADMINISTRADOR']);
  select r.* into v_reserva from public.reservas r
  where r.id = p_reserva_id and r.usuario_id = v_usuario for update;
  if not found then
    raise exception using errcode = '42501', message = 'Reserva inexistente o sin permiso para cancelarla.';
  end if;
  if v_reserva.estado not in ('ACTIVA','PENDIENTE') then
    raise exception using errcode = '22023', message = 'La reserva ya esta cancelada.';
  end if;
  update public.reservas r set estado = 'CANCELADA', cancelado_en = clock_timestamp(), actualizado_en = clock_timestamp()
  where r.id = v_reserva.id returning r.* into v_reserva;
  return v_reserva;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reservas_consultar(p_equipo_id uuid DEFAULT NULL::uuid, p_solicitante_id uuid DEFAULT NULL::uuid, p_desde date DEFAULT NULL::date, p_hasta date DEFAULT NULL::date, p_estado text DEFAULT NULL::text, p_pagina integer DEFAULT 1, p_tamano integer DEFAULT 20, p_historial boolean DEFAULT false)
 RETURNS TABLE(id uuid, usuario_id uuid, solicitante_nombre text, solicitante_rol text, equipo_id uuid, equipo_nombre text, codigo_inventario text, tipo text, actividad text, inicio timestamp with time zone, fin timestamp with time zone, estado text, creado_en timestamp with time zone, actualizado_en timestamp with time zone, cancelado_en timestamp with time zone, total bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_usuario uuid;
begin
  if p_historial is null then
    raise exception using errcode = '22023', message = 'Indique el modo de consulta.';
  elsif p_historial then
    v_usuario := sigelab_privado.exigir_rol(array['PERSONAL','ADMINISTRADOR']);
  else
    v_usuario := sigelab_privado.exigir_rol(array['ESTUDIANTE','DOCENTE','PERSONAL','ADMINISTRADOR']);
    if p_solicitante_id is not null and p_solicitante_id <> v_usuario then
      raise exception using errcode = '42501', message = 'No puede consultar las reservas de otro usuario.';
    end if;
  end if;
  if p_pagina is null or p_pagina < 1 or p_tamano is null or p_tamano not between 1 and 100
    or (p_desde is not null and not isfinite(p_desde))
    or (p_hasta is not null and not isfinite(p_hasta))
    or (p_desde is not null and p_hasta is not null and p_desde > p_hasta)
    or (p_estado is not null and p_estado not in ('ACTIVA','PENDIENTE','CANCELADA')) then
    raise exception using errcode = '22023', message = 'Filtros o paginacion invalidos.';
  end if;
  return query
  select r.id, r.usuario_id, r.solicitante_nombre, r.solicitante_rol,
    e.id, p.nombre, e.codigo_inventario, p.tipo, r.actividad, r.inicio, r.fin,
    r.estado, r.creado_en, r.actualizado_en, r.cancelado_en, count(*) over ()
  from public.reservas r join public.reservas_productos p on p.id=r.producto_id
  left join public.reservas_equipos e on e.id = r.equipo_id
  where (p_historial or r.usuario_id = v_usuario)
    and (p_equipo_id is null or r.equipo_id = p_equipo_id or (r.equipo_id is null and exists (select 1 from public.reservas_equipos filtro where filtro.id=p_equipo_id and filtro.producto_id=r.producto_id)))
    and (p_solicitante_id is null or r.usuario_id = p_solicitante_id)
    and (p_desde is null or r.inicio >= (p_desde::timestamp at time zone 'America/Guayaquil'))
    and (p_hasta is null or r.inicio < ((p_hasta + 1)::timestamp at time zone 'America/Guayaquil'))
    and (p_estado is null or r.estado = p_estado)
  order by r.inicio desc, r.id
  limit p_tamano offset ((p_pagina::bigint - 1) * p_tamano);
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
    and sigelab_privado.cupo_producto(p.id,p_inicio,p_fin)>0
  from public.reservas_equipos e join public.reservas_productos p on p.id=e.producto_id
  where v_rol=any(p.roles_permitidos) and (p_tipo is null or e.tipo=p_tipo) and (nullif(btrim(p_busqueda),'') is null or strpos(lower(e.nombre),lower(btrim(p_busqueda)))>0 or strpos(lower(e.codigo_inventario),lower(btrim(p_busqueda)))>0)
  order by e.nombre,e.codigo_inventario;
end;
$function$;


create or replace function sigelab_conexion.horarios_ocupados()
returns table(id uuid,equipo_id uuid,inicio timestamptz,fin timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare
  v_dia timestamptz:=date_trunc('day',statement_timestamp() at time zone 'America/Guayaquil') at time zone 'America/Guayaquil';
  v_rol text:=sigelab_privado.rol_actual();
begin
  perform sigelab_privado.exigir_rol(array['ESTUDIANTE','DOCENTE','PERSONAL','ADMINISTRADOR']);
  return query
  with stock as (
    select e.producto_id,count(*) as unidades
    from public.reservas_equipos e join public.reservas_productos p on p.id=e.producto_id
    where e.habilitado and p.habilitado and v_rol=any(p.roles_permitidos)
    group by e.producto_id
  ), cambios as (
    select r.producto_id,greatest(r.inicio,v_dia) as momento,1 as delta
    from public.reservas r join stock s on s.producto_id=r.producto_id
    where r.estado in ('PENDIENTE','ACTIVA') and r.fin>v_dia
    union all
    select r.producto_id,r.fin,-1
    from public.reservas r join stock s on s.producto_id=r.producto_id
    where r.estado in ('PENDIENTE','ACTIVA') and r.fin>v_dia
  ), tramos as (
    select producto_id,momento,lead(momento) over w as siguiente,sum(sum(delta)) over w as ocupadas
    from cambios group by producto_id,momento window w as (partition by producto_id order by momento)
  )
  select md5(e.id::text||'/'||extract(epoch from t.momento)::text)::uuid,e.id,t.momento,t.siguiente
  from tramos t join stock s on s.producto_id=t.producto_id
  join public.reservas_equipos e on e.producto_id=t.producto_id and e.habilitado
  where t.ocupadas>=s.unidades and t.siguiente is not null;
end $$;


notify pgrst, 'reload schema';
