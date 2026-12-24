# ADR-018: Valor de una Dragomoneda y descuento calculado por el servidor

- **Estado:** Propuesto
- **Fecha:** 2026-12-24
- **Issue:** #382
- **Relacionado:** completa el [ADR-015](015-canje-y-descuento-por-item.md) (D10 y D12) · [ADR-011](011-historial-de-puntos.md) · [ADR-014](014-configuracion-y-entrada-por-persona.md) · RF-59, RF-61, RF-72, RN-19 a RN-21 · P-24, P-43 a P-45

## Contexto

- El ADR-015 dejó el canje **sin tasa** (D10): quien cobra escribía los Bs y las monedas, y el servidor no los relacionaba. Dos cajeros podían descontar distinto por las mismas monedas. El mismo ADR previó la salida: una clave `puntos_valor_bs`.
- El 24/12/2026 Marcelo respondió por el dueño: una Dragomoneda vale **20 Bs** y una orden con **entrada por persona no da ni acepta** Dragomonedas. ⚠ Las dos respuestas se confirman con el dueño.
- El tope por número era de 100. Con 20 Bs por moneda, un error de tipeo en un cobro podía regalar 2000 Bs. Marcelo lo bajó a **5**.
- Con una moneda de 20 Bs casi ninguna cuenta es múltiplo exacto: un juego cuesta 10, 15 o 25 Bs. Hay que decidir qué pasa con lo que sobra.

## Opciones consideradas

**Quién calcula los Bs**

1. **El servidor: monedas × valor, dentro de la transacción del canje.** **(elegida)**
   - A favor: un solo lugar calcula el dinero, como en el cobro (P10). Dos cajas descuentan siempre lo mismo.
   - En contra: rompe el contrato: `POST /ordenes/:id/canjes` ya no acepta `monto` ni `porcentaje`.
2. **La pantalla llena el monto y lo manda.**
   - A favor: la API no cambia.
   - En contra: una pantalla abierta desde antes de cambiar el valor descontaría con el valor viejo, y el servidor lo aceptaría.

**Qué pasa si las monedas valen más de lo que queda por pagar**

1. **Se descuenta solo lo que queda, sin vuelto, y se confirma.** **(elegida)**
   - A favor: un juego de 15 Bs se puede pagar con una moneda, y el cliente sabe antes que pierde 5 Bs. El total nunca baja de 0.
   - En contra: el cliente pierde la diferencia.
2. **Rechazar el canje si no es exacto.**
   - A favor: nadie pierde nada.
   - En contra: casi nunca se podría pagar un juego con monedas, que es lo que pidió el dueño (RF-72).
3. **Guardar la diferencia como saldo en Bs, o dar vuelto.**
   - A favor: es exacto.
   - En contra: hace falta un segundo saldo, en dinero, o sacar efectivo de la caja por un premio. Es una regla nueva del negocio que nadie pidió.

## Decisión

- **D1. Clave `puntos_valor_bs`** (dinero, de 0.01 a 9999.99, solo el administrador, 20.00 de inicio). Se cambia en `PUT /puntos/configuracion` como `valor_bs` y queda en el historial de la configuración.
- **D2. El descuento es monedas × valor.** Lo calcula el servidor en centavos con la orden bloqueada. Si el pedido trae `monto` o `porcentaje`, responde 400 en lugar de ignorarlos: así una pantalla vieja no muestra un descuento y aplica otro.
- **D3. Un canje hecho no cambia.** Los Bs quedan guardados en `descuento.monto` y las monedas en el historial. Es la misma idea de `precio_unitario`: lo cobrado no se recalcula con el precio de hoy.
- **D4. ⚠ Sin vuelto (prueba).** Se descuenta como máximo lo que queda: del ítem, o de la cuenta menos lo ya pagado. Si se pierden Bs, 409 `CANJE_CON_SOBRANTE`, que se aplica con `confirmar: true`. Si sobra una moneda entera, 409 `MONEDAS_DE_MAS`, que no se confirma, porque el cliente la gastaría a cambio de nada.
- **D5. Con un porcentaje en la misma cuenta**, la moneda vale sus 20 Bs sobre lo que queda después de ese porcentaje. El orden de los descuentos sigue siendo el del ADR-015 (D2).
- **D6. Entrada por persona:** el interruptor `puntos_canje_modo_entrada`, apagado, ahora gobierna las dos direcciones: canjear (409 `CANJE_EN_MODO_ENTRADA`) y dar (409 `ORDEN_EN_MODO_ENTRADA`). Vale para toda la orden, también para su comida: el modo es de la orden, y separar qué parte del cobro fue comida sería otra regla sin respuesta. La pantalla no ofrece ninguna de las dos.
- **D7. Tope de 5 por número**, al cobrar y en la carga masiva del cajero. La migración solo cambia el 100 si nadie lo tocó desde el panel; si alguien ya eligió un tope, lo deja y lo avisa en la consola.

## Consecuencias

- **Positivas:** dos cajeros descuentan lo mismo por las mismas monedas; el dueño cambia el valor sin tocar el código ni las cuentas hechas; un error de tipeo regala como mucho 100 Bs por número.
- **Negativas o riesgos:**
  - Cambiar el valor cambia lo que vale el saldo que los clientes ya tienen. El sistema no avisa a nadie.
  - Con 5 por número, el cajero ya no puede pasar a digital un saldo grande en papel (RF-61). Lo hace el administrador, que no tiene tope.
  - Quien use la API con `monto` en un canje tiene que dejar de mandarlo. Hoy solo la usa la web de caja, que se actualiza en el mismo PR.
- **Qué hay que hacer ahora:** confirmar con el dueño el valor, el vuelto, la entrada por persona y el tope (P-24, P-43 a P-45).
