# ADR-016: Modo sin internet de la caja

- **Estado:** Aceptado (17/12/2026, aprobado por Marcelo después del merge del PR #269)
- **Fecha:** 2026-12-17
- **Issue:** #267
- **Relacionado:** [ADR-006](006-impresion-comandas.md) · [ADR-010](010-despliegue-internet.md) · [ADR-011](011-historial-de-puntos.md) · [ADR-012](012-pwa-del-personal.md) · [ADR-014](014-configuracion-y-entrada-por-persona.md) · [ADR-015](015-canje-y-descuento-por-item.md) · RNF-02, RNF-11 · RF-15, RF-18, RF-22, RF-56, RF-72, RF-76 · RN-06, RN-07, RN-16 · P-01, P-10, P-13, P-47 a P-52

## Contexto

**Lo que pidió el dueño** (entrevista de diciembre de 2026, RNF-11): prefiere que el sistema siga funcionando sin internet y que, cuando vuelva, los datos pasen al sistema en línea sin duplicar nada. Acepta limitaciones: no ver los puntos de los clientes, que la aplicación de los empleados deje de funcionar y que cocina y cafetería sigan con la comanda impresa. Lo imprescindible es **tomar órdenes** (P-01).

**Lo que decidió Marcelo (16/12/2026):** el sistema vive en el servidor en la nube ([ADR-010](010-despliegue-internet.md)). La PC del local es **la caja**: un navegador, no un servidor. Hoy, si se corta el internet del café, no se puede abrir una mesa, imprimir ni cobrar; el ADR-010 dice que se sigue en papel o Excel y se carga después.

**Hechos del código que pesan en la decisión** (revisados en `main` el 17/12/2026):

- **La caja no guarda nada.** Cada acción es una petición y el servidor calcula los totales (`backend/src/utils/totales.js`, en centavos). Los ids son enteros que genera la base: una orden creada sin conexión no puede saber su id.
- **Idempotencia a medias.** Un reintento con la misma clave no duplica en cuatro escrituras: el pedido por lote de la PWA (`pedido.clave`, ADR-012), el descuento con clave (#248), el canje (`POST /ordenes/:id/canjes`) y las operaciones de puntos. **Abrir una orden, agregar desde el POS (`POST /ordenes-productos`, `POST /ordenes-juegos`) y cobrar (`POST /ordenes/:id/cobros`) no lo son**: si se pierde la respuesta y se reintenta, se puede duplicar.
- **Las reglas viven en el servidor.** Toda escritura de órdenes llama a `bloquearDiaAbierto` y bloquea jornada → orden → mesa. Cobrar rechaza pagar más de lo que falta (`409 PAGO_SUPERA`) y cierra la orden cuando falta 0.50 Bs o menos (RN-07). Una mesa tiene una sola orden abierta (lo cuida `crearOrden` con el bloqueo de la mesa). El día no se cierra con órdenes abiertas (`409 ORDENES_ABIERTAS`).
- **Firmas y sesión.** Abrir, cerrar y reabrir el día piden CI y contraseña, y el servidor las compara con el hash de la base (RF-22, RF-56). La sesión es un token de 8 h en `localStorage` (`token_drg`). Sin servidor no se puede firmar ni iniciar sesión.
- **Impresión.** Se imprime con `window.print()` desde el navegador de la caja (`frontend/js/modules/impresion.js`), en la impresora instalada en esa PC. El historial de impresiones con "desmarcar" (RF-15) todavía no existe. El [ADR-006](006-impresion-comandas.md) decidió que imprima el servidor (ESC/POS por red), pero lo pensó para un servidor **dentro** del local: desde la nube el servidor no llega a una impresora de la red del café, y sin internet no imprime nada.
- **Archivos de terceros.** Font Awesome (cdnjs) y Google Fonts se cargan de internet: sin internet no cargan si no se guardan antes (#194).
- **PWA que ya existen.** `/pedidos/` y `/puntos/` tienen *service worker* que guarda sus archivos, y la CSP ya los permite. La del personal **no tiene modo sin conexión** a propósito ([ADR-012](012-pwa-del-personal.md), decisión 9).
- **No hay stock.** Un producto no tiene cantidad (solo "agotado", RF-33) y un juego no se bloquea al prestarlo.
- **Equipos.** Una PC en la caja (sistema operativo y navegador sin confirmar, P-13), una impresora (tipo y conexión sin confirmar, P-10) y cada empleado con su celular. Cuando el WiFi se queda sin internet, muchos celulares pasan solos a sus datos móviles: **la PWA del personal puede seguir escribiendo en el servidor mientras la caja está sin internet**. El diseño no puede suponer que nadie más toca las órdenes durante el corte.

## Qué tiene que funcionar sin internet

| Operación | ¿Sin internet? | Por qué |
|-----------|----------------|---------|
| Abrir una orden en una mesa; agregar productos con comentario, préstamos de juegos y la entrada por persona | **Sí** | Es lo imprescindible (P-01) |
| Quitar o bajar lo que todavía no empezó cocina, con las reglas de siempre (#43, RF-76) | **Sí** | Un error de tipeo no puede esperar a que vuelva internet |
| Imprimir la comanda por zona, con su historial (RF-15) | **Sí** | Cocina y cafetería trabajan con papel (RNF-11) |
| Cobrar todo o una parte, y cerrar sin pago dentro de 0.50 Bs | **Sí** | Sin cobro la mesa no se libera y el dinero no queda registrado |
| Cobrar por QR | **Sí, ⚠ P-49** | El sistema nunca verifica la transferencia: la confirma una persona en un celular, y sin internet en el local eso depende de sus datos móviles |
| Descuentos generales y por ítem, con motivo | **Sí** | "Comida entregada por error" pasa en cualquier momento (RN-06) |
| Cuenta por ítems (RF-18) | Después (opcional) | Mientras tanto, cada persona paga un monto |
| Canjear o asignar Dragomonedas | **No** | El dueño lo aceptó; el saldo vive en el servidor y no se puede gastar dos veces |
| Abrir, cerrar y reabrir el día | **No** (⚠ P-50) | Piden CI y contraseña, que solo el servidor verifica |
| Iniciar sesión o cambiar de persona en la caja | **No** (⚠ P-51) | Mismo motivo |
| Anular cobros, mover órdenes, reservas, asistencia, clientes, administración y dashboard | **No** | No son imprescindibles y abren conflictos difíciles |
| PWA del personal (meseros, cocina, cafetería) | **No** | El dueño lo aceptó (ADR-012, decisión 9) |

## Opciones consideradas

### A. PWA offline-first en la caja

La caja guarda en el navegador (IndexedDB) una copia de lo que necesita y una **cola de operaciones**. Cada operación lleva una clave UUID y el servidor las aplica al volver internet sin duplicar (idempotencia), como ya hacen los pedidos y los canjes. Un *service worker* guarda las pantallas para que abran sin red. Hay dos maneras:

- **A1. Toda la caja offline-first:** la caja lee y escribe siempre en el navegador y sincroniza por detrás, con o sin internet.
  - A favor: un solo camino; el cajero nunca cambia de modo.
  - En contra: hay que reescribir el POS, el cobro y las mesas, que hoy piden cada número al servidor; el navegador calcularía el dinero siempre, también con internet; y la sincronización tendría que resolver conflictos todo el día, porque la PWA del mesero escribe a la vez. Es el cambio más grande y toca flujos de dinero ya probados.
- **A2. Un modo sin internet:** la caja de siempre no cambia y sigue en línea. Cuando se corta, quien cobra pasa a unas **pantallas reducidas** (mesas → orden → agregar → comanda → cobrar) que trabajan con la copia guardada y la cola. Al volver, la cola se sube y la caja vuelve a lo normal. **(elegida)**
  - A favor: no toca lo que ya funciona; el alcance es chico y se prueba aparte; el servidor sigue siendo la única fuente de las reglas, porque la sincronización llama a los mismos servicios.
  - En contra: dos pantallas para lo mismo; cada regla nueva de tomar órdenes, cobrar o descontar tiene que decir qué pasa sin internet; el cajero tiene que aprender el modo.

En las dos, lo que está en la cola vive solo en ese navegador hasta que se sube, y el *service worker* exige HTTPS (el ADR-010 ya lo da).

### B. Copia del servidor y de PostgreSQL en la PC

La PC corre el backend y una base PostgreSQL propia (Docker o instalación nativa, como el [ADR-003](003-despliegue-local.md)). Con internet, la caja usa la nube y la copia se mantiene al día; sin internet, la caja pasa a la copia; al volver, lo hecho en la copia se pasa a la nube.

- A favor: funciona todo sin internet con la misma pantalla, incluso iniciar sesión, abrir y cerrar el día e imprimir por la red del local (ESC/POS, ADR-006).
- En contra:
  - **Dos bases que escriben las mismas tablas.** Los ids enteros chocan (la orden 120 de la nube y la 120 de la PC): habría que pasar a UUID o a rangos de ids en todas las tablas.
  - **PostgreSQL no resuelve conflictos** entre dos bases que escriben lo mismo: la replicación lógica se detiene ante un conflicto y hay que arreglarlo a mano. Al volver, igual hay que escribir la lógica de pasar lo hecho sin perder ni duplicar, que es la parte difícil de A.
  - Para mantener la copia al día, la base de la nube tiene que aceptar conexiones desde el café (un puerto abierto o un túnel); el ADR-010 la deja solo en `localhost` del servidor.
  - Las CI, los teléfonos y los hashes de las contraseñas quedarían en una PC del local.
  - Un segundo despliegue que instalar, actualizar, migrar a la vez que el otro, respaldar y vigilar. Es la opción 4 que el ADR-010 descartó por "mucho más trabajo y riesgo para un solo desarrollador".
  - Depende de una PC que no se conoce (P-13): si es Windows, Docker Desktop con WSL2 y memoria suficiente (ADR-003).

### C. Papel o Excel, y cargar después

Lo que rige hoy (ADR-010): sin internet se anota en papel o Excel y al volver se carga en el sistema.

- A favor: cero código; sirve aunque falle todo (la PC, el navegador, el día sin abrir).
- En contra: doble trabajo y errores de tipeo; comandas escritas a mano y sin historial (RF-15); lo cargado después queda con la hora de la carga y no con la del cobro; el resumen del día se cuadra a mano. El dueño prefiere un modo sin internet.

### D. Una segunda conexión para la caja (complementaria)

Un respaldo de internet para la PC de caja con datos móviles (un módem con chip o un celular que comparte su conexión). No reemplaza al modo, pero reduce cuántas veces hace falta: mientras la caja tenga datos móviles, todo funciona en línea, incluidos los puntos. La caja manda poco tráfico (respuestas JSON chicas).

- A favor: casi sin código; cubre lo que ningún modo sin internet cubre (iniciar sesión, abrir el día, Dragomonedas).
- En contra: es un gasto y una decisión del dueño (⚠ P-47); si se corta la luz o la señal de la zona, tampoco sirve.

### Comparación

| | A2. Modo sin internet | B. Copia en la PC | C. Papel | D. Segunda conexión |
|---|---|---|---|---|
| Tomar órdenes e imprimir | Sí | Sí | A mano | Sí (en línea) |
| Cobrar | Sí | Sí | En papel | Sí |
| Abrir y cerrar el día, iniciar sesión | No | Sí | En papel | Sí |
| Dragomonedas y PWA del personal | No | Con conflictos | No | Sí |
| Duplicados al volver | Imposibles: claves | Hay que resolverlos | Error humano | No hay corte |
| Código nuevo | Medio | Muy alto | Ninguno | Ninguno |
| Qué hay que mantener | Las pantallas del modo y la sincronización | Dos despliegues y dos bases | Nada | El plan de datos |
| Datos en la PC del local | Órdenes abiertas y catálogo, sin CI ni teléfonos | Toda la base | Papeles | Nada |

## Decisión

Se elige **A2, un modo sin internet en la caja**, con **C (papel) como respaldo desde ya** y **D (segunda conexión) como propuesta al dueño**. B se descarta.

**Por qué:** A2 cubre lo imprescindible (P-01) y lo que pidió el dueño (RNF-11) sin tocar la caja que ya funciona, y reutiliza lo que el sistema ya sabe hacer: claves de idempotencia, el candado del día y el orden de bloqueos. B daría más funciones, pero a cambio de dos bases que sincronizar y un segundo servidor que mantener, y aun así necesita la parte difícil de A. C no alcanza como solución, pero queda para lo que el modo no cubre. D es lo más barato y lo primero que conviene preguntar.

### Cómo funciona el modo

1. **Solo en la PC de caja y a pedido.** El administrador marca, desde esa PC, que ese navegador es la caja (queda guardado en el navegador); los demás no ofrecen el modo. Así nunca hay dos colas sin internet que choquen entre sí. Cuando la caja no llega al servidor (las peticiones fallan y `GET /api/v1/salud` no responde; `navigator.onLine` no alcanza, porque dice "en línea" con un WiFi sin internet), muestra un aviso y el botón **"Trabajar sin internet"**. Se entra a propósito, porque cambia cómo trabaja el local (comandas en papel, meseros sin la aplicación); un corte de diez segundos no debe cambiar de pantalla.
2. **Una foto de lo necesario.** Mientras hay internet, la caja guarda en IndexedDB lo que devuelve `GET /api/v1/sin-conexion/foto`, cada pocos segundos (valor inicial: 30 s) y después de cada acción: el catálogo activo con precios y zonas, los tamaños de juego, las mesas y pisos, la configuración que usan tomar órdenes y cobrar (modo de juegos, precio de la entrada), la jornada abierta, las órdenes abiertas con sus líneas, descuentos, lo pagado y lo impreso, quién tiene la sesión y la hora del servidor. **Sin CI ni teléfonos.** La pantalla sin internet dice de qué hora es la foto.
3. **Una cola que solo crece.** Cada acción sin internet es una operación con clave UUID, tipo, orden (id del servidor o UUID de una orden creada sin internet), datos y `ocurrio_en`. Lo que se crea sin internet (orden, línea, cobro, descuento) recibe su UUID en el navegador. La cola no se edita: quitar algo es otra operación. La caja pide almacenamiento persistente (`navigator.storage.persist()`) y avisa si el navegador lo niega. El borrador de las operaciones está en el [anexo](#anexo-operaciones-de-la-cola).
4. **La hora.** Con internet, la caja mide la diferencia entre su reloj y el del servidor (cabecera `Date`); sin internet, sella cada operación con su reloj corregido. El servidor acepta `ocurrio_en` entre la apertura del día y su propia hora, con unos minutos de margen; fuera de eso usa el borde y deja un aviso. Así un cobro cuenta en la hora en que pasó, no en la de la subida.
5. **Las mismas reglas en el navegador.** Las pantallas sin internet aplican las reglas de siempre con los datos de la foto: una orden abierta por mesa, quitar solo lo que no empezó cocina, no pagar más de lo que falta, cerrar dentro de 0.50 Bs, y las reglas de una línea con descuento propio (ADR-015, D3). El total se calcula con **el mismo módulo que el servidor**: `utils/totales.js` pasa a ser un módulo ES que el backend carga con `require()` (Node 26 lo permite) y el navegador importa, con los mismos casos de prueba. Lo que se le dice al cliente es lo que después calcula el servidor.
6. **Imprimir sin internet** es imprimir desde el navegador de la caja (`window.print()`), en la impresora instalada en esa PC (por USB o por la red del local). Cada impresión es una operación de la cola, para que el historial de RF-15 siga completo. Por eso **el historial de impresiones (RF-15) se diseña con clave desde el principio**. ⚠ Depende de P-10 (qué impresora y cómo se conecta).

### Cómo se sincroniza

7. **Una sola ruta: `POST /api/v1/sin-conexion/lotes`.** La caja sube la cola en lotes de tamaño acotado. El lote y cada operación llevan su clave y su huella (SHA-256 del contenido), como los pedidos: lo ya aplicado responde `repetido` con el mismo resultado; la misma clave con otro contenido responde `409 CLAVE_USADA`. Se puede reintentar cuantas veces haga falta (por ejemplo, si internet se vuelve a cortar a mitad de la subida) sin duplicar nada. Si llegan dos subidas a la vez, la restricción única de la clave decide y la segunda responde `repetido`.
8. **Orden por orden, todo o nada.** El servidor agrupa las operaciones por orden y aplica cada orden en **una transacción**, en el orden en que pasaron y con el bloqueo de siempre (jornada → orden → mesa). Las órdenes van en el orden de su primera operación: si la mesa 3 se cobró sin internet a las 19:50 y se volvió a abrir a las 20:00, la primera orden ya está cerrada cuando se crea la segunda. Si una operación de una orden no se puede aplicar, no se aplica ninguna de esa orden: quedan guardadas como conflicto (decisión 11) y se sigue con las demás. Nunca queda media orden.
9. **Los mismos servicios, con cuatro diferencias.** Cada operación llama al servicio de siempre (`crearOrden`, el pedido por lote, el préstamo de juegos, los descuentos, `registrarCobro`), que pasa a recibir la transacción y la hora desde afuera. Así las reglas viven en un solo lugar. Las cuatro diferencias, solo en esta ruta:
   - la hora es `ocurrio_en` (decisión 4);
   - el precio de cada línea es el de la foto, porque es el que se le dijo al cliente (la regla de siempre: el precio cobrado vive en el ítem). Si no coincide con el catálogo de ese momento, se aplica igual y queda un aviso;
   - `registrado_por` es quien tenía la sesión en la caja durante el corte, no quien sube el lote. El lote lleva el token que estaba activo y el servidor verifica su firma, aunque haya vencido, solo para saber de quién es. Quien sube necesita una sesión válida y el permiso `sin_conexion.usar`.
   - una orden que se abrió y se cobró entera sin internet se crea ya cobrada, sin ocupar la mesa ni pedir que esté libre: lo estaba cuando la caja la abrió, y lo que pasó después en esa mesa no la afecta.

   El servidor guarda, en el resultado de cada operación, qué id le tocó a cada UUID; las operaciones siguientes se traducen con eso, aunque lleguen en otro lote.
10. **Lo pedido sin internet entra como entregado.** Las líneas que llegan de la caja entran con lo impreso que registró la caja y **como entregadas**: cocina y cafetería las trabajaron con el papel, y lo que quede por servir se termina con el papel. Si entraran como pendientes, la pantalla de cocina mostraría platos que ya se hicieron.

### Conflictos: hechos, no órdenes

11. La caja no le pide permiso al servidor: le cuenta **lo que ya pasó** (se abrió la mesa, se imprimió, se cobró y el dinero está en la caja). El servidor **nunca descarta ni cambia en silencio** lo que registró la caja. Si algo no se puede aplicar, queda guardado como **conflicto**, con el motivo, para que una persona lo resuelva. Si se aplica pero algo no cuadra, queda un **aviso**.

| Caso | Cuándo pasa | Qué hace el servidor | Cómo se resuelve |
|------|-------------|----------------------|------------------|
| El día se cerró, o ya es otro | Alguien cerró el día desde otro lugar durante el corte | Conflicto `DIA_CERRADO` o `DIA_DISTINTO` (el lote dice de qué jornada es) | Reabrir ese día (RF-56), reintentar y volver a cerrar. Si ya se abrió otro día, no se puede reabrir: el administrador decide en la revisión |
| Mesa ocupada al abrir una orden | Un mesero abrió esa mesa con sus datos móviles | Conflicto `MESA_OCUPADA` | Aplicar en la orden abierta de esa mesa, o en otra mesa, desde la revisión |
| Una orden abierta y cobrada entera sin internet | El caso normal | Se crea ya cobrada, sin ocupar la mesa (decisión 9) | — |
| Quitar algo que cocina ya empezó | La cocina lo marcó en su pantalla con datos móviles | Conflicto `ITEM_EN_PREPARACION` | Un descuento con motivo, como siempre (RF-76) |
| Pagar más de lo que falta | Alguien quitó algo o descontó en el servidor durante el corte | Conflicto `PAGO_SUPERA` | El dinero está en la caja: se revisa qué se quitó y se decide |
| La orden quedó con saldo | Alguien agregó algo a una orden que la caja cobró y cerró sin internet | Se aplica: la orden sigue abierta con lo que falta, con el aviso `QUEDO_SALDO` | Se revisa si lo agregado se consumió: se cobra, se quita o se descuenta |
| La orden cambió en el servidor durante el corte | Otro dispositivo le agregó algo | Se aplica, con el aviso `CAMBIO_DURANTE_EL_CORTE` | Revisar que no se haya pedido dos veces lo mismo |
| Precio distinto o producto desactivado | El administrador los cambió durante el corte | Se aplica con el precio de la foto, con un aviso | — |
| Hora fuera del día | El reloj de la PC está mal | Se usa el borde del día, con el aviso `HORA_CORREGIDA` | — |
| Sesión vencida al subir | El corte duró más que la sesión | `401`: se inicia sesión y se sube; lo hecho sigue a nombre de quien estaba | — |

12. **Dragomonedas.** Sin internet no se canjea ni se asigna, así que no hay conflictos de saldo: el saldo y su `CHECK (puntos >= 0)` siguen solo en el servidor (ADR-011, ADR-015). Quien cobra anota el número en papel y las asigna al volver (⚠ P-52).
13. **Stock.** No hay, así que no hay conflictos de stock. Si un día se agrega, una venta sin internet tiene que poder dejarlo en negativo y avisar: un hecho no se rechaza.

### Lo que cambia en el resto del sistema

14. **Primero, claves en la caja de siempre.** Abrir una orden, prestar un juego y cobrar aceptan una `clave` opcional con su huella y su restricción única en la base, como los descuentos (#248). Sirve aunque no exista el modo: un doble clic o un reintento por mala señal ya no duplica una orden ni un cobro. Los productos van por el pedido por lote, que ya es idempotente (ADR-012, decisión 8), porque agregar desde el POS suma a la línea que existe y una clave por línea no alcanza.
15. **No se cierra el día con cosas sin subir o sin resolver.** La caja no ofrece cerrar mientras su cola tenga operaciones, y el servidor responde `409` con un código propio, como `ORDENES_ABIERTAS`, si hay conflictos sin resolver de esa jornada: el resumen del cierre no tendría dinero que sí está en la caja.
16. **Una pantalla de revisión** muestra los conflictos y avisos, lo que registró la caja y el motivo, y permite **reintentar** (después de arreglar la causa), **aplicar en otra orden o mesa** (para `MESA_OCUPADA`) o **descartar con motivo**. Todo queda con quién y cuándo.
17. **Permisos nuevos:** `sin_conexion.usar` (usar el modo y subir la cola: cajero y mesero, porque los dos cobran en la caja, RN-16; fuera del alcance `pedidos`) y `sin_conexion.resolver` (la revisión: el administrador por defecto, RN-17). Se agregan a `permisos.js` y `permisos.md` en su issue.
18. **Dos tablas nuevas:** `lote_sin_conexion` (clave, dispositivo, jornada, quién tenía la sesión, quién subió y cuándo) y `operacion_sin_conexion` (clave, huella, lote, orden, tipo, `ocurrio_en`, datos, estado `APLICADA` / `CONFLICTO` / `DESCARTADA`, motivo, resultado y quién la resolvió). La segunda es a la vez la idempotencia, el registro de lo hecho sin internet y la lista de conflictos. El detalle va en su issue y en `modelo-datos.md`.
19. **La PWA del personal no cambia** (ADR-012, decisión 9). Mejora opcional: que la caja mande un latido y la PWA muestre "La caja está sin internet: los pedidos se anotan en la caja". Solo un aviso, nunca un bloqueo: bloquear dejaría al local sin la aplicación cada vez que se cierre el navegador de la caja.
20. **La caja abre sin red:** *service worker* y manifiesto propios, y Font Awesome y las fuentes servidas desde el propio sistema o guardadas por el *service worker* (se junta con #194).
21. **Impresión desde el servidor (ADR-006, #67).** Este ADR no la decide, pero deja el problema a la vista: con el servidor en la nube, ESC/POS por red solo funciona con un agente en la PC del local (opción 4 del ADR-006), y sin internet tampoco. Conviene revisar #67 con un ADR aparte cuando se sepa la impresora (P-10).
22. **Papel como respaldo (opción C), desde ya:** una guía corta en `docs/04_implementacion/` con qué hacer si se corta internet, ahora (antes de que exista el modo) y después (para lo que el modo no cubre: el día sin abrir, la PC rota, los datos del navegador borrados), con una plantilla de comanda y de cuenta para imprimir.

### Valores de prueba (⚠ pendiente de definir con el dueño, P-47 a P-52)

| # | Qué falta | Valor de prueba | Qué cuesta cambiarlo |
|---|-----------|-----------------|----------------------|
| P-47 | Si la caja tendrá un respaldo de internet (datos móviles) y quién lo paga | Sin respaldo: modo sin internet y papel | Nada de código |
| P-48 | Cada cuánto y por cuánto tiempo se corta hoy internet en el café | Supuesto de diseño: cortes de minutos a horas, dentro del mismo día | Si son raros y cortos, el modo puede esperar y basta el papel; si duran días, hay que repensar |
| P-49 | Si se acepta cobrar por QR sin internet y quién confirma la transferencia | Se puede registrar QR, como en línea: quien cobra lo confirma en un celular con datos; si nadie puede, se pide efectivo | Quitar QR de la pantalla sin internet |
| P-50 | Qué se hace si internet se corta antes de abrir el día o sigue cortado al cerrar | Abrir y cerrar piden internet: si el día no se abrió, se trabaja en papel; el cierre se hace al volver, con el conteo anotado en papel | Abrir sin internet sería una firma que nadie verifica: un ADR aparte |
| P-51 | Si se acepta que lo hecho sin internet quede a nombre de quien tenía la sesión abierta en la caja | Sí; un cambio de turno durante el corte se anota en papel | Elegir la persona en el modo, sin verificar la contraseña |
| P-52 | Si la caja debe anotar el número del cliente sin internet para darle sus Dragomonedas al volver | No: se anota en papel y se asignan al volver | Un campo en el cobro sin internet y una lista de pendientes |

## Consecuencias

- **Positivas:**
  - El local toma órdenes, imprime y cobra sin internet, y al volver no se duplica nada aunque la subida se corte a la mitad.
  - La caja de siempre no cambia, y las reglas siguen en un solo lugar: los servicios del servidor.
  - Las claves en abrir orden, prestar juego y cobrar sirven desde ya contra el doble clic y la mala señal.
  - Lo que no cuadra no se pierde ni se arregla solo: queda en una lista con su motivo.
  - Es un diseño conocido y defendible: cola de operaciones con claves, servidor idempotente, una transacción por orden y "hechos, no órdenes".
- **Negativas o riesgos:**
  - **Dos pantallas para tomar órdenes y cobrar.** Cada issue que cambie tomar órdenes, cobrar o descontar tiene que decir qué pasa sin internet (o que no se puede sin internet); si no, las dos se separan. El cálculo compartido y la revalidación en el servidor acotan el daño.
  - **La cola vive en un solo navegador** hasta que se sube: si se borran los datos del navegador o la PC se rompe durante el corte, se pierde (quedan la comanda impresa y el dinero). Se mitiga con almacenamiento persistente, avisos visibles y, como mejora, un botón para descargar una copia de la cola.
  - **La foto puede tener unos segundos de atraso:** lo que un mesero agregó justo antes del corte puede no estar. Lo detectan los avisos `CAMBIO_DURANTE_EL_CORTE` y `QUEDO_SALDO`.
  - **Sin internet no se inicia sesión:** si el corte encuentra la caja sin sesión, no hay modo y se trabaja en papel.
  - **La ruta de lotes confía en la hora y el precio que manda la caja.** Solo la usa quien tiene `sin_conexion.usar`, todo queda registrado en `operacion_sin_conexion` y las diferencias dejan aviso. Es el mismo nivel de confianza que los descuentos sin tope (RN-06).
  - **Muchas piezas nuevas:** dos tablas, una ruta con muchos casos, un *service worker*, pantallas y una revisión. Se reparte en tandas; cada una se mergea sin romper lo que ya existe.
  - **Hace falta HTTPS** en el subdominio del sistema para probarlo: la demo sin HTTPS no sirve.
- **Qué cuesta mantenerlo:** las pantallas del modo cuando cambien las reglas de tomar órdenes, cobrar o descontar; los tipos de operación de la ruta de lotes cuando cambien los servicios; la lista del *service worker* cuando cambien los archivos de la caja (como ya pasa con `/pedidos/` y `/puntos/`); y una prueba de corte antes de cada entrega.
- **Qué hay que hacer ahora:**
  - Preguntar P-47 a P-52 al dueño, junto con P-10 y P-13, que este diseño necesita.
  - Issues de implementación, desde `main` y por tandas:
    1. Guía de papel y requisitos (RNF-11, RNF-02) ∥ claves de idempotencia en abrir orden, prestar juego y cobrar (con migración).
    2. Ruta de lotes, tablas y conflictos (depende de las claves) ∥ la foto y la caja que abre sin red.
    3. Pantallas para tomar órdenes e imprimir sin internet (dependen de la foto, de la caja sin red y del historial de impresiones con clave) ∥ revisión de conflictos y candado del cierre (depende de la ruta de lotes).
    4. Cobro y descuentos sin internet con el cálculo compartido ∥ una prueba de corte de punta a punta.
  - Después, si el piloto lo pide: cuenta por ítems sin internet, devolver juegos, el aviso en la PWA del personal, Dragomonedas pendientes (P-52) y abrir el día sin internet (P-50).
- **Fuera de alcance:** que la PWA del personal funcione sin internet; abrir, cerrar o reabrir el día sin internet; Dragomonedas sin internet; dos cajas sin internet al mismo tiempo; la impresión desde el servidor (#67).

## Anexo: operaciones de la cola

Borrador para la issue de la ruta de lotes; los nombres finales los fija esa issue. Todas llevan `clave`, `orden` (id del servidor o UUID) y `ocurrio_en`.

| Tipo | Datos | Servicio que la aplica |
|------|-------|------------------------|
| `ABRIR_ORDEN` | mesa, UUID de la orden, modo de juegos y precio de la entrada de la foto | `crearOrden` |
| `PEDIR` | clave del pedido, líneas (UUID, producto, cantidad, precio de la foto, comentario) | pedido por lote (ADR-012) |
| `PRESTAR_JUEGO` | UUID de la línea, juego, precio de la foto | préstamo de juegos |
| `ENTRADA` | personas | entrada por persona (ADR-014) |
| `QUITAR` | línea, cantidad | quitar o bajar un ítem (RF-76) |
| `IMPRIMIR` | zona, líneas y cantidades | historial de impresiones (RF-15) |
| `DESCONTAR` / `QUITAR_DESCUENTO` | UUID del descuento, ítem opcional, porcentaje o monto, motivo | descuentos (ADR-015) |
| `COBRAR` | UUID del cobro, pagos (EFECTIVO / QR) | `registrarCobro` |
| `CERRAR_SIN_PAGO` | — | `registrarCobro` sin pagos |
| `LIBERAR_MESA` | — | orden vacía (#44) |
