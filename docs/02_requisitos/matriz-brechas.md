# Matriz de brechas

> **23/12/2026 · Versión 0.7**. RNF-11 se actualizó con el modo sin internet (#285 a #321). RF-73, RF-74, RNF-12 y RNF-13 se actualizaron con lo hecho en #190, #191, #192 y #303. Las demás filas de RF-67 a RF-76 y RNF-11 a RNF-14 contrastan [`requisitos.md`](requisitos.md) v0.9 con el código de `main` (commit `73eb64a`) y las issues. Las demás conservan la evaluación de la versión 0.3 (`cb210d6`).
> El estado sale del análisis técnico del proyecto (4 revisiones del código, con pruebas en ejecución, noviembre de 2026). Los códigos entre paréntesis (`T6`, `F2`, `§4.1`…) son las pruebas y secciones de ese análisis. Lo marcado **[verificar]** se dedujo del código, pero no se probó.
> Esta matriz es la base del backlog de la **Etapa 2**: cada fila con ⚠, 🟡 o ❌ que el dueño confirme se convierte en una issue.

## Leyenda

| Estado | Significado | Qué se hace |
|:------:|-------------|-------------|
| ✅ | Está y funciona | Nada (solo pruebas automáticas en la Etapa 3) |
| ⚠ | Está, pero con errores | Issue de tipo **bug** (Etapa 4 si toca dinero o seguridad) |
| 🟡 | Está a medias | Issue de **mejora** o **historia de usuario** (Etapa 6) |
| ❌ | No existe | **Historia de usuario** (Etapa 6), si el dueño la confirma |
| ➖ | Fuera de alcance | Se documenta y se cierra |

## Resumen

| Módulo | ✅ | ⚠ | 🟡 | ❌ | ➖ |
|--------|:--:|:--:|:--:|:--:|:--:|
| Mesas y espacio (RF-01 a 06, RF-55) | 2 | 1 | 1 | 1 | — |
| Órdenes (RF-07 a 13) | — | 6 | 1 | — | — |
| Comandas (RF-14 y 15) | — | 2 | — | — | — |
| Pagos y caja (RF-17 a 24, RF-56) | 1 | 2 | 2 | 3 | 1 |
| Reservas y clientes (RF-25 a 30) | 3 | 2 | 1 | — | — |
| Productos (RF-31 a 36) | 1 | 2 | 1 | 2 | — |
| Juegos (RF-37 a 40, RF-57) | — | 2 | 1 | 2 | — |
| Empleados y asistencia (RF-41 a 45) | — | 4 | — | 1 | — |
| Reportes (RF-46 a 51) | 1 | 2 | — | 3 | — |
| Seguridad y auditoría (RF-52 a 54, RF-58) | — | 1 | — | 3 | — |
| **Total (55 requisitos activos)** | **8** | **24** | **7** | **15** | **1** |

**Lectura rápida:** 39 de los 54 requisitos activos **ya existen** en el sistema, pero solo 8 funcionan sin errores; faltan 14. RF-04, RF-05 y RF-16 se descartaron el 25/11/2026 y no cuentan. Lo que más pesa para el negocio:

1. **Cobro:** los pagos QR se registran como efectivo (T6) y la cuenta individual por ítems no existe (RF-18), justo lo que el dueño dijo que era la única complicación.
2. **Cierre de caja:** no existe en el servidor (RF-22). Hoy es un dato del navegador.
3. **Juegos por tamaño** (RF-57) y **mover una orden de mesa** (RF-55): los dos son imprescindibles y no existen. El control de juegos con lector de códigos (RF-39) pasó a prioridad baja.
4. **Asistencia:** el descuento lo decide el navegador y el servidor acepta cualquiera (A6); además, la tabla cargada no es la real (RN-01).
5. **Control de descuentos:** no tienen tope, así que la sección del administrador que los lista (RF-49) es imprescindible y no existe.

> **Alcance del resumen.** La tabla y la lectura rápida conservan los conteos de la versión 0.3. Todavía no incluyen los requisitos desde RF-59 en adelante ni los RNF.

## Detalle

### Mesas y espacio

| Req. | Estado | Situación actual | Acción |
|------|:------:|------------------|--------|
| RF-01 | ✅ | Mapa de mesas por piso con colores por estado. No es responsive (F6), eso va en RNF-03 | Pruebas |
| RF-02 | ✅ | `capacidad_min`/`capacidad_max` con validación en el modelo | — |
| RF-03 | ⚠ | Crear una mesa sin nombre da 500 (T4); se permiten números repetidos en el mismo piso; se puede borrar un piso con mesas o una mesa con orden abierta (§10.3) | Bug, Etapa 4 |
| RF-06 | 🟡 | Al abrir una orden, una reserva cercana se marca sola como `LLEGO` (`registrarLlegadaAutomatica`), pero no se avisa al personal **[verificar en la UI]** | Mejora, Etapa 6 |
| RF-55 | ❌ | No existe forma de cambiar la orden de mesa: la orden queda atada a su `mesa_id` desde que se abre | Historia de usuario, Etapa 6 |

### Órdenes

| Req. | Estado | Situación actual | Acción |
|------|:------:|------------------|--------|
| RF-07 | ⚠ | Funciona, pero un doble clic abre dos peticiones y muestra un error aunque la orden se abrió (P9) | Bug menor |
| RF-08 | ⚠ | **Borrar un producto del catálogo baja el total de las órdenes abiertas** (T10); no existe la ruta para cambiar la cantidad de un juego (P2); cambiar la cantidad de un producto actualiza su comanda (P7, #43); quitar el último ítem borra la orden sin registro (P8) | Bug crítico (T10), Etapa 4 |
| RF-09 | ⚠ | Comentarios de productos ✅; comentarios de juegos dan 404 (P2) | Bug |
| RF-10 | ⚠ | Los productos con zona `Barra` no aparecen en el POS (P1): el vocabulario de zonas no está unificado | Bug, Etapa 4 |
| RF-11 | ⚠ | El descuento existe y lo pueden aplicar cajero y mesero sin tope, **como pide RN-06** (P3 deja de ser un bug). Falta: el comentario es opcional en el modelo **[verificar en la UI]**, y un descuento mayor al total deja la orden en 0 sin avisar (P4) | Bug menor (comentario obligatorio y aviso) |
| RF-12 | ⚠ | Se pueden editar las notas de una orden finalizada (T13) | Bug menor |
| RF-13 | 🟡 | `crearOrden` recibe el usuario pero no lo guarda (§4.1-4); los pagos tampoco guardan quién cobró | Mejora, Etapa 6 |
| RF-75 | **[verificar]** | El historial de la v0.9 anuncia RF-71 a RF-76, pero falta la definición de RF-75 | Confirmar el enunciado y el módulo antes de asignarle estado |
| RF-76 | 🟡 | El mesero puede quitar o reducir lo pendiente. Se protegen las cantidades y notas de lo ya empezado y se impide borrar la orden si hubo pagos o empezó la preparación (#43, #44, #211). Solo ADMIN, CAJERO y MESERO pueden borrarla | Revisar el permiso `ordenes.eliminar` para COCINA y CAFETERIA según P-21 |

### Comandas

| Req. | Estado | Situación actual | Acción |
|------|:------:|------------------|--------|
| RF-14 | ⚠ | Existe el campo `zona`, pero conviven `COCINA`, `CAFETERIA`, `BARRA`, `Barra`, `Cocina` (P1) | Bug (junto con RF-10) |
| RF-15 | ⚠ | Hay vista de impresión con selección y contadores (`imprimir-comanda.html`), pero las comandas de órdenes cobradas siguen apareciendo (T7) **[verificar el flujo completo de impresión, §9]** | Bug + prueba |

### Pagos y caja

| Req. | Estado | Situación actual | Acción |
|------|:------:|------------------|--------|
| RF-17 | ⚠ | **Al finalizar, todos los pagos se guardan como EFECTIVO** (T6): el dashboard nunca muestra QR (T14, F4) | **Bug crítico**, Etapa 4 (primero de la lista) |
| RF-18 | 🟡 | Se pueden registrar pagos parciales **por monto** (`POST /pagos`), pero no asignar ítems a cada pago. Hay dos flujos de pago distintos (§4.1-2) | Historia de usuario + unificar flujo (P-02) |
| RF-19 | 🟡 | La tabla de pagos tiene `cliente_id`, pero la interfaz no lo pide **[verificar]** | Mejora |
| RF-20 | ⚠ | No hay manejo de vuelto cuando el QR supera el total (P6); se registran pagos de 0 Bs (P5) | Bug |
| RF-21 | ✅ | La mesa se libera solo al saldar (con dos tolerancias distintas, ver RN-07) | Unificar con RF-18 |
| RF-22 | ❌ | El "cierre del día" se guarda en el navegador (`localStorage`); el servidor sigue aceptando órdenes (§4.7). La ruta de cierre existe en el código pero no está montada (T15) | Historia de usuario, Etapa 6 (alta) |
| RF-56 | ❌ | Como el cierre no existe en el servidor, tampoco la reapertura. Hoy basta con borrar el `localStorage` (§4.7) | Junto con RF-22 |
| RF-23 | ❌ | No hay monto inicial ni arqueo | Preguntar (P-09) |
| RF-24 | ➖ | No hay facturación. El negocio no factura | Futuro (P-11) |
| RF-71 | ❌ | Al abrir el cobro, efectivo y QR quedan vacíos. Se escribe el QR y el sistema calcula cuánto corresponde en efectivo | Prellenar el efectivo con el importe a pagar, borrar la sugerencia al tocar el campo y calcular el QR restante |
| RF-72 | ❌ | Hay descuentos generales y por ítem (#248), pero ninguno descuenta Dragomonedas del saldo del cliente | Incorporar consulta de saldo, canje, historial y detalle en el panel (#249, #251, #252). Valor, topes y uso con entrada pendientes de definir con el dueño |

### Reservas y clientes

| Req. | Estado | Situación actual | Acción |
|------|:------:|------------------|--------|
| RF-25 | 🟡 | La reserva guarda cliente, mesa y hora; **no guarda la cantidad de personas** | Mejora (campo nuevo, opcional) |
| RF-26 | ✅ | El choque de reservas se detecta bien (T9); la ventana de ±120 min no la definió el negocio (RN-12) | Preguntar (P-05) |
| RF-27 | ⚠ | El validador de hora futura impide **editar** una reserva pasada (por ejemplo, para marcarla como cancelada) **[verificar]** (§4.4) | Bug |
| RF-28 | ⚠ | Editar funciona (T9c), pero borrar hace soft-delete sin usar el estado `CANCELADA` (§4.4); la fecha por defecto pasa al día siguiente después de las 20:00 (R1) | Bug |
| RF-29 | ✅ | Las reservas vencidas pasan a `EXPIRADA` y liberan la mesa. Se recalcula en cada consulta (§4.4) y la tolerancia por defecto es 20 min, no 30 (RN-02) | Cambiar el valor a 30 y optimizar |
| RF-30 | ✅ | Búsqueda por nombre o CI. Tiene **XSS confirmado** en el buscador (F1), que va como bug de seguridad aparte | Bug de seguridad, Etapa 4 |

### Productos

| Req. | Estado | Situación actual | Acción |
|------|:------:|------------------|--------|
| RF-31 | ⚠ | CRUD funciona; no acepta precio 0 (T12); el update acepta cualquier campo del body (§10.3) | Bug menor |
| RF-32 | ❌ | El producto no tiene costo | Mejora (campo nuevo, opcional) |
| RF-33 | ⚠ | Solo el ADMIN puede cambiar el estado (con `PUT`); el CAJERO no puede marcar agotado. La función `toggleEstado` existe pero no tiene ruta (§10.3). El producto tiene dos booleanos (`activado` y `estado`) sin un propósito claro (§3) | Bug + mejora |
| RF-34 | ❌ | No se validan duplicados **[verificar]** | Mejora |
| RF-35 | 🟡 | Se crean y borran categorías; no hay ruta para editarlas (§10.3) | Mejora |
| RF-36 | ✅ | Importación con plantillas protegidas por `importacion.usar` (#25), un solo archivo .xlsx de hasta 2 MB y SheetJS oficial (#57) | Seguridad, Etapa 6 |

### Juegos

| Req. | Estado | Situación actual | Acción |
|------|:------:|------------------|--------|
| RF-37 | ⚠ | **Crear o editar un juego con categorías da 500** (F2). No hay campos de edad mínima ni tamaño; el precio se carga a mano en cada juego | Bug crítico (F2) + campos nuevos |
| RF-57 | ❌ | No existe el concepto de tamaño: cada juego tiene su propio `precio` | Historia de usuario + migración (los precios actuales pasan a tamaños) |
| RF-38 | ⚠ | Se cobra precio × cantidad, que coincide con RN-04 ✅. Las horas de inicio y fin se guardan mal (zona horaria del servidor, `Date` en columna `TIME`, §4.3) | Bug menor. **Resuelve la duda §4.3 del análisis:** el cobro por tiempo no hace falta |
| RF-39 | ❌ | No existe lectura de código | Historia de usuario, prioridad baja (`futuro`) |
| RF-40 | 🟡 | Existe `catalogo.html` público; muestra juegos desactivados y no aplica el filtro por categoría (T16); la URL de la API está fija en `localhost` (§5) | Mejora (P-18) |

### Catálogo público

| Req. | Estado | Situación actual | Acción |
|------|:------:|------------------|--------|
| RF-67 | ✅ | La página pública lee el catálogo sin sesión, separa los juegos activos del menú y muestra precios y productos agotados. Para reservar prepara el mensaje de WhatsApp sin crear una reserva (#218, #219) | Ninguna |
| RF-68 | ✅ | El administrador edita la descripción opcional y la página la muestra. Cada variante es un producto con nombre propio (#216, #217, #219, #220) | Ninguna |

### Configuración

| Req. | Estado | Situación actual | Acción |
|------|:------:|------------------|--------|
| RF-69 | ✅ | El administrador configura los tiempos de reserva, el modo de cobro de juegos y el precio de entrada. El historial guarda quién cambió cada valor, cuándo y los valores anterior y nuevo (#230, #232) | Ninguna |
| RF-70 | ✅ | La entrada por persona cuenta como línea de juegos en el total, los descuentos y la cuenta por ítems. Una orden abierta en modo entrada puede cambiar a cobro por tamaño y volver si no quedan líneas del modo anterior (#231, #233) | Ninguna |

### Empleados y asistencia

| Req. | Estado | Situación actual | Acción |
|------|:------:|------------------|--------|
| RF-41 | ⚠ | CRUD funciona, pero la `direccion` se descarta en silencio (§10.2); no se validan formatos; el seed crea al admin con rol CAJERO (S1) | Bug, Etapa 3–4 |
| RF-42 | ⚠ | Solo se guarda la hora de entrada; `hora_salida` se descarta (A5); al editar se pierden los horarios viejos (§4.5) | Bug |
| RF-43 | ⚠ | Hay registro con aprobación por firma (A2, A3 ✅), pero se puede registrar dos veces el mismo día (A1), borrar una aprobada sin firma (A4) y falla si el empleado no tiene horario ese día (T11) | Bug, Etapa 4 |
| RF-44 | ⚠ | **El atraso lo calcula el navegador y el servidor acepta cualquier descuento** (A6). El servicio de asistencia del backend está roto y asigna descuentos al azar (§4.5) | Bug crítico, después de definir RN-01 (P-07) |
| RF-45 | ❌ | No hay reporte del acumulado mensual de atrasos por empleado | Mejora (sin guardar sueldos) |

### Reportes

| Req. | Estado | Situación actual | Acción |
|------|:------:|------------------|--------|
| RF-46 | ⚠ | Dashboard con atajos de fecha, pero los rangos se desfasan 4 horas (UTC, §4.6) y el promedio diario divide por 8 días (F3) | Bug, Etapa 4 |
| RF-47 | ⚠ | Muestra los indicadores, pero mezcla fuentes (órdenes abiertas en la gráfica, transacciones en el total, F3), usa precios actuales y no los cobrados (§3) y el QR siempre sale 0 (F4) | Bug + guardar precio histórico |
| RF-48 | ❌ | Sin costo no hay ganancia (depende de RF-32) | Según P-12 |
| RF-49 | ❌ | No hay listado de descuentos de órdenes con comentario. Ahora es **imprescindible**: es el único control de los descuentos (RN-06) | Historia de usuario, Etapa 6 |
| RF-50 | ❌ | No se guarda el empleado de cada operación (depende de RF-13) | Mejora |
| RF-51 | ✅ | El dashboard está en el panel de admin y sus rutas piden rol ADMIN | — |

### Seguridad y auditoría

| Req. | Estado | Situación actual | Acción |
|------|:------:|------------------|--------|
| RF-52 | ⚠ | Hay JWT y roles, pero algunas rutas no siguen la matriz de permisos (T17; T2 dejó de ser un bug por RN-16); el token vencido da 403 y el frontend espera 401 (T1); no hay límite de intentos de login (§5). Matriz de permisos: [`permisos.md`](../03_diseno/permisos.md) | Bug de seguridad, Etapa 4 (#25, #26, #69) |
| RF-53 | ❌ | Las tablas `Registro*` existen, pero nada las llena (§3) | Preguntar (P-19) |
| RF-58 | ❌ | Los permisos están escritos en cada ruta como listas de roles; no hay forma de cambiarlos sin tocar el código | Primero las rutas pasan a permisos por acción con el mapa en código (#25, ADR-008); la pantalla del admin es #87, bloqueada hasta P-22 |
| RF-54 | ❌ | No hay respaldos | Etapa 7 (P-14) |
| RF-73 | ✅ | El servidor exige al menos 8 caracteres al crear y al editar un empleado, y en `npm run admin:crear`. Solo el administrador cambia contraseñas (#190). Las anteriores a la regla siguen sirviendo hasta que se cambien | Ninguna |
| RF-74 | 🟡 | Cada petición comprueba en la base si el empleado sigue activo (#60). Salir, cambiar la contraseña y desactivar cierran la sesión en el servidor (#191). La sesión vence por tiempo (8 h por defecto), sin relación con el fin del turno | ⚠ Definir con el dueño cuánto dura y si se cierra sola al terminar el turno |

### Requisitos no funcionales

| Req. | Estado | Situación actual | Acción |
|------|:------:|------------------|--------|
| RNF-11 | 🟡 | La caja abre sin internet, toma órdenes, imprime, cobra y descuenta, y al volver sube todo sin duplicar (ADR-016; #285, #288, #298, #312, #316). Las órdenes que quedan en conflicto se reintentan o se aplican en otra mesa u orden desde la revisión (#302), y la [prueba de corte](../05_pruebas/prueba-de-corte.md) pasó en un navegador (#321). Falta repetirla con la PC y la impresora del local | Mientras tanto, cobrar en papel y cargar después ([guía](../04_implementacion/guia-papel-sin-internet.md)) |
| RNF-12 | ✅ | Los inicios de sesión, los intentos fallidos, los bloqueos y los accesos denegados quedan en un archivo por día, sin contraseña, nombre ni CI completa. El servidor los borra a la semana (#192) | Ninguna. Se lee en el servidor: no hay pantalla |
| RNF-13 | ✅ | Los fallos de un dispositivo donde ya entró alguien se cuentan aparte, así que no frenan al resto del local ni lo frenan a él (#303). Uno desconocido sigue con el tope de 20 fallos por IP en 15 minutos | ⚠ Confirmar con el dueño los topes y los 30 días que se recuerda un dispositivo (valores de prueba) |
| RNF-14 | ✅ | La consulta pública de saldo admite por minuto 30 consultas por IP y 6 por combinación de IP y número (valores de prueba). Al superar cualquiera de los límites responde 429 con `Retry-After` (#170) | Ninguna |

## Descartados

| Req. | Motivo |
|------|--------|
| RF-04 Plano de mesas | La vista de mesas como tarjetas ya fue aceptada en un semestre anterior |
| RF-05 Estado "sucia" | No se usa en el local |
| RF-16 Pantalla de cocina | Cocina y cafetería solo usaban la comanda impresa. El 10/12/2026 se reemplazó por RF-64 a RF-66 (PWA del personal, ADR-012), que todavía no entran en los conteos de esta matriz |

## Reglas de negocio frente al sistema

| Regla | Qué hace el sistema hoy | Diferencia |
|-------|-------------------------|------------|
| RN-01 Descuento por atraso (10 / 20 / más de 25 min → 10 % / 20 % / 100 % del día) | El seed tiene una sola regla: 15 min → 10. El cálculo lo hace el frontend | ❌ No coincide. Hay que cargar la tabla nueva y calcular en el servidor |
| RN-02 Tolerancia de reserva 30 min | `minutos_tolerancia` = 20 por defecto | ⚠ Cambiar a 30 |
| RN-04 Juegos por préstamo, precio por tamaño | Precio × cantidad, con precio propio de cada juego | 🟡 El cobro por préstamo coincide; falta el precio por tamaño (RF-57) |
| RN-06 Descuento con comentario, sin tope ni autorización | Comentario opcional en el modelo; cualquier rol aplica cualquier monto | 🟡 Coincide salvo el comentario obligatorio; falta la sección de control (RF-49) |
| RN-07 Cerrar al saldar (tolerancia 0.50 Bs) | Dos tolerancias: 0.01 Bs (`/finalizar`) y 0.50 Bs (`/pagos`) | ⚠ Dejar solo 0.50 Bs |
| RN-08 Agotado no se vende | El POS oculta los desactivados **[verificar]**; el cajero no puede marcar agotado | 🟡 |
| RN-09 No borrar, desactivar | Soft-delete (`paranoid`) en casi todo; la asistencia se borra físicamente (A4) | ⚠ |
| RN-10 Confirma el cajero (valor de prueba) | ADMIN y CAJERO | ✅ Coincide con el valor de prueba |
| RN-12 Bloqueo 1 h antes; reservas separadas 2 h | `ventana_bloqueo` = 120, igual antes y después | ⚠ El sistema usa una sola ventana; habría que separar "antes" y "después" |
| RN-16 Mesero y cajero con casi los mismos permisos | El mesero ya cobra y cambia la configuración, pero no puede ver ni registrar asistencias (403, F5) | ⚠ Corregir en #25 según [`permisos.md`](../03_diseno/permisos.md) |
| RN-17 El administrador tiene todos los permisos | Todas las listas de `authorize` incluyen a ADMIN, pero escritas a mano en cada ruta | ⚠ Con permisos por acción, el ADMIN pasa a tener todo por definición (#25, ADR-008) |
| RN-13 Catálogo muestra todo | Muestra todo, incluso desactivados (T16) | ✅ Coincide con CU 3.1, aunque el análisis lo marcó como problema. Decide el dueño (P-18) |

## Lo que hay que corregir en la documentación del Drive

Los documentos del equipo se usan como fuente, pero tienen errores que no se deben copiar a los documentos nuevos ni repetir en una presentación:

1. **Arquitectura desactualizada.** `INGENIERÍA DE REQUERIMIENTOS` §6.3 describe una arquitectura en la nube (Supabase como BaaS, Supabase Auth con RLS). El sistema real es un backend propio en Express con JWT, y la entrega será local. `DRG` (2025) también dice que la base está en Supabase.
2. **Pantallas de cocina frente a impresión.** El mismo documento habla de pantallas KDS "eliminando el uso de papel", mientras que los casos de uso y el local trabajan con **comandas impresas**.
3. **"Validar stock".** IR §5.1 dice que el sistema valida stock, pero no hay inventario: solo el estado "agotado".
4. **Roles inconsistentes.** Según el documento aparecen "Rol de Atención", "Mozo", "Barista", "Chef" o "Cocina"; el sistema tiene ADMIN, CAJERO y MESERO.
5. **Casos de uso con errores de redacción.** En CU 2.5 ("Gestionar espacio") el propósito está copiado del caso 2.4. CU 1.1 repite el paso 15. CU 1.8 valida la contraseña *después* de guardar la llegada.
6. **Tolerancias que no coinciden.** Los documentos dicen 30 min para reservas; el sistema y el documento técnico de servicios usan 20 min.
7. **Descripción de servicios.** El documento técnico de los servicios del backend presenta el descuento aleatorio de `asistenciaService` como una funcionalidad ("descuento estocástico"). Es un error: el descuento tiene que salir de la tabla RN-01.
8. **Códigos HTTP.** `DRG` (2025) dice que el token vencido responde 401; el sistema responde 403 (T1).
9. **Detalles menores en `Entrevista DRG.pdf`:** la sección de reportes se titula otra vez "Interacción con Clientes", y la lista del cliente empieza en el número 3.

## Historial

| Versión | Fecha | Cambio |
|---------|-------|--------|
| 0.1 | 24/11/2026 | Primera versión (issue #4) |
| 0.2 | 25/11/2026 | Respuestas de Marcelo: se agregan RF-55, RF-56 y RF-57, se descartan RF-04, RF-05 y RF-16 y se actualizan las reglas |
| 0.3 | 25/11/2026 | Matriz de permisos (issue #9): se agrega RF-58 y las reglas RN-16 y RN-17; RF-52 enlaza la matriz |
| 0.4 | 16/12/2026 | Se agregan RF-67 a RF-76 y RNF-11 a RNF-14 (#243). RF-75 queda pendiente de definición y se aclara el alcance de los conteos |
| 0.6 | 22/12/2026 | RNF-11 pasa a 🟡: la caja toma órdenes, imprime, cobra y descuenta sin internet (#316). Faltan #302 y la prueba de corte |
| 0.7 | 23/12/2026 | RNF-11: hechos #302 (reintentar órdenes en conflicto) y la prueba de corte (#321); falta repetirla en el local |
