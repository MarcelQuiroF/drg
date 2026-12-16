# ADR-014: Configuración tipada del local y entrada por persona

- **Estado:** Propuesto
- **Fecha:** 2026-12-16
- **Issue:** #229 (plan en #228)
- **Relacionado:** [ADR-007](007-precios-juegos-por-tamano.md) · [ADR-008](008-rbac-permisos-por-accion.md) · [ADR-009](009-cobro-por-persona.md) · [ADR-013](013-landing-en-el-repo.md) · P-35, P-41, P-42

## Contexto

- La landing anuncia «Pase libre: 10 Bs por persona, juega todo lo que quieras» (P-35). Hoy el sistema solo cobra los juegos **por préstamo, según el tamaño** (RN-04, ADR-007). Marcelo (15/12/2026) quiere poder cobrar de las dos maneras, elegir cuál desde el panel y no tocar el código para cambiar los valores.
- Ya existe la tabla `configuracion` (clave y `valor` entero) con `ventana_bloqueo`, `minutos_tolerancia` y `ventana_llegada`. Se editan en el modal ⚙ de reservas con el permiso `configuracion.editar`, que tienen el cajero, el mesero y el administrador (RN-16). Un valor entero no sirve para guardar un precio con centavos ni un modo ("TAMANO" o "ENTRADA"), y no queda registro de quién cambió qué.
- Una orden abierta no puede cambiar de precio a mitad de camino: el precio cobrado se guarda en la orden y nunca se recalcula con el valor actual (ADR-007). Lo mismo tiene que valer para la entrada y para el modo.
- El dueño todavía no confirmó que el pase libre exista ni sus condiciones. Todo lo de este ADR es **valor de prueba** hasta que responda (P-35, P-41, P-42).

## Opciones consideradas

1. **Una línea de juego especial en la orden (`contenedor_juego` con `tipo = 'ENTRADA'`) y una configuración tipada.**
   - A favor: los siete lugares que ya suman dinero de juegos (total de la orden, cuenta por ítems, descuentos, dashboard, cierre del día) leen `contenedor_juego`, así que la entrada entra a los totales sin tocar cada uno. El descuento de la orden y la cuenta dividida la incluyen solos.
   - En contra: `juego_id` pasa a aceptar NULL, y hay que cuidar que ninguna consulta de juegos asuma que siempre hay un juego.
2. **Una tabla nueva `entrada`, aparte de los juegos.**
   - A favor: no mezcla conceptos.
   - En contra: hay que enseñarle la tabla nueva a cada lugar que suma dinero; olvidarse de uno cobra de menos.
3. **Un producto "Entrada" del menú.**
   - A favor: no cambia el modelo.
   - En contra: la entrada es del rubro juegos (cuenta en los ingresos por juegos, RF-57), no del menú; saldría en la comanda de cocina y mezclaría el reporte.

## Decisión

Opción 1, con estas reglas (D1 a D9 del plan aprobado el 16/12/2026):

- **D1. La entrada es una línea de `contenedor_juego`** con `tipo = 'ENTRADA'`, `juego_id` NULL, la cantidad de personas y el precio guardado en la línea (`precio_unitario`). Los totales y los reportes no cambian: ya suman esa tabla.
- **D2. Configuración tipada.** `configuracion` agrega la columna `tipo` (`ENTERO`, `DINERO` u `OPCION`) y `valor` pasa a texto con un `CHECK` por tipo. El catálogo de claves (tipo, límites, valor por defecto) vive en `config/configuracion.js`, y una sola función `leer` las entrega ya convertidas. Claves nuevas: `modo_juegos` (`TAMANO` o `ENTRADA`) y `precio_entrada` (dinero, en Bs).
- **D3. Permiso nuevo `configuracion.cobro`, solo ADMIN** (ADR-008, RN-17): cambiar el modo y el precio de la entrada cambia cuánto se cobra, así que no lo tienen ni el cajero ni el mesero. Los tiempos de reserva siguen con `configuracion.editar` (D9).
- **D4. Historial `configuracion_cambio`:** quién, cuándo, la clave, el valor anterior y el nuevo. No se edita ni se borra, como el historial de puntos (ADR-011). Es solo de configuración; la bitácora general sigue en #66.
- **D5. La orden se queda con lo que tenía al abrirse:** `orden.modo_juegos` y `orden.precio_entrada` se copian de la configuración al abrir la orden. Cambiar la configuración después no mueve las órdenes abiertas (RN-24).
- **D6. `PUT /ordenes/:id/entrada` con `{ personas }`**, idempotente: fija cuántas personas pagan entrada. Repetir el mismo pedido no suma otra vez (en el mismo espíritu que RF-65 con los pedidos). Con 0 personas se quita la línea.
- **D7. Una orden cambia solo entre su modo inicial y `TAMANO`**, y solo mientras no tenga líneas de juegos del modo que deja. Así no queda una orden con entrada y juegos por tamaño mezclados. Quién la cambia: quien toma pedidos (`ordenes.tomar`; valor de prueba).
- **D8. Al desplegar:** `modo_juegos = TAMANO` y `precio_entrada = 10.00`. Nada cambia hasta que el administrador lo decida; el dueño todavía no confirmó el pase libre (P-35).
- **D9. El modal de reservas se queda** y sigue usando `configuracion.editar` (RN-16). La pantalla nueva del administrador muestra esos mismos valores, pero no le quita el modal al cajero ni al mesero.

## Consecuencias

- **Positivas:** el modo y el precio se cambian sin tocar código; ningún precio ya cobrado se mueve; el cambio de dinero queda firmado en un historial; los totales, descuentos y el cierre del día cuentan la entrada con el código que ya tienen.
- **Negativas o riesgos:** `juego_id` NULL en `contenedor_juego` obliga a revisar toda consulta que haga `JOIN` con `juego` (un `INNER JOIN` dejaría fuera la entrada). La migración de `configuracion` cambia el tipo de `valor`: tiene que probarse con datos y tener `down`. Hay dos modos para elegir y una orden puede cambiar de uno al otro, lo que suma casos de prueba.
- **Qué hay que hacer ahora:** las issues de implementación, por tandas: #230 (configuración tipada, historial y permiso), #231 (entrada en la orden), #232 (pantalla del administrador) y #233 (POS y panel). Confirmar con el dueño P-35 (si el pase libre existe y conviven los dos modos), P-41 (si en modo entrada se anotan los juegos) y P-42 (condiciones de la entrada).
- **Fuera de alcance:** la bitácora general (#66), separar la ventana de reservas en dos valores (#51) y la configuración de las Dragomonedas, que se queda en su pantalla.
- **Efecto sobre el ADR-007:** sigue aceptado. El precio por tamaño vale en el modo `TAMANO`; el modo `ENTRADA` lo deja en pausa para la orden que empieza con entrada. El texto del ADR-007 no se edita.
