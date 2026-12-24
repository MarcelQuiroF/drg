# Requisitos de DRG – Mesa Dragón

> **Versión 0.18 · 24/12/2026 · Estado: validado en gran parte con el dueño en la entrevista previa a la presentación del MVP; lo que sigue sin respuesta está marcado con ⚠.**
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
  - `Dueño (entrevista)` · lo respondió el dueño en la entrevista de diciembre de 2026 (respuestas en [`preguntas-dueno.md`](preguntas-dueno.md#respuestas)).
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
| RF-06 | Al abrir una orden en una mesa con una reserva activa, el sistema avisa al personal antes de continuar: muestra el nombre, la hora y las personas, y se elige "es el cliente de la reserva" o cancelar. La reserva solo queda como llegada si se confirma | CU 1.4, E1 | D | pendiente (la reserva no es imprescindible para arrancar, P-01). ⚠ Pendiente de definir con el dueño: si el personal puede darle esa mesa a otra persona; mientras tanto, primero se cancela o se mueve la reserva |
| RF-55 | El personal **mueve una orden abierta a otra mesa libre**, con todos sus ítems y pagos parciales; la mesa de origen queda libre. Caso típico: un grupo chico ocupa una mesa grande, el local se llena y llega un grupo grande | M1 | I | Marcelo 25/11 |

### 1.2 Órdenes

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-07 | Al seleccionar una mesa libre se abre una orden nueva; si está ocupada, se muestra su orden abierta | CU 1.2 | I | pendiente |
| RF-08 | El personal agrega productos y juegos a la orden, cambia cantidades y quita ítems, y el total se recalcula en el momento | CU 1.2, E2 | I | pendiente |
| RF-09 | Cada ítem (producto o juego) admite un comentario opcional (ej. "sin cebolla") que se imprime en la comanda | E2, CU 1.2 | I | pendiente |
| RF-10 | Al tomar el pedido, el personal filtra por tipo (comida, bebida, juego) o zona de preparación, y busca por nombre | CU 1.2 | I | pendiente |
| RF-11 | El cajero o el mesero aplica un descuento a la orden completa o a un ítem individual (porcentaje o monto) con un **comentario obligatorio** que lo justifique, sin tope y sin pedir autorización (RN-06). Un descuento a un ítem baja **esa línea** y nunca por debajo de 0 (un descuento en Bs que supere lo que le queda se rechaza). Una línea con descuento propio no se quita ni baja su cantidad por debajo de su descuento, y no se le pone ni quita un descuento si ya tiene unidades pagadas. Un producto igual pedido después va en una línea nueva, sin descuento; la entrada por persona, que es una sola línea, no suma personas mientras tenga un descuento propio. Un reintento por una respuesta perdida no crea otro descuento. Puede incluir un canje de Dragomonedas (RF-72) | E2, CU 1.2, M1 | I | Marcelo 25/11 · descuento por ítem: Dueño (entrevista) · reglas de la línea: Marcelo 16/12 (ADR-015) · entrada con descuento: Marcelo 17/12 (#263) |
| RF-12 | Una orden cerrada (cobrada) no se puede modificar | E2, CU 1.2 | I | pendiente |
| RF-13 | El sistema registra qué empleado abrió y qué empleado cobró cada orden | E2 (admin 10) | D | pendiente |
| RF-76 | **Quitar o cambiar lo ya pedido.** El mesero puede quitar un plato, cambiarlo o bajar su cantidad solo hasta lo que cocina **todavía no empezó** a preparar; por debajo de eso se rechaza. Si el cliente se arrepiente de algo ya empezado, se hace un descuento con motivo (RN-06). La nota de un plato ya empezado no se cambia: si falta algo, va en otra línea. Cualquier rol puede **borrar una orden**, sin motivo y sin registro, pero no se puede borrar si algo se pagó o si cocina ya empezó | #211, #43, #44 | I | Dueño (entrevista) |

### 1.3 Comandas (cocina y cafetería)

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-14 | Cada producto pertenece a una zona de preparación: **Cocina** o **Cafetería**. No hay otras zonas | E2, CU 1.3, CU 2.3 | I | Dueño (entrevista) |
| RF-15 | El personal imprime la comanda de una orden separada por zona, eligiendo qué productos y cuántas unidades. El sistema guarda un **historial de impresiones** por producto para no imprimir dos veces lo mismo, y permite **desmarcar** algo como impreso para volver a imprimirlo. No se puede imprimir sin seleccionar nada. La impresión sigue disponible aunque exista la pantalla de cocina (RF-64), por si un empleado todavía no está capacitado o no hay internet (RNF-11). ⚠ Tipo y modelo de la impresora (hay una): pendiente de definir con el dueño | CU 1.3, E2, M1 | I | Dueño (entrevista) · impresora: pendiente |
| ~~RF-16~~ | ~~Cocina y cafetería ven los pedidos en una pantalla~~. **Descartado el 25/11/2026** (solo usaban comanda impresa). **Reemplazado por RF-64** el 10/12/2026: el código no se reutiliza | IR §5.1, TW, M1 | — | descartado · ver RF-64 |

### 1.4 Pagos y caja

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-17 | El cajero o el mesero cobra una orden en efectivo, por QR o combinando ambos (RN-16) | E2, CU 1.1, IR, M1 | I | Marcelo 25/11 |
| RF-18 | El cajero divide la cuenta entre varias personas, **por ítems** (cada uno paga lo que consumió) **o por monto**; la orden queda "pagada parcialmente" hasta completarse. Una misma persona puede pagar parte en efectivo y parte por QR. Con un descuento en la orden, en la cuenta por ítems cada persona paga sus ítems con el mismo % de descuento que tiene la orden (reparto proporcional). **El descuento de un ítem es de quien paga ese ítem**; el descuento general se reparte con el mismo porcentaje entre todos, **sobre lo que queda después de los descuentos por ítem** (el neto), para no descontar dos veces un ítem ya rebajado | E1, CU 1.1, IR, M1 | I | Marcelo 25/11 · descuento repartido: Dueño (entrevista) · base neta: Marcelo 16/12 (ADR-015) |
| ~~RF-19~~ | ~~Cada pago puede llevar, de forma opcional, el CI o el nombre del cliente~~. **Descartado el 16/12/2026:** el dueño no lo quiere; del cliente solo se guarda el número de celular, para reservas y Dragomonedas | E2, CU 1.1 | — | descartado |
| RF-20 | El sistema avisa si lo cobrado no alcanza o supera el total, y calcula el vuelto de los pagos en efectivo. Un pago QR mayor al total **no se registra en el sistema**: la diferencia se devuelve aparte y se registra solo el monto que corresponde | CU 1.1, M1 | I | Marcelo 25/11 |
| RF-21 | La orden se cierra y la mesa se libera solo cuando lo pagado cubre el total (RN-07). Una cuenta que queda en 0 Bs (por ejemplo, con 100 % de descuento) se cierra sin pagos y **no aparece** en el resumen del día | CU 1.1, TW | I | Dueño (entrevista) (cuenta en 0) |
| RF-22 | Cualquier empleado con el **permiso de abrir caja** abre la jornada, y otro (o el mismo) la cierra, con su CI y contraseña (RN-16). Por defecto todos los empleados tienen ese permiso y el administrador lo cambia desde el panel (RF-58). Al cerrar, el sistema guarda un resumen del día con el **dinero en caja** (efectivo) y el **dinero entrante a la cuenta del dueño** (QR); el resto del contenido queda a recomendación de Marcelo, que el dueño acepta. Si hay llegadas sin confirmar, el sistema avisa antes de cerrar (RF-43). Después del cierre no se aceptan órdenes hasta la siguiente apertura | CU 1.7, E1, M1 | I | Marcelo 25/11 · quién abre y cierra, y contenido del resumen: Dueño (entrevista) |
| RF-56 | Un día cerrado se puede **reabrir** para corregir un error humano (por ejemplo, llega un cliente después del cierre). Solo se reabre **el último día cerrado**, solo lo hace el **administrador**, firmando con su CI y contraseña, y **sin plazo**. La reapertura queda registrada con quién y por qué | M1 | I | Marcelo 25/11 · quién, cuál día y plazo: Dueño (entrevista) |
| RF-23 | **Arqueo.** Quien abre el día registra el dinero que hay en la caja, y quien lo cierra registra el que contó; los dos montos son obligatorios y pueden ser 0. El sistema calcula cuánto debería haber (**monto inicial + cobrado en efectivo**; el QR no entra) y guarda la diferencia con el resumen del día. ⚠ Valores de prueba: quien cierra **cuenta a ciegas** y ve el resultado con el día cerrado (P-57); una diferencia **avisa, pero no impide cerrar**, con una nota opcional (P-58); el dinero que se saca o se pone durante el día no se registra, así que aparece como diferencia (P-54, P-55); el monto inicial no se compara con el cierre anterior ni se edita (P-56, P-59). Al volver a cerrar un día reabierto (RF-56) se cuenta todo otra vez y queda guardado el arqueo anterior | E2 (caja 1), E1 | D | Dueño (entrevista) · detalles: prueba (P-54 a P-59) |
| RF-24 | El sistema emite facturas físicas o electrónicas. **Totalmente fuera de la primera entrega** | E2, CU 1.1, M1 | F | Marcelo 25/11 · el dueño no espera facturar pronto (entrevista) |
| RF-71 | **Pantalla de cobro:** el campo de **efectivo** aparece ya con el monto que hay que pagar, para cobrar con un toque. Al tocar el campo, el valor sugerido se borra y se escribe el efectivo recibido; el sistema calcula solo el resto como **QR** | Dueño (entrevista) | D | Dueño (entrevista) |
| RF-72 | **Canje de Dragomonedas como descuento.** Al aplicar un descuento (a la orden o a un ítem), el cajero o el mesero puede **descontar Dragomonedas** del saldo de un cliente identificado por su número. Ve su saldo actual antes de confirmar y el canje queda en el historial (RF-60), con **un número por canje**: si dos clientes juntan monedas para un mismo ítem, son dos descuentos. Solo se canjea con el **día abierto** (como RN-21) y nunca más que el saldo (409 si no alcanza, aunque dos cajas canjeen a la vez). Las monedas **vuelven al cliente** si se quita el descuento o se borra la orden. Un canje no se revierte suelto desde el historial: se quita su descuento. Lo canjeado se hace en la caja: la PWA del mesero no canjea. Cuando los juegos se cobran por tamaño, un juego puede pagarse con Dragomonedas. En la sección de descuentos del administrador (RF-49) se ve a quién se le descontaron Dragomonedas. ⚠ Cuánto vale una Dragomoneda en Bs y cuántas se pueden canjear por cobro o por ítem: pendiente de definir con el dueño (P-43, P-44; prueba: sin tasa, quien cobra escribe los Bs y las monedas, y sin tope salvo el saldo). ⚠ Si el canje aplica también en el modo entrada por persona: pendiente de definir con el dueño (P-45; prueba: un interruptor del administrador, apagado) | Dueño (entrevista) | D | Dueño (entrevista) · valor, topes y modo entrada: pendiente (P-43 a P-45) |

### 1.5 Reservas y clientes

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-25 | El personal registra una reserva con nombre, CI o teléfono del cliente, mesa, fecha y hora. La **cantidad de personas** se pide siempre, aunque puede quedar vacía; sirve para los reportes | E2, CU 1.6, M1 | D | Dueño (entrevista) (cantidad de personas: sí) |
| RF-26 | El sistema no permite dos reservas que se crucen en la misma mesa (RN-12) | E2, CU 1.6, TW | D | pendiente |
| RF-27 | El sistema no permite crear una reserva en una hora pasada | CU 1.6 | D | pendiente |
| RF-28 | El personal ve las reservas del día y de los próximos días, y puede modificarlas o cancelarlas. Una reserva cancelada queda registrada como cancelada, no se borra | CU 1.6 | D | pendiente |
| RF-29 | Si el cliente no llega dentro de la tolerancia (RN-02), la reserva expira sola y la mesa se libera | E1, E2, M1 | D | Marcelo 25/11 |
| RF-30 | El sistema busca clientes por nombre o CI para no registrarlos dos veces | CU 1.6 | D | pendiente |

### 1.6 Productos

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-31 | El administrador registra, edita y desactiva productos con nombre, precio, zona, categorías, estado e imagen opcional | E2, CU 2.3 | I | pendiente |
| RF-32 | Cada producto puede tener un **costo** (precio de producción), **opcional**, para calcular la ganancia | E2 (admin 5), M1 | F | Marcelo 25/11 · el dueño **no quiere** registrar el costo por ahora (entrevista) |
| RF-33 | **Solo el administrador** marca un producto como **agotado** y lo vuelve a habilitar; un producto agotado no aparece al tomar pedidos (RN-08) | E2, CU 1.5 | I | Dueño (entrevista) |
| RF-34 | No se pueden registrar dos productos con el mismo nombre en la misma categoría y zona | CU 2.3 | D | pendiente |
| RF-35 | El administrador administra las categorías de productos y de juegos | E2 | I | pendiente |
| RF-36 | El administrador carga productos y juegos de forma masiva desde Excel *(no estaba en los requisitos originales; ya existe en el sistema y sirve para pasar los Excel actuales)* | — | D | pendiente |

### 1.7 Juegos

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-37 | El administrador registra juegos con nombre, categorías, **tamaño**, jugadores mínimo y máximo, tiempo estimado, edad mínima, **dificultad**, **descripción**, **tiempo mínimo de juego** y enlace a sus reglas en Drive. El precio del préstamo sale del tamaño (RF-57). La dificultad, la descripción y el tiempo mínimo salen de la landing de Alex (ADR-013); la dificultad es una de las cuatro que ya usa la landing (Fácil, Medio, Medio-difícil, Difícil) o queda "por confirmar" (#216) | E2, CU 3.1, M1 · landing 15/12 | I | Marcelo 25/11 · campos nuevos: prueba |
| RF-57 | El administrador define los **tamaños** de juego, cada uno con su precio de préstamo y el color de su etiqueta en el local. Los tamaños son **Chico (7.50 Bs), Mediano (12.50 Bs) y Grande (15 Bs)**. Las etiquetas van de celeste a azul oscuro (⚠ qué color corresponde a cada tamaño: pendiente de definir con el dueño). Al cambiar el precio de un tamaño, cambia el de todos sus juegos: un juego que se agrega **después del cambio**, aunque la orden ya esté abierta, se cobra al precio nuevo; las líneas ya agregadas conservan su precio | M1 | I | Marcelo 25/11 · tamaños, precios y cambio con la mesa abierta: Dueño (entrevista) |
| RF-38 | El personal registra en la mesa cada juego que se presta, aunque devuelvan uno y saquen otro, y cada préstamo se cobra (RN-04) | E1, DW, M1 | I | Marcelo 25/11 |
| RF-39 | Al cobrar, el personal registra cada juego **leyendo su código con un lector** (como hoy se anota en el Excel cuando el cliente lo devuelve): el juego se agrega a la orden de la mesa y queda registrado que salió del estante y que volvió. Hoy cada juego lleva una etiqueta de color según su precio, así que es de **prioridad baja** | E1, M1 | F | Marcelo 25/11 |
| RF-40 | El cliente consulta desde un QR, sin iniciar sesión, el catálogo de juegos (busca por nombre, filtra por categoría y ve jugadores, tiempo, edad mínima y el enlace a las reglas) y, desde el QR de la mesa, el **menú de comida**. Es solo de consulta y **no muestra juegos desactivados** (RN-13) | E2, CU 3.1, IR | I | Dueño (entrevista) |
| RF-67 | La **página pública** (landing) muestra los **juegos y el menú del catálogo del sistema**, sin iniciar sesión: lee los mismos datos que usa el personal, así que un cambio de precio o un producto agotado se ve en la página sin editar nada aparte. Los juegos se separan de los productos del menú (`categoria.tipo`, ADR-013). Solo muestra juegos **activos** y datos del catálogo, nunca clientes, órdenes ni empleados. Para reservar, la página **arma un mensaje de WhatsApp ya escrito** que el cliente envía (RN-03); no registra reservas en el sistema. Amplía RF-40 | Marcelo 15/12 (#213) | D | Dueño (entrevista) (juegos activos, reservas por WhatsApp). Los productos y juegos iniciales son los de la landing |
| RF-68 | Cada **producto** del menú tiene una **descripción** opcional (por ejemplo, los ingredientes de una pizza), que se edita en el panel de administración y se muestra en la página pública (RF-67). Cada variante del menú (entera, media, por porción) es un producto con la variante en el nombre (ADR-013) | Marcelo 15/12 (#213) | D | prueba |
| RF-69 | El administrador abre una pantalla de **Configuración** en el panel y ve y cambia en un solo lugar: los **tiempos de las reservas** (tolerancia, ventana de llegada y separación entre reservas), el **modo de cobro de los juegos** (por tamaño o entrada por persona), el **precio de la entrada** y si se **avisa de la comida sin entregar** al cerrar el día (RF-64). Cada cambio queda en un **historial** con quién lo hizo, cuándo, el valor anterior y el nuevo (ADR-014) | Marcelo 15/12 (#228) | D | prueba. ⚠ El pase libre y su precio: P-35 |
| RF-70 | En el modo **entrada por persona**, la sección de juegos de la orden ofrece solo "Entrada" × número de personas, y la entrada entra al total, a los descuentos y a la cuenta por ítems como cualquier otra línea de juegos. Una orden puede **pasar a cobro por juego** (por tamaño) y volver a la entrada mientras no tenga líneas de juegos del modo que deja (ADR-014) | Marcelo 15/12 (#228) | D | prueba. ⚠ ¿Se anotan los juegos en modo entrada? (P-41) ¿Condiciones de la entrada? (P-42) |

### 1.8 Empleados y asistencia

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-41 | El administrador registra, edita y desactiva empleados con nombre, CI, dirección, teléfono, correo y **un único rol**. El CI no se repite y se valida el formato de teléfono y correo. Un empleado desactivado no puede entrar al sistema | E2, CU 2.2 | I | pendiente |
| RF-42 | El administrador define el horario de cada empleado por día, con hora de entrada y de salida. Cada empleado tiene su propio horario | IR, CU 1.8, M1 | D | Marcelo 25/11 |
| RF-43 | Cada empleado **marca su llegada con un toque**, sin escribir CI ni contraseña. La llegada queda **pendiente** hasta que un empleado con el **permiso de autorizar asistencias** (se activa por empleado en el panel de empleados) pulse **Confirmar** con su CI y contraseña; al confirmar quedan confirmadas todas las llegadas pendientes. Al cerrar la caja, si hay llegadas sin confirmar, el sistema avisa. Si el día se cierra sin confirmar, la llegada queda como "llegó" pero **sin confirmar**, y el administrador lo ve. El **permiso** se marca y se confirma igual. Solo se admite una llegada o un permiso por empleado y por día (RN-10). De momento, quien confirma puede confirmar también su propia llegada (⚠ valor de prueba, se consulta en la segunda entrevista) | CU 1.8, IR | D | Dueño (entrevista) · un toque: Marcelo 23/12 |
| RF-44 | El **servidor** calcula el atraso contra el horario y asigna el descuento (RN-01). Quien **no marca** su llegada un día en que le tocaba trabajar cuenta como **FALTA**, sin que nadie la registre: el sistema la anota al **cerrar el día** a los empleados activos cuyo turno ya empezó (⚠ valor de prueba). Una FALTA descuenta el día completo; un **PERMISO** (falta con permiso) no descuenta. Son los valores iniciales. El administrador **configura** desde cuántos minutos de atraso se descuenta y cuánto descuentan un atraso, una falta y un permiso, como **porcentaje o monto fijo**; un cambio vale solo para los registros nuevos. También puede **quitar** cualquier descuento desde su panel. ⚠ Un día en que el local no abre no genera faltas (valor de prueba, pendiente de definir con el dueño) | E2, CU 1.8, M1 | D | Marcelo 25/11 · falta, permiso y configuración: Marcelo 23/12 |
| RF-45 | El administrador ve, por empleado y por mes, los atrasos y el **descuento acumulado** (porcentaje sobre el pago diario, o monto fijo, RF-44). Los montos fijos se restan después de los porcentajes y el neto nunca baja de 0. Además abre una **ventana de sueldo neto**: escribe el sueldo, marca cada falta como aceptada o no, y cada asistencia sin confirmar como aceptada o no, y el sistema muestra el sueldo neto. **El sueldo escrito no se guarda.** Al empezar un mes se reinicia el acumulado y el mes anterior queda en el historial | E2 (admin 3), CU 2.6, M1 | D | Dueño (entrevista) |

### 1.9 Reportes

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-46 | El administrador consulta reportes por día, semana, mes o un rango, con atajos (hoy, ayer, esta semana, semana anterior, este mes). La semana empieza el **lunes** | E2, CU 2.4 | I | pendiente · semana: Marcelo 23/12 |
| RF-47 | El reporte muestra: ingresos por método de pago, número de órdenes, productos y juegos más vendidos, mesas ocupadas, reservas, y atrasos con su descuento. Las reservas **canceladas** no cuentan en las cifras del resumen, y cada reserva cuenta en el **día reservado**, no en el que se registró. Mesas ocupadas = mesas con una orden abierta **ahora**, sin importar las fechas elegidas | E2, CU 2.4 | I | Dueño (entrevista) (canceladas) · día reservado: Marcelo 23/12 · mesas ocupadas: `prueba` (#361), ⚠ pendiente de definir con el dueño |
| RF-48 | El reporte muestra la **ganancia** (ingresos − costo de lo vendido) (depende de RF-32) | E2 | F | el dueño no quiere registrar costos por ahora (RF-32) |
| RF-49 | El administrador tiene una sección con **todos los descuentos** aplicados a órdenes: fecha, orden, monto, motivo y quién lo aplicó. Al ampliar un descuento se ve la **orden**, la **hora**, si pertenecía a una **reserva** y, si hubo canje, **a quién se le descontaron Dragomonedas** (RF-72), con el **ítem** al que se aplicó (o "toda la cuenta") y el número con las monedas canjeadas. En las órdenes anteriores a este cambio, la reserva se muestra como "sin dato". Es el control de los descuentos, ya que no tienen tope ni autorización (RN-06) | E2, M1 | I | Marcelo 25/11 · detalle y canje: Dueño (entrevista) · ítem y reserva: Marcelo 16/12 (ADR-015) |
| RF-50 | El administrador ve las operaciones de cada empleado: órdenes, montos y método de pago (depende de RF-13) | E2 (admin 10) | D | pendiente |
| RF-51 | Los reportes y gráficas solo los ve el administrador | E2 | I | pendiente |

### 1.10 Seguridad y auditoría

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-52 | Cada usuario entra con CI y contraseña, y el **servidor** solo le permite las acciones que su rol tiene como permisos (matriz y catálogo de permisos en [`permisos.md`](../03_diseno/permisos.md), ADR-008) | E2, IR, M1 | I | pendiente |
| RF-53 | El sistema guarda una bitácora de quién cambió qué: precios y productos, órdenes, descuentos y asistencia (P-19) | E2 | F | el dueño no la pide por ahora; podría ser una entrega futura (P-19). Los historiales de configuración (RF-69) y de puntos (RF-60) sí se guardan |
| RF-58 | El administrador activa o desactiva los **permisos** del cajero y del mesero desde el panel de administración, sin cambiar el código. Los cambios quedan registrados (RN-17) | M1 | D | Dueño (entrevista): abrir caja y autorizar asistencias son configurables; el resto de permisos: pendiente (P-22) |
| RF-54 | La base de datos se respalda de forma automática, **una vez al día**; el administrador ve la fecha del último respaldo y puede lanzar uno a mano. Dónde se guardan las copias y cuántas se conservan lo decide Marcelo (P-14) | E2 (admin 11) | I | Dueño (entrevista) (diario) · lugar y cantidad: decisión de Marcelo |
| RF-73 | La contraseña de un empleado tiene al menos **8 caracteres**. El empleado **no cambia** su contraseña: se la cambia el administrador | #190 | I | Dueño (entrevista) |
| RF-74 | En cada petición, el servidor comprueba que el empleado **siga activo**: si lo desactivaron, pierde el acceso. El dueño prefiere además que la sesión se cierre sola al terminar el turno. ⚠ Cuánto dura una sesión: pendiente de definir con el dueño | #191 | I | Dueño (entrevista) · duración: pendiente |

### 1.11 Dragomonedas (puntos de fidelidad)

> Módulo nuevo (P-17). El núcleo, la carga masiva y la consulta pública del saldo ya están en `main` (#164, #167, #170); falta la pantalla del administrador y la PWA del cliente. El dueño respondió casi todo en la entrevista; lo que sigue sin respuesta está marcado con ⚠. El nombre del programa es **Dragomonedas** (así lo llama el dueño); en el código todo se llama `puntos`. Decisión de diseño: [ADR-011](../03_diseno/adr/011-historial-de-puntos.md).

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-59 | **Después de un cobro**, el cajero o el mesero puede sumar Dragomonedas a **uno o varios números de celular**, con una cantidad de puntos para cada uno, o tocar "Omitir". Asignar puntos nunca cambia ni deshace el cobro (ADR-011). El administrador también puede asignar | Marcelo 09/12 (P-17) | D | Dueño (entrevista) (topes: RN-19) |
| RF-60 | Toda Dragomoneda queda registrada en un **historial que nunca se edita ni se borra**: quién la movió, cuándo, a qué número y a qué cobro. El administrador **ajusta** el saldo de un número (sumar o restar, con motivo) y **revierte** un movimiento; una corrección es siempre otro movimiento. Un saldo nunca queda negativo | Marcelo 09/12 (P-17) | D | prueba |
| RF-61 | El administrador decide con un **sí/no** si el cajero puede usar la **carga masiva**: la opción "Puntos" de la pantalla del cajero, para sumar o **restar** puntos a varios números de una vez sin que haya un cobro. Se usa para premios, torneos, una hazaña en un juego y para **pasar a digital** los puntos que hoy están en papel o en Excel. El administrador siempre puede usarla. Apagada por defecto. El cajero tiene el tope por número de RN-19. ⚠ Si al restar vale el mismo tope: pendiente de definir con el dueño (prueba: sí, 100 por número) | Marcelo 09/12 (P-17) | D | Dueño (entrevista) (suma y resta, usos) · tope al restar: pendiente (P-25) |
| RF-62 | El administrador ve la lista de clientes con su saldo, el historial de cada uno y un **control de operaciones** (quién asignó cuántos puntos y a qué cobro), para detectar abusos del personal | Marcelo 09/12 (P-17) | D | prueba |
| RF-63 | El cliente consulta **su saldo** desde su celular, con su número y sin iniciar sesión, en una **aplicación web instalable (PWA)** con el estilo de la landing. Basta el número, sin PIN. La PWA **recuerda el número** en el dispositivo, para no pedirlo otra vez. Solo ve el saldo: ni nombre ni historial. Depende de que el sistema esté accesible desde internet (ADR-010) | Marcelo 09/12 (P-17) | D | Dueño (entrevista) |

### 1.12 PWA del personal (meseros, cocina y cafetería)

> Módulo nuevo, pedido por Marcelo el 10/12/2026. Reemplaza a la app móvil del ADR-005. El dueño respondió las preguntas P-29 a P-34 en la entrevista (ver [`preguntas-dueno.md`](preguntas-dueno.md)); lo que sigue sin respuesta está marcado con ⚠. Decisión de diseño: [ADR-012](../03_diseno/adr/012-pwa-del-personal.md).

| Código | Requisito | Fuente | Prioridad | Validado |
|--------|-----------|--------|:---------:|----------|
| RF-64 | **Cocina y cafetería** tienen un rol propio (`COCINA` y `CAFETERIA`) y una pantalla, en una aplicación web instalable (PWA), donde ven **solo los pedidos de su zona**, con la mesa, la hora, la cantidad y el comentario de cada plato, **sin precios ni totales**. Cambian el estado de cada unidad hasta **Listo** y también marcan **Entregado**, porque ellos mismos entregan los productos. Se usa en tablet o celular. Una mesa que ya pagó sigue apareciendo con la marca **Pagada** hasta que se entregue todo, y al cerrar el día el sistema avisa si quedó comida sin entregar, con la mesa, el plato y la cantidad. El aviso no impide cerrar, y el administrador lo puede apagar en Configuración (RF-69; ⚠ encendido como valor de prueba, P-60). Las bebidas las prepara cafetería y nadie trabaja en las dos zonas por ahora | Marcelo 10/12 | D | Dueño (entrevista) |
| RF-65 | El **mesero** toma los pedidos de una mesa desde su celular, en la misma PWA, y los envía **de una vez**: un reintento por mala señal no duplica el pedido. Cada plato lleva un comentario opcional y puede aplicar descuentos a la orden con motivo (RN-06). Ve el estado de cada plato: **Pendiente, En preparación, Listo y Entregado**, y marca **Entregado** cuando lo lleva a la mesa. Cada paso se puede deshacer una vez. Cada empleado usa **su propio celular** (Android o iPhone). El aviso de "Listo" debe **sonar también con la aplicación minimizada** (⚠ que llegue con el celular bloqueado depende de las notificaciones del sistema: se confirma al probar en Android y en iPhone) | Marcelo 10/12 | D | Dueño (entrevista) (celulares, aviso) · nombres de los estados: propuesta del plan |
| RF-66 | **La PWA no cobra** ni abre o cierra el día: el cobro y el día se manejan en la caja, y el mesero cobra **solo en la caja**. Esto lo hace cumplir el servidor, no la pantalla. Con el **día cerrado**, la PWA no deja registrar nada y avisa que el día se abre desde el sistema de caja | Marcelo 10/12 | D | Dueño (entrevista) |

---

## 2. Reglas de negocio

| Código | Regla | Fuente | Estado |
|--------|-------|--------|--------|
| RN-01 | **Descuento por atraso, sobre el pago diario.** Se aplica desde que se cruza cada umbral: menos de 10 min, sin descuento; desde 10 min, −10 %; desde 20 min, −20 %; más de 25 min, **no se paga el día** (−100 %). Es la tabla inicial: el administrador puede cambiar los minutos y el valor, en porcentaje o monto fijo (RF-44, Marcelo 23/12) | M1 (audio del 24/11/2026) | Marcelo 25/11. **Reemplaza** la tabla de E2 y CU 1.8 (5/10/20/60 min), que ya no está vigente. |
| RN-02 | **Tolerancia de reserva:** si el cliente no llega en **30 minutos**, la mesa se libera | E1, E2, M1 | Marcelo 25/11 · Dueño (entrevista). Desde #230 el sistema usa siempre el valor guardado en `minutos_tolerancia` (30): ya no hay un respaldo de 20 min en el código, y si falta la clave da un error visible |
| RN-03 | Las reservas no tienen costo. Llegan por WhatsApp y **siempre las registra el personal**: el cliente no tiene acceso al sistema interno | E1, E2 | Dueño (entrevista): las reservas **siguen por WhatsApp**; la landing solo arma la plantilla del mensaje (RF-67) |
| RN-04 | Los juegos se cobran **por préstamo, no por tiempo**. El precio depende del **tamaño** del juego (RF-57). Cada juego prestado se cobra: si una mesa saca dos juegos, paga dos. **Nota:** esto vale en el modo por tamaño; en el modo entrada por persona se cobra la entrada (RN-24, ADR-014) | E1, DW, M1 | Marcelo 25/11 |
| RN-05 | El cobro se hace al final del servicio | E1 | pendiente |
| RN-06 | Todo descuento a una orden necesita un **comentario** con el motivo (los habituales: cumpleaños, comida entregada por error y canje de Dragomonedas). Lo aplican el **cajero o el mesero**, **sin tope y sin doble verificación**. El control se hace después, en la sección de descuentos del administrador (RF-49), con la orden, la hora y la reserva a la que pertenecía | E2, CU 1.2, M1 | Marcelo 25/11 · Dueño (entrevista) |
| RN-07 | La orden solo se cierra cuando lo pagado cubre el total, con una **tolerancia de redondeo de 0.50 Bs** | CU 1.1, TW, M1 | Marcelo 25/11. Desde #36 hay una sola tolerancia (0.50 Bs) en el único flujo de cobro (antes convivían 0.01 Bs y 0.50 Bs) |
| RN-08 | Un producto agotado no se puede vender hasta que vuelva a marcarse como disponible | CU 1.5 | pendiente |
| RN-09 | Empleados, productos, juegos y mesas no se borran: se desactivan y quedan en la base de datos | CU 2.2, CU 2.3, CU 2.5 | pendiente |
| RN-10 | La llegada de un empleado la confirma un empleado **con el permiso de autorizar asistencias** (RF-43), con su propio login. De momento puede ser la suya (⚠ valor de prueba, se consulta en la segunda entrevista). El administrador puede dar ese permiso a quien quiera | CU 1.8, M1 | Dueño (entrevista) (P-07). El permiso configurable está en el sistema (ADR-017) |
| RN-11 | Los descuentos por atraso se acumulan por mes; al empezar un mes se reinician y el anterior queda en el historial | CU 2.6 | prueba (P-08) |
| RN-12 | Una mesa reservada no se da a otros clientes desde **1 hora antes** de la reserva, y dos reservas de la misma mesa tienen que estar separadas al menos **2 horas** (un grupo se queda entre 1 y 2 horas) | TW, M1 | Dueño (entrevista) (30 min, 1 h, 1 a 2 h). Son dos valores de la configuración (#51): `ventana_llegada` (**60 min**; hasta entonces 30, valor de prueba de #98), desde cuándo la mesa pasa a "reservada", y `ventana_bloqueo` (**120 min**), la separación. Justo a las 2 horas la segunda reserva se acepta |
| RN-13 | El catálogo de juegos para clientes (QR y página pública) muestra **solo los juegos activos**. Un juego desactivado no se muestra | CU 3.1 | Dueño (entrevista) (P-18). Cambió el 16/12/2026: antes decía "todos los juegos, activos o no" |
| RN-14 | El personal no registra en el sistema un pago QR mayor al total: devuelve la diferencia y registra solo el monto que corresponde | M1 | Marcelo 25/11 |
| RN-15 | La mesa de destino de una orden movida tiene que estar libre y no tener una reserva próxima (RN-12) | M1 | Marcelo 25/11 |
| RN-16 | **El mesero y el cajero tienen casi los mismos permisos:** cualquiera de los dos tiene que poder abrir el sistema, cobrar y cambiar los tiempos de reserva si el otro se atrasa. Las diferencias son pocas y están listadas en la [matriz de permisos](../03_diseno/permisos.md) | M1 | Marcelo 25/11 |
| RN-17 | **El administrador tiene siempre todos los permisos** y no se le puede quitar ninguno, ni siquiera él mismo. Un permiso nuevo lo tiene automáticamente | M1 | Marcelo 25/11 |
| RN-18 | **Siempre hay al menos un administrador activo:** no se le puede quitar el rol `ADMIN` ni desactivar al último administrador activo. Para cambiar de administrador, primero se le da el rol a otro empleado (#109) | M1 | Marcelo 25/11 |
| RN-19 | **Los puntos los pone una persona, no una fórmula:** no hay una regla de "X puntos por cada Bs pagado". Quien asigna escribe la cantidad por número, con un tope por número y un tope de números por cobro. Valores de prueba: **100 puntos** y **10 números** (se cambian en `configuracion`, solo el administrador) | Marcelo 09/12 (P-17) | Dueño (entrevista) (P-24). Los topes se cambian desde el panel del administrador |
| RN-20 | **Los puntos se canjean solo como descuento** (RF-72); no hay otro canje. Para qué más servirán queda sin definir. Sobre el vencimiento, el dueño no dijo nada: por ahora no vencen. El modelo permite agregar nuevos usos sin migrar datos. El canje es un movimiento del historial atado a su descuento (ADR-015) | Marcelo 09/12 (P-17) · Dueño (entrevista) | Dueño (entrevista) (canje por descuento). ⚠ Vencimiento y valor del canje: pendiente de definir con el dueño (P-43) |
| RN-21 | **Un puntaje, un cobro real:** las Dragomonedas de una asignación salen de un **cobro del día abierto y no anulado**. Un número recibe puntos **una sola vez por cobro**, aunque después se revierta. Cobrar sin pago (cerrar una cuenta en cero) no da puntos. Un cobro de un día ya cerrado se compensa con un ajuste del administrador | Marcelo 09/12 (P-17) | prueba (propuesta del plan) |
| RN-22 | **Anular un cobro revierte sus puntos**, en la misma operación. Si el cliente ya tiene menos de lo que recibió, se revierte lo que tiene y la anulación se hace igual: **un saldo de puntos nunca impide corregir dinero**. **Las Dragomonedas ya canjeadas en ese cobro se quedan canjeadas:** el canje es del descuento, que sigue en la orden, no del cobro; solo vuelven si se quita el descuento o se borra la orden (RF-72). ⚠ Si el dueño prefiere que vuelvan al anular el cobro: pendiente de definir con el dueño (P-46) | Marcelo 09/12 (P-17) · canje: Marcelo 16/12 (ADR-015) | prueba (propuesta del plan) |
| RN-23 | **Un cliente es su número de celular:** se guarda sin espacios ni prefijo (`71234567`), un número es un solo cliente (el mismo que usa para reservar) y, para los puntos, tiene que ser un **celular boliviano de 8 dígitos** que empieza con 6 o 7. Un cliente con Dragomonedas no se borra. También se aceptan **números extranjeros** (turistas). ⚠ Cómo se escriben y validan (prefijo del país, largo): pendiente de definir con el dueño. La consulta del cliente solo devuelve el saldo, y un número que no existe responde 0 para no revelar quién es cliente | Marcelo 09/12 (P-17) | Dueño (entrevista) (P-26, P-27, no borrar). Formato extranjero: pendiente |
| RN-24 | **Modo de cobro de los juegos:** hay **un modo para todo el local**: por tamaño (RN-04) o entrada por persona (precio de prueba: 10 Bs). Una orden abierta **se queda con el modo y el precio con que empezó**, aunque el administrador los cambie después. Los **descuentos de la orden aplican también a la entrada**. **Solo el administrador** cambia el modo y el precio de la entrada; el cajero y el mesero siguen cambiando los tiempos de reserva (RN-16) | Marcelo 15/12 y 16/12 (#228) | prueba. ⚠ P-35, P-41 y P-42 |
| RN-25 | **No se anula un cobro de un día cerrado** sin reabrir antes el día (RF-56) | Dueño (entrevista) | Dueño (entrevista). ⚠ Si hay que escribir un motivo al anular: pendiente de definir con el dueño |

---

## 3. Requisitos no funcionales

| Código | Requisito | Fuente | Nota |
|--------|-----------|--------|------|
| RNF-01 | El sistema funciona en **un servidor en la nube con HTTPS**, accesible desde internet para el personal (por su subdominio) y, para los clientes, **solo en dos lugares**: la página pública con el catálogo (RF-67) y la consulta de saldo (RF-63). Ninguna ruta pública muestra clientes, órdenes ni empleados. Las medidas de seguridad están en [`seguridad.md`](../03_diseno/seguridad.md) | Decisión 09/12/2026 (Marcelo) · aceptado por el dueño 10/12/2026 · [ADR-010](../03_diseno/adr/010-despliegue-internet.md) | Reemplaza la decisión del 24/11 (PC del local, ADR-003). El dueño compra el **dominio en Cloudflare** y usa una **instancia gratuita de OCI** mientras Oracle mantenga la oferta; después se muda a otro proveedor. Marcelo configura alertas de cobro y avisa de cambios en OCI. El peor caso, unos 17 dólares en un mes, el dueño lo acepta. Si se corta internet: RNF-11 |
| RNF-02 | El sistema está disponible durante todo el horario de atención. El servidor en la nube vuelve a arrancar solo si se reinicia. La PC del local es **solo la caja** (un navegador, sin copia del sistema); si se corta el internet, rige RNF-11 | IR §5.2 (adaptado) · [ADR-010](../03_diseno/adr/010-despliegue-internet.md) · [ADR-016](../03_diseno/adr/016-modo-sin-internet.md) | IR pedía "24/7 con 99.9 %", que no cuenta cortes de internet del café. El ADR-016 descartó la copia local en la PC (decisión de Marcelo, 16/12). ⚠ Sigue pendiente confirmar con el dueño qué PC y qué navegador usa la caja (P-13) y si habrá un respaldo de internet (P-47) |
| RNF-03 | La interfaz del mesero funciona en celular y tablet: botones grandes y flujos cortos | IR §5.2 | La PWA del personal (RF-65) la cumple para tomar pedidos; en la web de caja, las pantallas del mesero se adaptan a celular y tablet (#73) |
| RNF-04 | Un cambio de estado en cocina o cafetería se ve en la pantalla del mesero en menos de **2 segundos** | IR §5.2 | pendiente (P-10). Con la PWA (RF-64, RF-65) sí aplica. Propuesta: la PWA consulta cada 4 s en cocina y 6 s en el mesero, lo que da un promedio de 2 a 3 s; si el dueño exige menos de 2 s siempre, se agrega SSE (ADR-012). Hoy la web refresca cada 30 s |
| RNF-05 | Fechas y horas en la zona horaria de Bolivia (UTC-4) en todo el sistema | Análisis §4.6 | |
| RNF-06 | Las contraseñas se guardan con hash; nunca se muestran ni se registran en logs | TW25 | |
| RNF-07 | Un respaldo se puede **restaurar**, y la restauración se prueba al menos una vez antes de la entrega | — | Complementa RF-54 |
| RNF-08 | La API sirve a dos clientes: la web de caja y administración, y la PWA del personal (meseros, cocina y cafetería). Responde con errores y códigos HTTP consistentes y está documentada | Decisión 24/11/2026 · ADR-012 (10/12/2026) | Antes el segundo cliente era una app Android (ADR-005, reemplazado) |
| RNF-09 | Toda la interfaz está en español; accesibilidad básica (etiquetas en los campos, uso con teclado). Las pantallas de acceso (login, "Día cerrado") y el catálogo usan fondo oscuro | Análisis §12.3 | Fondo oscuro: Dueño (entrevista) (#72) |
| RNF-10 | Cualquier persona puede instalar el sistema siguiendo la guía de `docs/04_implementacion/` | — | Necesario para mantenerlo después de la entrega |
| RNF-11 | **Modo sin internet.** El sistema permite seguir trabajando sin internet en la **PC de caja** y, cuando vuelve, pasar los datos al sistema en línea **sin duplicar nada** (ADR-016). Se aceptan limitaciones: no se ven los puntos de los clientes, la aplicación de los empleados deja de funcionar y cocina y cafetería siguen con la comanda impresa (RF-15). Sin internet **sí** se toman órdenes, se imprime y se cobra; **no** se canjean ni se dan Dragomonedas, no se abre ni se cierra el día y no se inicia sesión. Lo que no se pueda aplicar al volver queda como conflicto para revisión, nunca se descarta. Para lo que el modo no cubre se trabaja en papel con la [guía de papel](../04_implementacion/guia-papel-sin-internet.md) y se carga después | Dueño (entrevista) · RNF-01 · [ADR-016](../03_diseno/adr/016-modo-sin-internet.md) | El dueño lo **prefiere**. Decidido (ADR-016): modo en la PC de caja con datos guardados en el navegador y sincronización por lotes; se descartó la copia local con PostgreSQL. Marcelo 22/12: sin internet **sí se acepta QR** (P-49) y las Dragomonedas anotadas en papel se cargan después, **sin fecha límite** (P-52). ⚠ Pendiente de definir con el dueño: P-47 (respaldo de internet), P-48 (cada cuánto se corta), P-50 (abrir o cerrar el día), P-51 (a nombre de quién queda lo hecho; segunda entrevista) y P-53 (mesa que ya tenía orden) |
| RNF-12 | El registro de accesos guarda quién entró y los intentos fallidos, sin datos personales, durante **una semana**; pasado ese tiempo se borran | Dueño (entrevista) · #192 | Dueño (entrevista) |
| RNF-13 | El límite de intentos de login es **más flojo**: como todo el local sale por la misma conexión, la equivocación de un empleado no debe frenar a todos. Idea de Marcelo: reconocer los dispositivos que ya entraron antes (cookie de dispositivo) | Dueño (entrevista) · #174, #176 | Dueño (entrevista) (límite más flojo). ⚠ Cómo se reconoce el dispositivo: decisión de diseño de Marcelo |
| RNF-14 | La consulta pública de saldo (RF-63) **limita las consultas** por IP y por número, y responde con 429 y `Retry-After` al pasarse. Valores de prueba: 30 por minuto por IP y 6 por minuto por IP y número | #170 · ADR-010 | prueba. Ya está en el código; se agrega aquí para que el requisito quede escrito |

---

## 4. Fuera de alcance (primera entrega)

| Tema | Motivo |
|------|--------|
| Power BI / Data Warehouse | Trabajo académico (SIS-226), no lo pidió el negocio para operar |
| Proveedores, compras e inventario de cocina (stock) | Excluido en DW. IR §5.1 hablaba de "validar stock", pero el negocio no lleva inventario: se usa el estado "agotado" (RF-33) |
| Facturación | El negocio no factura (E1). Confirmado: totalmente fuera de la primera entrega (RF-24) |
| Reservas hechas por el propio cliente | RN-03: las registra el personal. El dueño confirmó que siguen por WhatsApp y que la landing solo arma la plantilla del mensaje (RF-67) |
| Calificaciones y ruleta | Ideas sueltas de la entrevista, no requisitos (P-17) |
| Vencimiento de Dragomonedas, dar de baja un número a pedido del cliente, avisos por WhatsApp | El canje **sí entra**, solo como descuento (RN-20, RF-72). El resto depende de qué quiera el dueño para los puntos |
| Bitácora completa de cambios (RF-53) y registrar el costo de los productos (RF-32, RF-48) | El dueño no los pide por ahora; podrían ser una entrega futura |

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
| 0.9 | 16/12/2026 | Respuestas del dueño en la entrevista (issue #240): nuevos RF-71 a RF-74 y RF-76, RN-25 y RNF-11 a RNF-14; RF-19 descartado; RF-32, RF-48 y RF-53 pasan a futuro; reservas y asistencia dejan de ser imprescindibles (P-01); RN-13 ahora muestra solo juegos activos; RN-20 admite el canje por descuento; RNF-01 incluye las rutas públicas; se quitan los ⚠ que ya tienen respuesta |
| 0.10 | 16/12/2026 | Canje de Dragomonedas y descuento por ítem (issue #247, ADR-015): se amplían RF-11 (descuento por ítem y sus reglas), RF-18 (el descuento de un ítem es de quien lo paga; el general va sobre el neto), RF-49 (ítem y reserva), RF-72 (un número por canje, día abierto, las monedas vuelven al quitar el descuento o borrar la orden), RN-20 y RN-22 (lo canjeado se queda al anular un cobro, valor de prueba); nuevas P-43 a P-46 con valores de prueba. Corrección de la versión 0.9: nunca hubo un RF-75 (la numeración salta de RF-74 a RF-76), así que el historial de 0.9 deja de nombrarlo |
| 0.11 | 17/12/2026 | RNF-11 y RNF-02 de acuerdo con el ADR-016 (issue #286): modo sin internet solo en la PC de caja, sin copia local; papel de respaldo ([guía](../04_implementacion/guia-papel-sin-internet.md)); preguntas P-47 a P-52 enlazadas |
| 0.12 | 23/12/2026 | RNF-11 recoge las respuestas del 22/12 sobre el modo sin internet (issue #329): se acepta QR (P-49) y las Dragomonedas en papel se cargan sin fecha límite (P-52); P-51 pasa a la segunda entrevista y se enlaza P-53 |
| 0.13 | 23/12/2026 | Respuestas de Marcelo sobre asistencia y reportes (issue #336): llegada con un toque (RF-43); falta automática, permiso sin descuento y descuento configurable en porcentaje o monto (RF-44, RN-01); semana desde el lunes (RF-46); reservas contadas por el día reservado (RF-47); de momento, quien confirma puede confirmar su propia llegada (RF-43, RN-10) |
| 0.14 | 23/12/2026 | RF-43 a RF-45, RN-01 y RN-10 se comparan con lo programado (#335) y se anotan sus valores de prueba (#343) |
| 0.15 | 23/12/2026 | RF-23 (issue #65): cómo se calcula el arqueo y sus valores de prueba; nuevas P-54 a P-59 |
| 0.16 | 24/12/2026 | RF-64 y RF-69: aviso al cerrar el día por comida sin entregar, que el administrador puede apagar (#346, ⚠ P-60). El cambio ya estaba en el texto y faltaba en este historial (#357) |
| 0.17 | 24/12/2026 | RN-12: el sistema aplica la hora de bloqueo que respondió el dueño (P-05) y se aclara el borde de las 2 horas (#51) |
| 0.18 | 24/12/2026 | RF-06: qué muestra el aviso y qué se elige (#49). RF-47: definición provisional de mesas ocupadas (#361). Las dos con un ⚠ para el dueño. RF-61: el cajero suma y resta con el tope por número (#364, ⚠ tope al restar) |
