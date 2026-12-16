# ADR-015: Canje de Dragomonedas y descuento por ítem

- **Estado:** Propuesto
- **Fecha:** 2026-12-16
- **Issue:** #247 (plan en #244)
- **Relacionado:** [ADR-008](008-rbac-permisos-por-accion.md) · [ADR-009](009-cobro-por-persona.md) · [ADR-011](011-historial-de-puntos.md) · [ADR-014](014-configuracion-y-entrada-por-persona.md) · RF-11, RF-18, RF-49, RF-72, RN-06, RN-20, RN-22 · P-43 a P-46

## Contexto

- El dueño pidió en la entrevista de diciembre de 2026 poder poner, al cobrar, descuentos a **toda la cuenta o a un producto** y **pagar parte con Dragomonedas** (RF-72): se escribe el número del cliente, se ve su saldo y se descuenta. Con la cuenta dividida, cada persona paga con el mismo porcentaje de descuento (P-02).
- Hasta hoy todo descuento es de la **orden entera**: la tabla `descuento` colgada de la orden por `orden_descuento`, con el porcentaje calculado sobre el subtotal bruto. No hay descuento por línea.
- El total con descuentos se calculaba en **seis lugares** distintos (el total de la orden, el valor de un descuento nuevo, el panel de descuentos, la cuenta por ítems, la distribución del dashboard y el cierre del día), en coma flotante. Con descuentos por ítem, el lugar que se olvide de restar el descuento de una línea cobra de más o de menos.
- Las Dragomonedas ya tienen historial inmutable y saldo con `CHECK (puntos >= 0)` ([ADR-011](011-historial-de-puntos.md)), que previó el canje como "un movimiento negativo de un tipo nuevo (`CANJE`), sin migrar datos". También tienen idempotencia por clave y el orden de bloqueos de AGENTS.md (jornada → orden → mesa(s) → cliente(s) por id).
- Cada juego prestado es su propia línea (`contenedor_juego`, cantidad 1); los productos iguales se suman a la misma línea. La entrada por persona ([ADR-014](014-configuracion-y-entrada-por-persona.md)) es una línea de juegos, así que entra sola a todo lo de este ADR.
- Cuatro datos siguen sin respuesta del dueño: el valor de una Dragomoneda en Bs, los topes del canje, si se canjea en modo entrada y qué pasa con lo canjeado al anular un cobro. Son valor de prueba (D10 a D12 y RN-22) hasta que responda (P-43 a P-46).

## Opciones consideradas

**Dónde vive el descuento por ítem (D1)**

1. **Dos columnas en `descuento`** (`contenedor_producto_id` y `contenedor_juego_id`, a lo más una). **(elegida)**
   - A favor: el descuento sigue colgado de la orden por `orden_descuento`; todo lo que hoy suma descuentos de una orden sigue funcionando.
   - En contra: dos columnas casi vacías y un `CHECK` para que no se llenen las dos.
2. **Una tabla `descuento_item`.**
   - A favor: no ensucia `descuento`.
   - En contra: cada consulta que hoy suma los descuentos de la orden tendría que unirla; la que se olvide cobra de menos.

**Cómo se calcula el total (D2)**

1. **Una sola función pura, en centavos: primero cada descuento por ítem baja su línea y después los generales se aplican sobre el neto.** **(elegida)**
   - A favor: el mismo resultado en los seis lugares; el porcentaje general no vuelve a descontar un juego ya pagado con monedas.
   - En contra: hay que reescribir los seis lugares a la vez y probar que, sin descuentos por ítem, el resultado es el de siempre.
2. **El porcentaje general sobre el bruto, como hoy.**
   - A favor: no cambia nada de lo que existe.
   - En contra: descuenta otra vez lo que el cliente ya pagó con Dragomonedas. Ejemplo: 2 cafés de 10 Bs y un Catan de 15 Bs, con 5 Bs de descuento en el Catan y 10 % general. Sobre el neto el total es 27.00 Bs y cada persona paga 9.00; sobre el bruto, el total sería 26.50 y quien paga el Catan pagaría 11.36, aunque su juego fue el que se pagó con monedas.

**Cómo se guarda el canje (D4)**

1. **Un movimiento `CANJE` en `operacion_puntos`, atado a un descuento.** **(elegida)**
   - A favor: el saldo cambia solo a través del historial inmutable (ADR-011); el descuento es la cara en Bs y el canje la cara en monedas, en la misma transacción.
   - En contra: una migración en `operacion_puntos` y una regla más: un canje por descuento y un número por canje.
2. **Columnas `cliente_id` y `puntos` en `descuento`.**
   - A favor: una sola tabla.
   - En contra: el saldo cambiaría sin pasar por el historial, y se rompe ADR-011.

**Qué pasa con lo canjeado (D5)**

1. **Vive mientras viva su descuento.** Quitar el descuento o borrar la orden devuelve las monedas; anular un cobro no. **(elegida)**
   - A favor: el canje es del descuento, no del cobro; no hay estados raros.
   - En contra: si se anula un cobro, la orden reabierta conserva el descuento y el cliente sus monedas gastadas (⚠ RN-22 es valor de prueba, P-46).
2. **Que anular un cobro devuelva lo canjeado.**
   - A favor: anular "deshace todo".
   - En contra: la orden reabierta seguiría con el descuento y el cliente tendría las dos cosas: el descuento y las monedas.

**Cómo se llama al servidor (D6)**

1. **Ruta nueva `POST /ordenes/:id/canjes`, idempotente por clave; la ruta de descuentos suma `item` y una clave opcional.** **(elegida)**
   - A favor: cada ruta lleva su `requierePermiso` (ADR-008); la ruta que ya usan el POS y la PWA cambia lo mínimo.
   - En contra: dos rutas que crean un descuento.
2. **Todo en la ruta actual, con el permiso revisado dentro del servicio.**
   - A favor: una sola ruta.
   - En contra: una ruta con dos permisos según el cuerpo; se sale de ADR-008.

## Decisión

Las nueve decisiones de diseño (D1 a D9) y las tres de valor de prueba (D10 a D12), aprobadas por Marcelo el 16/12/2026 (plan en #244):

- **D1. Descuento por ítem:** columnas `contenedor_producto_id` y `contenedor_juego_id` en `descuento` (a lo más una, con `CHECK`; FK `RESTRICT`). El descuento sigue colgado de la orden por `orden_descuento`.
- **D2. Un solo cálculo, en centavos** (`backend/src/utils/totales.js`): cada descuento por ítem baja su línea (nunca por debajo de 0); los generales se aplican sobre el subtotal neto; en la cuenta por ítems cada unidad paga su neto × total ÷ subtotal neto (reparto proporcional, P-02). Sin descuentos por ítem, el resultado es el de siempre.
- **D3. Reglas de una línea con descuento propio:** un descuento en Bs no supera lo que le queda a la línea (409 `DESCUENTO_SUPERA_ITEM`, sin "aplicar igual"); la línea no se quita ni baja su cantidad por debajo de su descuento (409 `ITEM_CON_DESCUENTO`); no se pone ni se quita un descuento en una línea con unidades ya pagadas (409 `ITEM_PAGADO`); un producto igual pedido después va en una **línea nueva**, sin descuento. Con 3 unidades, el descuento se reparte entre las 3 en la cuenta por ítems.
- **D4. El canje es un movimiento `CANJE`** en `operacion_puntos`, con `descuento_id`. Un canje por descuento y un número por canje (índice único). Si dos amigos juntan monedas para un juego, son dos descuentos sobre la misma línea. El motivo llega escrito como "Canje de Dragomonedas" y se puede completar.
- **D5. Lo canjeado vive con su descuento.** Se canjea solo con el día abierto (como la asignación, RN-21). Quitar el descuento o borrar la orden devuelve las monedas con una `REVERSION`, en la misma transacción. Anular un cobro no las toca. El administrador no revierte un `CANJE` suelto desde el historial (409 `ES_CANJE`): se quita el descuento. No se borra un cliente con un canje en una orden abierta (409 `CLIENTE_CON_CANJE`).
- **D6. `POST /ordenes/:id/canjes`** crea el descuento y el canje juntos y exige una clave (UUID del diálogo). `POST /ordenes/:id/descuento` acepta `item` y una `clave` opcional. La clave queda en `descuento.clave` (única) con su huella: un reintento igual responde 200 `repetido`; uno distinto, 409 `CLAVE_USADA`.
- **D7. Permiso nuevo `puntos.canjear`** para el cajero y el mesero (el administrador los tiene todos, RN-17). No entra al alcance `pedidos`: la PWA del mesero no canjea, porque se cobra en la caja (P-31). Quitar un descuento con canje también lo pide (403). Se separa de `puntos.asignar` para que el dueño pueda distinguir quién da y quién descuenta monedas (#87).
- **D8. `orden.reserva_id`** (nulo, único): la orden guarda de qué reserva vino, y se llena al abrir la orden cuando la reserva pasa a `LLEGO`. Las órdenes viejas muestran "sin dato". Adivinarlo por mesa y hora no sirve: mover la orden o cambiar las ventanas de reserva lo vuelven falso.
- **D9. Pantallas:** el diálogo de descuento sale de `productos.js` a un módulo propio y se abre desde el POS y desde el modal de cobro. Tiene "Toda la cuenta / Un ítem" y una parte "Canjear Dragomonedas": número → saldo actual → monedas. La cuenta muestra el descuento de cada línea. La PWA del mesero sigue con descuentos generales y no ofrece quitar uno con canje.
- **Concurrencia.** Un canje es una sola transacción, en el orden de AGENTS.md: busca la clave → jornada `FOR SHARE` (día abierto) → orden `FOR UPDATE` → cliente `FOR UPDATE` (por id) → crea el descuento, el `CANJE` y su movimiento y recalcula el total. El `CHECK (puntos >= 0)` de la base frena el saldo negativo aunque una comprobación se escape. Quitar un descuento con canje bloquea en el mismo orden (orden → cliente) y devuelve las monedas con una `REVERSION`, que suma y nunca falla por saldo.

**Valores de prueba (⚠ pendiente de definir con el dueño, P-43 a P-46)**

| # | Qué falta | Valor de prueba | Qué cuesta cambiarlo |
|---|-----------|-----------------|----------------------|
| D10 | Cuánto vale una Dragomoneda en Bs (P-43) | **Sin tasa:** quien cobra escribe el descuento en Bs y las monedas, como en RN-19 ("los puntos los pone una persona, no una fórmula"). El control es el panel del administrador (RF-49), que muestra Bs y monedas juntos | Una clave `puntos_valor_bs` (dinero, solo administrador) y el POS llena el monto solo. Sin migrar datos |
| D11 | Cuántas monedas se canjean por cobro o por ítem (P-44) | **Sin tope:** solo el saldo, igual que los descuentos (RN-06) | Una clave `puntos_max_canje` y un 400 `TOPE_DE_CANJE`, como los topes de la asignación |
| D12 | Si se canjea en una orden en modo entrada (P-45) | **Interruptor `puntos_canje_modo_entrada`, apagado:** 409 `CANJE_EN_MODO_ENTRADA`. El dueño dijo que el canje es "cuando se está cobrando por juego y no por entrada" | El administrador lo prende desde Configuración, sin cambio de código |
| RN-22 | Qué pasa con lo canjeado al anular un cobro (P-46) | **Se queda** (D5) | Es una regla del servicio; cambiarla no toca la base |

## Consecuencias

- **Positivas:** un solo cálculo del dinero con descuentos en todo el sistema; el saldo de monedas solo cambia por el historial inmutable; el canje y su descuento nacen y mueren juntos; un reintento por una respuesta perdida no cobra ni descuenta dos veces; el administrador ve a quién se le descontó, en qué orden y de qué reserva.
- **Negativas o riesgos:**
  - Si el cálculo único cambiara un centavo en una orden sin descuentos por ítem, habría un error de dinero: lo cuidan las pruebas de descuentos, cobros y panel que ya existen, que tienen que seguir pasando sin cambios.
  - Tres migraciones (`descuento`, `operacion_puntos` y `orden`). Cada una se prueba con datos (`up` → `down` → `up`). El `down` de las dos primeras **se detiene** si hay descuentos por ítem o canjes vigentes, porque borrar las columnas cambiaría totales y saldos; el de `orden.reserva_id` pierde de qué reserva vino cada orden.
  - Subir la cantidad de una línea con descuento propio con `PUT` sigue permitido en el servidor (un porcentaje propio lo heredan las unidades nuevas). **Decisión de Marcelo:** se resuelve en #251, donde el botón "+" del POS agrega con `POST` y crea una línea nueva.
  - Si el dueño elige una tasa (P-43) o topes (P-44), hay que agregar las claves de configuración; ninguna requiere migrar datos.
- **Qué hay que hacer ahora:** las issues de implementación, por tandas: #248 (descuento por ítem y cálculo único, ya mergeado en el PR #253), #249 (canje y su migración, depende de #248), #250 (`orden.reserva_id`), #251 (POS y cobro; no en paralelo con RF-71, porque los dos tocan `cobrar.js`) y #252 (detalle en el panel del administrador). Confirmar con el dueño P-43 a P-46.
- **Fuera de alcance:** otros usos de los puntos (RN-20), su vencimiento, el cambio de la carga masiva (el cajero también resta, RF-61) y el modo sin internet (RNF-11).
