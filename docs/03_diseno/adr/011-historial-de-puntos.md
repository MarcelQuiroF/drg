# ADR-011: Historial de movimientos de puntos y asignación fuera del cobro

- **Estado:** Propuesto <!-- pasa a Aceptado cuando Marcelo lo apruebe en el PR -->
- **Fecha:** 2026-12-10
- **Issue:** #166 (la implementación es #164, PR #165)

## Contexto

- Las Dragomonedas (P-17; RF-59 a RF-63) son puntos que se suman a un **número de celular** después de un cobro. Hay que poder saber de dónde salió cada punto, corregir errores y evitar que el personal se regale puntos (RN-21).
- El cobro es dinero y los puntos son opcionales: un cobro sin puntos es normal (el cajero toca "Omitir"). `registrarCobro` ya está probado y ligado a las reglas de caja (ADR-009).
- En un café con WiFi pasa que "el servidor guardó, pero la respuesta no llegó", y el cajero vuelve a tocar "Guardar".
- Varias personas escriben a la vez: dos cajas pueden dar puntos al mismo número nuevo, y alguien puede anular un cobro mientras otro le asigna puntos.
- El saldo de puntos nunca debe impedir una corrección de dinero (RN-22).
- Los clientes ya existen en la tabla `cliente` (reservas). Todavía no hay datos reales, así que reusarla cuesta poco.

## Opciones consideradas

1. **Solo un saldo (`cliente.puntos`) que se suma y se resta.**
   - A favor: una columna y nada más.
   - En contra: no se sabe quién dio cada punto ni por qué; una corrección sobrescribe el error en lugar de dejar rastro; no hay forma de auditar al personal.
2. **Solo el historial; el saldo se calcula sumándolo.**
   - A favor: una sola fuente de verdad.
   - En contra: leer el saldo cuesta una suma cada vez, y nada en la base impide un saldo negativo si dos personas escriben a la vez.
3. **Historial inmutable + saldo guardado en la misma transacción.** **(elegida)**
   - A favor: el historial es la verdad y el saldo es un resumen inmediato de leer; un `CHECK (puntos >= 0)` hace que **la base** impida un saldo negativo aunque haya concurrencia.
   - En contra: son dos escrituras que deben coincidir, y por eso una prueba comprueba `puntos = SUM(movimientos)` después de cada caso.

Y, aparte, sobre **cuándo** se asignan los puntos:

- **A. Dentro de la transacción del cobro.**
  - A favor: o se guarda todo o nada.
  - En contra: un error en los puntos (un número mal escrito, el tope) deshacería un cobro de dinero ya hecho, y obliga a tocar `registrarCobro`.
- **B. En otra petición y otra transacción, después del cobro.** **(elegida)**
  - A favor: `registrarCobro` no cambia y sus pruebas siguen valiendo; un fallo de puntos nunca toca el dinero.
  - En contra: pueden existir cobros sin puntos (es lo normal) y hay que impedir puntos sin cobro (FK, bloqueo y regla de cobro vigente del día abierto).

## Decisión

1. **Dos tablas y un saldo guardado.** `operacion_puntos` guarda cada vez que alguien mueve puntos (`ASIGNACION`, `AJUSTE`, `CARGA_MASIVA` o `REVERSION`, con quién, cuándo, el cobro o el motivo) y `movimiento_puntos`, una línea por número. `cliente.puntos` es el saldo, escrito en la misma transacción. **El historial nunca se edita ni se borra** (las claves foráneas son `RESTRICT`): una corrección es otro movimiento de signo contrario que apunta al original (`revierte_a`, único: un movimiento se revierte una vez), como un asiento de reversa en contabilidad.
2. **La asignación va fuera del cobro.** Después de `POST /ordenes/:id/cobros`, el POS llama a `POST /puntos/asignaciones`. Exige un **cobro vigente de un día abierto** y bloquea la **misma orden** que `anularCobro`, así que una asignación y una anulación del mismo cobro se esperan: nunca quedan puntos vivos en un cobro anulado.
3. **Cada escritura es idempotente.** La pantalla genera una `clave` (UUID) por diálogo y la reusa en los reintentos; el servidor guarda además una `huella` (SHA-256 del contenido). La misma clave con lo mismo responde `200 { repetida: true }` sin sumar; con otro contenido, 409 `CLAVE_USADA`. El `UNIQUE (clave)` cubre dos reintentos que llegan juntos.
4. **Las reglas "no puede haber dos" van en la base:** un número recibe puntos una sola vez por cobro (índice único parcial sobre `(cobro_id, cliente_id)`; por eso `cobro_id` se copia en la línea de asignación) y un número es un solo cliente (índice único parcial sobre `telefono` entre los no borrados). Los números nuevos se crean con `INSERT … ON CONFLICT DO NOTHING`, no con "busco, no existe, creo".
5. **Orden de bloqueos:** jornada → orden → mesa(s) → **cliente(s), por id**. Se agregó a `AGENTS.md` para evitar *deadlocks* cuando dos operaciones tocan los mismos números en otro orden.
6. **Anular un cobro revierte sus puntos en la misma transacción** (una sola llamada dentro de `anularCobro`, después de sus bloqueos). Si fuera un paso aparte y fallara, quedaría un cobro anulado con puntos vivos. No puede hacer fallar la anulación: si el cliente ya tiene menos de lo que recibió, se revierte lo que tiene (`min(asignado, saldo)`).
7. **Se reusa la tabla `cliente`.** Quien reserva y quien junta puntos es la misma persona. `nombre` admite nulos (la caja solo pide el número), `telefono` se guarda normalizado y es único, y `puntos` no se escribe por `PUT /clientes`.

### Diferencias con el plan original, ya implementadas en #164

- **La reversión puede ser de 0 puntos.** El plan pedía `CHECK (puntos <> 0)`. Si al anular el cliente ya no tiene nada que revertir, la reversión automática necesita una línea de 0 que cierre esa asignación (si no, una reversión manual posterior le quitaría puntos de otro lado). El `CHECK` quedó `puntos <> 0 OR revierte_a IS NOT NULL`.
- **Las claves `puntos_` no se cambian con `PUT /configuracion`.** El cajero y el mesero tienen `configuracion.editar` (RN-16): si los topes y el interruptor de la carga masiva fueran claves comunes, podrían subirse el tope o habilitarse la carga masiva ellos mismos. Se bloquea en `configuracionService` desde el primer PR y se cambian solo con las rutas del administrador. La migración ya inserta `puntos_carga_masiva_cajero` (0), así que la carga masiva no necesita otra migración.
- **Un cliente con Dragomonedas no se borra** (409 `CLIENTE_CON_PUNTOS`), con la fila bloqueada para que una asignación no se cuele. Es un valor de prueba: ⚠ pendiente de definir con el dueño.

## Consecuencias

- **Positivas:**
  - Cada punto queda explicado y un error se corrige sin perder rastro; el administrador puede controlar al personal (RF-62).
  - El cobro no cambia ni puede romperse por los puntos, y la anulación de un cobro siempre se puede hacer.
  - Un reintento no duplica puntos y la base impide saldos negativos y duplicados aunque haya concurrencia.
  - Agregar el **canje** después es un movimiento negativo de un tipo nuevo (`CANJE`), sin migrar datos.
- **Negativas o riesgos:**
  - El saldo y el historial son dos escrituras que deben coincidir. Se controla con una prueba que lo comprueba después de cada caso.
  - Un cobro puede quedar sin puntos si el cajero omite el diálogo o la red falla justo después de cobrar; se arregla con un ajuste del administrador.
  - La migración `down` **borra el historial de puntos** y deja los teléfonos normalizados (no hay forma de saber cómo estaban escritos). Se detiene si hay clientes sin nombre.
  - Las reglas de negocio (topes, una vez por cobro, solo celulares bolivianos, no borrar clientes con puntos) son valores de prueba hasta que el dueño responda (P-24 a P-28).
- **Qué hay que hacer ahora:** las issues del plan de puntos que siguen a #164: carga masiva e interruptor del administrador, el diálogo del POS, la pantalla del administrador, la pantalla de carga masiva y la consulta pública con la PWA del cliente (RF-61 a RF-63, que dependen de ADR-010 para abrirse a internet).
