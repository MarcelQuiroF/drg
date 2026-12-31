# Prueba de corte de internet

> Versión 0.4 · 31/12/2026 · Issues #321, #302, #65 y #453 · [ADR-016](../03_diseno/adr/016-modo-sin-internet.md) · RNF-11

Recorre un corte completo: la caja trabaja sin internet, vuelve la conexión, sube lo hecho y se cierra el día. Las pruebas automáticas cubren la ruta de lotes y las cuentas; esta mira que las piezas funcionen juntas en un navegador y que el dinero del cierre sea el de la caja. **Se repite antes de cada entrega** y cuando cambien las reglas de tomar órdenes, cobrar o descontar.

## 1. Preparación

- Un servidor de prueba con HTTPS (o `localhost`) y datos ficticios, nunca el del local en horario de atención.
- La caja: un navegador marcado como caja por el administrador (Administración → Órdenes sin internet) y con la sesión del cajero.
- Un segundo equipo con la sesión de un mesero, que **no** pierde la conexión.
- El día abierto y una orden abierta con internet en la mesa A (2 unidades de un mismo producto).
- Para cortar: desconectar la red **solo de la caja**. Para probar que la sesión vence, el servidor de prueba puede arrancar con `JWT_EXPIRATION=150s`.

## 2. Pasos y resultado esperado

| # | Paso | Se espera |
|---|------|-----------|
| 1 | Cortar el internet de la caja y recargar la página | Abre igual; la franja de abajo dice «Sin conexión» y ofrece **Trabajar sin internet** |
| 2 | Mesa B: pedir productos con comentario y prestar un juego; imprimir cocina y cafetería | Cada comanda sale una vez, con su comentario |
| 3 | Mesa B: sumar una unidad de algo ya impreso, quitarla, y con **Descuento** aplicar 10 % con motivo | Antes de quitar pregunta «Ya se imprimió…» en una ventana de la caja. El total se actualiza |
| 4 | Mesa B: con **Cobrar**, cobrar un monto por QR y el resto en efectivo, con un billete más grande | Muestra el vuelto y la mesa queda libre |
| 5 | Desde el segundo equipo: sumar una unidad en la mesa A y abrir una orden en la mesa C | — |
| 6 | Mesa A: cobrar lo que muestra la caja. Mesa C: pedir algo e imprimir. Mesa D: pedir y dejar abierta. Mesa E: pedir, quitar y liberar | La caja no se entera de lo del paso 5 |
| 7 | Recargar la página en pleno corte | Las mesas y la cola siguen como estaban |
| 8 | Esperar a que venza la sesión y reconectar | Pide iniciar sesión; la cola no se pierde |
| 9 | Iniciar sesión y cortar mientras sube, de modo que la respuesta no llegue; reconectar | Sube todo **una sola vez**. La franja dice «1 orden por revisar» (la de la mesa C) y no tapa ningún botón |
| 10 | Intentar cerrar el día | No deja: hay conflictos (mesa C ocupada) |
| 11 | Administración → Órdenes sin internet: aplicar lo de la mesa C en la orden abierta de esa mesa y marcar los avisos revisados | Lo de la caja entra en líneas nuevas, como entregado, y no queda nada pendiente |
| 12 | Cobrar las órdenes abiertas y cerrar el día, contando el monto inicial más el efectivo cobrado | El resumen coincide con la suma de lo cobrado, por efectivo y por QR, y el arqueo sale sin diferencia |

## 3. Resultado del 22/12/2026

Se hizo con `main` en `5da01a7`, Node 26, PostgreSQL 16 y Chromium automatizado (Playwright), con un intermediario entre la caja y el servidor para cortar la conexión y para perder la respuesta de una subida. El segundo equipo se simuló llamando a la API.

**Los 12 pasos salieron como se esperaba.**

- 21 operaciones en la cola: 18 aplicadas y 3 en conflicto (las de la mesa C, `MESA_OCUPADA`). Ninguna duplicada, con la respuesta de la primera subida perdida.
- La mesa A quedó abierta con `QUEDO_SALDO` por la unidad que sumó el mesero.
- Cierre: 4 órdenes, Bs 211.40 = Bs 171.40 en efectivo + Bs 40.00 en QR, con un descuento de Bs 9.60. Coincide con lo cobrado en la caja (Bs 122.40) más lo cobrado después con internet (Bs 89.00).

### Encontrado

| Qué | Dónde queda |
|-----|-------------|
| Si otro equipo suma unidades a un producto que la orden ya tenía, no queda el aviso `CAMBIO_DURANTE_EL_CORTE` | #322: corregido el 23/12/2026, con sus pruebas en `sinConexionLotes.test.js` |
| Lo que está en conflicto por `MESA_OCUPADA` se vuelve a cargar a mano y cocina lo ve como pendiente, aunque ya se sirvió con la comanda en papel: hay que avisarle | #302: hecho el 23/12/2026. Al aplicarlo desde la revisión entra como entregado (paso 11, cambiado después de esta corrida) |
| El aviso de la barra cuenta operaciones ("3 en conflicto"), no órdenes (era una) | #453: corregido el 31/12/2026. Cuenta órdenes («1 orden por revisar») |
| Con el aviso de conflictos y el de almacenamiento a la vez, la barra tapa el botón de salir hasta pulsar **Entendido** (1280 × 900) | #453: corregido el 31/12/2026. Las pantallas terminan donde empieza la franja |
| Al recargar sin internet, la pantalla de siempre queda vacía ("Cargando…") detrás de la barra: se trabaja desde **Trabajar sin internet** | Observación, sin issue |

### Lo que no se probó

La PC, la impresora y la red del local (P-10, P-13); cerrar el navegador o reiniciar la PC durante el corte; el modo de entrada por persona y cerrar el día desde otro equipo durante el corte (los cubren las pruebas automáticas de `sinConexionCuenta.test.js` y `sinConexionLotes.test.js`).

## 4. Resultado del 31/12/2026 (#453)

Cambió la pantalla, no las reglas. Para comprobarlo se hicieron **los mismos pasos con `main` (`fe26c62`) y con la rama de la #453**, cortando la conexión contra PostgreSQL 16 y con Chromium automatizado a 1366 × 650. El segundo equipo se simuló llamando a la API.

- **Pasos 1 a 10, iguales en los dos:** 26 operaciones en la cola, con los mismos tipos y datos. Con la respuesta de la primera subida perdida: 23 aplicadas, 3 en conflicto (las de la mesa C) y ninguna duplicada.
- **Pasos 11 y 12, solo con la rama y llamando a la API:** las 26 quedaron aplicadas. Cierre: Bs 229.40 = Bs 189.40 en efectivo + Bs 40.00 en QR, con Bs 11.60 de descuento y sin diferencia en el arqueo.
- **Cambios sin subir de antes de actualizar:** 6 operaciones hechas con `main` subieron bien después de pasar a la rama.
- **Cuenta de Bs 116.00 con 10 %:** falta Bs 104.40; con Bs 110.00 en efectivo, el vuelto es Bs 5.60 y se registran Bs 104.40.
- **El papel de la comanda** sale idéntico, comparando la vista de impresión de las dos versiones.

Sigue sin probarse en la PC, la impresora y la red del local.
