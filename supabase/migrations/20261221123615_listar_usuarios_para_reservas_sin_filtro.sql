create or replace function sigelab_conexion.buscar_usuarios_reserva_inmediata(p_busqueda text, p_pagina integer)
returns table(usuario_id uuid, nombre text, rol text, codigo text, total bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_busqueda text := lower(btrim(coalesce(p_busqueda,'')));
begin
  perform sigelab_privado.exigir_rol_en_modulo(array['PERSONAL','ADMINISTRADOR'],'gestion');
  return query
    select p.usuario_id,p.nombre,p.rol,u.codigo_unico,count(*) over()
    from public.reservas_usuarios p join public.usuarios u on u.id=p.usuario_id
    where p.autorizado and u.estado='ACTIVO'
      and (v_busqueda='' or strpos(lower(p.nombre),v_busqueda)>0 or strpos(lower(u.codigo_unico),v_busqueda)>0)
    order by p.nombre,p.usuario_id
    limit 10 offset ((greatest(coalesce(p_pagina,1),1)::bigint-1)*10);
end
$$;
