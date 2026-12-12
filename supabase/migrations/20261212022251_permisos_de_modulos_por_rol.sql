
create table public.modulos (
  id text primary key,
  nombre text not null,
  orden integer not null unique
);

insert into public.modulos (id,nombre,orden) values
 ('objetos','Objetos perdidos',1),('prestamos','Préstamo de equipos',2),
 ('danos','Reporte de daños',3),('accesos','Llaves y accesos',4),
 ('reservas','Reservas',5),('apertura','Apertura y cierre',6),
 ('inventario','Inventario QR',7),('dashboard','Dashboard',8),
 ('demo','Impresión 3D',9),('gestion','Gestión del laboratorio',10);

create table public.rol_modulos (
  id_rol text not null references public.roles(id),
  id_modulo text not null references public.modulos(id),
  creado_en timestamptz not null default now(),
  primary key (id_rol,id_modulo),
  check (id_modulo<>'gestion' or id_rol in ('PERSONAL','ADMINISTRADOR'))
);
create index rol_modulos_id_modulo_idx on public.rol_modulos (id_modulo);
insert into public.rol_modulos (id_rol,id_modulo)
select r.id,m.id from public.roles r cross join public.modulos m
where r.id in ('ESTUDIANTE','DOCENTE','PERSONAL','ADMINISTRADOR')
  and (m.id<>'gestion' or r.id in ('PERSONAL','ADMINISTRADOR'));

alter table public.modulos enable row level security;
alter table public.rol_modulos enable row level security;
revoke all on public.modulos,public.rol_modulos from public,anon,authenticated;
grant select on public.modulos,public.rol_modulos to authenticated;
create policy modulos_lectura on public.modulos for select to authenticated
using ((select sigelab_privado.rol_actual()) is not null);
create policy rol_modulos_lectura on public.rol_modulos for select to authenticated
using (id_rol=(select sigelab_privado.rol_actual()) or (select sigelab_privado.rol_actual())='ADMINISTRADOR');

create function sigelab_privado.tiene_modulo(p_modulo text)
returns boolean language sql stable security definer set search_path='' as $$
  with perfil as (select sigelab_privado.rol_actual() as rol)
  select coalesce((select (rol='ADMINISTRADOR' and p_modulo='gestion') or exists (
    select 1 from public.rol_modulos p where p.id_rol=perfil.rol and p.id_modulo=p_modulo
  ) from perfil),false)
$$;
revoke all on function sigelab_privado.tiene_modulo(text) from public,anon,authenticated;
grant execute on function sigelab_privado.tiene_modulo(text) to authenticated;

create function sigelab_privado.exigir_rol_en_modulo(p_roles text[],p_modulo text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_usuario uuid:=auth.uid(); v_rol text:=sigelab_privado.rol_actual();
begin
  if v_usuario is null or v_rol is null or not (v_rol=any(p_roles))
    or not sigelab_privado.tiene_modulo(p_modulo) then
    raise exception using errcode='42501',message='Tu cuenta no tiene permiso para esta operación en el módulo.';
  end if;
  return v_usuario;
end $$;
revoke all on function sigelab_privado.exigir_rol_en_modulo(text[],text) from public,anon,authenticated;

-- Las operaciones de reservas conservan sus restricciones por rol y requieren el módulo.
create or replace function sigelab_privado.exigir_rol(p_roles text[])
returns uuid language sql security definer set search_path='' as $$
  select sigelab_privado.exigir_rol_en_modulo(p_roles,'reservas')
$$;

-- Las cuentas, el catálogo, las entregas y las devoluciones pertenecen a Gestión.
do $migration$
declare
  v_proc regprocedure;
  v_original text;
  v_nueva text;
begin
  foreach v_proc in array array[
    'public.admin_guardar_cuenta(uuid,text,text,boolean)',
    'public.admin_listar_cuentas(text,text,integer,integer)',
    'public.gestion_guardar_producto(uuid,text,text,date,date,text[],text[],boolean)',
    'sigelab_conexion.guardar_tipo(text,text,jsonb,boolean)',
    'sigelab_conexion.buscar_recepcion(text,boolean)',
    'sigelab_conexion.confirmar_entrega(uuid,text)',
    'sigelab_conexion.confirmar_solicitud(uuid,uuid)',
    'sigelab_conexion.entregar_por_reserva(uuid,text,uuid)',
    'sigelab_conexion.levantar_restriccion(uuid)',
    'sigelab_conexion.listar_devoluciones(boolean,text,integer,boolean)',
    'sigelab_conexion.registrar_devolucion(uuid,text,text,text)',
    'sigelab_conexion.restringir_por_devolucion(uuid,date)',
    'sigelab_conexion.unidades_para_entrega(uuid)',
    'sigelab_conexion.validar_reserva_en_recepcion(uuid,text)'
  ]::regprocedure[] loop
    v_original:=pg_get_functiondef(v_proc);
    v_nueva:=regexp_replace(v_original,
      'sigelab_privado\.exigir_rol\((array\[[^]]+\])\)',
      'sigelab_privado.exigir_rol_en_modulo(\1,''gestion'')','g');
    if v_nueva=v_original then
      raise exception 'No se pudo actualizar el control de acceso de %',v_proc;
    end if;
    execute v_nueva;
  end loop;
end $migration$;

create policy reservas_acceso_modulo on public.reservas as restrictive for select to authenticated
using ((select sigelab_privado.tiene_modulo('reservas')) or (select sigelab_privado.tiene_modulo('gestion')));
create policy reservas_entregas_acceso_modulo on public.reservas_entregas as restrictive for select to authenticated
using ((select sigelab_privado.tiene_modulo('gestion')));
create policy reservas_productos_acceso_modulo on public.reservas_productos as restrictive for select to authenticated
using ((select sigelab_privado.tiene_modulo('reservas')) or (select sigelab_privado.tiene_modulo('gestion')));
create policy reservas_equipos_acceso_modulo on public.reservas_equipos as restrictive for select to authenticated
using ((select sigelab_privado.tiene_modulo('reservas')) or (select sigelab_privado.tiene_modulo('gestion')));
create policy reservas_tipos_acceso_modulo on public.reservas_tipos as restrictive for select to authenticated
using ((select sigelab_privado.tiene_modulo('reservas')) or (select sigelab_privado.tiene_modulo('gestion')));
create policy reservas_reglas_acceso_modulo on public.reservas_reglas_tipo as restrictive for select to authenticated
using ((select sigelab_privado.tiene_modulo('reservas')) or (select sigelab_privado.tiene_modulo('gestion')));
create policy rol_productos_acceso_modulo on public.rol_productos as restrictive for select to authenticated
using ((select sigelab_privado.tiene_modulo('reservas')) or (select sigelab_privado.tiene_modulo('gestion')));
create policy reservas_usuarios_acceso_modulo on public.reservas_usuarios as restrictive for select to authenticated
using (usuario_id=(select auth.uid()) or (select sigelab_privado.tiene_modulo('reservas'))
  or (select sigelab_privado.tiene_modulo('gestion')));
create policy usuarios_acceso_modulo on public.usuarios as restrictive for select to authenticated
using (id=(select auth.uid()) or (select sigelab_privado.tiene_modulo('gestion')));
create policy printing_modulo_leer on public.printing_requests as restrictive for select to authenticated
using ((select sigelab_privado.tiene_modulo('demo')));
create policy printing_modulo_crear on public.printing_requests as restrictive for insert to authenticated
with check ((select sigelab_privado.tiene_modulo('demo')));

create function sigelab_conexion.guardar_modulos_rol(p_rol text,p_modulos text[],p_modulos_esperados text[])
returns text[] language plpgsql security definer set search_path='' as $$
declare v_actuales text[];
begin
  perform sigelab_privado.exigir_rol_en_modulo(array['ADMINISTRADOR'],'gestion');
  perform 1 from public.roles where id=p_rol for update;
  if not found or p_modulos is null or p_modulos_esperados is null
      or array_position(p_modulos,null) is not null
      or not p_modulos <@ array(select id from public.modulos) then
    raise exception using errcode='22023',message='Selecciona un rol y módulos válidos.';
  end if;
  if (p_rol='ADMINISTRADOR' and not ('gestion'=any(p_modulos)))
    or (p_rol not in ('PERSONAL','ADMINISTRADOR') and 'gestion'=any(p_modulos)) then
    raise exception using errcode='22023',message='Solo el personal y los administradores pueden acceder a Gestión, que siempre está disponible para administradores.';
  end if;

  select array(select p.id_modulo from public.rol_modulos p where p.id_rol=p_rol order by p.id_modulo)
    into v_actuales;
  if not (v_actuales <@ p_modulos_esperados and p_modulos_esperados <@ v_actuales) then
    raise exception using errcode='40001',message='Otro administrador cambió el acceso de este rol. Recarga sus permisos antes de guardar.';
  end if;
  delete from public.rol_modulos p where p.id_rol=p_rol and not (p.id_modulo=any(p_modulos));
  insert into public.rol_modulos (id_rol,id_modulo)
  select p_rol,m.id from public.modulos m where m.id=any(p_modulos) on conflict do nothing;
  return array(select p.id_modulo from public.rol_modulos p where p.id_rol=p_rol order by p.id_modulo);
end $$;

create function public.admin_guardar_modulos_rol(p_rol text,p_modulos text[],p_modulos_esperados text[])
returns text[] language sql set search_path='' as $$
  select sigelab_conexion.guardar_modulos_rol(p_rol,p_modulos,p_modulos_esperados)
$$;
revoke all on function sigelab_conexion.guardar_modulos_rol(text,text[],text[]),
  public.admin_guardar_modulos_rol(text,text[],text[]) from public,anon,authenticated;
grant execute on function sigelab_conexion.guardar_modulos_rol(text,text[],text[]),
  public.admin_guardar_modulos_rol(text,text[],text[]) to authenticated;

notify pgrst, 'reload schema';
