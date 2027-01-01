# Matriz de permisos por rol y endpoint

> **24/12/2026 · Versión 0.22** · Issues #9, #25, #34, #38, #39, #46, #47, #53, #58, #75, #200, #204, #230, #231, #249, #298, #302, #331, #335, #346, #347, #386 y #423 · Requisitos RF-13, RF-22, RF-33, RF-43, RF-44, RF-50, RF-52, RF-58, RF-64, RF-65, RF-72, RN-10, RN-16 y RN-17 · ADR-008, ADR-014, ADR-015, ADR-016, ADR-017, ADR-019 y ADR-020.
> Dice **qué puede hacer cada rol en cada endpoint** de la API (`/api/v1`). Es la especificación: las pruebas de `backend/tests/auth/` se generan desde este documento y fallan si el código no coincide (ver *Cómo se mantiene esta matriz*).

## Roles

| Rol | Quién es | Pantallas que usa hoy |
|-----|----------|-----------------------|
| `ADMIN` | El dueño o el encargado | `indexAdmin.html` (panel de administración) |
| `CAJERO` | Cobra, abre y cierra el día, confirma la asistencia | `index.html` (misma pantalla que el mesero) |
| `MESERO` | Toma pedidos, maneja mesas y reservas, y también cobra y abre el día | `index.html` |
| `COCINA` | Prepara la comida (#200) | La PWA del personal (`/pedidos/`). El login de la web la manda ahí |
| `CAFETERIA` | Prepara las bebidas (#200) | La PWA del personal (`/pedidos/`). El login de la web la manda ahí |
| Público | Cliente del café, sin sesión | Landing en `/#menu` y `/#juegos` |

`COCINA` y `CAFETERIA` (#200) solo saben si el día está abierto y ven, preparan y entregan las comandas: no ven órdenes, mesas, cobros ni precios (mínimo privilegio). Hasta #200 cocina y cafetería no usaban el sistema y solo recibían la comanda impresa (P-10); la pantalla de cocina es parte de la PWA del personal (ADR-012, propuesto en #198). ⚠ Si alguien trabaja en las dos zonas o el cajero también prepara bebidas, pendiente de definir con el dueño (P-30). El rol es texto en la base: agregar estos dos no llevó migración. Desde #204, cada uno **ve y prepara solo su zona** (`ZONAS_QUE_PREPARA` en `config/zonasProducto.js`, lo impone el servicio de comandas), y desde #423 también **entrega solo lo de su zona** (RF-64, ADR-020); el ADMIN prepara todas, y el mesero y el cajero ven y entregan de todas y no preparan.

**Regla principal (RN-16, decisión de Marcelo del 25/11/2026):** el mesero y el cajero tienen **casi los mismos permisos**, porque cualquiera de los dos tiene que poder abrir el sistema y atender la caja si el otro se atrasa. Las únicas diferencias están en [*Diferencias entre CAJERO y MESERO*](#diferencias-entre-cajero-y-mesero).

## Cómo se protege una ruta

| Mecanismo | Dónde | Qué hace |
|-----------|-------|----------|
| `authenticate` | `middlewares/authMiddleware.js` | Exige un token JWT válido. Sin token, o con un token inválido o vencido, responde **401** (#26) |
| `requierePermiso('...')` | `middlewares/permisoMiddleware.js` | Exige que el empleado tenga el permiso, por su rol (el mapa de `config/permisos.js`) o por su excepción (ver *Excepción por empleado*), **y** que el alcance de la sesión lo permita (#200, ver *Alcance de sesión*). Si el rol no lo tiene, responde **403** con el permiso que faltó; si lo tiene pero la sesión es de la PWA, **403** con `codigo: FUERA_DE_LA_APLICACION`. Un permiso que no está en el catálogo detiene el arranque del servidor |

Desde #25 ya no hay `authorize([...])` (se borró `roleMiddleware.js`) ni revisiones de rol a mano en los controladores. La firma de quien confirma las llegadas también se revisa por permiso: tiene que tener `asistencia.aprobar`.

## Permisos por acción (RBAC)

Las rutas no se protegen por **rol**, sino por **permiso** (ADR-008): cada ruta pide una acción del negocio, por ejemplo `requierePermiso('ordenes.cobrar')`, y un mapa dice qué permisos tiene cada rol. Así, cambiar lo que puede hacer un rol es cambiar el mapa, sin tocar las rutas.

- **El ADMIN tiene siempre todos los permisos** (RN-17). No figura en el mapa: el código lo trata como superusuario. No se le puede quitar ningún permiso, ni siquiera él mismo, y cualquier permiso nuevo lo tiene automáticamente.
- **CAJERO, MESERO, COCINA y CAFETERIA** tienen los permisos del mapa, que vive en **un solo archivo**: `backend/src/config/permisos.js` (#25). Un rol que no está en el mapa (por ejemplo, un `COCINERO` guardado antes de #109) no tiene ningún permiso. Si el dueño lo pide, el ADMIN podrá editarlo desde el panel de administración (#87, P-22).
- Tres rutas no piden permiso, solo una sesión iniciada (`POST /auth/logout`, `GET /empleados/perfil` y `GET /configuracion`), y cuatro son públicas.
- El login y `GET /empleados/perfil` devuelven `permisos`: la lista de permisos del usuario, para que la interfaz sepa qué mostrar. Se calcula con el rol en cada petición (no va dentro del token), así que un cambio en el mapa se aplica sin volver a iniciar sesión. Con una sesión de la PWA, la lista ya viene recortada por el alcance (#200).

### Catálogo de permisos

| Permiso | Qué permite | CAJERO | MESERO | COCINA | CAFETERIA | PWA (`pedidos`) |
|---------|-------------|:------:|:------:|:------:|:---------:|:---------------:|
| `catalogo.ver` | Ver productos y juegos | ✅ | ✅ | ❌ | ❌ | ✅ |
| `productos.disponibilidad` | Marcar y desmarcar productos agotados | ❌ | ❌ | ❌ | ❌ | ❌ |
| `catalogo.gestionar` | Crear, editar y borrar productos, juegos y categorías, y crear, editar y desactivar tamaños de juego | ❌ | ❌ | ❌ | ❌ | ❌ |
| `espacio.ver` | Ver pisos y mesas | ✅ | ✅ | ❌ | ❌ | ✅ |
| `sin_conexion.usar` | Usar el modo sin internet | ✅ | ✅ | ❌ | ❌ | ❌ |
| `sin_conexion.resolver` | Ver, reintentar y resolver los conflictos y avisos del modo sin internet (solo ADMIN) | ❌ | ❌ | ❌ | ❌ | ❌ |
| `espacio.gestionar` | Crear, editar y borrar pisos y mesas | ❌ | ❌ | ❌ | ❌ | ❌ |
| `ordenes.ver` | Ver órdenes, sus ítems y sus descuentos | ✅ | ✅ | ❌ | ❌ | ✅ |
| `ordenes.tomar` | Abrir órdenes, agregar, cambiar y quitar productos y juegos, cargar las personas con entrada y cambiar cómo cobra los juegos la orden, editar notas | ✅ | ✅ | ❌ | ❌ | ✅ |
| `ordenes.eliminar` | Borrar una orden | ✅ ⚠ | ✅ ⚠ | ❌ | ❌ | ✅ |
| `ordenes.descontar` | Aplicar y quitar descuentos | ✅ | ✅ | ❌ | ❌ | ✅ |
| `descuentos.controlar` | Ver la lista de todos los descuentos aplicados (control del administrador) | ❌ | ❌ | ❌ | ❌ | ❌ |
| `ordenes.cobrar` | Cobrar una orden y registrar pagos | ✅ | ✅ | ❌ | ❌ | ❌ |
| `pagos.anular` | Anular un pago ya registrado | ✅ | ❌ ⚠ | ❌ | ❌ | ❌ |
| `comandas.ver` | Ver las comandas | ✅ | ✅ | ✅ | ✅ | ✅ |
| `comandas.preparar` | Mover las comandas entre Pendiente, En preparación y Listo, con su deshacer | ❌ ⚠ | ❌ | ✅ | ✅ | ✅ |
| `comandas.entregar` | Pasar las comandas de Listo a Entregado, con su deshacer | ✅ | ✅ | ✅ | ✅ | ✅ |
| `clientes.gestionar` | Ver, crear y editar clientes | ✅ | ✅ | ❌ | ❌ | ❌ |
| `clientes.eliminar` | Borrar clientes | ❌ | ❌ | ❌ | ❌ | ❌ |
| `reservas.gestionar` | Ver, crear, editar y cancelar reservas | ✅ | ✅ | ❌ | ❌ | ❌ |
| `asistencia.registrar` | Ver la asistencia del día y registrar llegadas | ✅ | ✅ | ❌ | ❌ | ❌ |
| `asistencia.aprobar` | Confirmar o anular asistencias (con firma) | ✅ | ❌ ⚠ | ❌ | ❌ | ❌ |
| `asistencia.quitar_descuento` | Quitar y restaurar el descuento de un atraso, una falta o un permiso | ❌ | ❌ | ❌ | ❌ | ❌ |
| `empleados.gestionar` | Crear y editar empleados y horarios | ❌ | ❌ | ❌ | ❌ | ❌ |
| `reportes.ver` | Ver el dashboard, el reporte mensual de asistencias, los cierres de caja anteriores y las órdenes de cada día con quién las abrió y cobró | ❌ | ❌ | ❌ | ❌ | ❌ |
| `configuracion.editar` | Cambiar los tiempos de reserva y otros valores | ✅ | ✅ | ❌ | ❌ | ❌ |
| `configuracion.cobro` | Cambiar cómo se cobran los juegos y el precio de la entrada, y ver el historial de la configuración | ❌ | ❌ | ❌ | ❌ | ❌ |
| `configuracion.asistencias` | Cambiar cuánto descuentan los atrasos, las faltas y los permisos | ❌ | ❌ | ❌ | ❌ | ❌ |
| `configuracion.cierre` | Cambiar qué se avisa al cerrar el día | ❌ | ❌ | ❌ | ❌ | ❌ |
| `respaldos.gestionar` | Ver cuándo fue el último respaldo de la base y hacer uno a mano | ❌ | ❌ | ❌ | ❌ | ❌ |
| `importacion.usar` | Importar desde Excel y descargar las plantillas | ❌ | ❌ | ❌ | ❌ | ❌ |
| `dia.ver` | Saber si el día está abierto, sin montos ni quién lo abrió | ✅ | ✅ | ✅ | ✅ | ✅ |
| `dia.abrir_cerrar` | Ver el estado del día, abrirlo y cerrarlo (con CI y contraseña) | ✅ | ✅ | ❌ | ❌ | ❌ |
| `dia.reabrir` | Reabrir el último día cerrado (con CI, contraseña y un motivo) | ❌ ⚠ | ❌ | ❌ | ❌ | ❌ |
| `puntos.asignar` | Asignar Dragomonedas después de un cobro y ver el saldo de un número | ✅ | ✅ | ❌ | ❌ | ❌ |
| `puntos.carga_masiva` | Usar la carga masiva de Dragomonedas, para sumar o restar (el cajero, solo si el administrador la habilitó) | ✅ ⚠ | ❌ ⚠ | ❌ | ❌ | ❌ |
| `puntos.ver` | Ver los saldos y el historial de Dragomonedas de los clientes, y el control de operaciones | ❌ | ❌ | ❌ | ❌ | ❌ |
| `puntos.ajustar` | Ajustar y revertir Dragomonedas y cambiar su configuración | ❌ | ❌ | ❌ | ❌ | ❌ |
| `puntos.canjear` | Canjear Dragomonedas de un cliente como descuento y quitar ese descuento | ✅ | ✅ | ❌ | ❌ | ❌ |

`comandas.ver`, `comandas.preparar` y `comandas.entregar` reemplazan a `comandas.gestionar` desde #200, porque ver, preparar y entregar no los hacen siempre las mismas personas. Entregan todos los roles: cocina y cafetería también llevan sus productos a la mesa (#423, ADR-020). El mesero y el cajero no preparan (**separación de funciones**: si el mesero pudiera marcar "Listo" él mismo, el estado dejaría de decir lo que dijo la cocina). ⚠ `comandas.preparar` para el cajero queda pendiente de P-30 (si también hace las bebidas).

⚠ `ordenes.eliminar` está pendiente de P-21; `pagos.anular` y `asistencia.aprobar` son las dos diferencias entre cajero y mesero que hay que confirmar con el dueño (ver *Diferencias entre CAJERO y MESERO*).

`configuracion.cobro` (#230, ADR-014) es solo del ADMIN: el modo de cobro y el precio de la entrada son dinero, como los precios de los tamaños (`catalogo.gestionar`). Es un permiso aparte de `configuracion.editar` porque es otra acción del negocio (ADR-008): el cajero y el mesero siguen ajustando los tiempos de reserva (RN-16), pero no los precios.

Los cuatro permisos `puntos.*` (Dragomonedas) entraron juntos en #164, aunque `puntos.carga_masiva` y `puntos.ver` los usan rutas de issues posteriores del plan de puntos (la carga masiva y las pantallas del administrador). ⚠ `puntos.carga_masiva`: tenerlo no alcanza; el cajero la usa solo si el administrador la habilitó (`puntos_carga_masiva_cajero`), y eso lo revisa el servicio dentro de su transacción, no un middleware. Que el mesero no la tenga es un valor de prueba.

`puntos.canjear` (#249, D7 del plan de #244, ADR-015) es aparte de `puntos.asignar` para que el dueño pueda separar quién da y quién descuenta monedas cuando se haga #87. Lo tienen el cajero y el mesero, porque los dos cobran (RN-16), pero **no entra al alcance `pedidos`**: desde la PWA del mesero no se canjea, porque se cobra en la caja (P-31). `POST /ordenes/:id/canjes` pide `ordenes.descontar` **y** `puntos.canjear` (es un descuento y resta monedas). Quitar un descuento con canje (o borrar la orden que lo tiene) devuelve las monedas, así que también lo pide: lo revisa el servicio, porque depende del descuento, y responde 403 `CANJE_REQUIERE_PERMISO`.

`asistencia.quitar_descuento` (#331, RF-44) es solo del ADMIN: cambia cuánto se le paga a una persona, así que es otra acción que confirmar llegadas (ADR-008). Lo mismo `configuracion.asistencias` (#335): cambia lo que se les descuenta a todos.

`configuracion.cierre` (#346, RF-64) también es solo del ADMIN: el aviso de comida sin entregar controla a quien cierra el día, así que no lo apaga esa misma persona.

`respaldos.gestionar` (#75, RF-54) es solo del ADMIN: RF-54 habla del administrador, y el estado puede mostrar datos del servidor (rutas, errores). El archivo no se descarga por la API.

**Permisos previstos** por el backlog (se agregan al catálogo cuando se implementen): `permisos.gestionar` (solo ADMIN, fijo, #87).

### Excepción por empleado (#331, ADR-017)

El ADMIN puede dar o quitar `asistencia.aprobar` a **un empleado**, por encima de su rol, desde el panel de empleados (RF-43, RN-10). Se guarda en `empleado.autoriza_asistencias`: `true` lo tiene, `false` no lo tiene y `null` (por defecto) es lo que diga su rol. Es el único permiso con excepción. La matriz de este documento muestra los permisos **del rol**, es decir, los de un empleado sin excepción.

- Al ADMIN no se le puede quitar (RN-17): su excepción se ignora.
- Vale desde la siguiente petición, sin volver a iniciar sesión.
- No pasa por encima del alcance de la PWA.

### Alcance de sesión (#200)

La misma persona puede iniciar dos sesiones distintas: la de la **web** (la caja y el panel, como siempre) y la de la **PWA del personal** (`/pedidos/`, el celular del mesero y la pantalla de cocina). La de la PWA se pide con `POST /auth/login` y `aplicacion: 'pedidos'`, y su token lleva **`alcance: pedidos`**. `requierePermiso` deja pasar solo los permisos que están en el rol **y** en el alcance, también al ADMIN.

El alcance `pedidos` es una **lista blanca**: los permisos con ✅ en la columna *PWA (`pedidos`)* del catálogo. Queda afuera todo lo demás, en especial `ordenes.cobrar`, `pagos.anular`, `dia.abrir_cerrar` y `dia.reabrir`: **desde la PWA no se cobra ni se abre o cierra el día**, aunque alguien arme la petición a mano. Responde **403** con `codigo: FUERA_DE_LA_APLICACION` y el mensaje *"Esto se hace en la caja."*

- **Por qué un alcance y no quitarle el permiso al mesero:** RN-16 dice que el mesero cobra en la caja cuando el cajero se atrasa. El alcance bloquea el cobro **desde el celular** sin cambiar esa regla (D1 del plan de la PWA, aprobado por Marcelo el 10/12/2026). ⚠ Si el dueño decide que el mesero no cobra en ningún lado (P-31, 3.4), se le quita `ordenes.cobrar` en el mapa, además del alcance.
- **Límite:** el alcance lo elige el cliente al iniciar sesión, así que no es una barrera contra el propio mesero, que con su CI puede entrar a la web y cobrar, como hoy. Lo que garantiza es que un celular (propio o perdido con la sesión abierta) no cobra ni reabre el día.
- **Sin `aplicacion`**, el login es el de la web y el token no lleva alcance. Un `aplicacion` que no existe responde 400. Un token con un alcance que el servidor no conoce no sirve (401): mejor negar todo que dar los permisos completos del rol.
- El alcance va **firmado dentro del token**: es un dato de la sesión, no del empleado. El rol y si sigue activo se siguen leyendo de la base en cada petición (#60).
- Las rutas de **solo sesión** (`POST /auth/logout`, `GET /empleados/perfil`, `GET /configuracion`) y las públicas no piden permiso, así que el alcance no las cambia.

## Leyenda

| Símbolo | Significado |
|:-------:|-------------|
| ✅ | El rol puede usar el endpoint |
| ❌ | El servidor tiene que responder 403 |
| 🌐 | Público: no hace falta sesión |
| ⚠ | Valor de prueba o pendiente de confirmar con el dueño; se usa mientras tanto |

La columna **Permiso** dice qué permiso pide la ruta (ver el catálogo): `🌐 público` (sin sesión), `solo sesión` (cualquier usuario con sesión) o el permiso que se pasa a `requierePermiso`. Las columnas de los roles salen del catálogo: un rol tiene ✅ en una ruta si tiene su permiso.

## Matriz

### Autenticación y empleados

| Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
|--------|------|---------|:-----:|:------:|:------:|:------:|:---------:|-------|
| POST | `/auth/login` | 🌐 público | 🌐 | 🌐 | 🌐 | 🌐 | 🌐 | Falta límite de intentos (#69) |
| POST | `/auth/logout` | solo sesión | ✅ | ✅ | ✅ | ✅ | ✅ | Cierra las sesiones de ese empleado en la aplicación desde la que sale (#191) |
| GET | `/empleados/perfil` | solo sesión | ✅ | ✅ | ✅ | ✅ | ✅ | Devuelve los datos y el rol de la base, no del token (#60) |
| GET | `/empleados` | `asistencia.registrar` | ✅ | ✅ | ✅ | ❌ | ❌ | La usa la pantalla de asistencia (RN-16) |
| POST | `/empleados` | `empleados.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | |
| PUT | `/empleados/:id` | `empleados.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | |

### Catálogo (categorías, productos, juegos y tamaños de juego)

| Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
|--------|------|---------|:-----:|:------:|:------:|:------:|:---------:|-------|
| GET | `/categorias` | 🌐 público | 🌐 | 🌐 | 🌐 | 🌐 | 🌐 | La landing recibe los géneros en `/publico/catalogo` |
| POST | `/categorias` | `catalogo.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | |
| PUT | `/categorias/:id` | `catalogo.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | Solo el nombre (#56) |
| DELETE | `/categorias/:id` | `catalogo.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | |
| GET | `/productos` | `catalogo.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| GET | `/productos/:id` | `catalogo.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| POST | `/fotos` | `catalogo.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | Fotos de productos y juegos. Lectura pública en `/fotos/` |
| POST | `/productos` | `catalogo.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | Sin la revisión a mano del controlador desde #25 |
| PUT | `/productos/:id` | `catalogo.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | Ídem |
| PUT | `/productos/:id/disponibilidad` | `productos.disponibilidad` | ✅ | ❌ | ❌ | ❌ | ❌ | RF-33 |
| DELETE | `/productos/:id` | `catalogo.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | Ídem |
| GET | `/juegos` | `catalogo.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| GET | `/juegos/:id` | `catalogo.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| POST | `/juegos` | `catalogo.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | |
| PUT | `/juegos/:id` | `catalogo.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | |
| PATCH | `/juegos/tamano` | `catalogo.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | Asignar un tamaño a varios juegos (#515) |
| DELETE | `/juegos/:id` | `catalogo.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | |
| GET | `/tamanos-juego` | `catalogo.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | Tamaños de juego con su precio y color (#37, RF-57). `?activos=true`: solo los activos |
| POST | `/tamanos-juego` | `catalogo.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | Cambiar un precio es lo mismo que en un producto: no hace falta un permiso nuevo |
| PUT | `/tamanos-juego/:id` | `catalogo.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | También desactiva (`activo: false`); 409 si todavía tiene juegos (D1) |

### Modo sin internet

| Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
|--------|------|---------|:-----:|:------:|:------:|:------:|:---------:|-------|
| GET | `/salud` | 🌐 público | 🌐 | 🌐 | 🌐 | 🌐 | 🌐 | Sonda del servidor y la base (#281) |
| GET | `/sin-conexion/foto` | `sin_conexion.usar` | ✅ | ✅ | ✅ | ❌ | ❌ | Fuera del alcance `pedidos` (#281) |
| POST | `/sin-conexion/lotes` | `sin_conexion.usar` | ✅ | ✅ | ✅ | ❌ | ❌ | Subir la cola de lo hecho sin internet; fuera del alcance `pedidos` (#288) |
| GET | `/sin-conexion/revision` | `sin_conexion.resolver` | ✅ | ❌ | ❌ | ❌ | ❌ | Conflictos y avisos de lo subido sin internet (#298) |
| POST | `/sin-conexion/revision/resolver` | `sin_conexion.resolver` | ✅ | ❌ | ❌ | ❌ | ❌ | Resolverlos con una nota (#298) |
| POST | `/sin-conexion/revision/reintentar` | `sin_conexion.resolver` | ✅ | ❌ | ❌ | ❌ | ❌ | Volver a aplicar una orden en conflicto, o aplicarla en otra mesa u orden (#302). ⚠ Solo el ADMIN: valor de prueba (P-53) |

### Espacio (pisos y mesas)

| Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
|--------|------|---------|:-----:|:------:|:------:|:------:|:---------:|-------|
| GET | `/pisos` | `espacio.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| POST | `/pisos` | `espacio.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | |
| PUT | `/pisos/:id` | `espacio.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | Se desactiva, no se borra: sin `DELETE` (RN-09, #48) |
| GET | `/mesas` | `espacio.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| POST | `/mesas` | `espacio.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | |
| PUT | `/mesas/:id` | `espacio.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | Se desactiva, no se borra: sin `DELETE` (RN-09, #48) |

### Órdenes, ítems y descuentos

| Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
|--------|------|---------|:-----:|:------:|:------:|:------:|:---------:|-------|
| GET | `/ordenes` | `ordenes.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| GET | `/ordenes/:id` | `ordenes.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| POST | `/ordenes` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | Con el día cerrado responde 409 (#34) |
| PUT | `/ordenes/:id` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | Notas. No si la orden está cobrada (#41) |
| POST | `/ordenes/:id/mover` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | RF-55: mover la orden a otra mesa libre y sin reserva próxima (RN-15, #38) |
| PUT | `/ordenes/:id/entrada` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | RF-70: cuántas personas pagan entrada, con el total (idempotente). 409 si la orden cobra por tamaño o el día está cerrado (#231) |
| PUT | `/ordenes/:id/modo-juegos` | `ordenes.tomar` | ✅ ⚠ | ✅ ⚠ | ✅ ⚠ | ❌ | ❌ | D7 de #228: pasar la orden a cobro por juego, o volver a entrada si empezó así, sin juegos cargados (#231). ⚠ Quién puede: valor de prueba aprobado por Marcelo |
| POST | `/ordenes/:id/pedidos` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | RF-65: pedido por lote de la PWA (también en la web), con `clave` para que un reintento no duplique (#202). Está en el alcance `pedidos` |
| GET | `/ordenes/:id/impresiones` | `ordenes.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | RF-15: lo impreso y lo pendiente de cada línea, y el historial (#293) |
| POST | `/ordenes/:id/impresiones` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | RF-15: registrar lo que se imprime de una zona, con `clave` obligatoria (#293, ADR-016). Imprimir es parte de tomar la orden: no hay permiso aparte |
| POST | `/ordenes/:id/impresiones/desmarcar` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | RF-15: dejar pendiente lo impreso para reimprimirlo (#293) |
| DELETE | `/ordenes/:id` | `ordenes.eliminar` | ✅ | ✅ | ✅ ⚠ | ❌ | ❌ | Da de baja sus ítems, juegos y descuentos; 409 si está cerrada, tiene cobros o cocina ya empezó algo (#44). ⚠ Motivo y quién borra: pendiente (P-21). Si tiene un canje, devuelve las monedas y además pide `puntos.canjear` (403 `CANJE_REQUIERE_PERMISO`, #249) |
| GET | `/ordenes/:id/cuenta` | `ordenes.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | Estado de cuenta: total, pagado, falta, ítems pagados y cobros; con `?productos=…&juegos=…`, lo que paga esa selección (#36) |
| POST | `/ordenes/:id/cobros` | `ordenes.cobrar` | ✅ | ✅ | ✅ | ❌ | ❌ | RF-17 y RN-16: cobran el cajero y el mesero. Un cobro por persona, por ítems o por monto, o cerrar sin pago (#36). Reemplaza a `POST /ordenes/:id/finalizar` |
| POST | `/ordenes/:id/descuento` | `ordenes.descontar` | ✅ | ✅ | ✅ | ❌ | ❌ | RN-06: cajero y mesero, sin tope. Motivo obligatorio (#39) |
| POST | `/ordenes/:id/canjes` | `ordenes.descontar` y `puntos.canjear` | ✅ | ✅ | ✅ | ❌ | ❌ | RF-72: canje de Dragomonedas como descuento, con el día abierto e idempotente por `clave`. No desde la PWA (#249) |
| GET | `/ordenes/:id/descuentos` | `ordenes.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| DELETE | `/ordenes/:ordenId/descuento/:descuentoId` | `ordenes.descontar` | ✅ | ✅ | ✅ | ❌ | ❌ | Si el descuento es un canje, devuelve las monedas y además pide `puntos.canjear` (403 `CANJE_REQUIERE_PERMISO`, #249) |
| GET | `/ordenes-productos` | `ordenes.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| POST | `/ordenes-productos` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| PUT | `/ordenes-productos/:id` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | Solo admite `cantidad` y `comentario` (#43). El comentario no cambia si cocina ya empezó alguna unidad (409, #202) |
| DELETE | `/ordenes-productos/:id` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| GET | `/ordenes-juegos` | `ordenes.ver` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| POST | `/ordenes-juegos` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| PATCH | `/ordenes-juegos/:id/terminar` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| PUT | `/ordenes-juegos/:id` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | Solo admite `cantidad` (solo para bajar) y `comentario` (#42). La entrada por persona no: va por `PUT /ordenes/:id/entrada` |
| DELETE | `/ordenes-juegos/:id` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | |

### Pagos

| Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
|--------|------|---------|:-----:|:------:|:------:|:------:|:---------:|-------|
| DELETE | `/ordenes/:id/cobros/:cobroId` | `pagos.anular` | ✅ | ✅ | ❌ ⚠ | ❌ | ❌ | Anular un cobro (sus pagos y sus ítems), solo del día abierto; reabre la orden si corresponde (#36). ⚠ Diferencia que se mantiene por ahora; confirmar (ver abajo) |

Desde #36 no existe el módulo `/pagos` (`GET`, `POST /pagos` y `DELETE /pagos/:id`): el cobro es un solo flujo, anidado en la orden. Los permisos no cambiaron.

### Clientes y reservas

| Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
|--------|------|---------|:-----:|:------:|:------:|:------:|:---------:|-------|
| GET | `/clientes` | `clientes.gestionar` | ✅ | ✅ | ✅ | ❌ | ❌ | RN-03: las reservas siempre las registra el personal |
| POST | `/clientes` | `clientes.gestionar` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| PUT | `/clientes/:id` | `clientes.gestionar` | ✅ | ✅ | ✅ | ❌ | ❌ | CI normalizado y único (#64, #274). No cambia las Dragomonedas del cliente (#164) |
| DELETE | `/clientes/:id` | `clientes.eliminar` | ✅ | ❌ | ❌ | ❌ | ❌ | ⚠ 409 si el cliente tiene Dragomonedas (#164, D10 del plan de puntos) |
| GET | `/reservas` | `reservas.gestionar` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| GET | `/reservas/:id` | `reservas.gestionar` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| POST | `/reservas` | `reservas.gestionar` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| PUT | `/reservas/:id` | `reservas.gestionar` | ✅ | ✅ | ✅ | ❌ | ❌ | |
| DELETE | `/reservas/:id` | `reservas.gestionar` | ✅ | ✅ | ✅ | ❌ | ❌ | Tiene que cancelar, no borrar (#50) |

### Dragomonedas (puntos de fidelidad)

| Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
|--------|------|---------|:-----:|:------:|:------:|:------:|:---------:|-------|
| POST | `/puntos/saldos` | `puntos.asignar` | ✅ | ✅ | ✅ | ❌ | ❌ | Saldo de 1 a 50 números. `POST` para que los números no queden en la URL (#164) |
| POST | `/puntos/asignaciones` | `puntos.asignar` | ✅ | ✅ | ✅ | ❌ | ❌ | Después de un cobro del día abierto, a uno o varios números. D5 del plan: el mesero también, porque también cobra (#164) |
| POST | `/puntos/ajustes` | `puntos.ajustar` | ✅ | ❌ | ❌ | ❌ | ❌ | Sumar o restar con un motivo (#164) |
| POST | `/puntos/movimientos/:id/reversion` | `puntos.ajustar` | ✅ | ❌ | ❌ | ❌ | ❌ | Deshacer un movimiento, por ejemplo un número mal escrito (#164) |
| GET | `/puntos/carga-masiva` | `puntos.carga_masiva` | ✅ | ✅ ⚠ | ❌ ⚠ | ❌ | ❌ | Si se muestra la opción "Puntos": `puede_usar` (#167) |
| POST | `/puntos/carga-masiva` | `puntos.carga_masiva` | ✅ | ✅ ⚠ | ❌ ⚠ | ❌ | ❌ | Todo o nada, hasta 50 números. El cajero, solo con el interruptor encendido (si no, 403 `CARGA_MASIVA_DESHABILITADA`, lo revisa el servicio); suma y resta (P-25, #364) con el tope por número (⚠ al restar, valor de prueba) (#167) |
| GET | `/puntos/configuracion` | `puntos.ajustar` | ✅ | ❌ | ❌ | ❌ | ❌ | El interruptor de la carga masiva y los topes (#167) |
| PUT | `/puntos/configuracion` | `puntos.ajustar` | ✅ | ❌ | ❌ | ❌ | ❌ | La única ruta que cambia las claves `puntos_*` (#167) |
| GET | `/puntos/clientes` | `puntos.ver` | ✅ | ❌ | ❌ | ❌ | ❌ | Clientes vigentes con actividad, saldo y número completo (#175) |
| GET | `/puntos/clientes/:id/movimientos` | `puntos.ver` | ✅ | ❌ | ❌ | ❌ | ❌ | Historial de un cliente (#175) |
| GET | `/puntos/operaciones` | `puntos.ver` | ✅ | ❌ | ❌ | ❌ | ❌ | Control de operaciones del personal (#175) |
| POST | `/publico/puntos` | 🌐 público | 🌐 | 🌐 | 🌐 | 🌐 | 🌐 | Consulta del saldo para la PWA del cliente. Solo devuelve el saldo; límite de 30 consultas por minuto por IP y 6 por IP y número (⚠ valores de prueba) (#170) |
| GET | `/publico/catalogo` | 🌐 público | 🌐 | 🌐 | 🌐 | 🌐 | 🌐 | Juegos y menú activos para la landing, solo lectura y con una lista fija de campos; límite de 120 consultas por minuto por IP (⚠ valor de prueba) (#218) |

### Comandas

| Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
|--------|------|---------|:-----:|:------:|:------:|:------:|:---------:|-------|
| GET | `/comandas` | `comandas.ver` | ✅ | ✅ | ✅ | ✅ | ✅ | `COCINA` y `CAFETERIA` reciben **solo su zona**, aunque pidan otra, y la respuesta no trae precios (#204) |
| POST | `/comandas/:id/preparar` | `comandas.preparar` | ✅ | ❌ | ❌ | ✅ | ✅ | Pendiente, En preparación y Listo, con su deshacer. Cocina y cafetería, solo su zona (si no, 403 `ZONA_AJENA`, lo revisa el servicio); el ADMIN, todas (#204) |
| POST | `/comandas/:id/entregar` | `comandas.entregar` | ✅ | ✅ | ✅ | ✅ | ✅ | De Listo a Entregado, o al revés con `deshacer` (#204). Cocina y cafetería, solo su zona (#423; si no, 403 `ZONA_AJENA`, lo revisa el servicio); los demás, todas. Reemplaza, con `preparar`, a `POST /comandas/:id/avanzar`, que se quitó |

### Avisos de "Listo"

| Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
|--------|------|---------|:-----:|:------:|:------:|:------:|:---------:|-------|
| GET | `/avisos/clave` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | #386 (ADR-019): la clave pública para suscribir el celular, o `null` si los avisos están apagados |
| POST | `/avisos/suscripciones` | `ordenes.tomar` | ✅ | ✅ | ✅ | ❌ | ❌ | #386: suscribe el celular mientras dure su sesión. Solo desde la PWA (403 `SOLO_EN_PEDIDOS` con la sesión de la web, lo revisa el servicio) |

### Asistencia

| Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
|--------|------|---------|:-----:|:------:|:------:|:------:|:---------:|-------|
| GET | `/asistencias/hoy` | `asistencia.registrar` | ✅ | ✅ | ✅ | ❌ | ❌ | RN-16: si el cajero se atrasa, el mesero abre y registra las llegadas (#63) |
| POST | `/asistencias` | `asistencia.registrar` | ✅ | ✅ | ✅ | ❌ | ❌ | RF-43: llegada o permiso con un toque, sin credenciales. Queda pendiente hasta que la confirma alguien que autoriza (#335; de #30 a #335 pedía el CI y la contraseña del empleado) |
| POST | `/asistencias/confirmar` | `asistencia.registrar` | ✅ | ✅ | ✅ | ❌ | ❌ | RF-43: confirma todas las pendientes. La sesión solo presta la pantalla: quien **firma** (CI y contraseña) tiene que tener `asistencia.aprobar`, por su rol o por su excepción (ADR-017, #331) |
| PUT | `/asistencias/:id/descuento` | `asistencia.quitar_descuento` | ✅ | ❌ | ❌ | ❌ | ❌ | RF-44: quitar o restaurar un descuento (#331) |
| DELETE | `/asistencias/:id` | `asistencia.aprobar` | ✅ | ✅ ⚠ | ❌ | ❌ | ❌ | Tiene que anular con firma, no borrar (#30) |

### Apertura y cierre del día

| Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
|--------|------|---------|:-----:|:------:|:------:|:------:|:---------:|-------|
| GET | `/jornadas/actual` | `dia.abrir_cerrar` | ✅ | ✅ | ✅ | ❌ | ❌ | La pantalla principal pregunta si el día está abierto (#34) |
| GET | `/jornadas/cierres` | `reportes.ver` | ✅ | ❌ | ❌ | ❌ | ❌ | RF-22, RF-23 (#347): historial de cierres con su arqueo, solo lectura |
| GET | `/jornadas/estado` | `dia.ver` | ✅ | ✅ | ✅ | ✅ | ✅ | Solo `{ abierto }`, sin montos ni quién abrió: la usan la PWA del personal, la cocina y la cafetería (#200) |
| POST | `/jornadas` | `dia.abrir_cerrar` | ✅ | ✅ | ✅ | ❌ | ❌ | RF-22, RN-16: además pide el CI y la contraseña de quien abre, que también tiene que tener el permiso (#34) |
| POST | `/jornadas/actual/cerrar` | `dia.abrir_cerrar` | ✅ | ✅ | ✅ | ❌ | ❌ | Igual que abrir. Con órdenes abiertas responde 409 (⚠ decisión de Marcelo, confirmar con el dueño). Aceptar una diferencia en el arqueo no pide otro permiso (⚠ P-58, #65) |
| POST | `/jornadas/:id/reabrir` | `dia.abrir_cerrar` | ✅ | ✅ | ✅ | ❌ | ❌ | RF-56 (#35): la sesión presta la pantalla; quien firma (CI, contraseña y motivo) tiene que tener `dia.reabrir`, solo ADMIN (⚠ valor de prueba, P-09). Una firma de CAJERO o MESERO responde 403 |

### Reportes, configuración e importación

| Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
|--------|------|---------|:-----:|:------:|:------:|:------:|:---------:|-------|
| GET | `/reportes/asistencias` | `reportes.ver` | ✅ | ❌ | ❌ | ❌ | ❌ | RF-45 |
| GET | `/reportes/dashboard` | `reportes.ver` | ✅ | ❌ | ❌ | ❌ | ❌ | RF-51 |
| GET | `/reportes/operaciones/empleados` | `reportes.ver` | ✅ | ❌ | ❌ | ❌ | ❌ | RF-50 (#47): selector con empleados dados de baja |
| GET | `/reportes/operaciones` | `reportes.ver` | ✅ | ❌ | ❌ | ❌ | ❌ | RF-50 (#47): aperturas y cobros por empleado |
| GET | `/reportes/ordenes` | `reportes.ver` | ✅ | ❌ | ❌ | ❌ | ❌ | RF-13 (#46): órdenes de un día con quién abrió y quién cobró cada una, solo lectura |
| GET | `/descuentos` | `descuentos.controlar` | ✅ | ❌ | ❌ | ❌ | ❌ | RF-49: control de los descuentos, que no tienen tope ni autorización (RN-06, #39) |
| GET | `/configuracion` | solo sesión | ✅ | ✅ | ✅ | ✅ | ✅ | Reservas lee los tiempos. El panel del ADMIN usa el catálogo en Configuración (#232) para editar reservas y cobro, consultar el historial y enlazar a Dragomonedas |
| PUT | `/configuracion` | `configuracion.editar` | ✅ | ✅ | ✅ | ❌ | ❌ | RN-16: el cajero y el mesero ajustan los tiempos de reserva desde su pantalla. **T2 deja de ser un bug.** Desde #25 valida los valores: enteros ≥ 0 y solo claves que existen (400). Solo las claves de reservas: las `puntos_*` (#164), las del cobro (#230) y las del cierre (#346) responden 400 aunque las mande el ADMIN, porque tienen su propia ruta |
| PUT | `/configuracion/cobro` | `configuracion.cobro` | ✅ | ❌ | ❌ | ❌ | ❌ | #230 (ADR-014): el modo de cobro de los juegos y el precio de la entrada |
| GET | `/configuracion/cambios` | `configuracion.cobro` | ✅ | ❌ | ❌ | ❌ | ❌ | #230: historial de la configuración, con quién cambió cada valor |
| GET | `/configuracion/asistencias` | `configuracion.asistencias` | ✅ | ❌ | ❌ | ❌ | ❌ | #335 (RN-01, RF-44): los tramos de atraso y el descuento de una falta y de un permiso. Reemplaza a `GET /configuracion/descuentos-atraso`, que ninguna pantalla usaba |
| PUT | `/configuracion/asistencias` | `configuracion.asistencias` | ✅ | ❌ | ❌ | ❌ | ❌ | #335: los cambia. Los registros anteriores conservan el suyo |
| PUT | `/configuracion/cierre` | `configuracion.cierre` | ✅ | ❌ | ❌ | ❌ | ❌ | #346 (RF-64, ⚠ P-60): si se avisa de la comida sin entregar al cerrar el día |
| GET | `/respaldos` | `respaldos.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | #75 (RF-54): cuándo fue el último respaldo, si salió la copia de afuera y si algo falló |
| POST | `/respaldos` | `respaldos.gestionar` | ✅ | ❌ | ❌ | ❌ | ❌ | #75: hacer uno a mano |
| POST | `/importacion/productos` | `importacion.usar` | ✅ | ❌ | ❌ | ❌ | ❌ | |
| POST | `/importacion/juegos` | `importacion.usar` | ✅ | ❌ | ❌ | ❌ | ❌ | |
| GET | `/importacion/plantillas/productos` | `importacion.usar` | ✅ | ❌ | ❌ | ❌ | ❌ | T17 |
| GET | `/importacion/plantillas/juegos` | `importacion.usar` | ✅ | ❌ | ❌ | ❌ | ❌ | T17 |

No existe `GET /reportes/cierre-dia`: la ruta que lo definía nunca estuvo montada en `app.js` (T15) y se eliminó en #15. Desde #34 el cierre del día es `POST /jornadas/actual/cerrar`.

## Diferencias entre CAJERO y MESERO

Por RN-16 son pocas. Las dos quedan marcadas con ⚠ para confirmarlas con el dueño el 10/12 (P-22):

| Acción | CAJERO | MESERO | Motivo |
|--------|:------:|:------:|--------|
| Confirmar (con su firma) o anular una asistencia (`POST /asistencias/confirmar`, `DELETE /asistencias/:id`) | ✅ | ❌ | RN-10. Es lo que trae el rol: el administrador lo cambia por empleado (#331) |
| Anular un cobro (`DELETE /ordenes/:id/cobros/:cobroId`, antes `DELETE /pagos/:id`) | ✅ | ❌ | Ya es así hoy; corrige dinero cobrado |
| Usar la carga masiva de Dragomonedas (`puntos.carga_masiva`, `/puntos/carga-masiva`) | ✅ ⚠ | ❌ ⚠ | Plan de puntos: el cajero, solo si el administrador la habilitó (#167). Suma y resta (P-25, #364) |

Lo que solo puede hacer el ADMIN (empleados, catálogo, mesas, dashboard, importación, reabrir el día y ajustar o revertir Dragomonedas) no cambia.

## Lo que cambió con #25

Antes de #25 las rutas se protegían por rol con `authorize([...])` y algunas no coincidían con esta matriz:

| # | Ruta | Antes | Desde #25 | Motivo |
|---|------|-------|-----------|--------|
| 1 | `GET /empleados` | ADMIN, CAJERO | los 3 roles (`asistencia.registrar`) | RN-16 (pantalla de asistencia) |
| 2 | `GET /asistencias/hoy` | ADMIN, CAJERO | los 3 roles | RN-16 |
| 3 | `POST /asistencias` | ADMIN, CAJERO | los 3 roles | RN-16 |
| 4 | `GET /importacion/plantillas/*` (2 rutas) | cualquier sesión | solo ADMIN (`importacion.usar`) | T17 |
| 5 | `DELETE /pagos/:id` | sesión + chequeo a mano | `pagos.anular` (ADMIN, CAJERO) | Mismo resultado, con el permiso |
| 6 | `POST`, `PUT`, `DELETE /productos` | ADMIN + chequeo a mano | `catalogo.gestionar` | Sin el chequeo duplicado |
| 7 | `PUT /configuracion` | guardaba cualquier valor | 400 con un valor que no es entero ≥ 0 o una clave que no existe | T2b |
| 8 | Rutas que pedían solo sesión | cualquier rol, también uno desconocido | solo los roles con el permiso | Un rol fuera del mapa no tiene permisos |

## Efectos en el frontend

- **Menú de asistencia:** se muestra a los 3 roles; el botón de anular, solo a quien tiene `asistencia.aprobar` (#63). *Confirmar llegadas* lo ven todos, porque el permiso es de quien firma (#331).
- **Anular un pago:** el botón se oculta para el MESERO.
- **Mensajes:** un 403 se muestra como error de permisos, no como lista vacía (#63); un 401 vuelve al login (#26).
- El rol guardado en `localStorage` sirve solo para la interfaz. La protección real es la del servidor.

## Endpoints nuevos previstos en el backlog

Ninguno por ahora: los dos que había (#47 y #53) ya están en la matriz.

## Cómo se mantiene esta matriz

- Cada PR que agrega o cambia una ruta actualiza la fila correspondiente, con su permiso.
- Un permiso nuevo se agrega **primero aquí** (catálogo) y después en `backend/src/config/permisos.js`.
- Si una ruta pide más de un permiso, la celda los nombra en el orden en que la ruta los revisa, separados por " y " (#249). Las columnas de los roles dicen si el rol los tiene todos, y el 403 nombra el primero que le falta.
- Las pruebas se generan desde este documento (`backend/tests/auth/`):
  - `matrizPermisos.test.js`: por cada fila de la matriz, sin sesión responde 401 y cada rol pasa o recibe 403 según sus columnas.
  - `alcancePedidos.test.js` (#200): por cada fila, una sesión `pedidos` del ADMIN y del MESERO pasa si el permiso está en el alcance y si no recibe 403 `FUERA_DE_LA_APLICACION`.
  - `catalogoPermisos.test.js`: el catálogo y sus columnas CAJERO, MESERO, COCINA y CAFETERIA son iguales al mapa del código, y la columna *PWA (`pedidos`)* es igual al alcance `pedidos` de `config/permisos.js`; cada ruta montada declara **exactamente** el permiso de su fila (se leen los routers de Express), y las columnas de los roles de cada fila coinciden con el catálogo.
- Cuando el dueño responda las filas marcadas con ⚠, se cambia el valor, se quita la marca y se anota en el historial.

## Historial

| Versión | Fecha | Cambio |
|---------|-------|--------|
| 0.1 | 25/11/2026 | Primera versión, a partir de las rutas de `main` (issue #9) |
| 0.2 | 25/11/2026 | Decisión de Marcelo (RN-16): el mesero cobra, cambia la configuración, abre el día y registra asistencias. Quedan dos diferencias con el cajero |
| 0.3 | 25/11/2026 | Permisos por acción (ADR-008): catálogo de 20 permisos, columna *Permiso* en cada ruta y regla del ADMIN con todos los permisos (RN-17) |
| 0.4 | 25/11/2026 | #25: el código usa `requierePermiso` en todas las rutas y el mapa de `config/permisos.js`. Se quitan las columnas *Hoy* y *Dif.* (el código coincide con la matriz) y la tabla de diferencias pasa a *Lo que cambió con #25* |
| 0.5 | 25/11/2026 | #34: permiso `dia.abrir_cerrar` (CAJERO y MESERO) y las 3 rutas de *Apertura y cierre del día* |
| 0.6 | 25/11/2026 | #38: `POST /ordenes/:id/mover` con `ordenes.tomar`. #39: permiso `descuentos.controlar` (solo ADMIN) y `GET /descuentos`; el motivo del descuento pasa a ser obligatorio. Se quita `descuentos.controlar` de los permisos y endpoints previstos |
| 0.7 | 10/12/2026 | #200: roles `COCINA` y `CAFETERIA` (columnas nuevas en el catálogo y la matriz), permisos `dia.ver`, `comandas.ver`, `comandas.preparar` y `comandas.entregar` (se quita `comandas.gestionar`), alcance de sesión `pedidos` (columna nueva del catálogo) y `GET /jornadas/estado` |
| 0.8 | 11/12/2026 | #204: `POST /comandas/:id/preparar` (`comandas.preparar`) y `POST /comandas/:id/entregar` (`comandas.entregar`) reemplazan a `POST /comandas/:id/avanzar`; cocina y cafetería ven y preparan solo su zona |
| 0.9 | 16/12/2026 | #230 (ADR-014): permiso `configuracion.cobro` (solo ADMIN), `PUT /configuracion/cobro` y `GET /configuracion/cambios`; `PUT /configuracion` acepta solo las claves de reservas |
| 0.10 | 16/12/2026 | #231 (ADR-014): `PUT /ordenes/:id/entrada` y `PUT /ordenes/:id/modo-juegos` con `ordenes.tomar` (se amplía su descripción) |
| 0.11 | 16/12/2026 | #249 (ADR-015): permiso `puntos.canjear` (CAJERO y MESERO, fuera del alcance `pedidos`) y `POST /ordenes/:id/canjes`, la primera ruta con dos permisos. Quitar un descuento con canje o borrar su orden también lo pide |
| 0.12 | 17/12/2026 | #298 (ADR-016): `GET /sin-conexion/revision` y `POST /sin-conexion/revision/resolver` con `sin_conexion.resolver` (solo ADMIN), que ya tiene ruta |
| 0.13 | 23/12/2026 | #302 (ADR-016): `POST /sin-conexion/revision/reintentar` con `sin_conexion.resolver` (solo ADMIN, ⚠ P-53) |
| 0.14 | 23/12/2026 | #331 (ADR-017): excepción por empleado de `asistencia.aprobar`, permiso `asistencia.quitar_descuento` (solo ADMIN), `POST /asistencias/confirmar` (reemplaza a `PUT /asistencias/:id/aprobar`) y `PUT /asistencias/:id/descuento` |
| 0.15 | 23/12/2026 | #335: permiso `configuracion.asistencias` (solo ADMIN) con `GET` y `PUT /configuracion/asistencias`, que reemplazan a `GET /configuracion/descuentos-atraso`; `POST /asistencias` ya no pide las credenciales del empleado |
| 0.16 | 23/12/2026 | #347: `GET /jornadas/cierres` con `reportes.ver` (solo ADMIN; se amplía su descripción) |
| 0.17 | 24/12/2026 | #346: permiso `configuracion.cierre` (solo ADMIN) y `PUT /configuracion/cierre` |
| 0.18 | 24/12/2026 | #46: `GET /reportes/ordenes` con `reportes.ver` (solo ADMIN; se amplía su descripción) |
| 0.19 | 24/12/2026 | Cambios que faltaban en este historial (#357): `GET /juegos` y `GET /juegos/:id` dejan de ser públicas y piden `catalogo.ver` (#58); permiso `respaldos.gestionar` (solo ADMIN) con `GET` y `POST /respaldos` (#75) |
| 0.20 | 24/12/2026 | #47: `GET /reportes/operaciones` y `GET /reportes/operaciones/empleados` con `reportes.ver` (solo ADMIN). Salen de los endpoints previstos los de #47 y #53, que ya existen |
| 0.21 | 24/12/2026 | #386 (ADR-019): `GET /avisos/clave` y `POST /avisos/suscripciones` con `comandas.entregar` |
| 0.22 | 24/12/2026 | #423 (ADR-020): `COCINA` y `CAFETERIA` tienen `comandas.entregar`, solo para su zona. `GET /avisos/clave` y `POST /avisos/suscripciones` pasan a `ordenes.tomar`, para que los avisos sigan siendo de quien atiende las mesas |
