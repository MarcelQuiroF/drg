# Casos de prueba

> Versión 0.5 · 25/11/2026 · Issue #18. Cómo se escriben y por qué: [`plan-de-pruebas.md`](plan-de-pruebas.md).
> Los códigos (S1, T6, F2…) vienen del análisis técnico del 12/11/2026 (secciones 10 a 12). Cada prueba automática lleva su código en el nombre.

## Categorías

| | Categoría | Cómo se prueba |
|:-:|-----------|----------------|
| ✅ | **Pasa hoy** | `test` normal: fija el comportamiento correcto para que no se rompa |
| 🐞 | **Bug abierto** | `test.failing` con el resultado correcto y el número de la issue. Pasa a `test` en el PR que corrige el bug |
| 🔄 | **Ya no aplica** por una regla nueva (RN-06, RN-16) | `test` del comportamiento que pide la regla nueva |
| 🖥 | **Solo del navegador** | Prueba manual (o E2E más adelante). La parte de la API, si la hay, se automatiza aparte |
| ⏳ | **Regla o funcionalidad por definir** | Sin prueba automática por ahora: se escribe en la issue que la implementa, cuando la regla esté clara (⚠ en los requisitos). Así no se inventan reglas del negocio |

**Estado:** ✔ automatizado · 🔜 se automatiza en el PR del módulo · 📋 queda como prueba manual · — sin prueba por ahora.

## Infraestructura y seed

| Código | Caso | Cat. | Resultado esperado | Issue | Estado |
|--------|------|:----:|--------------------|-------|:------:|
| S1 | Migraciones y seed en una base vacía | ✅ | Corren completos (cada corrida de `npm test` lo hace) | #13 | ✔ |
| S2 | Crear una fila después del seed | ✅ | 201: las secuencias de id no chocan | #13 | ✔ |
| — | La guardia rechaza una base que no es de pruebas | ✅ | Error antes de tocar la base | #18 | ✔ |

## Autenticación y permisos (`tests/auth/`)

Archivos: `login.test.js`, `matrizPermisos.test.js` y `catalogoPermisos.test.js` (lectura del documento en `soporte/permisosDoc.js`). La matriz y el catálogo se leen de `docs/03_diseno/permisos.md` en cada corrida: si se agrega una ruta o cambia un permiso en el documento, las pruebas cambian solas, y fallan si el código (`config/permisos.js` y las rutas) no dice lo mismo (#25).

| Código | Caso | Cat. | Resultado esperado | Issue | Estado |
|--------|------|:----:|--------------------|-------|:------:|
| — | Login: correcto, contraseña o CI incorrectos, datos faltantes, empleado desactivado | ✅ | 200 con token (sin contraseña en la respuesta) / 401 / 400 / 401 | — | ✔ |
| — | Ruta protegida sin token / con el token del login | ✅ | 401 / 200 | — | ✔ |
| T1 | Token inválido o vencido | ✅ | 401 con `WWW-Authenticate` y un mensaje que dice si venció (corregido en #26; antes 403). También un texto que no es token y una cabecera sin `Bearer`; un rol sin permiso sigue en 403 | #26 | ✔ |
| T2 | MESERO cambia la configuración de reservas | 🔄 RN-16 | 200: el mesero puede (antes figuraba como bug) | #25 | ✔ |
| T2b | Configuración con un valor negativo | ✅ | 400 y no se guarda (corregido en #25; antes 200 y se guardaba). También un decimal, un texto, vacío, `null`, un booleano, una clave que no existe y una lista vacía; el número como texto sí se acepta; si un valor falla no se guarda ninguno | #25 | ✔ |
| T17 | MESERO o CAJERO descargan una plantilla de importación | ✅ | 403 (corregido en #25; antes 200). Lo cubre MATRIZ y la prueba de los pasos de #25 | #25 | ✔ |
| F5 (API) | MESERO ve la asistencia del día, la lista de empleados y registra llegadas | ✅ | 200 (corregido en #25; antes 403). Lo cubre MATRIZ | #25 | ✔ |
| MATRIZ | Cada ruta de `permisos.md` × (sin sesión + 3 roles): 4 pruebas por ruta, generadas desde el documento | ✅ | Sin sesión: 401 (o pasa, si es pública). Rol con permiso: no 401/403. Rol sin permiso: 403 con el `permiso` que faltó. Desde #25 no queda ninguna diferencia (antes, 7 como 🐞) | #25 | ✔ |
| PERM | Catálogo y rutas frente a `permisos.md` | ✅ | El catálogo y las columnas CAJERO/MESERO son iguales a `config/permisos.js`; el ADMIN tiene todos (también un permiso nuevo, RN-17); un rol desconocido, ninguno; las rutas montadas son exactamente las de la matriz y declaran **exactamente** el permiso de su fila; login y perfil devuelven `permisos` | #25 | ✔ |

## Órdenes, pagos, comandas y dashboard (`tests/ordenes/`)

| Código | Caso | Cat. | Resultado esperado | Issue | Estado |
|--------|------|:----:|--------------------|-------|:------:|
| T5 | Orden con 2 Cappuccino (18) + 1 Catan (25) | ✅ | Total 61.00 | — | ✔ |
| T6 | Cobrar con QR 30 + EFECTIVO 31 | ✅ | Dos transacciones: QR 30.00 y EFECTIVO 31.00 (corregido en #21; antes, una EFECTIVO 61.00). Desde #36 con `POST /ordenes/:id/cobros` (antes `finalizar`): sin pagos, o con un tipo o monto inválido, 400 y la orden sigue abierta; una suma menor al total ya no es un error, es un pago parcial (CB2) | #21, #36 | ✔ |
| T14 / F4 | Dashboard después de T6 | ✅ | QR 30, efectivo 31 (corregido en #21; antes, QR 0). Aparte, ✅: con transacciones QR y EFECTIVO bien registradas el dashboard ya las separa; el fallo está en el cobro | #21 | ✔ |
| F3 | Dashboard con una orden cobrada (61) y otra abierta | ✅ | Ingresos 61, gráfica 61 (antes 122), órdenes 1 (antes 2), promedio 61 / 7 (antes 61 / 8) y distribución 36 / 25 (antes 72 / 50). Corregido en #31: una sola fuente, las órdenes cobradas. "Últimos 7 días" = el día y los 6 anteriores | #31 | ✔ |
| F3b | Ranking de juegos con un juego pedido 3 veces | ✅ | Suma la cantidad (3), como el de comida (antes contaba 1 fila, #31) | #31 | ✔ |
| F3c | Fuente única del dashboard (#31) | ✅ | Un pago parcial de una orden abierta no cuenta hasta cobrarla; una orden cobrada al día siguiente cuenta ese día (23:30 de Bolivia); con un descuento, comida + juegos = lo cobrado; una orden cobrada y borrada no cuenta; un día divide por 1 y diciembre por 31; rango incompleto o al revés → 400 | #31 | ✔ |
| T7 | Comandas de una orden ya cobrada o borrada | ✅ | El ítem no aparece (corregido en #33; antes aparecía, en los dos casos). La prueba es T7b | #33 | ✔ |
| T10 | Orden con Sandwich (35); se borra el Sandwich; se agrega un Cappuccino (18) | ✅ | Total 53.00 (corregido en #22; antes 18.00). También con un juego borrado (T10b), con un precio que cambia (la orden cobra el guardado) y en los ingresos por comida y juegos del dashboard | #22 | ✔ |
| T7b | Comandas después de #33 (`tests/ordenes/comandas.test.js`) | ✅ | Corrige **T7**: los ítems de una orden cobrada o borrada no aparecen y ninguna comanda llega sin orden. Un producto **borrado del catálogo** con unidades pendientes sigue en las comandas (antes desaparecía), en el filtro de su zona y se puede entregar. Avanzar una comanda sigue bloqueando la orden (#124): 4 avances y 4 unidades nuevas a la vez no pierden ninguna | #33 | ✔ |
| T13 | Editar las notas de una orden cobrada | 🐞 | 409 (hoy 200) | #41 | ✔ |
| P2 | Cambiar la cantidad o el comentario de un juego de la orden | 🐞 | Se actualiza (hoy 404: la ruta no existe) | #42 | ✔ |
| P3 | MESERO aplica un descuento del 100 % | 🔄 RN-06 | 200 y total 0.00: sin tope ni autorización. Un descuento **igual** al total no avisa (#39) | #39 | ✔ |
| P4 | Descuento de monto mayor al total (9999) | ✅ | **409 `DESCUENTO_SUPERA_TOTAL`** sin aplicar nada (#39; antes 200 directo); con `confirmar: true`, 200 y el total queda en 0.00, nunca negativo (RN-06) | #39 | ✔ |
| DC1 | Descuento sin motivo (`tests/ordenes/descuentos.test.js`) | ✅ | Sin comentario, vacío, solo espacios o de más de 255 caracteres: 400 y no se aplica nada (#39; antes 200 con motivo vacío). El motivo se guarda sin los espacios de los bordes | #39 | ✔ |
| DC2 | Quién aplicó el descuento | ✅ | Se guarda el empleado de la sesión (mesero o cajero); un `empleado_id` en el body no cuenta | #39 | ✔ |
| DC3 | Aviso por un descuento mayor a lo que queda por pagar | ✅ | 70 Bs sobre 61: 409 con `descuento_bs` 70 y `por_pagar` 61; confirmado, se aplica (0.00). Se compara con lo que queda (50 % y después 40 Bs: 409 con `por_pagar` 30.5) | #39 | ✔ |
| DC4 | Control de descuentos del ADMIN (`GET /descuentos`) | ✅ | Fecha, orden, mesa, tipo y valor, **Bs realmente descontados** (50 + 20 sobre 61 → 50 y 11; 10 % → 6.10; total 67.10), motivo y empleado; sin los quitados ni los de órdenes borradas; filtros por empleado y por días de Bolivia (22:00 del 24 = día 24); descuento viejo sin empleado → `null`; filtros mal escritos → 400; cajero y mesero → 403 | #39 | ✔ |
| DC5 | `orden_descuento` (clave compuesta + borrado lógico, hallazgo de la 4.1) | ✅ | Aplicar, quitar y volver a aplicar el mismo descuento funciona: cada vez es un `descuento` nuevo, el par no se repite. Pasa también con `main` (regresión): vigila que no aparezca el problema de #78 | #39 | ✔ |
| P5 | Cobrar una orden con total 0 | ✅ | Se cierra sin pagos (`pagos: []`) y sin una transacción de 0 Bs (#21). Desde #36 queda con `cobrada_en` y cuenta en el dashboard y el cierre (CB7, CB11); una orden **sin ítems** no se cobra (409 `ORDEN_VACIA`) | #21, #36 | ✔ |
| P6 | Pago con QR mayor al total | ✅ | RN-14: 409 `PAGO_SUPERA` con *"devuelva Bs 9.00 aparte y registre QR Bs 61.00"* y no se registra nada (corregido en #36; antes `POST /pagos` registraba los 70). Ver CB5 | #36 | ✔ |
| P7 | Reducir la cantidad de un producto ya enviado a cocina | 🐞 | La comanda muestra la cantidad nueva (hoy la vieja) | #43 | ✔ |
| P8 | Quitar el último ítem de una orden (`tests/ordenes/quitarYBorrar.test.js`) | ✅ | La orden queda **abierta y vacía**, con la mesa ocupada; la pantalla muestra **Liberar mesa** (decisión de Marcelo, 08/12/2026). Antes la pantalla borraba la orden sin registro. Si la orden tiene descuentos: 409 `ORDEN_CON_DESCUENTOS` (primero se quita el descuento); un descuento en una orden sin ítems: 409 `ORDEN_SIN_ITEMS`. No quedan órdenes solo con descuentos | #44 | ✔ |
| P8b | Quitar una línea que cocina ya empezó | ✅ | 409 `ITEM_EN_PREPARACION` con `empezadas` (en preparación, terminada o entregada), misma regla que P7. ⚠ Valor de prueba (P-21) | #44 | ✔ |
| P8c | Borrar una orden | ✅ | Da de baja (borrado lógico) sus productos, juegos y descuentos y libera la mesa (antes quedaban vivos). 409 si está cerrada, tiene cobros (`ORDEN_CON_COBROS`) o cocina empezó algo (`ITEM_EN_PREPARACION`), sin borrar nada. ⚠ Sin motivo ni registro de quién (P-21, #66) | #44 | ✔ |
| P9 | Abrir una orden en una mesa ocupada | ✅ | **409** "mesa ocupada" (corregido en #45; antes 500). Una mesa marcada libre pero con una orden abierta tampoco abre otra (P9e); una mesa que no existe → 404 | #45 | ✔ |
| P9c | Dos pedidos **simultáneos** para abrir la misma mesa | ✅ | Una sola orden abierta: 201 y 409 (corregido en #45 con `SELECT … FOR UPDATE` sobre la mesa; antes se abrían **dos órdenes**). También con cinco pedidos de dos usuarios: más que las conexiones del pool | #45 | ✔ |
| P9b | Abrir una orden en una mesa desactivada | ✅ | **409** y la mesa sigue libre (corregido en #45; antes se abría). Lo mismo con un piso desactivado (P9d) | #45 | ✔ |
| C124 | Pedidos **simultáneos** sobre una misma orden (`tests/ordenes/concurrencia.test.js`) | ✅ | 8 pedidos a la vez (más que las 5 conexiones del pool): se suman todas las unidades en una sola línea; con productos, juegos, cambios de cantidad, borrados y descuentos a la vez, `orden.total` es igual a la suma de las líneas; la comanda no pierde unidades; una orden cobrada no recibe ítems después del cobro (409). Corregido en #124 bloqueando la fila de la orden; antes quedaban 3 de 9 unidades y el total por debajo de lo pedido | #124 | ✔ |
| MV1 | Mover una orden abierta a otra mesa (`tests/ordenes/moverOrden.test.js`) | ✅ | 200: la orden pasa a la mesa nueva con sus productos, juegos, descuento y pago parcial (total 56 sin cambios); la de origen queda libre (acepta una orden nueva) y la de destino ocupada; se cobra en la mesa nueva; **las comandas muestran la mesa nueva** | #38 | ✔ |
| MV2 | Mesa de destino no disponible (RN-15) | ✅ | 409 sin cambiar nada: ocupada, con una reserva dentro de `ventana_bloqueo` (en 90 min) o atrasada dentro de la tolerancia (hace 10 min), desactivada o de un piso desactivado. Inexistente o borrada: 404 | #38 | ✔ |
| MV3 | Casos que sí se pueden o que no tienen sentido | ✅ | Reserva en 3 h o vencida (hace 45 min): se mueve. Sin `mesa_id` o a la misma mesa: 400. Orden cobrada: 409; inexistente: 404 | #38 | ✔ |
| MV4 | Movimientos **simultáneos** | ✅ | Dos movimientos cruzados (A→B y B→A, 5 veces): nunca un deadlock (500). **Bloqueando las mesas sin ordenarlas por id, esta prueba falla con 500** (comprobado). Tres movimientos encadenados a la vez: nunca dos órdenes en una mesa. Dos órdenes a la misma mesa: 200 y 409. Mover y cobrar la misma orden a la vez: sin 500 y las dos mesas libres | #38 | ✔ |
| P10 | El total a cobrar se lee del texto de la pantalla | 🖥 | El frontend usa el total de la API: el modal Cobrar pide `GET /ordenes/:id/cuenta` (y `?productos=…` en la cuenta por ítems). La parte de la API está en CB3; la del navegador, en P10 de *Solo del navegador* | #36 | ✔ |
| CB1 | Cobro por persona (`tests/ordenes/cobros.test.js`): todo lo que falta | ✅ | 61.00 con QR 30.00 + efectivo 30.60: 201, cobrada (falta 0.40 ≤ 0.50, RN-07), mesa libre y `cobrada_en` puesta. Con `finalizar` era 400 (tolerancia 0.01). Quién cobró sale de la sesión; una orden cobrada no se vuelve a cobrar (409) | #36 | ✔ |
| CB2 | Por monto | ✅ | 61.00 con 60.00: `PARCIAL`, falta 1.00, mesa ocupada; otro cobro de 1.00 la cierra. Se pueden agregar ítems después de un pago parcial (RN-05) | #36 | ✔ |
| CB3 | Por ítems con 10 % de descuento (54.90) | ✅ | ⚠ Reparto proporcional (P-02): 1 Cappuccino 16.20, Catan 22.50 (pago mixto QR 20 + efectivo 2.50) y el último Cappuccino 16.20 = lo que falta. Cada unidad queda en su cobro; pedir otra vez una unidad pagada → 409 `ITEM_YA_PAGADO` (también en la cuenta). Si otro pagó por monto, el último paga solo lo que falta | #36 | ✔ |
| CB4 | Pedidos mal escritos | ✅ | Monto 0, negativo, texto o con 3 decimales; tipo `TARJETA` o repetido; cantidad 0 o decimal; ítems sin pagos; `pagos` vacío con falta > 0.50; línea de otra orden: 400 y no se registra nada. Orden inexistente: 404 | #36 | ✔ |
| CB5 | Nada por encima de lo que corresponde (RN-14, RF-20) | ✅ | QR 70 con falta 61: 409 `PAGO_SUPERA` (`a_cobrar` 61) sin registrar nada; efectivo 100 también 409 (el POS manda 61 y muestra el vuelto); por ítems, pagar más que la selección → 409 | #36 | ✔ |
| CB6 | Tolerancia en la cuenta por ítems | ✅ | El último paga 15.80 de 16.20: cobrada con falta 0.40. Con 15.60: 409 `PAGO_INSUFICIENTE` | #36 | ✔ |
| CB7 | Cerrar sin pago | ✅ | Descuento del 100 %: 200 sin cobro y con `cobrada_en`. Un descuento después de un pago parcial que deja falta 0.40 no cierra solo; la caja cierra sin pago. Orden sin ítems: 409 `ORDEN_VACIA` (con `finalizar` era 200) | #36 | ✔ |
| CB8 | Anular un cobro | ✅ | Uno parcial: sube lo que falta, libera sus unidades y guarda `anulado_por`. Uno de una orden cobrada: la reabre (`cobrada_en` NULL) y la mesa vuelve a ocupada (con `DELETE /pagos/:id` seguía cobrada). Mesa con otra orden → 409 `MESA_OCUPADA`; cobro de un día cerrado → 409 `COBRO_DE_DIA_CERRADO`; MESERO → 403; de otra orden, ya anulado o inexistente → 404 | #36 | ✔ |
| CB9 | Cobrar y anular con el día cerrado | ✅ | 409 `DIA_CERRADO` sin cambiar nada (amplía D4) | #36 | ✔ |
| CB10 | Lo pagado nunca supera el total | ✅ | Con 50 pagados de 61: un descuento de 20 → 409 `PAGADO_SUPERA_TOTAL` aunque venga confirmado; uno de 11 (= lo que falta) se aplica. Bajar o quitar unidades pagadas por ítems → 409 `ITEM_PAGADO`; quitar un ítem no pagado que deja el total debajo de lo pagado → 409; borrar una orden con cobros → 409 `ORDEN_CON_COBROS`. Con `main` el descuento se aplicaba y quedaba pagado > total | #36 | ✔ |
| CB11 | Orden de total 0 en el dashboard y en el cierre | ✅ | Dashboard: `ordenes` 1, ingresos 0. Resumen (A = 61 cobrada con 60.60, B = Catan con 100 %): `ordenes` 2, ingresos 60.60, descuentos 1 / 25.00, `redondeo` 0.40. Con `main`: 1 orden y 0.40 Bs contados como descuento. Pruebas en `dashboard.test.js` y `jornada.test.js` | #36 | ✔ |
| C36 | Cobros **simultáneos** (`tests/ordenes/concurrencia.test.js`) | ✅ | 8 cobros de "todo lo que falta" a la vez: uno 201, siete 409 y lo pagado = 61. Dos personas pagan la última unidad: 201 y 409 `ITEM_YA_PAGADO`. **Sin `bloquearOrden` en el cobro, las dos fallan** (comprobado: 4 de 8 se registraban, 244 Bs pagados de una orden de 61). Anular y abrir una orden en la misma mesa a la vez (5 rondas): nunca dos órdenes abiertas; con una apertura en curso, anular espera y responde 409 `MESA_OCUPADA`. **Sin el `FOR UPDATE` de la mesa al anular, las dos fallan** (comprobado) | #36 | ✔ |
| R36 | Rutas que se quitaron | ✅ | `POST /ordenes/:id/finalizar`, `GET` y `POST /pagos`, `DELETE /pagos/:id`: 404 | #36 | ✔ |

Además de los casos del análisis, `tests/ordenes/` fija lo que ya funciona (✅): abrir una orden ocupa la mesa, quitar un ítem descuenta su importe, un descuento del 10 % se aplica y se quita, cobrar en efectivo lo que falta registra un cobro y libera la mesa, una orden cobrada no se cobra dos veces, el filtro de comandas por zona y el avance recibido → preparando → terminado → enviado.

## Reservas (`tests/reservas/`)

| Código | Caso | Cat. | Resultado esperado | Issue | Estado |
|--------|------|:----:|--------------------|-------|:------:|
| T9 | Dos reservas que se cruzan en la misma mesa | ✅ | La segunda se rechaza | — | ✔ |
| T9b | Dos reservas de la misma mesa separadas por más que `ventana_bloqueo` | ✅ | Las dos se crean | — | ✔ |
| T9c | Editar una reserva: cambiar el estado, o reenviar la misma `mesa_id` como número | ✅ | 200 | — | ✔ |
| T9d | Editar una reserva reenviando la misma `mesa_id` **como texto** (como lo hace el formulario) | ✅ | 200. El ID se compara como número y reenviar la misma mesa y hora conserva el horario | #50 | ✔ |
| T9e | Marcar LLEGO o CANCELADA una reserva cuya hora ya pasó, reenviando la misma hora | ✅ | 200. #50 temía un error de `isFuture`: no ocurre, porque Sequelize solo valida los campos que cambian | #50 | ✔ |
| R2 | Abrir una orden en una mesa con reserva dentro de `ventana_llegada` | ✅ | La reserva pasa a LLEGÓ; fuera de la ventana sigue PENDIENTE; en `GET /mesas` la mesa aparece reservada (estado 3) | — | ✔ |
| R3 | Reserva vencida (pasada la tolerancia de `minutos_tolerancia`) | ✅ | Pasa a EXPIRADA al listar las reservas, y la mesa reservada vuelve a libre al listar las mesas | RN-02 | ✔ |
| R4 | Cancelar una reserva (`DELETE`) | ✅ | 200. El detalle conserva la reserva en `CANCELADA` (RF-28), la lista de pendientes la omite y el horario queda libre | #50 | ✔ |
| PR1 | Cantidad de personas en la reserva (`tests/reservas/personas.test.js`) | ✅ | Se guarda y aparece en la lista (con `cantidadMaxima` de la mesa); es opcional (sin el campo, `""` o `null` = sin dato); `"2"` se acepta; se cambia y se borra al editar | #40 | ✔ |
| PR2 | Cantidad de personas inválida | ✅ | 0, negativo, decimal, texto o fuera del rango de un entero: 400 y no se guarda (al crear y al editar). La base también lo rechaza (`CHECK reserva_personas_positiva`) | #40 | ✔ |
| PR3 | Más personas que la capacidad de la mesa (⚠ decisión de Marcelo) | ✅ | Se guarda (201/200) y la respuesta trae `aviso`; justo la capacidad no avisa; al cambiar a una mesa más chica, avisa | #40 | ✔ |
| R1 | La fecha por defecto del formulario de reservas después de las 20:00 | ✅ | El día de hoy en Bolivia (corregido en #27; antes el de mañana, por usar UTC). Prueba unitaria de `fechaLocalISO` con el equipo en UTC, Tokio y La Paz; probado en Chrome con el navegador en UTC a las 21:00 de Bolivia (`main`: 26/11, con el arreglo: 25/11) | #27 | ✔ |
| Z27 | Zona horaria del servidor (`tests/infraestructura/zonaHoraria.test.js`, el proceso arranca en UTC) | ✅ | `TZ` y la conexión en `America/La_Paz`; una venta a las 21:00 cuenta en su día del dashboard y no en el siguiente; las asistencias de hoy incluyen las de las 00:30 y 21:30 y no la de ayer a las 22:00; `hora_inicio` y `hora_fin` de los juegos en hora de Bolivia; una reserva para las 19:00 se guarda como 23:00 UTC. Con `main` fallan 11 de 14 | #27 | ✔ |
| Z110 | Arranque con el puerto ocupado (`tests/infraestructura/arranque.test.js`) | ✅ | `escuchar()` rechaza con *"El puerto N ya está en uso…"* incluso si el ocupante escucha solo en `127.0.0.1` o `0.0.0.0`. `src/server.js` se prueba en un proceso aparte con el puerto ocupado y muestra ese mensaje y termina con código 1 antes de anunciar la escucha. Antes de #110 decía «escuchando» y a los ~10 s terminaba solo con código 0. Antes de #150, en Windows arrancaba igual con un ocupante solo en IPv4 | #110, #150 | ✔ |

Las pruebas leen `ventana_bloqueo`, `ventana_llegada` y `minutos_tolerancia` de la configuración en lugar de fijar los minutos, así que no cambian cuando se ajusta el seed (#98) o cuando el ADMIN edita los valores (#51).

## Asistencia (`tests/asistencia/`)

| Código | Caso | Cat. | Resultado esperado | Issue | Estado |
|--------|------|:----:|--------------------|-------|:------:|
| A1 | Registrar dos veces la llegada del mismo empleado el mismo día | ✅ | La segunda responde **409** (corregido en #30; antes 201). También con 6 pedidos a la vez (uno 201, cinco 409), con un INSERT directo (lo rechaza la base) y con el día de Bolivia (23:30 y 00:30 son días distintos; 19:00 y 21:00 del mismo día chocan). Después de anular, se puede registrar otra vez | #30 | ✔ |
| A2 | Aprobar con contraseña incorrecta o con la firma de un MESERO | ✅ | **403** y la asistencia sigue sin aprobar (era 401, que el frontend toma como sesión vencida y cerraba la sesión del cajero, #26) | #26 | ✔ |
| A3 | Aprobar con la firma del ADMIN o del CAJERO | ✅ | 200 y queda aprobada | — | ✔ |
| A4 | Borrar una asistencia aprobada sin firma | ✅ | **400** y sigue aprobada (corregido en #30; antes 200 y borrado físico). Con firma incorrecta o de un MESERO, 403; con la del ADMIN, se anula. Anular nunca borra: queda `deletedAt` y `anulada_por`. Una asistencia **sin aprobar** se anula sin firma | #30 | ✔ |
| A8 | Llegada con las credenciales del propio empleado (RF-43, `tests/asistencia/llegadaYAnulacion.test.js`) | ✅ | Sin credenciales 400; contraseña incorrecta o empleado inactivo 403; credenciales de otro empleado que el elegido 400; la contraseña no vuelve en la respuesta (#30) | #30 | ✔ |
| A5 | Guardar un horario con hora de salida | 🐞 | Se guardan entrada y salida (hoy solo la entrada) | #61 | ✔ |
| A5b | Editar los horarios de un empleado con asistencias anteriores | 🐞 | El horario usado por las asistencias sigue existiendo (hoy se borra: `destroy` + `bulkCreate`) | #61 | ✔ |
| A6 | El navegador envía un descuento por atraso que no corresponde | ✅ | Un empleado puntual que manda el −100 % queda sin descuento, y uno que llega 30 min tarde y manda "sin descuento" queda con el −100 % (corregido en #29; antes se guardaba el enviado) | #29 | ✔ |
| A7 | Bordes de RN-01 (`tests/asistencia/atraso.test.js`): llegada antes de la hora, a la hora, 9:59, 10:00, 19:59, 20:00, 25:00, 25:01 y 3 h | ✅ | 0, 0, 0, 10, 10, 20, 20, 100 y 100 %. Funciones puras al segundo y la API con el reloj del servidor fijado (`utils/reloj.js`). También: un horario de otro día → 400; FALTA y PERMISO sin descuento (⚠ P-07) | #29 | ✔ |
| T11 | Registrar la llegada de un empleado sin horario ese día | ✅ | 400 con un mensaje claro (corregido en #28; antes 500). Decisión de Marcelo: sin horario se rechaza. También un horario de otro empleado → 400 | #28 | ✔ |

## Catálogo y espacio (`tests/catalogo/`)

| Código | Caso | Cat. | Resultado esperado | Issue | Estado |
|--------|------|:----:|--------------------|-------|:------:|
| F2 | Crear o editar un juego con categorías | ✅ | 201/200 y las categorías guardadas (corregido en #24; antes 500 `setCategorias is not a function` y, al crear, el juego quedaba sin categorías). También: quitar, volver a asignar y repetir un id (F2b); una categoría que no existe → 400 sin cambiar nada, al crear y al editar (F2c, F2d) | #24 | ✔ |
| C1 | Editar un producto conservando una de sus categorías | ✅ | 200 y el producto conserva sus categorías (corregido en #78; antes 400 y quedaba sin ninguna). También: agregar, quitar y volver a asignar (C1b); una categoría que no existe → 400 sin cambiar nada, al crear y al editar (C1c, C1d); `juego_categoria` admite volver a asignar una categoría quitada (el servicio de juegos, en F2) | #78 | ✔ |
| T4 | Crear una mesa sin nombre | ✅ | 400 (corregido en #28; antes 500). También con el nombre vacío | #28 | ✔ |
| C2 | Crear un juego sin `tiempo_partida` | ✅ | 400 (corregido en #28; antes 500), también con 0, un texto o `null`. El formulario del panel no mandaba el campo: crear un juego desde el panel daba 500. **Probado en Chrome (#28):** con `main`, 500; con el arreglo, 201 | #28 | ✔ |
| C3 | Crear un empleado con dirección | ✅ | La dirección se guarda (corregido en #28; antes se descartaba) | #28 | ✔ |
| M28 | Modelos frente a la base (`tests/infraestructura/modelosYBase.test.js`) | ✅ | Textos más largos que su `varchar` (teléfono de cliente, nombre de producto, CI de empleado) → 400, no 500; un `INSERT` sin `finalizado`/`aprobado` queda en `false`; un borrado físico de descuento de atraso, horario, empleado, producto, juego, cliente o mesa con historial se rechaza (`RESTRICT`) y no se lleva asistencias, ventas ni reservas; borrar una orden sí borra sus ítems | #28 | ✔ |
| T12 | Crear un producto o un juego con precio 0 | ⏳ | Hoy 400. Si el precio 0 es válido lo confirma el dueño (⚠ en #52); la prueba se escribe en el PR de #52 con la regla confirmada | #52 | — |
| P1 | Crear un producto con una zona que no es `COCINA` ni `CAFETERIA` | ✅ | **400** (corregido en #32; antes 201 con cualquier texto). `tests/catalogo/zonas.test.js`: se guarda normalizada (`cocina`, ` Cafetería `); `Barra`, `Postres`, vacío, `JUEGO` o sin zona → 400; editar a una zona inválida no cambia nada; importación con zonas normalizadas y con una fila inválida (400 con la fila, no importa ninguna); la base rechaza un `INSERT` directo (`CHECK`) | #32 | ✔ |
| T16 | Catálogo de juegos sin sesión | ✅ / ⏳ | 200 sin token, con los juegos del seed (catálogo por QR). Si se muestran los juegos desactivados lo decide el dueño (P-18) | #58 | ✔ |
| TJ1 | Tamaños de juego (`tests/catalogo/tamanos.test.js`): CRUD y permisos | ✅ | El ADMIN crea, edita, desactiva y reactiva; `?activos=true` deja fuera los desactivados. CAJERO y MESERO los ven (`catalogo.ver`) pero reciben 403 al crear o editar; sin sesión, 401 | #37 | ✔ |
| TJ2 | Datos inválidos y nombre repetido | ✅ | Precio negativo, con 3 decimales o texto; color que no es `#RRGGBB` (también con CSS); nombre vacío, solo espacios o de más de 50: 400 y no cambia nada. Nombre repetido sin distinguir mayúsculas ni espacios (`mediano DOBLE`): 409 `TAMANO_DUPLICADO`, también al renombrar. Precio 0 se acepta (ADR-007: ≥ 0; ⚠ T12 / #52). La base rechaza un `INSERT` directo (`CHECK` de precio y color, índice único) | #37 | ✔ |
| TJ3 | D1 · desactivar un tamaño con juegos | ✅ | 409 `TAMANO_CON_JUEGOS` con cuántos son (cuenta los juegos desactivados; no los borrados). Pasados sus juegos a otro tamaño, se desactiva. Un tamaño desactivado no se asigna a un juego: 409 al crearlo o editarlo | #37 | ✔ |
| TJ4 | Precio al prestar y cambio de precio (criterios de aceptación de #37) | ✅ | Juego "Mediano" a 15: la orden suma 15 y el ítem guarda 15. Al subir el tamaño a 20: la orden abierta sigue en 15 (total, ítem y cuenta), una orden nueva usa 20 y prestar el mismo juego otra vez en la orden abierta crea otra línea a 20 (D4, ⚠). Cobrar por ítems esa orden (15 + 20) cuadra con `precio_unitario` y el dashboard reparte lo cobrado (juegos 35) aunque después el tamaño pase a 40. Juego sin tamaño: 409 `JUEGO_SIN_TAMANO` | #37 | ✔ |
| TJ5 | Juegos sin precio propio e importación | ✅ | `POST`/`PUT /juegos` con `precio`: 400; sin `tamano_id` o con uno que no existe: 400. Las respuestas traen `tamano` y `precio` = el del tamaño. Excel: `tamano` por nombre (sin mayúsculas); uno que no existe o desactivado: 400 con la fila y no importa ninguna; una planilla vieja con `precio`: 400; la plantilla trae `tamano` | #37 | ✔ |
| TJ6 | Migraciones de #37 con datos (`tests/infraestructura/migracionTamanos.test.js`) | ✅ | Con juegos a 10, 15, 15, 25 y uno borrado a 12.50: `up` crea 4 tamaños ("Tamaño 12.50 Bs", gris) y asigna todos sin cambiar ningún precio; `down` deja en `juego.precio` el precio actual de cada tamaño (también de un juego creado después) y vuelve a NOT NULL; `up` otra vez no pierde filas; los `precio_unitario` no cambian; un `down` imposible (juego sin precio ni tamaño) falla y no cambia nada | #37 | ✔ |
| — | CRUD básico de categorías, productos, juegos, pisos y mesas (ADMIN), datos obligatorios (400) y capacidad máxima menor a la mínima (4xx) | ✅ | 201 / 200 / 400 | — | ✔ |

## Empleados (`tests/empleados/`)

| Código | Caso | Cat. | Resultado esperado | Issue | Estado |
|--------|------|:----:|--------------------|-------|:------:|
| E1 | Editar al ADMIN desde el panel cambiando solo la contraseña | ✅ | 200, sigue siendo `ADMIN` y entra con la contraseña nueva (corregido en #109: el selector no tenía `ADMIN` y guardaba `rol = ''`). El formulario se probó en Chrome | #109 | ✔ |
| E2 | Crear o editar un empleado con un rol que no es `ADMIN`, `CAJERO` ni `MESERO` (vacío, `COCINERO`, en minúsculas, nulo) | ✅ | 400 y no se guarda nada | #109 | ✔ |
| E3 | Quitar el rol o desactivar al último ADMIN activo (también con un ADMIN inactivo de más, y dos cambios simultáneos) | ✅ | 409 y no cambia nada; con dos ADMIN activos, uno sí se puede cambiar (RN-18) | #109 | ✔ |

## Apertura y cierre del día (`tests/jornada/`)

| Código | Caso | Cat. | Resultado esperado | Issue | Estado |
|--------|------|:----:|--------------------|-------|:------:|
| D1 | Estado del día (`GET /jornadas/actual`) | ✅ | Abierto con su fecha y quién lo abrió; después de cerrar, **cualquier usuario** lo ve cerrado con su resumen (T15 en la API); sin jornadas, `{ abierta: false, jornada: null }` | #34 | ✔ |
| D2 | CI y contraseña de quien abre o cierra (RF-22, RN-16) | ✅ | Sin credenciales 400; contraseña incorrecta o rol sin `dia.abrir_cerrar` 403 (no 401) y nada cambia; abre uno y cierra otro, y queda registrado quién (no el dueño de la sesión) | #34 | ✔ |
| D3 | Resumen del cierre (P-09, valor de prueba) | ✅ | 2 órdenes: 68 Bs, efectivo 38, QR 30, 1 descuento de 11 Bs; coincide con el dashboard del día (#31); solo cuenta lo cobrado entre la apertura y el cierre | #34 | ✔ |
| D4 | Operar con el día cerrado | ✅ | Abrir una orden, agregar productos o juegos y cobrar (`POST /ordenes/:id/cobros` desde #36): 409 `DIA_CERRADO` sin cambiar nada; ver mesas y órdenes sigue funcionando. Anular un cobro: CB9 | #34, #36 | ✔ |
| D5 | Cerrar con órdenes abiertas (⚠ decisión de Marcelo) | ✅ | 409 `ORDENES_ABIERTAS` con la lista de órdenes y mesas; el día sigue abierto. Cobrada o borrada la orden, se cierra | #34 | ✔ |
| D6 | Abrir: uno a la vez y una jornada por fecha | ✅ | Con un día abierto, 409; hoy ya cerrado, 409 (el administrador lo reabre, D8); al día siguiente, jornada nueva; a las 21:00 de Bolivia la fecha es la de Bolivia (no UTC); 3 aperturas a la vez → una 201; la base rechaza un INSERT a mano (índices `jornada_una_abierta` y `jornada_un_dia_por_fecha`) | #34 | ✔ |
| D7 | Cerrar mientras se abren órdenes (carrera) | ✅ | Un cierre y 8 aperturas a la vez: nunca queda una orden abierta con el día cerrado. Con un cierre en curso (fila bloqueada), las aperturas esperan y reciben 409: **sin el `FOR SHARE` esta prueba falla** (comprobado). Dos cierres a la vez: uno 200, otro 409 | #34 | ✔ |
| D8 | Reabrir un día cerrado (RF-56; ⚠ valor de prueba: solo el ADMIN y solo el último día, P-09) | ✅ | El ADMIN reabre con un motivo: la misma jornada vuelve a abierta, se toman y cobran órdenes y queda la reapertura (quién, cuándo, motivo y el cierre deshecho); si firma con la sesión del mesero, queda el ADMIN. Firma de CAJERO o MESERO, o contraseña incorrecta: 403. Sin motivo, vacío o de más de 255: 400. Volver a cerrar recalcula el resumen (coincide con el dashboard) y el anterior queda en la reapertura; dos reaperturas, dos filas. Con otro día abierto, 409; un día que no es el último o ya abierto, 409; un id que no existe, 404. La base rechaza a mano un segundo día abierto (`jornada_una_abierta`) y un motivo vacío. Dos reaperturas a la vez: una 200 y otra 409 con una sola fila (**sin el `FOR UPDATE` esta prueba falla**, comprobado). Reabrir y abrir hoy a la vez: nunca dos días abiertos | #35 | ✔ |

## Solo del navegador (pruebas manuales)

| Código | Caso | Resultado esperado | Issue |
|--------|------|--------------------|-------|
| T8 / F1 | Cliente con nombre `<img src=x onerror=…>` y buscarlo en *Nueva reserva*. Lo mismo con productos, categorías, empleados, mesas, el comentario de un ítem y un juego con enlace `javascript:`, recorriendo las pantallas como MESERO, CAJERO, ADMIN y cliente | El texto se ve tal cual; no se ejecuta nada. (La API guarda el texto tal cual y lo devuelve en JSON: eso es correcto; el problema era cómo lo insertaba el frontend). **Probado en Chrome el 25/11 (#23):** con `main` el código se ejecutó 15 veces en 13 pantallas; con el arreglo, 0. `escaparHTML` y `urlSegura` tienen pruebas unitarias (`npm run test:frontend`) | #23 ✅ |
| F5 (UI) | El MESERO entra a *Asistencia* | Si el servidor responde 403, la pantalla muestra un error de permisos, no "No hay turnos pendientes" | #63 |
| F6 | Pantalla de mesas en 390 px de ancho | El menú se colapsa y las tarjetas no se cortan | #73 |
| F7 | Consola del navegador al recorrer las pantallas | Sin errores 404 ni 403 propios. **Imágenes probadas en Chrome el 25/11 (#96):** con dos juegos y un producto con foto, `main` da 404 en las tres pantallas (el catálogo busca `productos/catan.jpg`; el POS y el admin, `imagenes/cafe.png` y `imagenes/uno.png`); con el arreglo, las tres fotos se ven en el catálogo, el POS y el admin, sin ningún 404. `rutaImagen` tiene pruebas unitarias | #63, #96 ✅ |
| P1 (UI) | Un producto de zona `CAFETERIA` en el POS | Aparece en la pestaña de bebidas. **Probado en la sesión 4.4** | #32 ✅ |
| P10 | Cobrar una orden de más de 1000 Bs | El monto a cobrar es el total de la API. **Probado en Chrome el 08/12 (#36)** con el modal Cobrar nuevo, que no lee nada de la pantalla: orden de 54.90 (10 %) cobrada por ítems (Cappuccino 16.20 con 20 recibidos → vuelto 3.80; Catan 22.50 con QR 20 + efectivo 2.50), QR de 30 con 16.20 por cobrar → aviso de RN-14 y no deja confirmar; anular un cobro (dos clics); el panel muestra *Pagado / Falta*; por monto 10; todo lo que falta con 100 recibidos → vuelto 71.30 y la mesa queda libre; orden de total 0 → *Cerrar cuenta*; el MESERO no ve *Anular*; con el día cerrado se ve el 409. La cuenta del vuelto tiene pruebas unitarias (`frontend/tests/cobro.test.js`) | #36 ✅ |
| TJ (UI) | Tamaños desde el catálogo del admin y etiqueta en el POS | **Probado en Chromium el 08/12 (#37)** sobre una base migrada desde `main`: el panel *Tamaños* lista los "Tamaño N Bs" grises de la migración; se crea *Mediano* (15, azul) y se renombra el de 25 a *Grande* (rojo); desactivar *Grande* con Catan muestra el 409 *"tiene 1 juego(s)…"*; el formulario de un juego pide el tamaño en lugar del precio (*"Mediano · Bs 15.00"*); las tarjetas del admin y del POS muestran la etiqueta de color, y prestar Catan después del cambio guarda 15. Validación del color y contraste del texto con pruebas unitarias (`frontend/tests/tamanos.test.js`) | #37 ✅ |
| R1 | Abrir *Nueva reserva* después de las 20:00 | La fecha por defecto es la de hoy. **Probado en Chrome el 25/11 (#27)** con el navegador en UTC y el reloj a las 21:00 de Bolivia | #27 ✅ |
| T15 | Cerrar el día y entrar desde otro navegador | El día figura cerrado, con su resumen, y abrir una orden responde 409. **Probado en Chrome el 25/11 (#34):** el mesero abre el día con sus credenciales; cerrar con una orden abierta muestra la mesa; cobrada, el cajero cierra; otro navegador (cajero) entra directo a *Día cerrado* con el mismo resumen y `index.html` lo devuelve ahí; `localStorage` ya no guarda `dia_cerrado` | #34 ✅ |
| D8 (UI) | Reabrir el día desde la pantalla del día con la sesión del cajero | **Probado en Chrome el 07/12 (#35):** con el día cerrado aparece *Reabrir este día (administrador)*; con la firma del cajero se ve *"no tiene permiso para reabrir el día (dia.reabrir)"*; con la del ADMIN reabre y vuelve a la pantalla principal; con el día abierto se ve *"Reabierto por … a las …: motivo"*; al volver a cerrar, el resumen pasa de 1 orden (18 Bs) a 2 (36 Bs) | #35 ✅ |
| T1 (UI) | Con un token vencido o con otra firma, abrir cualquier pantalla. Con la sesión del MESERO, pedir una ruta de ADMIN. Aprobar una asistencia con la contraseña del supervisor mal escrita | Vuelve al login con *"La sesión venció…"* o *"Token inválido…"*; el 403 muestra *Sin permiso* y no cierra la sesión; la firma incorrecta tampoco la cierra (probado en Chrome el 25/11) | #26 |
