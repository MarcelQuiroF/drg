# Preguntas para el dueño

> **Para validar el alcance.** Preparadas el 24/11/2026. El 25/11/2026 Marcelo respondió las que conoce (ver [Respuestas](#respuestas)); el dueño respondió la mayoría en la entrevista de diciembre de 2026 y lo que falta queda para la **segunda entrevista** (ver [Para la segunda entrevista](#para-la-segunda-entrevista)).
> Cada pregunta dice **por qué importa** y, cuando hay una, **la propuesta por defecto**: si el dueño no tiene una preferencia, se usa esa. Las respuestas se anotan aquí mismo, con la fecha, y después se actualizan [`requisitos.md`](requisitos.md) y la [matriz de brechas](matriz-brechas.md).

## Cómo usar esta lista en la reunión

- **Duración sugerida:** 45–60 minutos. Si no alcanza el tiempo, el bloque A es el mínimo.
- Llevar el sistema funcionando (aunque sea en una laptop) para mostrar cada pantalla al preguntar: es más fácil opinar sobre algo que se ve.
- Al final, leer en voz alta la lista de lo **imprescindible** y confirmar que está de acuerdo. Eso es el alcance de la entrega.

---

## A. Alcance y prioridades (lo mínimo de la reunión)

**P-01 · ¿Qué tiene que hacer el sistema, sí o sí, para empezar a usarlo en el local?**
Mostrarle la lista de requisitos marcados como **I** (imprescindibles) y pedirle que tache, agregue o reordene.
*Por qué:* define el MVP. Sin esto no se puede ordenar el backlog de la Etapa 2.

**P-02 · Cuenta individual: ¿cómo se divide la cuenta hoy?**
- ¿Cada persona paga **lo que consumió** (elige sus ítems) o se divide **en partes iguales**, o pasan las dos cosas?
- ¿Una misma persona puede pagar parte en efectivo y parte por QR?
- Si el cliente paga por QR más de lo que debe, ¿se le devuelve la diferencia en efectivo?
- ¿Se redondean los centavos? ¿A cuánto?
*Por qué:* es la única complicación que mencionó en la primera entrevista (RF-18, RF-20, RN-07). Hoy el sistema solo divide por monto.
*Propuesta:* dividir por ítems y por monto; tolerancia de redondeo de 0.50 Bs.
*Preguntas que dejó #36 (el sistema usa el valor de prueba marcado con ⚠ hasta el 10/12):*
- ⚠ Si la orden tiene un descuento y cada uno paga lo suyo, ¿cómo se reparte el descuento? Prueba: **proporcional** (cada uno paga sus ítems con el mismo % de descuento que tiene la orden).
- ⚠ ¿Se puede anular un cobro de un día ya cerrado sin reabrir el día? Prueba: **no**; se reabre el día (RF-56).
- ⚠ ¿Anular un cobro pide un motivo? Prueba: **no**; queda registrado quién lo anuló.
- ¿Se anota el CI o el nombre del cliente en el pago (RF-19)? Sigue pendiente.

**P-03 · Control de los juegos con código QR o de barras: ¿sigue siendo lo más necesario?**
- ¿Pegarían una etiqueta con código en cada caja? ¿Cuántos juegos tienen?
- ¿Tienen lector de códigos, o se usaría la cámara del celular?
- ¿Qué tiene que pasar al leer el código: solo agregar el juego a la mesa, o también registrar que salió y volvió del estante?
*Por qué:* en la entrevista de 2025 fue lo que vio **más necesario**, y no existe (RF-39).

**P-04 · Precio de los juegos: ¿siguen cobrando por préstamo y no por tiempo?**
- ¿El precio depende del tamaño del juego (chico, mediano, grande)?
- ¿Se cobra cada préstamo aunque devuelvan un juego y saquen otro?
*Por qué:* confirma RN-04; si el precio va por tamaño, cambia el modelo de datos.

**P-23 · ¿Hay juegos con un precio distinto al de su etiqueta?** *(agregada el 25/11/2026, al escribir el ADR-007)*
- ¿Algún juego se cobra distinto de lo que indica el color de su etiqueta (por ejemplo, un juego grande que se presta más barato)?
*Por qué:* el ADR-007 propone que el precio salga **solo** del tamaño, sin precio propio por juego, para que la etiqueta siempre diga cuánto cobrar. Si hay excepciones, hay que permitir un precio propio por juego (#37).
*Propuesta:* sin excepciones; si un juego tiene otro precio, se le cambia la etiqueta.
- ⚠ **Lista de tamaños** *(agregada el 08/12/2026, con #37)*: el nombre, el precio y el color de la etiqueta de cada tamaño, para cargarlos en el sistema. Mientras tanto, la migración de #37 crea un tamaño gris por cada precio que ya existe ("Tamaño 15 Bs") y el admin les pone nombre y color desde el panel *Tamaños*.
- ⚠ **Un juego prestado después de un cambio de precio** *(agregada el 08/12/2026, D4 de #37)*: si la mesa ya tenía la orden abierta y pide otro juego después de que subió el precio de su tamaño, ¿se cobra el precio nuevo? *Por qué:* RF-57 dice "para las órdenes nuevas", pero el ADR-007 fija el precio en el momento del préstamo. Mientras tanto (decisión de Marcelo, valor de prueba): **sí, el precio nuevo**, en una línea aparte; lo ya prestado sigue con el precio de antes.

**P-05 · Reservas: tiempos**
- ¿Cuánto se espera a un cliente con reserva antes de liberar la mesa? (En 2025 dijo **30 min**; el sistema tiene 20.)
- ¿Cuánto tiempo antes de la hora reservada se deja de ocupar la mesa con otros clientes?
- ¿Cuánto dura, en promedio, un grupo en una mesa? (Sirve para saber cuánto bloquear después.)
- ¿Hace falta registrar cuántas personas vienen?
*Por qué:* RN-02 y RN-12 hoy tienen valores que puso el equipo, no el negocio.
*Propuesta:* 30 min de tolerancia; bloqueo de 2 horas antes y después (como ahora) hasta tener el dato real.

**P-06 · Descuentos a clientes**
- ¿Quién puede hacer descuentos: cualquiera, solo el cajero, solo usted?
- ¿Hay un tope (por ejemplo, hasta 10 % sin permiso; más, con autorización)?
- ¿Cuáles son los motivos habituales (cumpleaños, cliente frecuente, compensación por demora…)?
*Por qué:* hoy un mesero puede dejar una cuenta en 0 Bs sin que nadie lo apruebe (RN-06).
*Propuesta:* el mesero aplica hasta un tope; por encima, firma del cajero o del administrador, igual que la aprobación de asistencia.

## B. Caja y dinero

**P-09 · Apertura y cierre del día**
- ¿Quién abre y quién cierra? ¿Siempre la misma persona?
- ¿Se cuenta el dinero de la caja al abrir (monto inicial) y al cerrar (arqueo)?
- Si después de cerrar llega un cliente, ¿se puede reabrir el día?
- ¿Qué tiene que mostrar el reporte de cierre? (Mostrarle la lista de RF-22.)
*Por qué:* el cierre no existe en el servidor (RF-22, RF-23).

**P-11 · Facturación**
- ¿Siguen sin emitir facturas? ¿Esperan tener que hacerlo pronto?
*Por qué:* define si RF-24 queda como futuro.
*Propuesta:* fuera de la primera entrega.

**P-12 · Productos y ganancias**
- ¿Quiere registrar el **costo** de cada producto para ver la ganancia, o le basta con los ingresos?
- ¿Las zonas de preparación son solo **Cocina** y **Cafetería**? ¿Algún producto no pasa por ninguna (por ejemplo, una gaseosa que se saca del refrigerador)?
- ¿Quién marca un producto como agotado: el cajero, la cocina, usted?
*Por qué:* RF-32, RF-14 (hoy hay zonas mezcladas que esconden productos) y RF-33.

**P-21 · ¿Quién puede borrar una orden?** *(agregada el 25/11/2026, al armar la matriz de permisos)*
- Si una orden se abrió por error o tiene ítems ya enviados a cocina, ¿quién la puede borrar o cancelar? ¿Hace falta un motivo?
*Por qué:* hoy cualquier rol borra una orden sin motivo y no queda registro de quién. Desde #44 no se puede borrar si tiene cobros o algo que cocina ya empezó (valor de prueba); en ese caso se usa un descuento con motivo. La [matriz de permisos](../03_diseno/permisos.md) lo deja abierto a los 3 roles hasta tener la respuesta.
*Propuesta:* cualquier rol, con motivo obligatorio y registro de quién lo hizo.

## C. Personal

**P-07 · Atrasos**
- Confirmar la tabla: hasta 5 min nada; 10 min, −10 % del día; 20 min, −20 % del día; 1 hora o más, −1 % del mes por hora.
- ¿Qué pasa con 7 minutos? ¿Y con 35? (¿se redondea al escalón de abajo o al de arriba?)
- ¿Quién confirma la llegada de un empleado: el cajero, el administrador, también un mozo?
- ¿Los horarios cambian por día? ¿Importa la hora de salida?
*Por qué:* RN-01 y RN-10 están incompletas y hoy el descuento lo decide el navegador (A6).

**P-08 · Sueldos**
- ¿Quiere que el sistema calcule el sueldo neto (sueldo − descuentos), o solo que reporte los atrasos y usted calcula aparte?
*Por qué:* RF-45 implica guardar sueldos, que es un dato sensible y necesita más protección.
*Propuesta:* solo reportar atrasos y porcentaje acumulado por mes; el sueldo, fuera del sistema.

**P-10 · Roles y áreas**
- ¿Qué roles hay hoy? (En 2025: administrador, cajero e instructor, chef, encargado de cafetería, mesera de fin de semana.)
- ¿La cocina y la cafetería van a usar el sistema (una pantalla con los pedidos) o solo reciben la comanda impresa?
- Si reciben impresión: ¿cuántas impresoras hay y de qué tipo (térmica de tickets, marca y modelo)?
- ¿Es necesario que el mesero vea al instante cuándo un pedido está listo?
*Por qué:* define si se agregan roles de cocina y cafetería (RF-16, RNF-04) y cómo se resuelve la impresión desde el servidor local.

## D. Local, equipos y datos

**P-13 · Equipos**
- ¿Qué PC va a usar el sistema? (Sistema operativo, si queda encendida todo el día, si se usa para otras cosas, como las transmisiones en vivo.)
- ¿Cómo es el WiFi del local? ¿Llega bien a los dos pisos?
- ¿Los meseros usarían su propio celular o uno del local? ¿Android?
*Por qué:* RNF-01 a RNF-03 y la app Android para meseros.

**P-14 · Respaldos**
- ¿Dónde quiere que se guarden las copias de seguridad (disco externo, USB, Google Drive)?
- ¿Quién las revisa?
*Por qué:* RF-54. Si la PC se daña, sin respaldo se pierde todo.
*Propuesta:* respaldo automático diario en la PC y una copia semanal en Drive.

**P-15 · Los Excel actuales**
- ¿Puede compartir los Excel de productos, juegos y precios para cargarlos al sistema?
- ¿Quiere conservar los datos históricos de ventas de los Excel? *(Para el sistema no son necesarios.)*
*Por qué:* la importación por Excel ya existe (RF-36) y evita cargar todo a mano.

**P-16 · Mesas**
- ¿Cuántos pisos y mesas hay hoy?
- ¿Le sirve un plano con la ubicación de cada mesa, o basta una lista por piso?
- ¿Hace falta un estado "por limpiar"?
*Por qué:* RF-04 y RF-05.

## E. Clientes

**P-17 · Clientes frecuentes**
- ¿Quiere registrar clientes solo para reservas, o también para saber quién viene seguido?
- ¿Qué son las "dragomonedas"? ¿Es un programa de puntos que le interesa tener en el sistema?
*Por qué:* el análisis de frecuencia de visitas (DW) necesita identificar al cliente; hoy no se hace.
- ⚠ **Respuesta provisional de Marcelo** *(09/12/2026)*: sí, un programa de puntos, las **Dragomonedas**, con las reglas de RF-59 a RF-63 y RN-19 a RN-23. Se confirman con el dueño el 10/12 junto con las preguntas P-24 a P-28 y el **nombre** ("Dragomonedas" sale de la entrevista; si el dueño prefiere otro, es un texto que se cambia en un solo lugar).
- ⚠ **Para qué servirían los puntos** (canje por qué y cuántos): sin definir, a propósito. Por ahora solo se acumulan (RN-20) y eso define la siguiente etapa.
- ⚠ **El sistema en internet** (ADR-010): la consulta del cliente (RF-63) solo funciona si el sistema está accesible desde internet. El dueño tiene que aceptar que cobrar dependa de internet y decidir quién paga y es dueño del servidor y del dominio (ya está en P-13).

**P-18 · Catálogo de juegos por QR**
- ¿El cliente debe ver también los juegos que no están disponibles (por ejemplo, prestados o en reparación)?
- ¿El QR de la mesa debería mostrar también el menú de comida, o el menú sigue en Canva/PDF?
*Por qué:* RF-40 y RN-13.

**P-24 · Topes de las Dragomonedas** *(agregada el 10/12/2026)*
- ¿Cuántos puntos como máximo se le pueden dar a **un número en un cobro**? ¿Y a cuántos **números** a la vez en un cobro?
*Por qué:* RN-19. No hay una fórmula por Bs: el cajero escribe la cantidad, y el tope evita que un error de tipeo regale 1000 puntos.
*Propuesta (valor de prueba):* 100 puntos por número y 10 números por cobro. Son claves de configuración que cambia el administrador.

**P-25 · Carga masiva de Dragomonedas** *(agregada el 10/12/2026)*
- Cuando el administrador habilita la carga masiva para el cajero, ¿el cajero solo **suma** puntos, o también puede **restar**?
- ¿Para qué se usaría? (torneos, premios, tarjetas de papel…)
*Por qué:* RF-61. Restar es más delicado: es la forma de quitarle puntos a un cliente.
*Propuesta:* el cajero solo suma; restar es del administrador.

**P-26 · Privacidad de las Dragomonedas** *(agregada el 10/12/2026)*
- ¿Basta con el número de celular para consultar el saldo, o prefiere un **PIN** corto?
- ¿Aprueba el aviso de qué se guarda y para qué? (el cajero pregunta "¿quiere sumar Dragomonedas a su número?" y la PWA lo explica)
*Por qué:* RF-63 y RN-23. Con solo el número, alguien podría probar números ajenos para ver su saldo; el límite de consultas lo hace muy lento y lo único que obtiene es un número de puntos.
*Propuesta:* solo el número, sin nombre ni historial en la consulta, y un aviso corto que el dueño aprueba.

**P-27 · Números extranjeros** *(agregada el 10/12/2026)*
- ¿Se aceptan números de otro país para las Dragomonedas (turistas), o solo celulares bolivianos?
*Por qué:* RN-23. Las reservas ya aceptan cualquier número de 7 a 15 dígitos (llegan por WhatsApp), pero los puntos aceptan solo un celular boliviano de 8 dígitos que empieza con 6 o 7.
*Propuesta:* solo celulares bolivianos.

**P-28 · Puntos que ya existen hoy** *(agregada el 10/12/2026)*
- ¿Ya hay Dragomonedas en papel, tarjetas o en el Excel que haya que cargar al empezar?
*Por qué:* si existen, se cargan con la carga masiva (RF-61) al arrancar y hace falta saber de dónde salen para anotarlo en el motivo.
*Propuesta:* arrancar todos en cero.

## F. Control y entrega

**P-19 · Bitácora de cambios**
- ¿Le interesa ver quién cambió un precio, quién borró un producto de una orden o quién aplicó un descuento?
*Por qué:* RF-53. Ayuda a detectar errores o abusos, pero agrega trabajo.

**P-20 · Prueba piloto y entrega**
- ¿Cuándo se podría probar el sistema en el local durante 1 o 2 semanas, en paralelo con el Excel?
- ¿Quién del personal lo probaría primero?
- Al terminar, ¿estaría dispuesto a firmar un acta de entrega y una constancia del trabajo realizado?
*Por qué:* Etapa 7.

**P-22 · ¿Quiere cambiar él mismo los permisos del cajero y del mesero?** *(agregada el 25/11/2026)*
- Si algún día quiere que el mesero pueda (o no pueda) hacer algo, ¿prefiere cambiarlo él desde el panel de administración, o pedírselo al desarrollador?
- Confirmar las dos acciones que hoy solo hace el cajero: **aprobar o anular asistencias** y **anular un pago**. ¿El mesero también tiene que poder?
*Por qué:* RF-58 y RN-16. El administrador siempre tiene todos los permisos (RN-17). La pantalla para editar permisos es la issue #87; el sistema ya va a trabajar con permisos por acción (ADR-008), así que el cambio es posible.
*Propuesta:* sí, con los tres roles fijos y solo para cajero y mesero.

## G. PWA del personal (meseros, cocina y cafetería)

> Preguntas agregadas el 10/12/2026 (ADR-012). Cambian dos respuestas anteriores: que cocina solo recibe la comanda impresa (P-10) y, si el dueño lo decide, que el mesero cobra (RN-16).

**P-29 · Pantalla en cocina y cafetería** *(agregada el 10/12/2026)*
- ¿Cocina y cafetería usarían una tablet o un celular para ver los pedidos y marcar "En preparación" y "Listo"?
- ¿Se sigue imprimiendo la comanda además de la pantalla?
*Por qué:* RF-64 y RNF-04. Revive RF-16, que se descartó el 25/11/2026. Si dicen que no, la PWA queda solo para los meseros y el mesero no ve cuándo está listo un plato.
*Propuesta:* sí a la pantalla. La impresión de hoy sigue como está (ADR-006, #67).

**P-30 · Quién prepara las bebidas** *(agregada el 10/12/2026)*
- ¿Quién prepara las bebidas: alguien solo de cafetería, o el cajero o el mesero?
- ¿Alguien trabaja en las dos zonas?
*Por qué:* RF-64. Cada rol (`COCINA`, `CAFETERIA`) prepara solo su zona. Si el cajero también hace las bebidas, se le da la zona de cafetería sin cambiar las rutas.
*Propuesta:* una persona por zona, con su rol.

**P-31 · ¿El mesero cobra desde el celular?** *(agregada el 10/12/2026; relacionada con la confirmación de RN-16 en P-21)*
- ¿El mesero puede cobrar desde su celular, o solo en la caja?
- ¿Y el mesero cobra en la caja, como decidió Marcelo (RN-16)?
*Por qué:* RF-66. La PWA no cobra, y el servidor lo hace cumplir. Si el dueño dice que el mesero nunca maneja dinero, se le quita también `ordenes.cobrar` en la web, y eso cambia RN-16 y la asignación de Dragomonedas (RF-59), que hoy hace el mesero porque cobra.
*Propuesta:* el mesero toma pedidos en la PWA y cobra solo en la caja.

**P-32 · Celulares de los meseros** *(agregada el 10/12/2026; amplía P-13)*
- ¿Los meseros usan su propio celular o uno del local?
- ¿Son Android o iPhone?
*Por qué:* en iPhone la PWA solo se instala desde Safari ("Agregar a inicio"), y un celular compartido obliga a cerrar sesión al terminar.
*Propuesta:* cualquiera, con "Cerrar sesión" siempre a mano.

**P-33 · Aviso de "Listo" con el celular bloqueado** *(agregada el 10/12/2026)*
- ¿El aviso de que un plato está listo tiene que llegar aunque el celular esté bloqueado?
*Por qué:* RF-65 y RNF-04. Con la PWA abierta el aviso llega en pocos segundos y el celular vibra donde se puede. Con el celular bloqueado hace falta otra pieza (notificaciones push, y en iPhone la PWA instalada): más trabajo y una migración.
*Propuesta:* no; solo con la PWA abierta.

**P-34 · Comida pendiente de una mesa que ya pagó** *(agregada el 10/12/2026)*
- Si una mesa paga antes de que salga su comida, ¿cocina la sigue viendo hasta entregarla?
- Al cerrar el día, ¿se avisa si quedó comida sin entregar de una mesa ya pagada?
*Por qué:* RF-64. Hoy la lista de comandas oculta las órdenes cobradas, algo que no importaba con la comanda impresa. Con pantalla, cocina perdería de vista ese pedido.
*Propuesta:* sí, mientras el día esté abierto, con la marca "Pagada"; y un aviso (no un bloqueo) al cerrar el día.

**P-60 · ¿Se marca "Entregado" cuando se trabaja con la comanda impresa?** *(agregada el 24/12/2026, #346)*
- Si cocina usa la comanda en papel, ¿alguien marca los platos como entregados en la aplicación del personal?
*Por qué:* al cerrar el día se avisa de lo que no está en "Entregado" (P-34). Si nadie lo marca, el aviso saldría todos los días con todos los platos, y un aviso que sale siempre se termina ignorando.
*Propuesta:* se supone que sí se marca: el aviso empieza encendido y el administrador lo puede apagar en Configuración (prueba).

## H. Landing dentro del sistema

> Preguntas agregadas el 15/12/2026 (ADR-013, #213); P-41 y P-42, el 16/12/2026 (ADR-014, #229). La landing de Alex pasa a leer el catálogo del sistema. Todas son **⚠ pendiente de definir con el dueño**; mientras tanto rige el valor de prueba.

**P-35 · Pase libre** *(agregada el 15/12/2026)*
- La landing anuncia «Pase libre: 10 Bs por persona, juega todo lo que quieras». ¿Así se cobra hoy? ¿Reemplaza al precio por tamaño de cada juego (RF-57, ADR-007) o conviven?
*Por qué:* RN-04 cobra por préstamo según el tamaño. Si el pase libre existe, cambia el cobro (ADR-009) y es una regla nueva.
*Propuesta (16/12/2026, ADR-014):* **conviven, por configuración**: el administrador elige el modo del local (por tamaño o entrada por persona) y el precio de la entrada (RF-69, RF-70, RN-24). Al desplegar queda el modo por tamaño y la entrada en 10 Bs, sin cobrarse hasta que el dueño responda; la landing no se toca.

**P-36 · Tamaño de cada juego** *(agregada el 15/12/2026)*
- ¿Qué tamaño (etiqueta de color) tiene cada uno de los 250 juegos de la landing?
*Por qué:* el Excel de la landing no trae tamaño y el POS no presta un juego sin él (RF-57).
*Propuesta:* los juegos entran **sin tamaño** y el administrador se los asigna; hasta entonces el POS no los presta.

**P-37 · Precios del menú** *(agregada el 15/12/2026)*
- ¿Los precios del menú de la landing son los vigentes?
*Por qué:* entran al sistema como precios de producto, y lo que se cobra sale de ahí.
*Propuesta:* los de la landing.

**P-38 · Zona de cada categoría del menú** *(agregada el 15/12/2026; se une a P-30)*
- ¿Qué zona prepara cada categoría (bebidas embotelladas, postres, papas)?
*Por qué:* la zona decide a qué comanda va el producto (RF-15, RF-64).
*Propuesta:* Pizzas y Otros en Cocina; Bebidas, Frappes y Cafés en Cafetería.

**P-39 · Juegos desactivados en la página** *(agregada el 15/12/2026; se une a P-18 y RN-13)*
- ¿La página pública muestra los juegos desactivados (en reparación, perdidos)?
*Propuesta:* solo los activos.

**P-40 · Reservas desde la landing** *(agregada el 15/12/2026)*
- ¿Las reservas que hoy llegan por WhatsApp deberían entrar al sistema, o siguen por WhatsApp?
*Por qué:* RN-03 dice que las reservas las registra el personal; que entren solas es un requisito nuevo.
*Propuesta:* siguen por WhatsApp.

**P-41 · Juegos en el modo entrada** *(agregada el 16/12/2026)*
- Con la entrada por persona, ¿se sigue anotando qué juegos saca cada mesa (a 0 Bs), para saber cuáles se usan y que vuelvan al estante?
*Por qué:* RF-38 y RF-39 registran cada préstamo para cobrarlo; sin cobro, el registro sería solo de control.
*Propuesta:* no se anotan (prueba).

**P-42 · Condiciones de la entrada** *(agregada el 16/12/2026)*
- ¿La entrada tiene condiciones: un límite de tiempo, un precio distinto para niños, o algo que no incluye?
*Por qué:* la landing dice «juega todo lo que quieras»; un límite o un precio por edad serían reglas nuevas (RN-24).
*Propuesta:* un solo precio por persona y sin límite de tiempo (prueba).

---

## I. Canje de Dragomonedas

> Preguntas agregadas el 16/12/2026 (ADR-015, #244). El dueño pidió el canje como descuento (RF-72) y faltan cuatro datos. Todas son **⚠ pendiente de definir con el dueño**; mientras tanto rige el valor de prueba, que se cambia sin migrar datos.

**P-43 · Valor de una Dragomoneda en Bs** *(agregada el 16/12/2026)*
- ¿Cuánto vale una Dragomoneda al canjearla? ¿Una tasa fija (por ejemplo, 1 Dragomoneda = X Bs) o lo decide quien cobra? ¿Un juego tiene un precio en Dragomonedas según su tamaño?
*Por qué:* sin una tasa, dos cajeros pueden descontar distinto por las mismas monedas. Con los descuentos sin tope (RN-06), el control es el panel del administrador.
*Propuesta:* sin tasa: quien cobra escribe el descuento en Bs y las monedas, como en RN-19 (prueba).

**P-44 · Topes del canje** *(agregada el 16/12/2026)*
- ¿Hay un máximo de Dragomonedas por cobro o por ítem?
*Por qué:* sin tope, un cliente puede pagar toda una cuenta con monedas si tiene saldo.
*Propuesta:* sin tope, solo el saldo del cliente (prueba).

**P-45 · Canje en el modo entrada** *(agregada el 16/12/2026)*
- Cuando la mesa paga la entrada por persona (ADR-014) y no los juegos por préstamo, ¿se puede canjear Dragomonedas?
*Por qué:* el dueño dijo que el canje es "cuando se está cobrando por juego y no por entrada".
*Propuesta:* no; un interruptor del administrador lo permite (prueba).

**P-46 · Lo canjeado al anular un cobro** *(agregada el 16/12/2026)*
- Si se anula un cobro de una orden con un canje, ¿las Dragomonedas vuelven al cliente?
*Por qué:* la orden reabierta conserva el descuento. Si las monedas vuelven, el cliente tendría el descuento y las monedas (RN-22).
*Propuesta:* se quedan canjeadas; solo vuelven si se quita el descuento o se borra la orden (prueba).

---

## J. Modo sin internet

> Preguntas agregadas el 17/12/2026 (ADR-016, #267). El dueño prefiere que el sistema siga funcionando sin internet (RNF-11). El diseño propone un modo sin internet en la PC de caja y papel de respaldo; faltan estos datos. Todas son **⚠ pendiente de definir con el dueño**; mientras tanto rige la propuesta.

**P-47 · Respaldo de internet para la caja** *(agregada el 17/12/2026)*
- ¿La PC de caja puede tener una segunda conexión con datos móviles (un módem con chip o un celular que comparte su conexión) para cuando se corte el internet del local? ¿Quién la paga?
*Por qué:* con datos móviles la caja sigue en línea y funciona todo, incluidos los puntos, el inicio de sesión y abrir el día. Es lo más barato y reduce cuántas veces hace falta el modo sin internet.
*Propuesta:* sin respaldo por ahora; el modo sin internet y el papel (prueba).

**P-48 · Cómo se corta hoy el internet** *(agregada el 17/12/2026)*
- ¿Cada cuánto se corta el internet en el café y cuánto suele durar (minutos, horas, días)?
*Por qué:* si los cortes son raros y cortos, alcanza con el papel mientras se construye el modo; si duran días, el diseño cambia.
*Propuesta:* se diseña para cortes de minutos a horas, dentro del mismo día (supuesto).

**P-49 · Cobrar por QR sin internet** *(agregada el 17/12/2026)*
- Sin internet en el local, ¿se sigue aceptando el pago por QR? ¿Quién confirma que llegó la transferencia y con qué celular?
*Por qué:* el sistema nunca verifica la transferencia; la confirma una persona. Sin internet en el local, eso depende de que alguien tenga datos móviles.
*Propuesta:* se puede registrar QR como siempre, si quien cobra lo confirma en un celular con datos; si nadie puede confirmarlo, se pide efectivo (prueba).

**P-50 · Abrir o cerrar el día sin internet** *(agregada el 17/12/2026)*
- Si el internet se corta antes de abrir el día, o sigue cortado a la hora de cerrar, ¿qué se hace?
*Por qué:* abrir y cerrar piden CI y contraseña, y solo el servidor puede verificarlas (RF-22).
*Propuesta:* si el día no se abrió, se trabaja en papel y se carga al volver; si no se puede cerrar, se anota en papel el dinero contado y se cierra al volver (prueba).

**P-51 · A nombre de quién queda lo hecho sin internet** *(agregada el 17/12/2026)*
- Sin internet no se puede iniciar sesión. ¿Se acepta que todo lo que se haga en la caja durante el corte quede a nombre de quien tenía la sesión abierta?
*Por qué:* si hay un cambio de turno durante el corte, lo que haga la persona nueva quedaría a nombre de la anterior.
*Propuesta:* sí; un cambio de turno durante el corte se anota en papel (prueba).

**P-52 · Dragomonedas de un cobro sin internet** *(agregada el 17/12/2026)*
- Sin internet no se ven ni se dan puntos. ¿Quiere que la caja anote el número del cliente para darle sus Dragomonedas cuando vuelva el internet?
*Por qué:* el dueño aceptó no ver los puntos sin internet, pero el cliente igual espera sus Dragomonedas.
*Propuesta:* no por ahora: se anota el número en papel y se asignan al volver (prueba).

**P-53 · Lo hecho sin internet en una mesa que ya tenía orden** *(agregada el 23/12/2026, #302)*
- Durante un corte, la caja abre la mesa 3 y un mesero también la abre desde su celular. Al volver, ¿lo de la caja se junta con la orden del mesero o queda aparte? Si las dos anotaron personas, ¿se suman o son las mismas?
- ¿Quién puede decidirlo: solo el administrador, o también el cajero?
*Por qué:* las dos pueden ser el mismo pedido anotado dos veces, o dos pedidos distintos. Si el sistema lo adivina, cobra de más o de menos.
*Propuesta:* solo el administrador, y elige en cada caso: en la orden de esa mesa lo de la caja entra en líneas nuevas, sin sumarse a las que había, y si las dos tienen entradas no se juntan; o va a otra mesa libre (prueba).

---

## K. Arqueo de caja

> Preguntas agregadas el 23/12/2026 (#65). El dueño pidió anotar el dinero de la caja al abrir y al cerrar (P-09, RF-23); faltan los detalles. Todas son **⚠ pendiente de definir con el dueño**; mientras tanto rige la propuesta.

**P-54 · Dinero que entra o sale de la caja durante el día** *(agregada el 23/12/2026)*
- ¿Se saca o se pone dinero en la caja durante el día (compras, pagos, retiros, cambio)? ¿Cada cuánto y quién?
*Por qué:* el arqueo compara lo contado con el monto inicial más lo cobrado en efectivo. Si se saca dinero casi todos los días, daría diferencias falsas. **Es la más importante de este bloque.**
*Propuesta:* no se registra: aparece como diferencia y se explica en la nota (prueba). Registrarlo se puede agregar después sin cambiar los cierres guardados.

**P-55 · Devolución de un QR pagado de más** *(agregada el 23/12/2026)*
- Si un cliente paga de más por QR, ¿la devolución sale en efectivo de la caja?
*Por qué:* con un QR de 100 por una cuenta de 80, el sistema registra 80 (RF-20) y, si se devuelven 20 en efectivo, la caja queda con 20 menos.
*Propuesta:* no se registra: aparece como diferencia y se explica en la nota (prueba).

**P-56 · El dinero después de cerrar** *(agregada el 23/12/2026)*
- Al cerrar, ¿el dinero se retira, se queda para mañana o se deja un monto fijo?
*Por qué:* si se queda todo, el monto inicial de mañana tendría que ser lo contado hoy, y el sistema podría avisar si no lo es.
*Propuesta:* cada mañana se escribe lo que hay, sin compararlo con el cierre anterior (prueba).

**P-57 · Contar a ciegas** *(agregada el 23/12/2026)*
- ¿Quien cierra puede ver cuánto debería haber antes de contar?
*Por qué:* quien ve "540.50" antes de contar tiende a escribir 540.50, y un error o un faltante no se nota.
*Propuesta:* no: cuenta a ciegas, el aviso no dice cuánto falta o sobra, y el resultado se ve con el día cerrado (prueba).

**P-58 · Cerrar con diferencia** *(agregada el 23/12/2026)*
- Si el dinero no cuadra, ¿se puede cerrar igual? ¿Quién puede y tiene que escribir por qué?
*Por qué:* solo hay un día abierto a la vez: si faltaran 5 Bs y eso impidiera cerrar, al día siguiente no se podría abrir.
*Propuesta:* sí, cualquiera que pueda cerrar, con una nota opcional (prueba).

**P-59 · Corregir el monto inicial** *(agregada el 23/12/2026)*
- Si se anotó mal el monto inicial, ¿quién lo corrige?
*Por qué:* bajarlo sin dejar rastro taparía un faltante.
*Propuesta:* nadie lo edita: se explica en la nota del cierre (prueba).

---

## Respuestas

**M** = respondió Marcelo (25/11/2026). **M 24/12, por el dueño** = respondió Marcelo el 24/12/2026 en lugar del dueño: ya rige en el sistema, pero ⚠ falta confirmarlo con él. **Dueño** = lo respondió el dueño en la entrevista de diciembre de 2026. **Prueba** = valor provisional para desarrollar, que se confirma con el dueño.

| Pregunta | Respuesta | Quién | Cambios en requisitos |
|----------|-----------|-------|-----------------------|
| P-01 Alcance | Imprescindible: **tomar órdenes** en el sistema de caja, aunque falten las reservas y la asistencia. Con historial de impresiones y la posibilidad de desmarcar algo para reimprimirlo | Dueño | RF-15, RF-06, RF-25 a RF-29, RF-42 a RF-44 (pasan a D) |
| P-02 Cuenta individual | Cada persona paga según el porcentaje del descuento | Dueño | RF-18 |
| P-03 Juegos con código | Son unos 250 juegos. Un código en cada caja solo si hace falta; por ahora se manejan bien como está | Dueño | RF-39 (sigue en F) |
| P-04 Precio de juegos | El precio depende del tamaño. Cada préstamo se cobra: si sacan dos juegos, se registran los dos en la mesa. El admin debe poder definir tamaños y asignar un precio a cada uno | M | RN-04, RF-37, RF-38, **RF-57 nuevo** |
| P-05 Reservas | Tolerancia 30 min, la mesa se bloquea 1 h antes, un grupo se queda de 1 a 2 h y se registra cuántas personas vienen: sí a todo | Dueño | RN-02, RN-12, RF-25 |
| P-06 Descuentos | Los aplican el **cajero y el mesero**, **sin tope** y **sin doble comprobación**. Motivos habituales: cumpleaños y comida entregada por error. El admin debe tener una sección con los descuentos hechos y su motivo | M | RN-06, RF-11, RF-49 (prioridad I) |
| P-07 Atrasos | Quién confirma: un empleado con el permiso de autorizar asistencias, configurable en el panel de empleados. La llegada se marca **con un toque**. Quien no marca un día de trabajo cuenta como **falta**, que descuenta el día; con **permiso** no se descuenta. El administrador configura desde cuántos minutos se descuenta y si es porcentaje o monto fijo, y puede quitar un descuento (23/12/2026) | Dueño · M | RN-01, RN-10, RF-43, RF-44, RF-45 |
| P-08 Sueldos | El sistema calcula el sueldo neto en una **ventana emergente**: el dueño escribe el sueldo (no se guarda) y marca faltas y asistencias sin confirmar como aceptadas o no (un permiso no descuenta, P-07). Los horarios son por día | Dueño | RF-45 |
| P-09 Apertura y cierre | Se anota el dinero en caja al abrir y al cerrar. El reporte de cierre muestra dinero en caja y dinero entrante a la cuenta del dueño (otras ideas: a recomendación de Marcelo). Se reabre solo el último día cerrado, solo el administrador, con CI y contraseña, sin plazo. Abre y cierra cualquier empleado con el permiso de abrir caja (por defecto, todos) | Dueño | RF-22, RF-23, RF-56 |
| P-10 Roles y áreas | Cocina y cafetería usan la pantalla (P-29); la comanda impresa queda de respaldo. Hay una impresora: tipo y modelo pendientes. El mesero debe saber cuándo está listo un pedido (P-33) | Dueño · impresora: pendiente | RF-15, RF-64, RNF-04 |
| P-11 Facturación | No, el dueño no espera facturar pronto | Dueño | RF-24 |
| P-12 Productos | Zonas solo Cocina y Cafetería. Solo el administrador marca un producto como agotado. No quiere registrar el costo ni ver la ganancia | Dueño | RF-14, RF-33, RF-32 y RF-48 (pasan a F) |
| P-13 Equipos | Una PC en el local donde se corre el sistema de caja; cada empleado usa su propio celular (Android o iPhone) y el WiFi llega bien. ⚠ Confirmar si en esa PC corre una copia local (RNF-11) | Dueño · PC: pendiente | RNF-02, RNF-11, RF-65 |
| P-14 Respaldos | Una copia de seguridad cada día. Dónde se guarda y cuántas se conservan: lo decide Marcelo | Dueño · resto: Marcelo | RF-54 |
| P-15 Excel actuales | 7 mesas en un piso (pueden ampliarse). Los productos y los juegos son los de la landing de Alex. Descuentos: ver P-17 y RF-72. ⚠ Configuración inicial (tolerancia, atrasos): se usan los valores de prueba | Dueño | RF-03, RF-36, RF-72 |
| P-16 Mesas | Las mesas como tarjetas ya fueron aceptadas: **no hace falta plano**. El estado "sucia" no se usa. Son 7 mesas y un piso por ahora | Dueño (cantidad) · M | RF-04 y RF-05 descartados |
| P-17 Clientes frecuentes | Sí, hay programa de puntos y se llama Dragomonedas. Sirven para **descontar** en un cobro (RF-72) | Dueño | RF-59 a RF-63, RF-72, RN-19 a RN-23 |
| P-18 Catálogo por QR | El cliente no ve juegos desactivados. El QR de la mesa muestra el menú de comida | Dueño | RF-40, RF-67, RN-13 |
| P-19 Bitácora | Por ahora no, para no complicar; podría ser una entrega futura | Dueño | RF-53 (pasa a F) |
| P-20 Piloto y entrega | El dueño habilita su cuenta de OCI y avisa a Marcelo para probar la demo o la cuenta completa. Hasta el 16/12 todavía no la habilitó. ⚠ Quién prueba primero y el acta de entrega: sin respuesta | Dueño · acta: pendiente | RNF-01 |
| P-21 Quién borra órdenes | Cualquier rol puede borrar una orden, sin motivo ni registro; no se borra si algo se pagó o cocina ya empezó | Dueño | RF-76 |
| P-22 Editar permisos desde el panel | El dueño quería configurar quién abre la caja y quién autoriza asistencias. Marcelo: se puede omitir, así que queda fuera de la primera entrega (#87). Autorizar asistencias ya se configura (ADR-017) | Dueño · M 24/12, por el dueño ⚠ | RF-58, RF-22, RF-43 |
| P-23 Juegos con precio distinto al de su etiqueta | Pendiente. Mientras tanto, sin excepciones (ADR-007) | Prueba | RF-57, RN-04 |
| P-24 Topes de las Dragomonedas | 10 números por cobro. Por número, el dueño dijo 100; con una Dragomoneda de 20 Bs (P-43), Marcelo lo bajó a **5**, al cobrar y en la carga masiva del cajero. Los topes se cambian desde el panel del administrador | Dueño · tope de 5: M 24/12, por el dueño ⚠ | RN-19, RF-61 |
| P-25 Carga masiva: ¿el cajero resta? | El cajero **suma y resta**. Se usa para premios, torneos, una hazaña en un juego o pasar puntos de papel a digital. ⚠ Tope al restar: pendiente; mientras tanto, el mismo que al sumar (#364) | Dueño · tope al restar: pendiente | RF-61 |
| P-26 Privacidad: ¿número o PIN? | Basta el número de celular y la PWA no lo pide otra vez. El dueño aprobó el aviso de qué se guarda (respuesta "sí") | Dueño | RF-63, RN-23 |
| P-27 Números extranjeros | El dueño dijo que sí (turistas), sin definir el formato. Marcelo: **no** se aceptan para las Dragomonedas. Las reservas sí los aceptan | Dueño · M 24/12, por el dueño ⚠ | RN-23 |
| P-28 Puntos que ya existen | Se pasan a digital con la carga masiva | Dueño | RF-61 |
| P-29 Pantalla en cocina y cafetería | Sí a la pantalla en tablet o celular; se puede volver a la impresión si hace falta. Hay una impresora (tipo y modelo pendientes) | Dueño · impresora: pendiente | RF-64, RF-15, RNF-04 |
| P-30 Quién prepara las bebidas | Las bebidas las prepara cafetería; nadie trabaja en las dos zonas por ahora | Dueño | RF-64 |
| P-31 ¿El mesero cobra desde el celular? | El mesero cobra solo en la caja | Dueño | RF-66, RN-16 |
| P-32 Celulares de los meseros | Cada empleado usa su propio celular, Android o iPhone | Dueño | RF-65 |
| P-33 Aviso de "Listo" con el celular bloqueado | Preferiblemente el aviso suena también con la aplicación minimizada. Hecho con notificaciones del sistema (#386). ⚠ Falta probarlo en celulares reales y definir si se avisa a todos los meseros (como hoy) o solo a quien tomó el pedido | Dueño · viabilidad: a probar | RF-65, RNF-04 |
| P-34 Comida pendiente de una mesa pagada | Sí: cocina sigue viendo la comida de una mesa pagada hasta entregarla, y al cerrar el día se avisa si quedó sin entregar | Dueño | RF-64 |
| P-35 Pase libre de 10 Bs | Pendiente. Mientras tanto, conviven por configuración; al desplegar, modo por tamaño y entrada en 10 Bs (ADR-014) | Prueba | RF-57, RN-04, RF-69, RF-70, RN-24 |
| P-36 Tamaño de cada juego | Tamaños: **7.50, 12.50 y 15 Bs**, con etiqueta de celeste a azul oscuro. ⚠ Qué tamaño tiene cada juego, y qué color tiene cada tamaño: sin respuesta | Dueño · por juego: pendiente | RF-37, RF-57 |
| P-37 Precios del menú de la landing | Los productos y juegos son los de la landing, con sus precios | Dueño | RF-67 |
| P-38 Zona de cada categoría del menú | Pendiente. Mientras tanto, Pizzas y Otros en Cocina; Bebidas, Frappes y Cafés en Cafetería | Prueba | RF-64 |
| P-39 Juegos desactivados en la página | No se muestran los juegos desactivados | Dueño | RF-67, RN-13 |
| P-40 Reservas desde la landing | Las reservas **siguen por WhatsApp**; la landing solo arma la plantilla del mensaje | Dueño | RN-03, RF-67 |
| P-41 Juegos en el modo entrada | Pendiente. Mientras tanto, no se anotan | Prueba | RF-70, RN-24 |
| P-42 Condiciones de la entrada | Pendiente. Mientras tanto, un solo precio y sin límite de tiempo | Prueba | RF-70, RN-24 |
| P-43 Valor de una Dragomoneda en Bs | **20 Bs**. El administrador lo cambia desde el panel y el sistema calcula el descuento (#382, ADR-018) | M 24/12, por el dueño ⚠ | RF-72, RN-20 |
| P-44 Topes del canje | Pendiente. Mientras tanto, sin tope: el saldo y lo que queda por pagar. No se da vuelto de una moneda que vale más (#382) | Prueba | RF-72 |
| P-45 Canje en el modo entrada | **No**, y esas órdenes tampoco dan Dragomonedas al cobrarlas. Un interruptor del administrador, apagado, permite las dos cosas | M 24/12, por el dueño ⚠ | RF-72, RF-59, RN-21 |
| P-46 Lo canjeado al anular un cobro | Pendiente. Mientras tanto, se queda canjeado | Prueba | RN-22 |
| P-47 Respaldo de internet para la caja | Pendiente. Mientras tanto, sin respaldo: modo sin internet y papel | Prueba | RNF-11 |
| P-48 Cómo se corta hoy el internet | Pendiente. Mientras tanto, se supone que los cortes duran de minutos a horas, dentro del día | Prueba | RNF-11 |
| P-49 Cobrar por QR sin internet | **Sí se acepta QR** sin internet (22/12/2026). Cómo se confirma la transferencia sigue como antes: quien cobra la confirma en un celular con datos (prueba) | M · confirmación: prueba | RNF-11 |
| P-50 Abrir o cerrar el día sin internet | Pendiente. Mientras tanto, abrir y cerrar piden internet; sin internet, papel | Prueba | RNF-11, RF-22 |
| P-51 A nombre de quién queda lo hecho sin internet | Se deja como está: de quien tenía la sesión abierta en la caja. Se pregunta al dueño en la **segunda entrevista** (22/12/2026) | Prueba · segunda entrevista | RNF-11 |
| P-52 Dragomonedas de un cobro sin internet | El número se anota en papel y **se cargan después, sin fecha límite** (22/12/2026) | M | RNF-11, RF-59, RF-61 |
| P-53 Lo hecho sin internet en una mesa que ya tenía orden | Pendiente. Mientras tanto, el administrador elige: líneas nuevas en la orden de esa mesa, u otra mesa libre | Prueba | RNF-11 |
| P-54 Dinero que entra o sale de la caja durante el día | El dinero **se pone solo al abrir el día** y solo se saca para dar cambio: no hace falta registrar entradas ni retiros | M 24/12, por el dueño ⚠ | RF-23 |
| P-55 Devolución de un QR pagado de más | Pendiente. Mientras tanto, no se registra: aparece como diferencia y se explica en la nota | Prueba | RF-23 |
| P-56 El dinero después de cerrar | Pendiente. Mientras tanto, se escribe lo que hay cada mañana, sin compararlo con el cierre anterior | Prueba | RF-23 |
| P-57 Contar a ciegas | Pendiente. Mientras tanto, no: cuenta a ciegas y ve la diferencia con el día cerrado | Prueba | RF-23 |
| P-58 Cerrar con diferencia | Pendiente. Mientras tanto, sí, cualquiera que pueda cerrar, con nota opcional | Prueba | RF-23 |
| P-59 Corregir el monto inicial | Pendiente. Mientras tanto, nadie lo edita: se explica en la nota | Prueba | RF-23 |
| P-60 "Entregado" con la comanda impresa | Pendiente. Mientras tanto, se supone que sí se marca: el aviso al cerrar el día está encendido y el administrador lo puede apagar | Prueba | RF-64, RF-69 |

**Otras respuestas del dueño (sin código de pregunta):**

| Tema | Respuesta | Cambios en requisitos |
|------|-----------|-----------------------|
| Cambio de precio con la mesa abierta (#37) | Un juego que se agrega después del cambio se cobra al precio nuevo | RF-57 |
| Anular un cobro de un día cerrado (#36) | No se puede sin reabrir el día. ⚠ Si hay que escribir un motivo: sin respuesta clara | RN-25 |
| ¿Se anota el CI o nombre en el pago? (RF-19) | No; del cliente solo se usa el celular | RF-19 (descartado) |
| Cuenta en 0 Bs | No hace falta que aparezca en el resumen del día | RF-21 |
| Cuenta repartida con descuento | Ver P-02 | RF-18 |
| Cobro: efectivo y QR | El efectivo aparece con el total; al tocarlo se borra y el resto va a QR | RF-71 |
| Atajos de fecha del panel | La semana empieza el **lunes** (Marcelo, 23/12/2026) | RF-46 |
| Reservas en el resumen | Cuentan por el **día reservado**, no por el día en que se registran (Marcelo, 23/12/2026) | RF-47 |
| Quitar o cambiar un plato (#211, #43, #202) | Solo lo que cocina no empezó; lo empezado se corrige con un descuento con motivo; la nota no se cambia | RF-76 |
| Descuentos (RN-06) | Sin tope ni autorización, pero el panel muestra orden, hora y reserva; se pueden canjear Dragomonedas, por ítem o por orden | RN-06, RF-11, RF-49, RF-72 |
| Reservas canceladas en el resumen (#156) | No cuentan | RF-47 |
| Internet y modo sin internet (ADR-010) | Prefiere un modo sin internet con sincronización; se aceptan limitaciones | RNF-11 |
| Dominio, servidor y costo | Dominio en Cloudflare; instancia gratuita de OCI y luego otro proveedor; riesgo de unos 17 USD aceptado | RNF-01 |
| Contraseñas (#190) | 8 caracteres; solo el administrador las cambia | RF-73 |
| Sesión (#191) | Se verifica que el empleado siga activo; preferiblemente se cierra al terminar el turno. Dura **8 horas** (M 24/12, por el dueño ⚠) | RF-74 |
| Registro de accesos (#192) | Una semana | RNF-12 |
| Mismo internet para todo el local (#174, #176) | Un límite más flojo | RNF-13 |
| Pantallas oscuras (#72) | Sí: login, día cerrado y catálogo | RNF-09 |
| Borrar un cliente con puntos (ADR-011) | No se borra | RN-23 |
| Permiso de marca | Alex y el dueño autorizan usar el logo y las fotos de la landing | — |

**Requisito nuevo sin pregunta:** mover una orden abierta a otra mesa (RF-55), para cuando un grupo chico ocupa una mesa grande y llega un grupo más grande. La mesa de destino tiene que estar libre y sin reserva próxima (RN-15).

## Para la segunda entrevista

Lo que sigue sin respuesta del dueño. Mientras tanto rige el valor de prueba de cada pregunta.

| Tema | Preguntas |
|------|-----------|
| **Confirmar lo que Marcelo respondió por el dueño el 24/12/2026:** una Dragomoneda vale 20 Bs (y no se da vuelto si vale más que lo que queda); 5 por número como máximo (el dueño había dicho 100); con entrada por persona no se dan ni se canjean; sin números extranjeros (el dueño había dicho que sí); el dinero se pone en la caja solo al abrir; la sesión dura 8 h; una mesa reservada no se da a otra persona sin cancelar antes la reserva; no se cambian permisos desde el panel (el dueño quería elegir quién abre la caja) | P-43, P-24, P-45, P-27, P-54, RF-74, RF-06, P-22 |
| Cortes de internet: a nombre de quién queda lo cargado, y qué hacer si la caja y un mesero abrieron la misma mesa | **P-51**, **P-53** |
| Cortes de internet: respaldo con datos móviles, cada cuánto se corta, abrir o cerrar el día | P-47, P-48, P-50 |
| Dragomonedas: topes del canje, anular un cobro con canje, cuántas puede restar el cajero de una vez en la carga masiva | P-44, P-46, P-25 |
| Asistencia: si quien confirma puede confirmar su propia llegada (de momento sí), y si un día en que el local no abre cuenta como falta | RF-43, RF-44 |
| Juegos: tamaño de cada juego, color de cada tamaño, precios distintos a la etiqueta y modo entrada | P-23, P-35, P-36, P-41, P-42 |
| Menú: zona de cada categoría | P-38 |
| Arqueo: QR pagado de más, el dinero después de cerrar, contar a ciegas, cerrar con diferencia, corregir el monto inicial | P-55 a P-59 |
| Cocina: si se marca "Entregado" cuando se trabaja con la comanda impresa | P-60 |
| Aviso de "Listo": si les llega a todos los que toman pedidos, como hoy, o solo a quien tomó el pedido | P-33 |
| Caja y cobro: si se escribe un motivo al anular un cobro | RN-25 |
| Sesión: si además se cierra sola al terminar el turno | RF-74 |
| Local: impresora, PC de la caja y quién prueba primero | P-10, P-13, P-20 |
| Reportes: si "mesas ocupadas" son las que tienen una orden abierta en ese momento | RF-47 |
