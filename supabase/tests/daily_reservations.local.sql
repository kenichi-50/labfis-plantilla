-- Run on a disposable database after applying the LABFIS migrations.
begin;

insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0030-000000000001','daily-staff@example.test',now()),
 ('00000000-0000-0000-0030-000000000002','daily-student@example.test',now()),
 ('00000000-0000-0000-0030-000000000003','daily-admin@example.test',now());
insert into public.reservas_usuarios(usuario_id,nombre,rol,autorizado) values
 ('00000000-0000-0000-0030-000000000001','Personal Diario','PERSONAL',true),
 ('00000000-0000-0000-0030-000000000002','Estudiante Diario','ESTUDIANTE',true),
 ('00000000-0000-0000-0030-000000000003','Administración Diario','ADMINISTRADOR',true);

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0030-000000000001',true);

do $$
declare
  v_student constant uuid := '00000000-0000-0000-0030-000000000002';
  v_admin constant uuid := '00000000-0000-0000-0030-000000000003';
  v_staff constant uuid := '00000000-0000-0000-0030-000000000001';
  v_day date := (statement_timestamp() at time zone 'America/Guayaquil')::date;
  v_product uuid;
  v_unit uuid;
  v_loan public.reservas;
  v_pending public.reservas;
begin
  v_product := (public.gestion_guardar_producto(null, 'Proyector Diario', 'PROYECTOR',
    null, null, array['ESTUDIANTE'], array['DAILY-001','DAILY-002'], true)).id;
  v_loan := public.gestion_crear_reserva_inmediata(v_student, v_product, 20, 'Exposición');
  v_pending := public.gestion_crear_reserva_inmediata(v_student, v_product, 20, 'Laboratorio');
  if not exists (
    select 1 from public.gestion_reservas_del_dia(v_day,1,1)
    where total = 2 and solicitante_nombre = 'Estudiante Diario' and creada_por_nombre = 'Personal Diario'
      and actividad in ('Exposición','Laboratorio') and extension_registrada is false
  ) or (select count(*) from public.gestion_reservas_del_dia(v_day,2,1)) <> 1 then
    raise exception 'Incorrect reservation metadata or pagination';
  end if;

  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  v_pending := public.gestion_modificar_reserva(v_pending.id, v_pending.inicio, v_pending.fin + interval '5 minutes', 'Práctica');
  if v_pending.actividad <> 'Práctica' then raise exception 'Admin update failed'; end if;
  if public.reservas_eliminar(v_pending.id) is distinct from v_pending.id then raise exception 'Admin delete failed'; end if;

  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  select u.id into strict v_unit from public.reservas_unidades_para_entrega(v_loan.id) u where u.codigo_inventario = 'DAILY-001';
  perform public.reservas_entregar_por_reserva(v_loan.id, v_loan.id::text, v_unit);
  begin
    perform public.gestion_modificar_reserva(v_loan.id, v_loan.inicio, v_loan.fin, 'Edición posterior');
    raise exception 'Accepted modification after delivery';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.reservas_eliminar(v_loan.id);
    raise exception 'Accepted deletion after delivery';
  exception when invalid_parameter_value then null;
  end;

  perform set_config('request.jwt.claim.sub', v_student::text, true);
  begin
    perform public.gestion_reservas_del_dia(v_day,1,10);
    raise exception 'Student could list other reservations';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.reservas_modificar(v_loan.id, v_loan.inicio, v_loan.fin + interval '5 minutes');
    raise exception 'Owner could edit an already delivered reservation';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.reservas_cancelar(v_loan.id);
    raise exception 'Owner could cancel an already delivered reservation';
  exception when invalid_parameter_value then null;
  end;
  if ((v_loan.fin + interval '5 minutes') at time zone 'America/Guayaquil')::date = v_day then
    v_loan := public.reservas_extender(v_loan.id, v_loan.fin + interval '5 minutes');
    if v_loan.extension_registrada is distinct from true then raise exception 'Extension was not recorded'; end if;
  end if;

  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  if (public.reservas_registrar_devolucion(v_loan.id, 'DAILY-001', 'BUENO', '')).codigo_inventario <> 'DAILY-001' then
    raise exception 'Return did not retain the delivery label';
  end if;
  if not exists (
    select 1 from public.gestion_reservas_del_dia(v_day,1,10)
    where id = v_loan.id and entregado_en is not null and liberado_en is not null and codigo_inventario = 'DAILY-001'
  ) then
    raise exception 'Daily list did not reflect the return';
  end if;
  begin
    perform public.reservas_eliminar(v_loan.id);
    raise exception 'Accepted deletion after return';
  exception when invalid_parameter_value then null;
  end;
  perform set_config('request.jwt.claim.sub', v_student::text, true);
  if not exists (
    select 1 from public.reservas_consultar(p_tipo => 'PROYECTOR')
    where id = v_loan.id and liberado_en is not null
  ) then
    raise exception 'Personal history should show returned reservations and preserve the type filter';
  end if;
end;
$$;

set constraints all immediate;
rollback;
