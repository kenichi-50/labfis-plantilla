alter table public.reservas
  add column bloqueo_anticipado boolean not null default false,
  add column liberado_en timestamptz;

update public.reservas r
set liberado_en = d.devuelto_en
from public.reservas_devoluciones d
where d.reserva_id = r.id;

alter table public.reservas
  drop constraint reservas_sin_solapamiento,
  add constraint reservas_sin_solapamiento exclude using gist (
    equipo_id with =, tstzrange(inicio, fin, '[)') with &&
  ) where (estado = 'ACTIVA' and liberado_en is null);

create function sigelab_privado.fin_bloqueo(
  p_inicio timestamptz, p_fin timestamptz, p_anticipado boolean
) returns timestamptz
language sql immutable set search_path = '' as $$
  select case when p_anticipado then greatest(p_fin, p_inicio + interval '6 hours') else p_fin end
$$;

create function sigelab_privado.fin_ocupacion(r public.reservas)
returns timestamptz
language sql stable set search_path = '' as $$
  select case
    -- La interfaz y la validación permiten reservar desde el minuto actual.
    when r.liberado_en is not null then date_trunc('minute', r.liberado_en)
    when r.estado = 'ACTIVA' and b.fin <= statement_timestamp() then 'infinity'::timestamptz
    else b.fin
  end
  from (select sigelab_privado.fin_bloqueo(r.inicio, r.fin, r.bloqueo_anticipado) as fin) b
$$;

create function sigelab_privado.liberar_cupo_por_devolucion()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.reservas set liberado_en = new.devuelto_en
  where id = new.reserva_id and liberado_en is null;
  return new;
end
$$;

create trigger liberar_cupo_por_devolucion
after insert on public.reservas_devoluciones
for each row execute function sigelab_privado.liberar_cupo_por_devolucion();

revoke all on function sigelab_privado.fin_bloqueo(timestamptz,timestamptz,boolean),
  sigelab_privado.fin_ocupacion(public.reservas),
  sigelab_privado.liberar_cupo_por_devolucion()
from public, anon, authenticated;

CREATE OR REPLACE FUNCTION sigelab_privado.cupo_producto(p_producto uuid, p_inicio timestamp with time zone, p_fin timestamp with time zone, p_ignorar uuid DEFAULT NULL::uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with tramos as (
    select greatest(r.inicio,p_inicio) as inicio,least(o.fin,p_fin) as fin
    from public.reservas r
    cross join lateral (select sigelab_privado.fin_ocupacion(r) as fin) o
    where r.producto_id=p_producto and r.estado in ('PENDIENTE','ACTIVA')
      and r.id is distinct from p_ignorar
      and r.inicio < p_fin and o.fin > greatest(r.inicio,p_inicio)
  ), cambios as (
    select inicio as momento,1 as cambio from tramos
    union all select fin,-1 from tramos
  ), ocupacion as (
    select sum(sum(cambio)) over (order by momento) as simultaneas from cambios group by momento
  )
  select greatest(0,
    (select count(*) from public.reservas_equipos where producto_id=p_producto and habilitado)
    - coalesce((select max(simultaneas) from ocupacion),0))::bigint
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
    new.bloqueo_anticipado := new.inicio > date_trunc('minute',statement_timestamp());
  end if;
  if new.estado='CANCELADA' then return new; end if;
  if tg_op='UPDATE' then
    if new.producto_id is distinct from old.producto_id or new.usuario_id is distinct from old.usuario_id then
      raise exception using errcode='22023',message='El producto y el solicitante de la reserva son inmutables.';
    end if;
    if new.inicio is distinct from old.inicio then
      new.bloqueo_anticipado := new.inicio > date_trunc('minute',statement_timestamp());
    else
      new.bloqueo_anticipado := old.bloqueo_anticipado;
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
    sigelab_privado.fin_bloqueo(new.inicio,new.fin,new.bloqueo_anticipado),new.id)<1 then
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
      sigelab_privado.fin_bloqueo(p_inicio,p_fin,p_inicio>date_trunc('minute',statement_timestamp())))>0
  from public.reservas_equipos e join public.reservas_productos p on p.id=e.producto_id
  where v_rol=any(p.roles_permitidos) and (p_tipo is null or e.tipo=p_tipo) and (nullif(btrim(p_busqueda),'') is null or strpos(lower(e.nombre),lower(btrim(p_busqueda)))>0 or strpos(lower(e.codigo_inventario),lower(btrim(p_busqueda)))>0)
  order by e.nombre,e.codigo_inventario;
end;
$function$;

CREATE OR REPLACE FUNCTION sigelab_conexion.horarios_ocupados()
 RETURNS TABLE(id uuid, equipo_id uuid, inicio timestamp with time zone, fin timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  ), ventanas as (
    select r.producto_id,greatest(r.inicio,v_dia) as inicio,o.fin
    from public.reservas r join stock s on s.producto_id=r.producto_id
    cross join lateral (select sigelab_privado.fin_ocupacion(r) as fin) o
    where r.estado in ('PENDIENTE','ACTIVA') and o.fin>greatest(r.inicio,v_dia)
  ), cambios as (
    select v.producto_id,v.inicio as momento,1 as delta from ventanas v
    union all
    select v.producto_id,v.fin,-1 from ventanas v
  ), tramos as (
    select producto_id,momento,lead(momento) over w as siguiente,sum(sum(delta)) over w as ocupadas
    from cambios group by producto_id,momento window w as (partition by producto_id order by momento)
  )
  select md5(e.id::text||'/'||extract(epoch from t.momento)::text)::uuid,e.id,t.momento,t.siguiente
  from tramos t join stock s on s.producto_id=t.producto_id
  join public.reservas_equipos e on e.producto_id=t.producto_id and e.habilitado
  where t.ocupadas>=s.unidades and t.siguiente is not null;
end $function$;

CREATE OR REPLACE FUNCTION sigelab_conexion.unidades_para_entrega(p_reserva_id uuid)
 RETURNS TABLE(id uuid, codigo_inventario text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform sigelab_privado.exigir_rol_en_modulo(array['PERSONAL','ADMINISTRADOR'],'gestion');
  return query
  select e.id,e.codigo_inventario from public.reservas r
  join public.reservas_productos p on p.id=r.producto_id
  join public.reservas_equipos e on e.producto_id=p.id
  where r.id=p_reserva_id and r.estado='PENDIENTE' and p.habilitado and e.habilitado
    and r.fin>statement_timestamp()
    and not exists (
      select 1 from public.reservas otra
      where otra.equipo_id=e.id and otra.estado='ACTIVA' and otra.liberado_en is null and otra.id<>r.id
        and tstzrange(otra.inicio,otra.fin,'[)') && tstzrange(r.inicio,r.fin,'[)')
    )
    and not exists (
      select 1 from public.reservas_entregas a join public.reservas anterior on anterior.id=a.reserva_id
      where anterior.equipo_id=e.id and not exists (
        select 1 from public.reservas_devoluciones d where d.reserva_id=a.reserva_id
      )
    )
  order by e.codigo_inventario,e.id;
end $function$;
