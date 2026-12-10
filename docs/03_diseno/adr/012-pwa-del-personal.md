# ADR-012: PWA del personal para meseros, cocina y cafetería

- **Estado:** Propuesto <!-- pasa a Aceptado cuando Marcelo lo apruebe en el PR -->
- **Fecha:** 2026-12-10
- **Issue:** #198
- **Reemplaza a:** [ADR-005](005-cliente-movil.md) (app de React Native + Expo)

## Contexto

- Pedido de Marcelo (10/12/2026): los **meseros** toman los pedidos de una mesa desde el celular (solo pedidos, **sin cobrar**), con comentarios por plato y descuentos. Ven el estado de cada plato. **Cocina y cafetería** también entran, ven solo sus pedidos con sus comentarios y cambian el estado. Con el **día cerrado** no se registra nada y se pide abrirlo en el sistema de caja.
- El ADR-005 (25/11/2026) eligió React Native porque descartó la PWA: el *service worker* exige HTTPS y el sistema iba por HTTP en la PC del local. Desde el [ADR-010](010-despliegue-internet.md) el sistema va a un servidor en la nube **con HTTPS**: esa objeción ya no existe.
- La otra ventaja del ADR-005 era compartir los tipos de TypeScript y Zod de la Etapa 5. La Etapa 5 no empezó, así que hoy no hay tipos que compartir.
- La API ya tiene casi todo lo que hace falta: cuatro contadores por unidad en cada línea de la orden (`cantidad_recibido`, `_preparando`, `_terminado` y `_enviado`), comentario por línea, descuentos con motivo y el candado del día. Falta lo que nadie usaba porque cocina no tenía pantalla (`POST /comandas/:id/avanzar` existe pero ninguna pantalla lo usa).
- RF-16 (cocina con pantalla) se descartó el 25/11/2026 porque cocina y cafetería solo recibían la comanda impresa. Este pedido lo cambia, y el dueño todavía no lo confirmó (P-29).
- RN-16: el mesero y el cajero tienen casi los mismos permisos, y el mesero cobra en la caja cuando el cajero se atrasa. Hasta que el dueño responda (P-31), esa regla no se cambia.
- El proyecto lo mantiene un solo desarrollador y se va a mostrar en entrevistas.

## Opciones consideradas

**Qué tipo de cliente**

1. **Seguir con React Native + Expo (ADR-005).**
   - A favor: ya está decidido y argumentado.
   - En contra: un segundo proyecto (Expo, Gradle, APK) para un solo desarrollador; APK instalado a mano en cada celular y en cada actualización; su ventaja de compartir tipos todavía no existe.
2. **PWA dentro de este repo (`frontend/pedidos/`).** **(elegida)**
   - A favor: reutiliza `api.js`, `utils.js`, `escaparHTML`, la paleta y los componentes de CSS; no agrega dependencias; se abre una URL, se "agrega a inicio" y se actualiza sola al desplegar; ya hay una PWA de referencia (`frontend/puntos/`, #185) y la CSP actual alcanza.
   - En contra: en iPhone solo se instala desde Safari ("Agregar a inicio") y no vibra; sin la PWA instalada no hay notificaciones push.
3. **Solo la web responsive (#73), sin PWA.**
   - A favor: nada nuevo que mantener.
   - En contra: cocina no tiene una pantalla pensada para ella; no se instala; la sesión comparte clave con la web de caja.

**Cómo se bloquea el cobro en la PWA**

- **A. Alcance de sesión.** **(elegida)** El login de la PWA entrega un token con `alcance: pedidos`, y `requierePermiso` exige que el permiso esté en el rol **y** en el alcance. La PWA no puede cobrar ni abrir el día aunque alguien arme la petición a mano; en la caja el mesero sigue cobrando (RN-16). Límite: el alcance lo pide el cliente al iniciar sesión, así que no frena al propio mesero, que con su CI puede entrar a la web y cobrar, como ya puede hoy.
- **B. Quitar `ordenes.cobrar` al mesero.** Es la única opción si el dueño quiere que el mesero nunca maneje dinero. Cambia RN-16 y la regla de las Dragomonedas (el mesero asigna puntos porque cobra). Se suma a A si el dueño lo decide (P-31).
- **C. Solo esconder el botón.** Descartada: cualquiera con el token puede cobrar. No es un bloqueo.

**Cómo se entera el mesero de un cambio de estado**

- **Polling** (la PWA pide el estado cada pocos segundos). **(elegido)** Con menos de 15 equipos son una o dos peticiones por segundo; usa el mismo `Authorization: Bearer`; no guarda estado en el servidor y sobrevive a los cambios de red del celular.
- **SSE.** `EventSource` no permite cabeceras (el token iría en la URL o habría que pasar a cookies) y un bus de eventos en memoria se rompe con dos procesos de Node. Queda documentado como mejora si RNF-04 exige menos de 2 segundos siempre: un `GET /eventos` que solo avise "algo cambió", con la PWA pidiendo lo mismo de siempre.
- **WebSocket.** Librería nueva y autenticación aparte para algo que solo hace falta en un sentido (leer).

## Decisión

Se elige una **PWA en `frontend/pedidos/`**, servida por el mismo `express.static` que `/puntos/`, con la misma API y la misma base. El ADR-005 pasa a **Reemplazado por ADR-012**. Detalle:

1. **Pantallas y quién las ve.** Login, día cerrado, mesas, orden de la mesa, nuevo pedido y una pantalla de cocina o cafetería. Cuáles ve cada persona lo deciden sus **permisos**, no su rol escrito en el código.
2. **Roles nuevos `COCINA` y `CAFETERIA`.** El rol es texto sin `CHECK` en la base, así que no hace falta migración. Cada uno prepara solo su zona. Cocina y cafetería no ven precios ni totales (mínimo privilegio).
3. **Permisos.** `comandas.gestionar` se divide en `comandas.ver`, `comandas.preparar` y `comandas.entregar`, y se agrega `dia.ver` (saber si el día está abierto, sin montos). El mesero **no** puede preparar: si marcara "Listo" él mismo, el estado dejaría de decir lo que dijo la cocina.
4. **Alcance `pedidos` (opción A).** Lista blanca de permisos (ver el pedido de la sesión, tomar pedidos, descontar, liberar mesa, ver comandas, preparar, entregar y `dia.ver`). Queda fuera todo lo que mueve dinero o el día. Una petición fuera del alcance responde `403` con `codigo: FUERA_DE_LA_APLICACION` y "Esto se hace en la caja". La PWA guarda su token en `drg_pedidos_token` para no pisar la sesión de la web.
5. **Estados de la comida:** Pendiente → En preparación → Listo → Entregado, sobre los cuatro contadores que ya existen, **sin renombrar columnas**. Cocina y cafetería mueven hasta Listo (también de Pendiente directo a Listo, para una gaseosa que no se prepara); el paso a Entregado es del mesero; cada paso tiene su deshacer de un paso. Se usa **Entregado y no Recibido** porque en la base `cantidad_recibido` ya significa "recibido por cocina" (Pendiente), y la misma palabra nombraría dos cosas opuestas. **No hay "Anulado"**: lo pendiente se quita (#43, #44) y lo que cocina ya empezó se cobra o se descuenta con motivo; un estado Anulado dejaría unidades vivas que no se cobran ni se quitan.
6. **Cambios de estado con precondición** (`desde` y `cantidad`): si el contador ya no es el que la pantalla vio, responde `409 COMANDA_CAMBIO` en lugar de mover otra cosa (compare-and-set), sobre el bloqueo de la orden de siempre (jornada → orden → mesa).
7. **Día cerrado.** La PWA consulta `GET /jornadas/estado` (`{ abierto }`, con `dia.ver`) y, mientras está cerrado, solo muestra el aviso y vuelve a preguntar cada 15 s. El servidor lo hace cumplir (`409 DIA_CERRADO`): con el día cerrado no queda ninguna orden abierta. El día se abre en la caja, porque pide firmar con CI y contraseña (RF-22).
8. **Pedido por lote con clave.** `POST /ordenes/:id/pedidos` guarda todas las líneas o ninguna, con una clave única generada por el celular: si se corta el WiFi y el mesero reintenta, no se duplica la comida ni el cobro. Cada pedido crea líneas nuevas (cada una con su comentario y su hora), por lo que se agrega la tabla `pedido` y `contenedor_producto.pedido_id` (una migración). Los comentarios dejan de perderse al sumar el mismo producto en la web.
9. **Sin modo sin conexión.** Si se pierde la señal, la PWA avisa y desactiva "Enviar"; el carrito queda guardado en el celular, pero nada se envía solo más tarde. Un pedido que llega diez minutos después es peor que un aviso claro (igual que el ADR-005).
10. **Aviso de "Listo": polling.** Cocina y cafetería cada 4 s, mesero cada 6 s (valores iniciales, ajustables), con pausa si la pestaña se oculta, espera creciente tras un error y `ETag` para que lo sin cambios responda `304`. Web Push (con el celular bloqueado) queda como mejora si el dueño lo pide (P-33).
11. **Comida de una mesa que ya pagó.** Cocina la sigue viendo, marcada "Pagada", mientras el día esté abierto. ⚠ Propuesta, pendiente de definir con el dueño (P-34).

## Consecuencias

- **Positivas:**
  - Un solo código y un solo despliegue: sin Expo, sin APK y sin dependencias nuevas.
  - Cocina deja de depender de papel si el dueño lo confirma, y el mesero ve el estado de cada plato.
  - El cobro desde el celular queda bloqueado **en el servidor**, sin cambiar RN-16 antes de que el dueño responda.
  - Un reintento por mala señal no duplica pedidos.
- **Negativas o riesgos:**
  - Cambia dos decisiones ya respondidas: que cocina solo recibe la comanda impresa (P-10, RF-16) y, si el dueño lo decide, que el mesero cobra (RN-16). Hay que confirmarlas (P-29 y P-31).
  - Instalar en iPhone exige Safari y "Agregar a inicio"; sin la PWA instalada no hay vibración ni push. No se puede instalar por IP sin HTTPS: la prueba en celular se hace desde la instancia de prueba o la oficial.
  - Todos los celulares del local salen con la **misma IP pública**: el límite de login por IP (#176) y el de Nginx (10 por minuto por IP) podrían dejar a todo el local sin entrar por un rato si varios se equivocan. Se vigila en la prueba piloto.
  - Con el celular perdido y la sesión abierta, el alcance impide cobrar o reabrir el día; desactivar al empleado corta la sesión en la siguiente petición (#196). El cierre de sesión real depende de #191.
  - Si cae internet en el local, la PWA deja de funcionar igual que la caja (ADR-010): ⚠ pendiente de definir con el dueño.
  - Cerrar el día no revisa si quedó comida sin entregar de una mesa ya pagada: ⚠ propuesta de mostrar un aviso, no un bloqueo, en una issue aparte si el dueño lo quiere.
- **Qué hay que hacer ahora:**
  - Confirmar con el dueño P-29 a P-34 (reunión del 11/12/2026). Mientras tanto se trabaja con los valores de prueba.
  - Issues de implementación, desde `main` y en el milestone "Etapa 6b · App móvil": roles COCINA y CAFETERIA, permisos nuevos y alcance `pedidos`; estados de las comandas; pedido por lote con migración; la PWA base con la pantalla de cocina; la pantalla del mesero. Cada una actualiza `endpoints.md`, `permisos.md` y `modelo-datos.md` en su propio PR.
  - #73 (web del mesero en celular) queda para la caja y las tablets. #67 (imprimir comandas desde el servidor) depende de P-29; el ADR-006 sigue vigente para la impresión.

**Relacionado:** RF-16, RF-64 a RF-66, RN-16, RNF-03, RNF-04, RNF-08 · ADR-005 · ADR-006 · ADR-008 · ADR-010 · P-10, P-13, P-29 a P-34 · #43 · #44 · #73 · #176 · #185 · #191 · #196
