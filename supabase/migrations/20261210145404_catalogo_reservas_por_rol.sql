alter policy productos_lectura on public.reservas_productos using (
  (select sigelab_privado.rol_actual()) in ('PERSONAL','ADMINISTRADOR')
  or (select sigelab_privado.rol_actual())=any(roles_permitidos)
);

alter policy reservas_equipo_lectura on public.reservas_equipos using (
  (select sigelab_privado.rol_actual()) in ('PERSONAL','ADMINISTRADOR')
  or exists (select 1 from public.reservas_productos p where p.id=reservas_equipos.producto_id)
);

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
  where v_rol=any(p.roles_permitidos) and (p_tipo is null or e.tipo=p_tipo) and (nullif(btrim(p_busqueda),'') is null or strpos(lower(e.nombre),lower(btrim(p_busqueda)))>0 or strpos(lower(e.codigo_inventario),lower(btrim(p_busqueda)))>0)
  order by e.nombre,e.codigo_inventario;
end;
$function$;

notify pgrst, 'reload schema';
