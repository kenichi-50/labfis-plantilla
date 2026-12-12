> Actualización: cuentas y productos se gestionan desde **Gestión del laboratorio**. Los cuatro roles pueden reservar según el permiso de cada producto. La migración 06 ya está instalada; consulta [el panel administrativo](PANEL_ADMINISTRACION.md) para el flujo vigente. Las instrucciones SQL de provisión de este documento describen la etapa inicial.
# Módulo de reservas SIGELAB

Implementado en la aplicación activa `C:\Criowl\lab_fis`, opción **Reservas** del menú (módulo 05). Utiliza el cliente existente de Supabase y las RPC del esquema de reservas. Las demás opciones conservan sus componentes.

## Uso

1. Ejecutar `npm install` y `npm run dev` desde la raíz del proyecto.
2. Abrir la URL de Vite, iniciar sesión y entrar a **Reservas**.
3. Una cuenta autorizada como ESTUDIANTE o DOCENTE puede consultar disponibilidad, reservar un equipo, ver sus reservas, modificar el período y cancelar con confirmación.
4. El personal y los administradores tienen acceso al historial general. Pueden eliminar una reserva desde el historial o el listado propio, previa confirmación. Supabase valida el rol y registra la eliminación en la auditoría.

Si aparece **Cuenta pendiente de autorización**, el responsable debe registrar o habilitar la cuenta en `reservas_usuarios` usando `supabase/03_reservas_configuracion.sql`. No se asignan privilegios desde el navegador ni desde los metadatos editables del registro. El catálogo se carga desde `reservas_equipos`; el módulo no inventa equipos ni crea registros de demostración en Supabase.

## Conexión y esquema

El `.env` debe estar junto a `package.json`, en la raíz activa, con `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY`. Está excluido de Git. Nunca usar claves secretas o service_role en Vite.

En esta implementación se verificó que el Supabase configurado reconoce `reservas_usuarios`, `reservas_equipos`, `reservas`, `reservas_disponibilidad` y `reservas_consultar` y rechaza peticiones anónimas con 42501. Esto comprueba que existen los recursos protegidos, no que una cuenta concreta tenga autorización.

El esquema completo está en `supabase/02_reservas.sql`: ejecutar una sola vez en una base nueva. **No volver a ejecutarlo sobre el esquema ya creado.** La configuración administrativa está en `03_reservas_configuracion.sql`. Las pruebas SQL opcionales de aceptación están en `04_reservas_pruebas.sql` y terminan en ROLLBACK.

Supabase utiliza PostgreSQL; el requisito de concurrencia de HU-05 se implementa mediante una restricción de exclusión GiST sobre equipo y rango horario, dentro de la transacción de cada llamada. No se utiliza MySQL.

## Historias implementadas

| Historia | Implementación |
| --- | --- |
| HU-01 | Equipo individual, fecha, hora inicial/final, actividad obligatoria, diálogo de confirmación, comprobación definitiva en PostgreSQL y confirmación con identificador/equipo/período/estado. |
| HU-02 | Consulta por fecha/horas, filtro por tipo, búsqueda por nombre/código, estados disponible/ocupado/no habilitado y mensajes distintos para resultados vacíos y fallo de servicio. Cambiar criterios invalida resultados anteriores. |
| HU-03 | Listado propio, selección de reserva activa, confirmación previa y cancelación conservando el registro. La RPC comprueba la propiedad con auth.uid(). |
| HU-04 | Cambio de fecha/horas manteniendo identificador. Si hay conflicto se muestra el error, se actualiza el listado y se conserva el período original. |
| HU-05 | Las RPC usan la restricción de exclusión del esquema existente para impedir solapamientos, incluso concurrentes; canceladas no bloquean. |
| HU-06 | Historial exclusivo de personal autorizado, nombre y rol del solicitante, equipo, identificador, período, estado, filtros y paginación. |

Fechas y horarios se presentan en America/Guayaquil; las llamadas envían zona -05:00 explícita. Los intervalos son [inicio, fin): una reserva que termina a las 10:00 permite otra desde las 10:00. Para hoy se permite reservar desde el minuto actual de Ecuador continental. El formulario y Supabase verifican este límite al consultar, crear o modificar. No se agregan horarios de atención ni duraciones máximas.

## Archivos

- `src/modules/Reservas.jsx`: pantalla, consultas, formularios, diálogos, filtros y paginación.
- `src/modules/reservas.css`: estilos adaptables específicos del módulo.
- `src/lib/reservasApi.js`: validación temporal, roles, mensajes y llamadas RPC; las mutaciones descartan parámetros de propietario/rol/estado.
- `src/App.jsx`: integración y reinicio del estado del módulo al cambiar de cuenta para evitar mostrar datos de la sesión anterior.
- `src/modules/Reservas.test.jsx` y `src/lib/reservasApi.test.js`: pruebas de interacción y contrato.

## Validación

`npm test`: 16 pruebas correctas con Vitest/Testing Library y respuestas de Supabase simuladas. Incluyen autorizaciones, creación, cancelación confirmada, modificación, conflictos, consultas con filtros, respuestas tardías, fallos de red y paginación.

`npm run build`: compilación de producción correcta. Vite sirve el componente nuevo sin errores de transformación. Entorno verificado: Node.js 24.

Las comprobaciones remotas realizadas no crean ni modifican reservas. Falta una prueba de persistencia de extremo a extremo con una sesión real autorizada; las pruebas automatizadas del frontend no sustituyen esa comprobación.

### Prueba manual con cuenta autorizada

1. Seleccionar un producto, completar la actividad y enviar la solicitud. Comprobar el estado `PENDIENTE`, el QR y la disponibilidad actualizada.
2. Ir a Mis reservas y recargar la página: el registro debe persistir.
3. Completar los cupos de un turno e intentar otra solicitud para ese producto y período. Supabase rechaza la solicitud adicional.
4. Desde **Gestión del laboratorio → Entregas**, buscar la solicitud pendiente y completar la entrega dentro del turno. Comprobar que la misma reserva queda `ACTIVA`, con una unidad y una entrega registradas.
5. Abrir Cancelar y pulsar Volver: no debe cambiar nada. Repetir y confirmar: debe quedar CANCELADA y liberar disponibilidad.
6. Con PERSONAL/ADMINISTRADOR consultar historial, aplicar filtros y cambiar páginas cuando haya más de diez resultados. Con ESTUDIANTE/DOCENTE no debe aparecer el historial general.
7. Si no aparecen equipos, cargar el inventario real desde SQL administrativo; si falta autorización, habilitar la cuenta con 03_reservas_configuracion.sql.
## Calendario por equipo

Desde **Disponibilidad → Calendario** se pueden seleccionar días y consultar tramos ocupados y libres por equipo, aunque todavía no se haya buscado un período. El calendario ofrece turnos predefinidos de dos horas para las franjas 07:00–13:00 y 13:00–20:00. El último turno es 18:00–20:00. **Elegir otro horario** permite seleccionar otro tramo libre. La confirmación abre el horario prellenado y permite ajustarlo con menús separados de horas y minutos. Los menús respetan el minuto actual y muestran horas de fin posteriores al inicio.

La migración `supabase/migrations/20261207225320_sigelab_reservas.sql` está aplicada en la base configurada. Permite reservar desde el minuto actual, consulta los turnos ocupados sin mostrar datos del solicitante y habilita la eliminación auditada.

## Límites y entrega

En **Gestión → Tipos de producto**, el personal configura el máximo inicial y las horas adicionales por rol. El límite se aplica a cada reserva. Los tipos existentes empiezan con 2 h + 1 h para estudiantes y 2 h + 2 h para docentes. Se puede asignar un tipo nuevo desde el editor de productos.

En **Mis reservas → Extender** se cambia la hora final sin mover el inicio. Supabase comprueba la duración total y los solapamientos.

En **Gestión del laboratorio → Entregas**, el personal encuentra la solicitud por nombre o QR. Al retirar el producto, escanea o escribe su código de inventario, o elige una unidad disponible de la lista. Revisa la unidad seleccionada y confirma. Supabase asigna la unidad y registra la entrega en la misma transacción. El lector permite usar la cámara o cargar una foto del QR. La cámara requiere HTTPS o localhost y permiso del dispositivo.

## Devoluciones y restricciones

**Gestión del laboratorio → Devoluciones** muestra al personal las entregas pendientes de devolver y las devoluciones registradas. Para recibir un equipo, selecciona la entrega, escribe el código de inventario o escanea la etiqueta de la unidad, registra su estado y confirma. Supabase guarda la hora de recepción y determina si hubo retraso. Si el equipo está en mal estado, se requiere una descripción.

En una devolución tardía o en mal estado, el personal puede aplicar una restricción hasta una fecha inclusive y levantarla desde esa misma devolución. La cuenta conserva sus reservas existentes, pero durante el período de restricción no puede crear, mover ni extender reservas.

## QR de la reserva y búsqueda por nombre

Al enviar la reserva, el mensaje **Solicitud registrada** muestra el producto, el horario y el QR. La solicitud pendiente ocupa uno de los cupos del producto y recibe una unidad cuando se registra la entrega. También puedes volver a abrirlo en **Mis reservas → Ver QR**. El QR contiene el identificador de la reserva y el de su titular. Si tienes una captura del formato anterior, abre **Ver QR** para obtener el código actualizado. En **Entregas** o **Devoluciones**, el personal puede escanear el QR o escribir el nombre del solicitante, seleccionar el equipo y horario correctos y confirmar. Supabase valida la coincidencia y el permiso del personal. En devoluciones también se puede registrar la etiqueta física del equipo.

En **Disponibilidad** solo aparecen los productos cuyo permiso de reserva incluye el rol de la cuenta. El personal sigue viendo el catálogo completo en **Gestión**.

Las extensiones se limitan al tramo libre antes de la siguiente reserva y al máximo del tipo de producto. Si una unidad sigue prestada al comenzar otra reserva, el personal debe registrar la devolución pendiente antes de confirmar la siguiente entrega. La reserva posterior conserva su horario.
