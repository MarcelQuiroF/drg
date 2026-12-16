# Requisitos de DRG – Mesa Dragón

> **Versión 0.8 · 16/12/2026 · Estado: revisado por Marcelo; pendiente de validar con el dueño (presentación del MVP, 10/12/2026).**
> Reconstruidos a partir de los documentos del equipo original (ver [Fuentes en el contexto del negocio](../01_negocio/contexto.md#fuentes)). Se reescribieron para que cada requisito sea **uno solo, verificable y con su fuente**. Donde los documentos se contradicen o falta un dato, el requisito remite a una pregunta (`P-xx`) de [`preguntas-dueno.md`](preguntas-dueno.md).
> El estado de cada requisito en el sistema actual está en [`matriz-brechas.md`](matriz-brechas.md).

## Cómo leer este documento

- **Códigos:** `RF-xx` requisito funcional, `RN-xx` regla de negocio, `RNF-xx` requisito no funcional. Los códigos no se reutilizan: si un requisito se descarta, se marca como descartado.
- **Prioridad propuesta** (la confirma el dueño):
  - **I** · Imprescindible para empezar a usar el sistema en el local (MVP).
  - **D** · Deseable: aporta mucho, pero el local puede arrancar sin él.
  - **F** · Futuro: fuera de la primera entrega.
- **Validado:**
  - `Marcelo 25/11` · lo confirmó Marcelo, que conoce la operación del local. Se vuelve a confirmar con el dueño el 10/12.
  - `prueba` · valor provisional, para poder desarrollar y probar. Se cambia cuando el dueño responda.
  - `pendiente` · todavía sin respuesta.
  - `descartado` · no se hará. El código no se reutiliza.

---

## 1. Requisitos funcionales

### 1.1 Mesas y espacio

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-01 | El personal ve todas las mesas como tarjetas, filtradas por piso o en vista general, con su número, capacidad y estado (libre, ocupada o reservada) | E2, CU 1.4, IR, M1 | I | Marcelo 25/11 |
| RF-02 | Cada mesa tiene una capacidad mínima y máxima de personas | E2 | I | pendiente |
| RF-03 | El administrador crea, edita y desactiva mesas y pisos. Una mesa no puede tener un número repetido en su piso | CU 2.5 | I | pendiente |
| ~~RF-04~~ | ~~El administrador ubica cada mesa en el plano de su piso~~. **Descartado:** la vista de mesas como tarjetas ya fue aceptada en un semestre anterior; no hace falta un plano | CU 2.5, M1 | — | descartado |
| ~~RF-05~~ | ~~La mesa puede marcarse como "sucia"~~. **Descartado:** no se usa en el local | IR §3, M1 | — | descartado |
| RF-06 | Al abrir una orden en una mesa con una reserva activa, el sistema avisa al personal antes de continuar | CU 1.4, E1 | I | pendiente |
| RF-55 | El personal **mueve una orden abierta a otra mesa libre**, con todos sus ítems y pagos parciales; la mesa de origen queda libre. Caso típico: un grupo chico ocupa una mesa grande, el local se llena y llega un grupo grande | M1 | I | Marcelo 25/11 |

### 1.2 Órdenes

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-07 | Al seleccionar una mesa libre se abre una orden nueva; si está ocupada, se muestra su orden abierta | CU 1.2 | I | pendiente |
| RF-08 | El personal agrega productos y juegos a la orden, cambia cantidades y quita ítems, y el total se recalcula en el momento | CU 1.2, E2 | I | pendiente |
| RF-09 | Cada ítem (producto o juego) admite un comentario opcional (ej. "sin cebolla") que se imprime en la comanda | E2, CU 1.2 | I | pendiente |
| RF-10 | Al tomar el pedido, el personal filtra por tipo (comida, bebida, juego) o zona de preparación, y busca por nombre | CU 1.2 | I | pendiente |
| RF-11 | El cajero o el mesero aplica un descuento a la orden (porcentaje o monto) con un **comentario obligatorio** que lo justifique, sin tope y sin pedir autorización (RN-06) | E2, CU 1.2, M1 | I | Marcelo 25/11 |
| RF-12 | Una orden cerrada (cobrada) no se puede modificar | E2, CU 1.2 | I | pendiente |
| RF-13 | El sistema registra qué empleado abrió y qué empleado cobró cada orden | E2 (admin 10) | D | pendiente |

### 1.3 Comandas (cocina y cafetería)

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-14 | Cada producto pertenece a una zona de preparación: **Cocina** o **Cafetería** (P-12) | E2, CU 1.3, CU 2.3 | I | prueba |
| RF-15 | El personal imprime la comanda de una orden separada por zona, eligiendo qué productos y cuántas unidades, con un contador de lo ya impreso. No se puede imprimir sin seleccionar nada. Cocina y cafetería reciben la comanda impresa. ⚠ Si el dueño confirma la pantalla de cocina (RF-64), queda por definir si se sigue imprimiendo (P-29) | CU 1.3, E2, M1 | I | Marcelo 25/11 · impresión junto a la pantalla: pendiente (P-29) |
| ~~RF-16~~ | ~~Cocina y cafetería ven los pedidos en una pantalla~~. **Descartado el 25/11/2026** (solo usaban comanda impresa). **Reemplazado por RF-64** el 10/12/2026: el código no se reutiliza | IR §5.1, TW, M1 | — | descartado · ver RF-64 |

### 1.4 Pagos y caja

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-17 | El cajero o el mesero cobra una orden en efectivo, por QR o combinando ambos (RN-16) | E2, CU 1.1, IR, M1 | I | Marcelo 25/11 |
| RF-18 | El cajero divide la cuenta entre varias personas, **por ítems** (cada uno paga lo que consumió) **o por monto**; la orden queda "pagada parcialmente" hasta completarse. Una misma persona puede pagar parte en efectivo y parte por QR. ⚠ Con un descuento en la orden, en la cuenta por ítems cada persona paga sus ítems con el mismo % de descuento que tiene la orden (reparto proporcional): valor de prueba de #36 hasta confirmarlo con el dueño (P-02) | E1, CU 1.1, IR, M1 | I | Marcelo 25/11 |
| RF-19 | Cada pago puede llevar, de forma opcional, el CI o el nombre del cliente | E2, CU 1.1 | D | pendiente |
| RF-20 | El sistema avisa si lo cobrado no alcanza o supera el total, y calcula el vuelto de los pagos en efectivo. Un pago QR mayor al total **no se registra en el sistema**: la diferencia se devuelve aparte y se registra solo el monto que corresponde | CU 1.1, M1 | I | Marcelo 25/11 |
| RF-21 | La orden se cierra y la mesa se libera solo cuando lo pagado cubre el total (RN-07) | CU 1.1, TW | I | pendiente |
| RF-22 | Un cajero o un mesero abre la jornada y otro (o el mismo) la cierra, con su CI y contraseña (RN-16). Al cerrar, el sistema guarda un resumen del día (contenido por definir, P-09). Después del cierre no se aceptan órdenes hasta la siguiente apertura | CU 1.7, E1, M1 | I | Marcelo 25/11 (contenido del resumen: pendiente) |
| RF-56 | Un día cerrado se puede **reabrir** para corregir un error humano (por ejemplo, llega un cliente después del cierre); la reapertura queda registrada con quién y por qué. Quién puede reabrir está pendiente (P-09); valor de prueba: el administrador | M1 | I | Marcelo 25/11 · quién: prueba |
| RF-23 | Al abrir y cerrar la caja se registran el monto inicial y el final contado (arqueo), y el sistema muestra la diferencia con lo esperado (P-09) | E2 (caja 1), E1 | D | pendiente |
| RF-24 | El sistema emite facturas físicas o electrónicas. **Totalmente fuera de la primera entrega** | E2, CU 1.1, M1 | F | Marcelo 25/11 |

### 1.5 Reservas y clientes

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-25 | El personal registra una reserva con nombre, CI o teléfono del cliente, mesa, fecha y hora. La **cantidad de personas** se pide siempre, aunque puede quedar vacía; sirve para los reportes | E2, CU 1.6, M1 | I | Marcelo 25/11 |
| RF-26 | El sistema no permite dos reservas que se crucen en la misma mesa (RN-12) | E2, CU 1.6, TW | I | pendiente |
| RF-27 | El sistema no permite crear una reserva en una hora pasada | CU 1.6 | I | pendiente |
| RF-28 | El personal ve las reservas del día y de los próximos días, y puede modificarlas o cancelarlas. Una reserva cancelada queda registrada como cancelada, no se borra | CU 1.6 | I | pendiente |
| RF-29 | Si el cliente no llega dentro de la tolerancia (RN-02), la reserva expira sola y la mesa se libera | E1, E2, M1 | I | Marcelo 25/11 |
| RF-30 | El sistema busca clientes por nombre o CI para no registrarlos dos veces | CU 1.6 | D | pendiente |

### 1.6 Productos

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-31 | El administrador registra, edita y desactiva productos con nombre, precio, zona, categorías, estado e imagen opcional | E2, CU 2.3 | I | pendiente |
| RF-32 | Cada producto puede tener un **costo** (precio de producción), **opcional**, para calcular la ganancia | E2 (admin 5), M1 | D | Marcelo 25/11 |
| RF-33 | Un usuario autorizado marca un producto como **agotado** y lo vuelve a habilitar; un producto agotado no aparece al tomar pedidos (RN-08). Quién puede hacerlo está pendiente (P-12) | E2, CU 1.5 | I | pendiente |
| RF-34 | No se pueden registrar dos productos con el mismo nombre en la misma categoría y zona | CU 2.3 | D | pendiente |
| RF-35 | El administrador administra las categorías de productos y de juegos | E2 | I | pendiente |
| RF-36 | El administrador carga productos y juegos de forma masiva desde Excel *(no estaba en los requisitos originales; ya existe en el sistema y sirve para pasar los Excel actuales)* | — | D | pendiente |

### 1.7 Juegos

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-37 | El administrador registra juegos con nombre, categorías, **tamaño**, jugadores mínimo y máximo, tiempo estimado, edad mínima, **dificultad**, **descripción**, **tiempo mínimo de juego** y enlace a sus reglas en Drive. El precio del préstamo sale del tamaño (RF-57). La dificultad, la descripción y el tiempo mínimo salen de la landing de Alex (ADR-013); la dificultad es una de las cuatro que ya usa la landing (Fácil, Medio, Medio-difícil, Difícil) o queda "por confirmar" (#216) | E2, CU 3.1, M1 · landing 15/12 | I | Marcelo 25/11 · campos nuevos: prueba |
| RF-57 | El administrador define los **tamaños** de juego (por ejemplo chico, mediano, grande), cada uno con su precio de préstamo y el color de su etiqueta en el local. Al cambiar el precio de un tamaño, cambia el de todos sus juegos (para las órdenes nuevas) | M1 | I | Marcelo 25/11 |
| RF-38 | El personal registra en la mesa cada juego que se presta, aunque devuelvan uno y saquen otro, y cada préstamo se cobra (RN-04) | E1, DW, M1 | I | Marcelo 25/11 |
| RF-39 | Al cobrar, el personal registra cada juego **leyendo su código con un lector** (como hoy se anota en el Excel cuando el cliente lo devuelve): el juego se agrega a la orden de la mesa y queda registrado que salió del estante y que volvió. Hoy cada juego lleva una etiqueta de color según su precio, así que es de **prioridad baja** | E1, M1 | F | Marcelo 25/11 |
| RF-40 | El cliente consulta el catálogo de juegos desde un QR, sin iniciar sesión: busca por nombre, filtra por categoría y ve jugadores, tiempo, edad mínima y el enlace a las reglas. Es solo de consulta (P-18) | E2, CU 3.1, IR | I | pendiente |
| RF-67 | La **página pública** (landing) muestra los **juegos y el menú del catálogo del sistema**, sin iniciar sesión: lee los mismos datos que usa el personal, así que un cambio de precio o un producto agotado se ve en la página sin editar nada aparte. Los juegos se separan de los productos del menú (`categoria.tipo`, ADR-013). Solo muestra datos del catálogo, nunca clientes, órdenes ni empleados. Amplía RF-40 | Marcelo 15/12 (#213) | D | prueba. ⚠ ¿Se muestran los juegos desactivados? (P-39) |
| RF-68 | Cada **producto** del menú tiene una **descripción** opcional (por ejemplo, los ingredientes de una pizza), que se edita en el panel de administración y se muestra en la página pública (RF-67). Cada variante del menú (entera, media, por porción) es un producto con la variante en el nombre (ADR-013) | Marcelo 15/12 (#213) | D | prueba |
| RF-69 | El administrador abre una pantalla de **Configuración** en el panel y ve y cambia en un solo lugar: los **tiempos de las reservas** (tolerancia, ventana de llegada y separación entre reservas), el **modo de cobro de los juegos** (por tamaño o entrada por persona) y el **precio de la entrada**. Cada cambio queda en un **historial** con quién lo hizo, cuándo, el valor anterior y el nuevo (ADR-014) | Marcelo 15/12 (#228) | D | prueba. ⚠ El pase libre y su precio: P-35 |
| RF-70 | En el modo **entrada por persona**, la sección de juegos de la orden ofrece solo "Entrada" × número de personas, y la entrada entra al total, a los descuentos y a la cuenta por ítems como cualquier otra línea de juegos. Una orden puede **pasar a cobro por juego** (por tamaño) y volver a la entrada mientras no tenga líneas de juegos del modo que deja (ADR-014) | Marcelo 15/12 (#228) | D | prueba. ⚠ ¿Se anotan los juegos en modo entrada? (P-41) ¿Condiciones de la entrada? (P-42) |

### 1.8 Empleados y asistencia

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-41 | El administrador registra, edita y desactiva empleados con nombre, CI, dirección, teléfono, correo y **un único rol**. El CI no se repite y se valida el formato de teléfono y correo. Un empleado desactivado no puede entrar al sistema | E2, CU 2.2 | I | pendiente |
| RF-42 | El administrador define el horario de cada empleado por día, con hora de entrada y de salida. Cada empleado tiene su propio horario | IR, CU 1.8, M1 | I | Marcelo 25/11 |
| RF-43 | El empleado registra su llegada con su CI y contraseña; queda **pendiente** hasta que un usuario autorizado la confirme con su propio login. Solo se admite una llegada por empleado y por día (RN-10) | CU 1.8, IR | I | Marcelo 25/11 · quién confirma: prueba |
| RF-44 | El **servidor** calcula el atraso contra el horario y asigna el descuento según la tabla (RN-01) | E2, CU 1.8, M1 | I | Marcelo 25/11 |
| RF-45 | El administrador ve, por empleado y por mes, los atrasos y el **porcentaje acumulado** de descuento sobre el pago diario. El sueldo se calcula fuera del sistema. Al empezar un mes se reinicia el acumulado y el mes anterior queda en el historial (P-08) | E2 (admin 3), CU 2.6, M1 | D | prueba |

### 1.9 Reportes

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-46 | El administrador consulta reportes por día, semana, mes o un rango, con atajos (hoy, ayer, esta semana, semana anterior, este mes) | E2, CU 2.4 | I | pendiente |
| RF-47 | El reporte muestra: ingresos por método de pago, número de órdenes, productos y juegos más vendidos, mesas ocupadas, reservas, y atrasos con su descuento | E2, CU 2.4 | I | pendiente |
| RF-48 | El reporte muestra la **ganancia** (ingresos − costo de lo vendido) (depende de RF-32) | E2 | D | pendiente |
| RF-49 | El administrador tiene una sección con **todos los descuentos** aplicados a órdenes: fecha, orden, monto, motivo y quién lo aplicó. Es el control de los descuentos, ya que no tienen tope ni autorización (RN-06) | E2, M1 | I | Marcelo 25/11 |
| RF-50 | El administrador ve las operaciones de cada empleado: órdenes, montos y método de pago (depende de RF-13) | E2 (admin 10) | D | pendiente |
| RF-51 | Los reportes y gráficas solo los ve el administrador | E2 | I | pendiente |

### 1.10 Seguridad y auditoría

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-52 | Cada usuario entra con CI y contraseña, y el **servidor** solo le permite las acciones que su rol tiene como permisos (matriz y catálogo de permisos en [`permisos.md`](../03_diseno/permisos.md), ADR-008) | E2, IR, M1 | I | pendiente |
| RF-53 | El sistema guarda una bitácora de quién cambió qué: precios y productos, órdenes, descuentos y asistencia (P-19) | E2 | D | pendiente |
| RF-58 | El administrador activa o desactiva los **permisos** del cajero y del mesero desde el panel de administración, sin cambiar el código. Los cambios quedan registrados (RN-17) | M1 | D | pendiente (P-22) |
| RF-54 | La base de datos se respalda de forma automática; el administrador ve la fecha del último respaldo y puede lanzar uno a mano (P-14) | E2 (admin 11) | I | pendiente |

### 1.11 Dragomonedas (puntos de fidelidad)

> Módulo nuevo (P-17). El núcleo (RF-59 y RF-60 en parte) ya está en `main` desde #164. Las pantallas, la carga masiva y la consulta del cliente están planeadas y todavía no existen. **Todo lo de esta sección es un valor de prueba** hasta que el dueño responda (P-24 a P-28 en [`preguntas-dueno.md`](preguntas-dueno.md)). El nombre "Dragomonedas" también está por confirmar; en el código todo se llama `puntos`. Decisión de diseño: [ADR-011](../03_diseno/adr/011-historial-de-puntos.md).

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-59 | **Después de un cobro**, el cajero o el mesero puede sumar Dragomonedas a **uno o varios números de celular**, con una cantidad de puntos para cada uno, o tocar "Omitir". Asignar puntos nunca cambia ni deshace el cobro (ADR-011). El administrador también puede asignar | Marcelo 09/12 (P-17) | D | prueba |
| RF-60 | Toda Dragomoneda queda registrada en un **historial que nunca se edita ni se borra**: quién la movió, cuándo, a qué número y a qué cobro. El administrador **ajusta** el saldo de un número (sumar o restar, con motivo) y **revierte** un movimiento; una corrección es siempre otro movimiento. Un saldo nunca queda negativo | Marcelo 09/12 (P-17) | D | prueba |
| RF-61 | El administrador decide con un **sí/no** si el cajero puede usar la **carga masiva**: la opción "Puntos" de la pantalla del cajero, para sumar puntos a varios números de una vez sin que haya un cobro (por ejemplo, los participantes de un torneo). El administrador siempre puede usarla. Apagada por defecto | Marcelo 09/12 (P-17) | D | prueba (Marcelo 09/12). ⚠ ¿El cajero solo suma o también resta? (P-25) |
| RF-62 | El administrador ve la lista de clientes con su saldo, el historial de cada uno y un **control de operaciones** (quién asignó cuántos puntos y a qué cobro), para detectar abusos del personal | Marcelo 09/12 (P-17) | D | prueba |
| RF-63 | El cliente consulta **su saldo** desde su celular, con su número y sin iniciar sesión, en una **aplicación web instalable (PWA)** con el estilo de la landing. Solo ve el saldo: ni nombre ni historial. Depende de que el sistema esté accesible desde internet (ADR-010) | Marcelo 09/12 (P-17) | D | prueba (Marcelo 09/12). ⚠ ¿Basta el número o hace falta un PIN? (P-26) |

### 1.12 PWA del personal (meseros, cocina y cafetería)

> Módulo nuevo, pedido por Marcelo el 10/12/2026. Reemplaza a la app móvil del ADR-005. **Todo lo de esta sección es un valor de prueba** hasta que el dueño responda (P-29 a P-34 en [`preguntas-dueno.md`](preguntas-dueno.md)). Todavía no existe en el código. Decisión de diseño: [ADR-012](../03_diseno/adr/012-pwa-del-personal.md).

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-64 | **Cocina y cafetería** tienen un rol propio (`COCINA` y `CAFETERIA`) y una pantalla, en una aplicación web instalable (PWA), donde ven **solo los pedidos de su zona**, con la mesa, la hora, la cantidad y el comentario de cada plato, **sin precios ni totales**. Cambian el estado de cada unidad hasta **Listo**. Hace falta que la PWA se pueda usar en una tablet o un celular (P-29) | Marcelo 10/12 | D | prueba. ⚠ Revive RF-16: confirmar con el dueño (P-29, P-30) |
| RF-65 | El **mesero** toma los pedidos de una mesa desde su celular, en la misma PWA, y los envía **de una vez**: un reintento por mala señal no duplica el pedido. Cada plato lleva un comentario opcional y puede aplicar descuentos a la orden con motivo (RN-06). Ve el estado de cada plato: **Pendiente, En preparación, Listo y Entregado**, y marca **Entregado** cuando lo lleva a la mesa. Cada paso se puede deshacer una vez | Marcelo 10/12 | D | prueba (los nombres de los estados: propuesta del plan) |
| RF-66 | **La PWA no cobra** ni abre o cierra el día: el cobro y el día se manejan en la caja. Esto lo hace cumplir el servidor, no la pantalla. Con el **día cerrado**, la PWA no deja registrar nada y avisa que el día se abre desde el sistema de caja | Marcelo 10/12 | D | prueba. ⚠ ¿El mesero cobra desde el celular o solo en la caja? (P-31) |

---

## 2. Reglas de negocio

| Código | Regla | Fuente | Estado |
|--------|-------|--------|--------|
| RN-01 | **Descuento por atraso, sobre el pago diario.** Se aplica desde que se cruza cada umbral: menos de 10 min, sin descuento; desde 10 min, −10 %; desde 20 min, −20 %; más de 25 min, **no se paga el día** (−100 %) | M1 (audio del 24/11/2026) | Marcelo 25/11. **Reemplaza** la tabla de E2 y CU 1.8 (5/10/20/60 min), que ya no está vigente. El seed del sistema (15 min → 10) también está mal |
| RN-02 | **Tolerancia de reserva:** si el cliente no llega en **30 minutos**, la mesa se libera | E1, E2, M1 | Marcelo 25/11. Desde #230 el sistema usa siempre el valor guardado en `minutos_tolerancia` (30): ya no hay un respaldo de 20 min en el código, y si falta la clave da un error visible |
| RN-03 | Las reservas no tienen costo. Llegan por WhatsApp y **siempre las registra el personal**: el cliente no tiene acceso al sistema interno | E1, E2 | pendiente |
| RN-04 | Los juegos se cobran **por préstamo, no por tiempo**. El precio depende del **tamaño** del juego (RF-57). Cada juego prestado se cobra: si una mesa saca dos juegos, paga dos. **Nota:** esto vale en el modo por tamaño; en el modo entrada por persona se cobra la entrada (RN-24, ADR-014) | E1, DW, M1 | Marcelo 25/11 |
| RN-05 | El cobro se hace al final del servicio | E1 | pendiente |
| RN-06 | Todo descuento a una orden necesita un **comentario** con el motivo (los habituales: cumpleaños, comida entregada por error). Lo aplican el **cajero o el mesero**, **sin tope y sin doble verificación**. El control se hace después, en la sección de descuentos del administrador (RF-49) | E2, CU 1.2, M1 | Marcelo 25/11 |
| RN-07 | La orden solo se cierra cuando lo pagado cubre el total, con una **tolerancia de redondeo de 0.50 Bs** | CU 1.1, TW, M1 | Marcelo 25/11. Desde #36 hay una sola tolerancia (0.50 Bs) en el único flujo de cobro (antes convivían 0.01 Bs y 0.50 Bs) |
| RN-08 | Un producto agotado no se puede vender hasta que vuelva a marcarse como disponible | CU 1.5 | pendiente |
| RN-09 | Empleados, productos, juegos y mesas no se borran: se desactivan y quedan en la base de datos | CU 2.2, CU 2.3, CU 2.5 | pendiente |
| RN-10 | La llegada de un empleado la confirma otro usuario con su propio login. Valor de prueba: **el cajero** (y el administrador) | CU 1.8, M1 | prueba (P-07). El sistema ya permite ADMIN y CAJERO |
| RN-11 | Los descuentos por atraso se acumulan por mes; al empezar un mes se reinician y el anterior queda en el historial | CU 2.6 | prueba (P-08) |
| RN-12 | Una mesa reservada no se da a otros clientes desde **1 hora antes** de la reserva, y dos reservas de la misma mesa tienen que estar separadas al menos **2 horas** (un grupo se queda entre 1 y 2 horas) | TW, M1 | prueba (P-05). Hoy el sistema bloquea ±120 min. La mesa pasa a "reservada" **30 min** antes (`ventana_llegada`, Marcelo 25/11, #98) |
| RN-13 | El catálogo de juegos para clientes muestra **todos** los juegos registrados, activos o no | CU 3.1 | ⚠ Raro para un cliente (¿ver juegos que no se pueden pedir?). Ver P-18 |
| RN-14 | El personal no registra en el sistema un pago QR mayor al total: devuelve la diferencia y registra solo el monto que corresponde | M1 | Marcelo 25/11 |
| RN-15 | La mesa de destino de una orden movida tiene que estar libre y no tener una reserva próxima (RN-12) | M1 | Marcelo 25/11 |
| RN-16 | **El mesero y el cajero tienen casi los mismos permisos:** cualquiera de los dos tiene que poder abrir el sistema, cobrar y cambiar los tiempos de reserva si el otro se atrasa. Las diferencias son pocas y están listadas en la [matriz de permisos](../03_diseno/permisos.md) | M1 | Marcelo 25/11 |
| RN-17 | **El administrador tiene siempre todos los permisos** y no se le puede quitar ninguno, ni siquiera él mismo. Un permiso nuevo lo tiene automáticamente | M1 | Marcelo 25/11 |
| RN-18 | **Siempre hay al menos un administrador activo:** no se le puede quitar el rol `ADMIN` ni desactivar al último administrador activo. Para cambiar de administrador, primero se le da el rol a otro empleado (#109) | M1 | Marcelo 25/11 |
| RN-19 | **Los puntos los pone una persona, no una fórmula:** no hay una regla de "X puntos por cada Bs pagado". Quien asigna escribe la cantidad por número, con un tope por número y un tope de números por cobro. Valores de prueba: **100 puntos** y **10 números** (se cambian en `configuracion`, solo el administrador) | Marcelo 09/12 (P-17) | prueba (P-24) |
| RN-20 | **Sin canje y sin vencimiento:** por ahora las Dragomonedas solo se acumulan. No se pueden canjear y no vencen. Para qué servirán (premios, descuentos) queda sin definir. El modelo permite agregar el canje después sin migrar datos | Marcelo 09/12 (P-17) | Marcelo 09/12. ⚠ pendiente de definir con el dueño (para qué sirven los puntos) |
| RN-21 | **Un puntaje, un cobro real:** las Dragomonedas de una asignación salen de un **cobro del día abierto y no anulado**. Un número recibe puntos **una sola vez por cobro**, aunque después se revierta. Cobrar sin pago (cerrar una cuenta en cero) no da puntos. Un cobro de un día ya cerrado se compensa con un ajuste del administrador | Marcelo 09/12 (P-17) | prueba (propuesta del plan) |
| RN-22 | **Anular un cobro revierte sus puntos**, en la misma operación. Si el cliente ya tiene menos de lo que recibió, se revierte lo que tiene y la anulación se hace igual: **un saldo de puntos nunca impide corregir dinero** | Marcelo 09/12 (P-17) | prueba (propuesta del plan) |
| RN-23 | **Un cliente es su número de celular:** se guarda sin espacios ni prefijo (`71234567`), un número es un solo cliente (el mismo que usa para reservar) y, para los puntos, tiene que ser un **celular boliviano de 8 dígitos** que empieza con 6 o 7. Un cliente con Dragomonedas no se borra. La consulta del cliente solo devuelve el saldo, y un número que no existe responde 0 para no revelar quién es cliente | Marcelo 09/12 (P-17) | prueba (P-26, P-27) |
| RN-24 | **Modo de cobro de los juegos:** hay **un modo para todo el local**: por tamaño (RN-04) o entrada por persona (precio de prueba: 10 Bs). Una orden abierta **se queda con el modo y el precio con que empezó**, aunque el administrador los cambie después. Los **descuentos de la orden aplican también a la entrada**. **Solo el administrador** cambia el modo y el precio de la entrada; el cajero y el mesero siguen cambiando los tiempos de reserva (RN-16) | Marcelo 15/12 y 16/12 (#228) | prueba. ⚠ P-35, P-41 y P-42 |

---

## 3. Requisitos no funcionales

| Código | Requisito | Fuente | Nota |
|--------|-----------|--------|------|
| RNF-01 | El sistema funciona en **un servidor en la nube con HTTPS**, accesible desde internet para el personal (por su subdominio) y, solo para consultar su saldo, para los clientes. Las medidas de seguridad están en [`seguridad.md`](../03_diseno/seguridad.md) | Decisión 09/12/2026 (Marcelo) · aceptado por el dueño 10/12/2026 · [ADR-010](../03_diseno/adr/010-despliegue-internet.md) | Reemplaza la decisión del 24/11 (PC del local, ADR-003). Consecuencia: **cobrar depende de internet**; si se corta, se cobra en Excel y se carga después (⚠ procedimiento pendiente de definir con el dueño) |
| RNF-02 | El sistema está disponible durante todo el horario de atención. Si la PC se reinicia, el sistema vuelve a arrancar solo | IR §5.2 (adaptado) | IR pedía "24/7 con 99.9 %", que no aplica a un servidor local |
| RNF-03 | La interfaz del mesero funciona en celular y tablet: botones grandes y flujos cortos | IR §5.2 | La PWA del personal (RF-65) la cumple para tomar pedidos; la web de caja sigue en #73 |
| RNF-04 | Un cambio de estado en cocina o cafetería se ve en la pantalla del mesero en menos de **2 segundos** | IR §5.2 | pendiente (P-10). Con la PWA (RF-64, RF-65) sí aplica. Propuesta: la PWA consulta cada 4 s en cocina y 6 s en el mesero, lo que da un promedio de 2 a 3 s; si el dueño exige menos de 2 s siempre, se agrega SSE (ADR-012). Hoy la web refresca cada 30 s |
| RNF-05 | Fechas y horas en la zona horaria de Bolivia (UTC-4) en todo el sistema | Análisis §4.6 | |
| RNF-06 | Las contraseñas se guardan con hash; nunca se muestran ni se registran en logs | TW25 | |
| RNF-07 | Un respaldo se puede **restaurar**, y la restauración se prueba al menos una vez antes de la entrega | — | Complementa RF-54 |
| RNF-08 | La API sirve a dos clientes: la web de caja y administración, y la PWA del personal (meseros, cocina y cafetería). Responde con errores y códigos HTTP consistentes y está documentada | Decisión 24/11/2026 · ADR-012 (10/12/2026) | Antes el segundo cliente era una app Android (ADR-005, reemplazado) |
| RNF-09 | Toda la interfaz está en español; accesibilidad básica (etiquetas en los campos, uso con teclado) | Análisis §12.3 | |
| RNF-10 | Cualquier persona puede instalar el sistema siguiendo la guía de `docs/04_implementacion/` | — | Necesario para mantenerlo después de la entrega |

---

## 4. Fuera de alcance (primera entrega)

| Tema | Motivo |
|------|--------|
| Power BI / Data Warehouse | Trabajo académico (SIS-226), no lo pidió el negocio para operar |
| Proveedores, compras e inventario de cocina (stock) | Excluido en DW. IR §5.1 hablaba de "validar stock", pero el negocio no lleva inventario: se usa el estado "agotado" (RF-33) |
| Facturación | El negocio no factura (E1). Confirmado: totalmente fuera de la primera entrega (RF-24) |
| Reservas hechas por el propio cliente | RN-03: las registra el personal. CU del TECII ("Solicitar reserva de mesa" por el cliente) se descarta salvo que el dueño diga lo contrario |
| Calificaciones y ruleta | Ideas sueltas de la entrevista, no requisitos (P-17) |
| Canje y vencimiento de Dragomonedas, dar de baja un número a pedido del cliente, avisos por WhatsApp | Marcelo 09/12: por ahora solo se acumulan (RN-20). Dependen de qué quiera el dueño para los puntos (P-17) |

## Historial

| Versión | Fecha | Cambio |
|---------|-------|--------|
| 0.1 | 24/11/2026 | Primera versión reconstruida desde los documentos del equipo (issue #4) |
| 0.2 | 25/11/2026 | Respuestas de Marcelo (fuente M1): nueva tabla de atrasos (RN-01), tamaños de juego (RF-57), mover órdenes (RF-55), reabrir el día (RF-56), descuentos sin tope (RN-06); descartados RF-04, RF-05 y RF-16 |
| 0.3 | 25/11/2026 | Matriz de permisos (issue #9): nuevas RN-16 (mesero y cajero con casi los mismos permisos) y RN-17 (el administrador tiene todos los permisos); RF-17 y RF-22 incluyen al mesero; nuevo RF-58 (editar permisos desde el panel, pendiente de P-22) |
| 0.4 | 25/11/2026 | Nueva RN-18 (siempre hay al menos un administrador activo), decidida por Marcelo en #109 |
| 0.5 | 10/12/2026 | Módulo de Dragomonedas (issue #166): RF-59 a RF-63 y RN-19 a RN-23, con valores de prueba hasta confirmarlos con el dueño (P-24 a P-28). El núcleo está en `main` desde #164 |
| 0.6 | 10/12/2026 | PWA del personal (issue #198, ADR-012): nuevos RF-64 a RF-66 con valores de prueba (P-29 a P-34); RF-16 pasa a reemplazado por RF-64; se ajustan RF-15, RNF-03, RNF-04 y RNF-08 |
| 0.7 | 15/12/2026 | Landing de Alex dentro de DRG (issue #214, ADR-013): nuevos RF-67 y RF-68; RF-37 suma dificultad, descripción y tiempo mínimo; preguntas P-35 a P-40 con valores de prueba |
| 0.8 | 16/12/2026 | Configuración del local y entrada por persona (issue #229, ADR-014): nuevos RF-69, RF-70 y RN-24; nota en RN-04; P-35 con propuesta y nuevas P-41 y P-42 con valores de prueba |
