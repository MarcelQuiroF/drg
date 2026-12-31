# Matriz de brechas

> **24/12/2026 · Versión 0.19.** Todas las filas se compararon con el código de `main` (commit `57f1af5`) y los cambios posteriores se revisaron hasta `de60acc`. Lo que solo se ve con el local (impresora, PC de caja, servidor del negocio) no está probado.

## Leyenda

| Estado | Significado |
|:------:|-------------|
| ✅ | Está en el código y cumple el requisito |
| ⚠ | Está, pero hace algo distinto de lo pedido |
| 🟡 | Está a medias |
| ❌ | No existe |
| ➖ | Fuera de alcance |

## Resumen

| Módulo | ✅ | ⚠ | 🟡 | ❌ | ➖ |
|--------|:--:|:--:|:--:|:--:|:--:|
| Mesas y espacio | 5 | — | — | — | — |
| Órdenes | 8 | — | — | — | — |
| Comandas | 2 | — | — | — | — |
| Pagos y caja | 9 | — | — | — | 1 |
| Reservas y clientes | 6 | — | — | — | — |
| Productos | 5 | — | — | 1 | — |
| Juegos | 4 | — | — | 1 | — |
| Catálogo público y configuración | 4 | — | — | — | — |
| Empleados y asistencia | 5 | — | — | — | — |
| Reportes | 5 | — | — | 1 | — |
| Seguridad y auditoría | 3 | — | 1 | 1 | 1 |
| Dragomonedas | 5 | — | — | — | — |
| PWA del personal | 2 | — | 1 | — | — |
| **Total (71 requisitos funcionales)** | **63** | **0** | **2** | **4** | **2** |

De los 14 requisitos no funcionales, 8 están cumplidos y 6 a medias. RF-04, RF-05, RF-16 (reemplazado por RF-64) y RF-19 se descartaron y no se cuentan. No existe RF-75.

## Lo que falta

| Qué | Requisito | Toca dinero, concurrencia o migraciones |
|-----|-----------|------------------------------------------|
| Copia de los respaldos fuera del servidor (⚠ destino por decidir, P-14) y prueba de restauración en el servidor real | RF-54, RNF-07 | No |
| Probar el sonido y la notificación en celulares reales | RF-65 | No |

Además quedan el despliegue del negocio (RNF-01, RNF-02, datos base de #197) los de prioridad futura (RF-32, RF-39, RF-48, RF-53) y los requisitos no funcionales a medias (entre ellos, probar la web en celular y tablet reales, RNF-03).

Marcelo respondió por el dueño el 24/12/2026 (#382) la duración de la sesión (RF-74), el valor de una Dragomoneda y otros puntos. De esas respuestas no falta nada en el código, pero ⚠ se confirman en la [segunda entrevista](preguntas-dueno.md#para-la-segunda-entrevista).

## Detalle

### Mesas y espacio

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RF-01 | ✅ | Mapa de mesas como tarjetas, por piso o general, con número, capacidad y estado | — |
| RF-02 | ✅ | Capacidad mínima y máxima, validadas en el modelo | — |
| RF-03 | ✅ | El administrador crea, edita y desactiva mesas y pisos. El número no se repite en un piso, y no se desactiva una mesa con orden o reservas pendientes (#48, #274) | — |
| RF-06 | ✅ | Al abrir la orden, la caja y la PWA muestran quién reservó, a qué hora y cuántos son, y la reserva pasa a `LLEGO` solo si se confirma (#49). La mesa no se da a otra persona sin cancelar o mover antes la reserva. Sin internet la caja no avisa | — |
| RF-55 | ✅ | La orden se mueve a una mesa libre y sin reserva próxima, con ítems, descuentos y pagos (#38) | — |

### Órdenes

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RF-07 | ✅ | Mesa libre abre una orden; mesa ocupada muestra la suya. Un reintento no abre otra (#45, #282) | — |
| RF-08 | ✅ | Se agregan, cambian y quitan productos y juegos, y el total se recalcula en el servidor con el precio cobrado | — |
| RF-09 | ✅ | Comentario por producto y por juego, que sale en la comanda (#42) | — |
| RF-10 | ✅ | Pestañas de comida, bebida y juegos, y búsqueda por nombre en la caja y en la PWA | — |
| RF-11 | ✅ | Descuento a la orden o a un ítem, con motivo obligatorio, quién lo aplicó y sus reglas de línea (#39, #248) | — |
| RF-12 | ✅ | El servidor rechaza cambios en una orden cobrada | — |
| RF-13 | ✅ | Se guarda quién abrió la orden (#46), quién cobró y anuló cada cobro (#36) y quién envió cada pedido de la PWA. El administrador lo ve en *Órdenes del día*. Las órdenes anteriores a #46 no tienen quién las abrió | — |
| RF-76 | ✅ | Solo se quita o baja lo que cocina no empezó, y no se borra una orden con pagos o preparación (#43, #44, #211). Cocina y cafetería no ven órdenes, así que no las borran | — |

### Comandas

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RF-14 | ✅ | Lista cerrada: `COCINA` y `CAFETERIA` (#32) | — |
| RF-15 | ✅ | Impresión por zona eligiendo unidades, con historial y "desmarcar", también sin internet (#293, #311). ⚠ Modelo de la impresora sin definir (P-10) | Imprimir desde el servidor: #67 |

### Pagos y caja

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RF-17 | ✅ | Efectivo, QR o ambos, en un solo flujo de cobro (#21, #36) | — |
| RF-18 | ✅ | Cuenta por ítems o por monto, con pagos parciales. La cuenta por ítems todavía no funciona sin internet | — |
| RF-20 | ✅ | Muestra lo que falta y el vuelto, y no registra un QR mayor al total | — |
| RF-21 | ✅ | La mesa se libera al cubrir el total (tolerancia 0.50 Bs). Una cuenta en 0 Bs se cierra sin pagos y no cuenta como orden en el resumen ni en el panel; su descuento sí se suma (#345) | — |
| RF-22 | ✅ | Abrir y cerrar con CI y contraseña, resumen con efectivo y QR, sin órdenes fuera del día (#34) y aviso de llegadas sin confirmar al cerrar (#331). Abren el administrador, el cajero y el mesero; cambiarlo desde el panel queda fuera (RF-58) | — |
| RF-56 | ✅ | Solo el administrador reabre el último día, con firma y motivo (#35) | — |
| RF-23 | ✅ | Monto inicial al abrir, conteo a ciegas al cerrar y diferencia guardada con el resumen; avisa si no coincide y no impide cerrar (#65). El dinero se pone solo al abrir, así que no se registran entradas ni salidas durante el día (P-54). ⚠ Hay otros valores de prueba (P-55 a P-59) | — |
| RF-24 | ➖ | Sin facturación | Futuro |
| RF-71 | ✅ | El efectivo aparece con el monto a pagar; al tocarlo se borra y el resto pasa a QR, con y sin internet (#327) | — |
| RF-72 | ✅ | Canje como descuento a la orden o a un ítem, con saldo, historial y detalle en el panel (#244). El servidor calcula los Bs con el valor de la Dragomoneda, 20 Bs (#382). No funciona sin internet ni con entrada por persona. ⚠ Topes sin definir (P-44) | — |

### Reservas y clientes

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RF-25 | ✅ | Cliente, mesa, fecha, hora y cantidad de personas opcional, con aviso si supera la capacidad (#40) | — |
| RF-26 | ✅ | Dos reservas de la misma mesa no se cruzan, tampoco si llegan a la vez (#289) | — |
| RF-27 | ✅ | No se crean reservas en el pasado | — |
| RF-28 | ✅ | Se ven, editan y cancelan (queda `CANCELADA`), y la mesa se libera al cancelar o mover la reserva (#157) | — |
| RF-29 | ✅ | Pasada la tolerancia configurada (30 min) la reserva expira y la mesa se libera. Lo hace el servidor cada 30 segundos, sin depender de qué pantalla esté abierta (#51) | — |
| RF-30 | ✅ | Búsqueda por nombre o CI; CI y teléfono no se repiten | — |

### Productos

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RF-31 | ✅ | Alta, edición y baja con precio, zona, categorías, imagen y descripción (#52) | — |
| RF-32 | ❌ | El producto no tiene costo. El dueño no lo quiere por ahora | #54 (futuro) |
| RF-33 | ✅ | Solo el administrador marca agotado; no se muestra al tomar pedidos y el servidor lo rechaza (#53) | — |
| RF-34 | ✅ | No se repite el nombre en la misma categoría y zona (#273) | — |
| RF-35 | ✅ | Categorías de productos y de juegos: crear, renombrar y borrar (#55, #56) | — |
| RF-36 | ✅ | Carga desde `.xlsx` de hasta 2 MB con plantillas y permiso propio (#57) | — |

### Juegos

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RF-37 | ✅ | Todos los campos pedidos, con categorías y tamaño (#37, #216) | — |
| RF-57 | ✅ | Tamaños con precio y color; la línea ya pedida conserva su precio. ⚠ Falta cargar qué tamaño es cada juego y su color (P-36) | Hacer obligatorio el tamaño cuando cada juego tenga el suyo: #158 (`juego.precio` ya se borró) |
| RF-38 | ✅ | Cada préstamo se registra en la mesa con su hora y se cobra | — |
| RF-39 | ❌ | No hay lectura de códigos (prioridad baja) | #59 (futuro) |
| RF-40 | ✅ | La landing ofrece búsqueda, filtros, jugadores, tiempo, edad y «Ver reglas» si hay enlace. El QR de mesa abre `/#menu` y el de juegos `/#juegos` (#58). ⚠ Falta cargar el enlace de cada juego e imprimir los QR con el dominio | — |

### Catálogo público y configuración

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RF-67 | ✅ | La landing lee el catálogo sin sesión, solo juegos activos y sin datos personales, y arma el mensaje de WhatsApp (#218, #219) | — |
| RF-68 | ✅ | Descripción opcional por producto, visible en la landing (#216) | — |
| RF-69 | ✅ | Pantalla de configuración con historial de cambios (#230, #232) | — |
| RF-70 | ✅ | Entrada por persona en el total, los descuentos y la cuenta por ítems (#231, #233) | — |

### Empleados y asistencia

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RF-41 | ✅ | Alta, edición y desactivación con un rol, CI único y teléfono y correo validados (#60) | — |
| RF-42 | ✅ | Horario por día con entrada y salida; lo anterior no se pierde (#61, #275) | — |
| RF-43 | ✅ | La llegada o el permiso se marcan con un toque y quedan pendientes hasta que alguien que autoriza confirma todos con una firma; una por empleado y por día, con aviso al cerrar (#331, #335). ⚠ Quien confirma puede confirmar la suya (valor de prueba) | — |
| RF-44 | ✅ | El servidor calcula el atraso y registra las faltas al cerrar el día; el permiso no descuenta. El administrador configura tramos, falta y permiso en porcentaje o Bs, y quita o restaura un descuento (#29, #331, #335). ⚠ Cuándo se registra la falta y a quiénes, y que un día sin abrir no genere faltas: valores de prueba | — |
| RF-45 | ✅ | Reporte mensual por empleado con porcentaje acumulado y ventana de sueldo neto que no guarda el sueldo (#62) | — |

### Reportes

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RF-46 | ✅ | Hoy, ayer, esta semana (desde el lunes), semana anterior, este mes, 7 y 30 días, todo y rango libre (#332) | — |
| RF-47 | ✅ | Ingresos por método, órdenes, más vendidos, entradas y reservas sin las canceladas (#332), contadas por el día reservado (#341); mesas ocupadas ahora y atrasos por empleado con su descuento (#361). ⚠ "Ocupada" = con orden abierta (valor de prueba) | — |
| RF-48 | ❌ | Sin costo no hay ganancia | #54 (futuro) |
| RF-49 | ✅ | Todos los descuentos con fecha, orden, monto, motivo, autor, reserva, ítem y canje (#39, #250) | — |
| RF-50 | ✅ | Sección *Ventas por empleado* del panel: por empleado y fechas, las órdenes que abrió y los cobros que registró, con efectivo, QR y total (#47) | — |
| RF-51 | ✅ | Los reportes piden el permiso `reportes.ver`, que solo tiene el administrador | — |

### Seguridad y auditoría

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RF-52 | ✅ | Sesión con CI y contraseña; cada ruta pide un permiso (ADR-008) y hay límite de intentos | |
| RF-53 | ❌ | No hay bitácora general; sí historial de configuración y de Dragomonedas | #66 (futuro) |
| RF-54 | 🟡 | Respaldo cada madrugada, al cerrar el día y a mano, con la fecha del último y avisos en el panel (`respaldoService.js`). Falta activarlo en el servidor real y elegir dónde va la copia de afuera (⚠ P-14) | #75 |
| RF-58 | ➖ | Fuera de la primera entrega (Marcelo 24/12). Solo autorizar asistencias se cambia desde el panel, por empleado (ADR-017); el resto del mapa de permisos, incluido abrir caja, está en el código | #87 |
| RF-73 | ✅ | Mínimo 8 caracteres y solo el administrador las cambia (#190) | — |
| RF-74 | ✅ | Cada petición comprueba que el empleado siga activo y salir cierra la sesión (#60, #191). Vence a las 8 h, sin relación con el turno | — |

### Dragomonedas

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RF-59 | ✅ | Tras el cobro se asignan a uno o varios números, o se omite (#164). Una orden con entrada por persona no las da (#382) | — |
| RF-60 | ✅ | Historial que no se edita; ajuste y reversión como movimientos nuevos; sin saldo negativo | — |
| RF-61 | ✅ | Carga masiva con interruptor para el cajero, que suma y resta con un motivo y el tope por número, de 5 (#364, #382) | ⚠ Tope al restar (P-25) |
| RF-62 | ✅ | Clientes con saldo, historial y control de operaciones en el panel | — |
| RF-63 | ✅ | PWA de consulta de saldo que recuerda el número. Necesita el despliegue público | — |

### PWA del personal

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RF-64 | ✅ | Cocina y cafetería ven, preparan y entregan solo lo de su zona, también de mesas pagadas (#423). Al cerrar el día se avisa si quedó comida sin entregar, sin impedir el cierre (#346). ⚠ El administrador puede apagar el aviso; encendido como valor de prueba (P-60) | — |
| RF-65 | 🟡 | El mesero toma y envía pedidos, descuenta y sigue los estados. El aviso de "Listo" se ve, vibra y suena (#338), y llega como notificación con la app minimizada o el celular bloqueado (#386) | Probar el sonido y la notificación en un Android y un iPhone reales. |
| RF-66 | ✅ | El alcance de la sesión impide en el servidor cobrar y abrir o cerrar el día | — |

### No funcionales

| Req. | Estado | Situación actual | Pendiente |
|------|:------:|------------------|-----------|
| RNF-01 | 🟡 | Preparado para la nube (ADR-010, guía de despliegue y demo). Falta el servidor del negocio con su dominio | Etapa 7 |
| RNF-02 | 🟡 | La caja trabaja sin internet. El arranque automático del servidor se comprueba en el despliegue del negocio. ⚠ PC y navegador de la caja sin definir (P-13) | Etapa 7 |
| RNF-03 | 🟡 | La PWA del mesero es para celular, y en la web el inicio de sesión, mesas, orden, cobro, reservas y asistencia se adaptan a celular y tablet (#73). Falta probarlo en aparatos reales | Prueba general |
| RNF-04 | 🟡 | La PWA consulta cada 4 s en cocina y 6 s en el mesero: no garantiza menos de 2 s | ⚠ Confirmar con el dueño si alcanza |
| RNF-05 | ✅ | Hora de Bolivia en todo el sistema (#27) | — |
| RNF-06 | ✅ | Contraseñas con hash; no se muestran ni se registran | — |
| RNF-07 | 🟡 | `npm run respaldo:restaurar` compara tabla por tabla, y una prueba automática restaura en cada corrida. Probado el 24/12/2026 con la guía en Ubuntu 24.04. Falta repetirlo en el servidor real antes de la entrega | #75 |
| RNF-08 | ✅ | La API sirve a la web de caja y administración y a la PWA del personal. Los [endpoints](../03_diseno/endpoints.md) documentan las respuestas y los códigos HTTP. Los errores tienen un formato común y la importación por Excel distingue datos inválidos (400) de fallos inesperados (500) | — |
| RNF-09 | ✅ | Interfaz en español, pantallas oscuras pedidas y, en la web de caja y administración, campos con etiqueta, acciones usables con teclado, ventanas que se cierran con Escape y foco visible. No se revisó con un lector de pantalla ni se repasaron las PWA | — |
| RNF-10 | ✅ | Guías de instalación y despliegue. Nadie más que el equipo las ha seguido | — |
| RNF-11 | 🟡 | La caja abre sin internet, toma órdenes, imprime, cobra y descuenta, y sube todo sin duplicar; los conflictos se resuelven en el panel. La [prueba de corte](../05_pruebas/prueba-de-corte.md) pasó en un navegador; falta con la PC y la impresora del local | [Guía de papel](../04_implementacion/guia-papel-sin-internet.md) para lo que no cubre |
| RNF-12 | ✅ | Registro de accesos por día, sin datos personales, que se borra a la semana (#192) | — |
| RNF-13 | ✅ | Los dispositivos conocidos cuentan sus fallos aparte (#303). ⚠ Topes y 30 días de recuerdo, valores de prueba | — |
| RNF-14 | ✅ | La consulta pública de saldo limita por IP y por número (#170) | — |

## Descartados

| Req. | Motivo |
|------|--------|
| RF-04 Plano de mesas | La vista de mesas como tarjetas ya fue aceptada en un semestre anterior |
| RF-05 Estado "sucia" | No se usa en el local |
| RF-16 Pantalla de cocina | Cocina y cafetería solo usaban la comanda impresa. El 10/12/2026 se reemplazó por RF-64 a RF-66 (PWA del personal, ADR-012) |
| RF-19 CI o nombre en el pago | El dueño no lo quiere (16/12/2026) |

## Reglas de negocio frente al sistema

| Regla | Estado | Qué hace el sistema |
|-------|:------:|---------------------|
| RN-01 | ✅ | El servidor aplica la tabla 10 / 20 / más de 25 min, que carga la migración, y el administrador la cambia en *Configuración* (#335) |
| RN-02 | ✅ | Tolerancia de 30 min, configurable |
| RN-03 | ✅ | Las reservas las registra el personal; la landing solo arma el mensaje |
| RN-04 | ✅ | Por préstamo y por tamaño |
| RN-05 | ✅ | Se cobra al final, aunque se admiten pagos parciales |
| RN-06 | ✅ | Motivo obligatorio, sin tope, con control del administrador |
| RN-07 | ✅ | Una sola tolerancia de 0.50 Bs |
| RN-08 | ✅ | Un agotado no se puede pedir |
| RN-09 | ✅ | Empleados, productos, juegos y mesas se desactivan o se borran de forma lógica |
| RN-10 | ✅ | Confirma quien tenga el permiso, por rol o por empleado (ADR-017). ⚠ De momento puede confirmar su propia llegada (valor de prueba) |
| RN-11 | ✅ | El reporte acumula por mes (valor de prueba) |
| RN-12 | ✅ | Las reservas se separan 2 h, la mesa pasa a "reservada" 1 h antes (#51) y desde entonces solo se abre para el cliente de la reserva (#49) |
| RN-13 | ✅ | Solo se publican juegos activos. El listado interno y el detalle requieren sesión y `catalogo.ver` (#58) |
| RN-14 | ✅ | No se registra un QR mayor al total |
| RN-15 | ✅ | Mover exige mesa libre y sin reserva próxima |
| RN-16 | ✅ | Mesero y cajero comparten permisos, con las diferencias de `permisos.md` |
| RN-17 | ✅ | El administrador tiene todos los permisos |
| RN-18 | ✅ | No se puede quitar el último administrador activo |
| RN-19 | ✅ | Puntos escritos a mano, con topes configurables: 5 por número y 10 números (#382) |
| RN-20 | ✅ | Canje solo como descuento, a 20 Bs por Dragomoneda; el administrador cambia el valor (#382) |
| RN-21 | ✅ | Un número recibe puntos una vez por cobro del día abierto, salvo en una orden con entrada por persona (#382) |
| RN-22 | ✅ | Anular un cobro revierte sus puntos; lo canjeado se queda (⚠ P-46) |
| RN-23 | ✅ | Para los puntos acepta celulares bolivianos, y extranjeros con `+` y el código de país (#392; ⚠ confirmar el formato, P-27) |
| RN-24 | ✅ | Un modo de cobro de juegos para todo el local |
| RN-25 | ✅ | No se anula un cobro de un día cerrado |

## Lo que hay que corregir en la documentación del Drive

Los documentos del equipo se usan como fuente, pero tienen errores que no se deben copiar a los documentos nuevos ni repetir en una presentación:

1. **Arquitectura desactualizada.** `INGENIERÍA DE REQUERIMIENTOS` §6.3 describe una arquitectura en la nube (Supabase como BaaS, Supabase Auth con RLS). El sistema real es un backend propio en Express con JWT, desplegado en un servidor en la nube con la PC del local como caja (ADR-010, ADR-016). `DRG` (2025) también dice que la base está en Supabase.
2. **Pantallas de cocina frente a impresión.** El mismo documento habla de pantallas KDS "eliminando el uso de papel", mientras que los casos de uso y el local trabajan con **comandas impresas**.
3. **"Validar stock".** IR §5.1 dice que el sistema valida stock, pero no hay inventario: solo el estado "agotado".
4. **Roles inconsistentes.** Según el documento aparecen "Rol de Atención", "Mozo", "Barista", "Chef" o "Cocina"; el sistema tiene ADMIN, CAJERO, MESERO, COCINA y CAFETERIA.
5. **Casos de uso con errores de redacción.** En CU 2.5 ("Gestionar espacio") el propósito está copiado del caso 2.4. CU 1.1 repite el paso 15. CU 1.8 valida la contraseña *después* de guardar la llegada.
6. **Tolerancias que no coinciden.** Los documentos dicen 30 min para reservas; el documento técnico de servicios usa 20 min. El sistema usa 30 min, configurables (RN-02).
7. **Descripción de servicios.** El documento técnico de los servicios del backend presenta el descuento aleatorio de `asistenciaService` como una funcionalidad ("descuento estocástico"). Es un error: el descuento tiene que salir de la tabla RN-01.
8. **Códigos HTTP.** `DRG` (2025) dice que el token vencido responde 401. El sistema respondía 403 y desde #26 responde 401.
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
| 0.8 | 23/12/2026 | Todas las filas se comparan de nuevo con el código de `main` (#329); se agregan RF-59 a RF-66 y los RNF, y una lista de lo que falta |
| 0.9 | 23/12/2026 | Asistencia y reportes al día con #331 y #332, y las respuestas del 23/12 marcadas como pendientes (#336) |
| 0.10 | 23/12/2026 | RF-43, RF-44 y RN-01 cumplidos (#335) y sonido del aviso de "Listo" (#338) (#343) |
| 0.11 | 23/12/2026 | RF-47: las reservas ya se cuentan por el día reservado (#341) (#348) |
| 0.12 | 23/12/2026 | RF-23 cumplido: arqueo de caja (#65) |
| 0.13 | 24/12/2026 | Cierre de la tanda: conteos recalculados desde el detalle (RF-13, RF-64 y RF-54 ya estaban al día en sus filas), nota de RF-16 y correcciones sobre los documentos del Drive (#357) |
| 0.14 | 24/12/2026 | RF-29 cumplido y RN-12 con la hora de bloqueo del dueño (#51); RF-50 cumplido (#47) |
| 0.15 | 24/12/2026 | RF-06 y RN-12 cumplidos (#49); RF-47 cumplido con las mesas ocupadas y los atrasos (#361); RF-61 cumplido (#364) |
| 0.16 | 24/12/2026 | Respuestas de Marcelo por el dueño (#382): RF-22, RF-74 y RN-23 cumplidos; RF-58 fuera de alcance; RF-72, RN-19 y RN-20 con el valor de la Dragomoneda y el tope de 5 |
| 0.17 | 24/12/2026 | "Lo que falta": de RF-65 queda probarlo en celulares reales (#386), y RF-74 y RN-23 salen de lo pendiente del dueño, porque sus filas ya estaban cumplidas (#389). Respuestas de Marcelo del 24/12: RN-23 pasa a ⚠ (faltan los números extranjeros), RF-65 sin duda sobre a quién avisar y RNF-08 con lo que queda (#391) |
| 0.18 | 24/12/2026 | RN-23 cumplido: celulares extranjeros en las Dragomonedas (#392) |
| 0.19 | 24/12/2026 | RF-64: cocina y cafetería también marcan "Entregado" lo de su zona (#423). Ya figuraba como cumplido y esa parte faltaba; los conteos no cambian |
