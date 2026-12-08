# ADR-009: Cobro por persona con un solo flujo de pago

- **Estado:** Propuesto
- **Fecha:** 2026-12-08
- **Issue:** #36

## Contexto

- El dueño confirmó (P-02) que en el café pasan las dos cosas: cada persona paga lo que consumió **o** se divide por monto, y una misma persona puede pagar parte en efectivo y parte por QR (RF-18). Un QR pagado de más no se registra: la diferencia se devuelve aparte (RN-14). La orden se cierra cuando lo pagado cubre el total, con una tolerancia de 0.50 Bs (RN-07).
- Antes de #36 convivían **dos caminos** con reglas distintas: `POST /ordenes/:id/finalizar` (lo usaba el POS; exigía el total exacto con 0.01 Bs de tolerancia e ignoraba los pagos parciales ya registrados) y `POST /pagos` (0.50 Bs; aceptaba cualquier tipo de pago y un QR mayor al total). Ninguno sabía dividir por ítems.
- Los pagos (`contenedor_transaccion`) colgaban solo de la orden: no se sabía qué líneas eran de la misma persona ni qué ítems había pagado cada una.
- El POS leía el total a cobrar del texto de la pantalla (P10).

## Opciones consideradas

1. **Mantener `finalizar` y agregar la división en `/pagos`.**
   - A favor: menos cambios en la API.
   - En contra: siguen dos rutas con reglas propias, que es justo el error que había (0.01 contra 0.50).
2. **Marcar en cada línea de pago los ítems que cubre** (sin tabla nueva).
   - A favor: una tabla menos.
   - En contra: en un pago mixto los ítems los cubre la persona, no la línea QR ni la de efectivo; y anular tiene que anular las dos líneas juntas.
3. **Un solo flujo con una tabla `cobro` (lo que paga una persona) y `cobro_item` (qué unidades cubrió).**
   - A favor: un solo lugar para las reglas de dinero; el pago mixto y la cuenta por ítems salen naturales; anular un cobro anula sus líneas y libera sus unidades.
   - En contra: rompe la API (`BREAKING CHANGE`) y agrega dos tablas y una migración de los pagos que ya existen.

## Decisión

Opción 3. Un solo endpoint de cobro, `POST /ordenes/:id/cobros`, anidado en la orden (la orden de la ruta es la fila que se bloquea), más `GET /ordenes/:id/cuenta` y `DELETE /ordenes/:id/cobros/:cobroId`. Las reglas:

- **Lo pagado nunca supera el total.** Se comprueba al cobrar (QR de más → 409, RN-14; el efectivo de más es vuelto y no se registra) y en el recálculo del total (un descuento o quitar ítems no puede dejar el total por debajo de lo pagado).
- **Una sola tolerancia** de 0.50 Bs, con un solo sentido: "lo pagado cubre lo que corresponde".
- **Cuenta por ítems:** el servidor calcula lo que paga cada selección, con el descuento de la orden repartido en proporción (⚠ valor de prueba, P-02). Cada unidad queda asociada al cobro que la cubrió; "no se cobra dos veces" es una suma (unidades pagadas ≤ cantidad), que sostiene el bloqueo de la orden, no un índice único.
- **Dinero en centavos enteros** en el servidor y en el POS.
- **`orden.cobrada_en`**: el momento del cobro, con o sin pagos. El dashboard y el cierre del día cuentan las órdenes por esta fecha, así una orden de total 0 también aparece.

## Consecuencias

- **Positivas:** las reglas de cobro están en un solo servicio (`cuentaService`) con pruebas por cada criterio; el POS no calcula dinero que no venga de la API; queda quién registró y quién anuló cada cobro.
- **Negativas o riesgos:** la API cambió (el único cliente es el POS de este repo, actualizado en el mismo PR). Los pagos migrados quedan como un cobro por línea, porque no se puede saber qué líneas eran de la misma persona. El `down` de la migración pierde la agrupación y los ítems cubiertos.
- **Qué hay que hacer ahora:** confirmar con el dueño el reparto del descuento, si se puede anular un cobro de un día cerrado y si anular pide motivo (P-02, el 10/12). La pantalla para anular cobros de órdenes ya cerradas va en una issue aparte.
