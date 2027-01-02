---

# Documentación de Endpoints API - Sistema DRG

Este documento detalla las rutas del servidor, los datos requeridos para las solicitudes, las restricciones de acceso por roles y los formatos de respuesta exitosa.

> **Revisado el 25/11/2026** (issue #12) contra las rutas montadas en `backend/src/app.js`: **todas** las rutas del código están documentadas aquí (cada PR que agrega una ruta la documenta).
> Desde #25 cada ruta pide un **permiso por acción** (`requierePermiso`, ADR-008). La fuente es la [matriz de permisos](permisos.md): el campo **Acceso** de este documento solo resume qué roles tienen ese permiso hoy.
> Desde #34 el día se abre y se cierra en el servidor (sección 16): con el día cerrado, abrir órdenes, agregar ítems y cobrar responden 409.

---

## Formato de las respuestas

### Éxito

No hay un envoltorio único: la forma depende del tipo de ruta, y cada ruta documenta la suya. La tabla resume los casos comunes; si una ruta no encaja (por ejemplo, el alta de un empleado responde `{ message, data }`), vale lo que dice su sección.

| Tipo de ruta | Qué devuelve | Ejemplos |
|--------------|--------------|----------|
| Consultas | El recurso o el arreglo directo, sin envoltorio | `GET /productos`, `GET /ordenes/:id` |
| Altas y cambios de catálogos (productos, juegos, mesas, pisos, clientes, categorías, tamaños) | El recurso directo; un alta responde **201** | `POST /mesas`, `PUT /juegos/:id` |
| Acciones | `{ message }`, a veces con el resultado al lado (`jornada`, `orden`, `cuenta`, `data`) | `POST /jornadas/abrir`, `DELETE /clientes/:id` |
| Operaciones con reintento seguro | El resultado con `repetido` (`repetida` en Dragomonedas): **201** la primera vez y **200** al repetir. Excepciones: un descuento responde 200 siempre, y cerrar una orden sin pago responde 200 | `POST /ordenes/:id/cobros`, pedidos, canjes |
| Plantillas de importación | Un archivo `.xlsx` | `GET /importacion/...` |

**Por qué no se unifica antes de la entrega** (decisión de Marcelo, 24/12/2026, #68): la caja, la PWA del personal, la consulta de saldo, la landing y la subida sin internet ya leen estas formas. Cambiarlas rompe la API y obliga a cambiar y volver a probar todas las pantallas, incluidas las de cobro, sin que el local gane nada. RNF-08 pide errores y códigos consistentes y la API documentada.

### Cómo se nombra una mesa (`etiqueta`)

Toda respuesta que trae una mesa para mostrarla (`GET /mesas`, `GET /ordenes` y `/ordenes/:id`, `/comandas`, `/reservas`, los descuentos, los reportes de órdenes, el aviso y el rechazo del cierre del día, la revisión y la foto del modo sin internet) agrega a la mesa `etiqueta`: «Mesa 1», por su número. Si otra mesa activa tiene el mismo número, incluye el piso: «Mesa 1 · Primer Piso» (#521). Las pantallas muestran `etiqueta`, no `nombre`; los avisos de las reservas y el aviso de «Listo» dicen lo mismo. La arma el servidor (`services/etiquetaMesaService.js`) porque para saber si un número se repite hay que mirar todas las mesas.

### Error

Los errores de la API tienen la forma `{ success: false, status, message, ...datos }`. `status` coincide con el código HTTP y `message` explica el motivo. Los datos adicionales, como `codigo` o `permiso`, van en el mismo nivel. En desarrollo también puede aparecer `stack`.

La importación por Excel sigue la misma regla: **400** por datos inválidos de la planilla y **500** ante un fallo inesperado (sección 19).

Los códigos habituales son **400** para datos inválidos, **401** para credenciales o sesión inválidas o ausentes, **403** para acceso denegado, **404** para un recurso inexistente, **409** para un conflicto con el estado actual, **413** para un cuerpo demasiado grande, **415** para un tipo de contenido no admitido, **429** para demasiadas solicitudes y **500** para un fallo inesperado. En un 500, `message` es «Error interno del servidor.» o «Error en la base de datos.» para `SequelizeDatabaseError`.

Un dato mal escrito responde **400** «Algún dato tiene un formato o un valor no válido.» en cualquier ruta: un id que no es un número (`GET /productos/abc`), un número que no cabe (`GET /ordenes/99999999999`) o una fecha imposible, cuando es la base la que lo rechaza (#588). Un cuerpo que no se puede leer también responde en español: **400** si no es un JSON válido, **413** si es demasiado grande y **415** si su codificación no está admitida.

## Errores de sesión y permisos (todas las rutas protegidas)

Desde #26 las rutas protegidas distinguen dos errores, para que el frontend web y la app móvil sepan qué hacer:

| Código | Cuándo | Qué hace el cliente |
|--------|--------|---------------------|
| **401** | Sin cabecera `Authorization: Bearer …`, token con otra firma, token mal formado o **vencido**, o un token válido de un empleado **desactivado o borrado** (#60). La respuesta trae `WWW-Authenticate: Bearer` (sin token) o `Bearer error="invalid_token"` (token que no sirve) | Borrar la sesión y volver al login. El `message` dice el motivo: *"La sesión venció. Vuelve a iniciar sesión."*, *"Token inválido. Vuelve a iniciar sesión."* o *"La sesión ya no es válida: el usuario fue desactivado o ya no existe. Habla con el administrador."* |
| **403** | La sesión es válida, pero el rol no tiene el permiso de la ruta (la respuesta trae `permiso`, el que faltó, #25), o la firma de un supervisor que pide la ruta no sirve (confirmar asistencias). Con una sesión de la PWA del personal (alcance `pedidos`, #200), también cuando el rol tiene el permiso pero el alcance no: trae `codigo: "FUERA_DE_LA_APLICACION"` | Mostrar el `message` y quedarse en la pantalla |

```json
{ "success": false, "status": 401, "message": "La sesión venció. Vuelve a iniciar sesión." }
```

```json
{ "success": false, "status": 403, "message": "No tienes permiso para esta acción (importacion.usar).", "permiso": "importacion.usar" }
```

```json
{ "success": false, "status": 403, "message": "Esto se hace en la caja.", "codigo": "FUERA_DE_LA_APLICACION", "permiso": "ordenes.cobrar" }
```

`POST /auth/login` con credenciales incorrectas sigue respondiendo 401: ahí no hay sesión que borrar.

**El token solo identifica al empleado (#60, ADR-008).** En cada petición el servidor lee de la base si el empleado sigue activo y qué rol tiene; el `rol` que trae el token no se usa. Lo único de la sesión que sale del token es el **alcance** (#200): un token con un alcance que el servidor no conoce responde 401. Una desactivación responde 401 y un cambio de rol cambia los permisos (403 o 200) desde la siguiente petición, sin esperar a que el token venza.

---

## Modo sin internet (#281, #288, #298, #302, ADR-016)

Todas las respuestas llevan `Cache-Control: no-store` para que el navegador consulte al servidor en cada petición.

### GET `/api/v1/salud`

Sin sesión. Si PostgreSQL responde a `SELECT 1`, devuelve **200** con `{ "estado": "ok", "hora": "2026-12-17T14:00:00.000Z" }`. Si falla la consulta, devuelve **503** sin detalles de la base.

### GET `/api/v1/sin-conexion/foto`

Requiere `sin_conexion.usar` (ADMIN, CAJERO y MESERO en la web). **401** sin sesión válida y **403** sin permiso o con alcance `pedidos`.

**200** devuelve un objeto leído en una sola transacción de solo lectura, con aislamiento `REPEATABLE READ` y sin bloquear filas.

- `empleado` contiene solo `id` y `nombre` de la sesión. `hora_servidor` es una fecha y hora ISO 8601.
- `productos` incluye precio, zona y disponibilidad. `juegos` incluye el precio de su tamaño y `tamano_id`. Las listas `productos`, `juegos`, `tamanos`, `pisos` y `mesas` contienen registros activos. Cada mesa trae su `etiqueta` (ver *Cómo se nombra una mesa*).
- `configuracion` contiene `modo_cobro_juegos` y `precio_entrada`. `jornada` contiene `id`, `fecha` y `abierta_en`, o vale `null` si el día está cerrado.
- `ordenes_en_conflicto` (#552) es la lista de referencias de las órdenes subidas sin internet que siguen en conflicto: con ella la caja deja de avisar de las ya resueltas.
- `ordenes` contiene solo las abiertas, con `mesa_id`, `mesa_numero`, modo y precio de entrada, `productos`, `juegos`, `descuentos`, `total` y `pagado` (números en Bs). Las líneas conservan `cantidad`, `comentario` y `precio_unitario` (texto decimal en Bs). El total usa ese precio y los descuentos vigentes. El pago acumulado excluye cobros anulados. Se omiten clientes, reservas, credenciales, CI y teléfonos.
- Cada línea de producto indica `cantidad_recibido`, `cantidad_preparando`, `cantidad_terminado` y `cantidad_enviado`. Esta última cuenta entregas. `cantidad_impresa` es lo impreso según el historial de impresiones (#293): impresas menos desmarcadas, 0 si nunca se imprimió.
- Cada línea de producto y de juego trae `cantidad_pagada`, las unidades ya pagadas en la cuenta por ítems (sin los cobros anulados), y cada descuento trae `es_canje`, `true` si es un canje de Dragomonedas (#316). Con eso la caja no ofrece sin internet lo que el servidor rechazaría al subir. Del canje no se informa el teléfono ni las monedas.

### POST `/api/v1/sin-conexion/lotes` (#288)

La caja sube la cola de lo que hizo sin internet (ADR-016, decisiones 7 a 11). Requiere `sin_conexion.usar` (ADMIN, CAJERO y MESERO en la web): **401** sin sesión válida (la caja vuelve a iniciar sesión y sube; lo hecho sigue a nombre de quien estaba) y **403** sin permiso o con alcance `pedidos`.

**Hechos, no órdenes.** La caja cuenta lo que ya pasó. Lo que no se puede aplicar no se descarta ni se cambia: queda guardado como **conflicto**, con su motivo, para la [revisión](#revisión-de-conflictos-y-avisos-298) (#298); lo que se aplica pero no cuadra deja un **aviso**.

**Cuerpo:**

```json
{
  "clave": "6f1c…",
  "jornada_id": 12,
  "foto_en": "2026-12-17T22:58:30.000Z",
  "sesion": "eyJhbGciOi…",
  "dispositivo": "Caja",
  "operaciones": [
    { "clave": "a1…", "tipo": "ABRIR_ORDEN", "orden": "c9…", "ocurrio_en": "2026-12-17T23:05:10.000Z",
      "datos": { "mesa_id": 3, "modo_juegos": "TAMANO" } },
    { "clave": "a2…", "tipo": "PEDIR", "orden": "c9…", "ocurrio_en": "2026-12-17T23:06:00.000Z",
      "datos": { "pedido": "d4…", "lineas": [{ "uuid": "e1…", "producto_id": 7, "cantidad": 2, "precio": 10, "comentario": "Sin azúcar" }] } },
    { "clave": "a3…", "tipo": "COBRAR", "orden": "c9…", "ocurrio_en": "2026-12-17T23:50:00.000Z",
      "datos": { "cobro": "f2…", "pagos": [{ "tipo": "EFECTIVO", "monto": 20 }], "cierra": true } }
  ]
}
```

* `clave` (UUID) del lote; `jornada_id` y `foto_en` (`hora_servidor`) de la foto que tenía la caja; `sesion`: el token de la sesión que estaba abierta en la caja durante el corte. Se verifica su firma **aunque haya vencido**, solo para saber a nombre de quién queda lo hecho (órdenes abiertas, cobros, descuentos y pedidos, ⚠ P-51); nunca para autorizar. `dispositivo` opcional (hasta 100 caracteres). De 1 a 100 operaciones por lote (límite técnico).
* Cada operación: `clave` (UUID), `tipo`, `orden` (el id del servidor si estaba en la foto, o el UUID de una orden abierta sin internet), `ocurrio_en` (ISO 8601, con el reloj de la caja corregido) y `datos`:

| `tipo` | `datos` | Se aplica como |
|--------|---------|----------------|
| `ABRIR_ORDEN` | `mesa_id`, `modo_juegos` y `precio_entrada` (los de la foto). `orden` es el UUID de la orden nueva y tiene que ser su primera operación | `POST /ordenes`, sin pedir la mesa libre (ver abajo) |
| `PEDIR` | `pedido` (UUID) y `lineas` (1 a 30): `uuid`, `producto_id`, `cantidad` (1 a 50), `precio` (el de la foto) y `comentario` | Pedido por lote (ADR-012): cada línea nueva, **entregada** (decisión 10) |
| `PRESTAR_JUEGO` | `linea` (UUID), `juego_id`, `precio` (el de la foto), `cantidad` (1 por defecto) y `comentario` | `POST /ordenes-juegos` |
| `ENTRADA` | `personas` (el total) | `PUT /ordenes/:id/entrada` |
| `QUITAR` | `linea` (`{ "tipo": "producto" \| "juego", "id" }` o `{ "tipo", "uuid" }`) y `cantidad` (unidades a quitar; todas = quitar la línea) | Bajar o quitar un ítem (#43, #44, RF-76) |
| `IMPRIMIR` | `zona` y `lineas` (`linea`, `cantidad`) | Registra la comanda en el historial (RF-15), incluso con la orden cobrada. Con `lineas: []` no crea historial |
| `DESCONTAR` | `descuento` (UUID), `item` opcional (como `linea`, o `{ "tipo": "entrada" }`), `porcentaje` o `monto` y `motivo` | `POST /ordenes/:id/descuento` con "aplicar igual" ya confirmado |
| `QUITAR_DESCUENTO` | `descuento` (id o UUID) | `DELETE /ordenes/:id/descuento/:id`; un canje de Dragomonedas no se quita sin internet |
| `COBRAR` | `cobro` (UUID), `pagos` (como en `POST /ordenes/:id/cobros`, al menos uno) y `cierra` (si la caja cerró la orden con este cobro) | `POST /ordenes/:id/cobros` por monto (la cuenta por ítems sin internet queda para después). Desde la pantalla, #316 |
| `CERRAR_SIN_PAGO` | — | `POST /ordenes/:id/cobros` con `"pagos": []` |
| `LIBERAR_MESA` | — | Borrar una orden vacía (#44) |

**Cómo se aplica:**

* **Idempotente.** Cada operación ya guardada (aplicada o en conflicto) no se vuelve a aplicar: responde con lo que se guardó y `"repetida": true`. El mismo lote otra vez responde `"repetido": true`. Se puede reintentar cuantas veces haga falta, también partido en otros lotes. Una `clave` de lote o de operación ya usada para otro contenido responde **409 `CLAVE_USADA`** (`operacion`: su posición) y **no aplica nada** del lote. Dos subidas a la vez del mismo lote aplican una sola vez.
* **Orden por orden, todo o nada.** Las operaciones se agrupan por orden y cada orden se aplica en una transacción, en el orden de la cola, con los bloqueos de siempre (jornada → orden, o jornada → mesa si la orden es nueva). Si una operación no se puede aplicar, no se aplica ninguna de esa orden: la que falló queda en conflicto con su motivo y las demás con `ORDEN_EN_CONFLICTO`. Las otras órdenes del lote siguen. Las operaciones que lleguen después para una orden en conflicto también quedan en conflicto (`ORDEN_EN_CONFLICTO`) hasta que el administrador reintente o resuelva los conflictos de esa orden en la revisión; lo que llegue después de eso se aplica (si la aplicó en otra orden, en esa; si llega mientras se reintenta, espera a que termine). Un conflicto se guarda con el día bloqueado: si el día se cerró entre que se evaluó la orden y se guardó el conflicto, la orden se vuelve a evaluar y queda `DIA_CERRADO` (#298).
* **La hora** de cada cosa (abrir, pedir, prestar, descontar, cobrar, `cobrada_en`) es `ocurrio_en`, acotada entre la apertura del día y la hora del servidor; si se corrige más de 5 minutos (margen técnico), aviso `HORA_CORREGIDA`.
* **El precio** de cada línea es el de la foto (el que se le dijo al cliente). Si no coincide con el catálogo de ahora, aviso `PRECIO_DISTINTO`; si el producto o juego se agotó o desactivó, aviso `PRODUCTO_NO_DISPONIBLE` o `JUEGO_NO_DISPONIBLE`.
* **La mesa.** Una orden abierta y cobrada entera sin internet se crea ya cobrada, sin ocupar la mesa ni pedir que esté libre (decisión 9). Si quedó abierta, ocupa su mesa; si la mesa se ocupó en el servidor durante el corte, conflicto `MESA_OCUPADA`. ⚠ Sin internet la caja no sabe de reservas: no pregunta si es ese cliente (#49) ni marca su llegada.
* Lo creado sin internet guarda su UUID como `clave` de su fila: la respuesta trae, en `ids`, el id que le tocó a cada UUID, y una operación de un lote siguiente lo encuentra por su UUID.

**Respuesta (200 OK)**, aunque haya conflictos:

```json
{
  "lote": { "id": 4, "clave": "6f1c…", "repetido": false },
  "operaciones": [
    { "clave": "a1…", "tipo": "ABRIR_ORDEN", "orden": "c9…", "orden_id": 120, "estado": "APLICADA",
      "motivo": null, "mensaje": null, "avisos": [], "ids": { "c9…": 120 }, "repetida": false }
  ],
  "resumen": { "aplicadas": 3, "conflictos": 0, "descartadas": 0 }
}
```

**Conflictos** (`estado: "CONFLICTO"`, `motivo`): `DIA_CERRADO`, `DIA_DISTINTO` (el día de la foto ya no es el abierto), `ORDEN_NO_EXISTE`, `ORDEN_BORRADA`, `ORDEN_COBRADA`, `ORDEN_EN_CONFLICTO`, `MESA_NO_EXISTE`, `MESA_OCUPADA`, `PRODUCTO_NO_EXISTE`, `JUEGO_NO_EXISTE`, `ITEM_NO_EXISTE` (la línea no pertenece a la orden), `CANTIDAD_MAYOR`, `DESCUENTO_NO_EXISTE`, `DESCUENTO_CON_CANJE`, `ORDEN_CON_ITEMS`, `ORDEN_CON_COBROS`, `ORDEN_CON_DESCUENTOS`, `CLAVE_USADA` (el UUID de lo que se crea ya existe) y los códigos de las reglas de siempre (`PAGO_SUPERA`, `ITEM_EN_PREPARACION`, `ITEM_PAGADO`, `ITEM_CON_DESCUENTO`, `PAGADO_SUPERA_TOTAL`, `ORDEN_EN_MODO_ENTRADA`...). Los datos del error quedan en `operacion_sin_conexion.resultado`.

**Avisos** (se aplica igual): `PRECIO_DISTINTO`, `PRODUCTO_NO_DISPONIBLE`, `JUEGO_NO_DISPONIBLE`, `MESA_DESACTIVADA`, `HORA_CORREGIDA`, `IMPRESION_ZONA_INVALIDA` (incluye la `zona` normalizada), `IMPRESION_JUEGO` (se omitió un juego), `IMPRESION_LINEA_NO_EXISTE` (incluye la referencia `linea`), `IMPRESION_CLAVE_USADA` (la clave corresponde a otra impresión), `IMPRESO_DE_MAS` (se imprimieron más unidades de las pendientes), `ZONA_DISTINTA` (hay líneas de otra zona), `CAMBIO_DURANTE_EL_CORTE` (otro dispositivo agregó, quitó, descontó o cobró algo en la orden después de la foto; también si cambió la cantidad de una línea que ya estaba, #322. El avance de cocina no cuenta) y `QUEDO_SALDO` (la caja la cerró, con `cierra` o `CERRAR_SIN_PAGO`, y en el servidor quedó saldo: la orden sigue abierta con lo que falta).

**Errores** (no se aplica nada): **400** `LOTE_INVALIDO` (con `operacion` si es de una operación) o `SESION_INVALIDA` (firma que no es del servidor, sesión de la PWA, empleado sin `sin_conexion.usar`); **409** `CLAVE_USADA`; **413** si el cuerpo pasa de 1 MB (#576; límite técnico, el mismo `client_max_body_size` de Nginx). Las demás rutas con cuerpo JSON aceptan hasta 100 KB, salvo las que dicen otro límite. La sesión y el permiso se comprueban antes de leer el cuerpo.

### Revisión de conflictos y avisos (#298)

Lo que la caja subió y no se pudo aplicar (`CONFLICTO`) o se aplicó con avisos lo revisa el administrador (ADR-016, decisiones 11 y 16). Las tres rutas requieren `sin_conexion.resolver` (solo ADMIN, RN-17; ⚠ valor de prueba, P-53): **401** sin sesión válida y **403** sin permiso.

**Resolver** es: corregir en la caja de siempre lo que haga falta (cobrar, quitar, descontar, abrir la orden en otra mesa) y dejar una nota con lo que se hizo. Un conflicto pasa a `DESCARTADA` (el sistema no lo aplica); una operación aplicada con avisos sigue `APLICADA` y queda revisada. Las dos guardan `resuelta_por`, `resuelta_en` y `nota_resolucion`. Nada se borra.

**Reintentar** (#302) es volver a aplicar lo que registró la caja, después de arreglar la causa: por ejemplo, reabrir el día (`DIA_CERRADO`) o, si la mesa se ocupó (`MESA_OCUPADA`), elegir otra mesa u otra orden abierta.

#### GET `/api/v1/sin-conexion/revision`

* **Query:** `estado` = `pendientes` (por defecto: los conflictos y las operaciones aplicadas con avisos sin revisar) o `resueltas` (lo resuelto con una nota y lo aplicado al reintentar sin avisos que revisar, lo más reciente primero). Otro valor: **400**. Hasta 500 operaciones (límite técnico; `hay_mas` avisa si hay más).
* **Respuesta (200 OK):**

```json
{
  "estado": "pendientes",
  "jornada_abierta": { "id": 12, "fecha": "2026-12-17" },
  "pendientes": { "conflictos": 2, "avisos": 1 },
  "hay_mas": false,
  "ordenes": [
    {
      "orden": "c9…", "orden_id": null, "mesa": { "id": 3, "nombre": "Mesa 3", "numero": 3 },
      "conflictos": 2, "bloquea_cierre": true, "puede_elegir_destino": true,
      "operaciones": [
        { "id": 41, "clave": "a1…", "tipo": "ABRIR_ORDEN", "estado": "CONFLICTO", "motivo": "MESA_OCUPADA",
          "mensaje": "La mesa se ocupó en el servidor durante el corte.", "avisos": [],
          "datos": { "mesa_id": 3, "modo_juegos": "TAMANO", "precio_entrada": null }, "resultado": null,
          "ocurrio_en": "2026-12-17T23:05:10.000Z", "aplicada_con_hora": null, "bloquea_cierre": true,
          "lote": { "id": 4, "dispositivo": "Caja", "subido_en": "…", "jornada": { "id": 12, "fecha": "2026-12-17" },
                    "sesion": { "id": 3, "nombre": "…" }, "subido_por": { "id": 2, "nombre": "…" } },
          "resuelta_por": null, "resuelta_en": null, "nota_resolucion": null,
          "reintentada_por": null, "reintentada_en": null, "destino": null }
      ]
    }
  ],
  "destinos": {
    "ordenes": [{ "id": 120, "total": 20, "mesa": { "id": 3, "nombre": "Mesa 3", "numero": 3 } }],
    "mesas": [{ "id": 8, "nombre": "Mesa 8", "numero": 8, "piso": "Planta baja" }]
  },
  "nombres": { "productos": { "7": "Café" }, "juegos": {} }
}
```

* Las operaciones van **agrupadas por orden** (`orden` es la orden como la nombró la caja: el id del servidor o el UUID de una orden abierta sin internet), porque una orden se aplica entera o nada. En `pendientes`, primero las órdenes que no dejan cerrar el día, después los demás conflictos y al final las que solo tienen avisos.
* `datos` es lo que mandó la caja, ya validado: los precios y montos van en **centavos**. `nombres` trae el nombre de los productos y juegos de esos datos.
* `bloquea_cierre`: el conflicto es de un lote de la jornada abierta, así que no deja cerrar el día. Un conflicto de un lote de otro día (por ejemplo `DIA_DISTINTO`) se ve y se resuelve igual, pero no bloquea el cierre del día abierto.
* `pendientes` cuenta todo lo pendiente, aunque la lista se corte.
* `puede_elegir_destino` (#302): la orden se puede aplicar en otra mesa u orden. `destinos` trae las órdenes abiertas y las mesas libres de ese momento, o `null` si ninguna orden de la lista lo necesita.
* `reintentada_por`, `reintentada_en` y `destino` (`{ "orden_id": 120, "mesa": {…} }`, con `orden_id: null` si se eligió una mesa): el último reintento, haya funcionado o no. Una operación aplicada al reintentar conserva en `motivo` el del conflicto que tuvo.

#### POST `/api/v1/sin-conexion/revision/resolver`

* **Cuerpo:** `{ "operaciones": [41, 42], "nota": "La mesa 3 estaba ocupada: se cobró en la orden 120 desde la caja." }`. De 1 a 200 ids (límite técnico). La nota es obligatoria, de hasta 255 caracteres (se quitan los espacios de los lados). La pantalla manda las operaciones pendientes de una orden juntas.
* **Todo o nada:** si una operación no se puede resolver, no se resuelve ninguna.
* **Respuesta (200 OK):** `{ "resueltas": 2 }`.
* **Errores:** **400** sin operaciones, con ids inválidos o sin nota; **404** `NO_EXISTE` (`operaciones`: los ids que no existen); **409** `YA_RESUELTA` (`operaciones`: las que ya se resolvieron; dos administradores a la vez: el segundo recibe 409 y no pisa la nota del primero) o `SIN_NADA_QUE_REVISAR` (una operación aplicada sin avisos).
* Después de resolver los conflictos de una orden, una subida siguiente de esa orden ya no queda en `ORDEN_EN_CONFLICTO`: se aplica con las reglas de siempre.

#### POST `/api/v1/sin-conexion/revision/reintentar` (#302)

Vuelve a aplicar **todas** las operaciones en conflicto de una orden, también las de otros lotes, en el orden de la cola.

* **Cuerpo:** `{ "orden": "c9…" }` (la `orden` de la revisión, como texto) y, opcional, `destino`: `{ "mesa_id": 8 }` (abrirla en otra mesa libre) o `{ "orden_id": 120 }` (agregar lo de la caja a otra orden abierta). Sin `destino`, donde decía la caja. El destino solo se acepta si la caja abrió la orden y quedó en conflicto por `MESA_OCUPADA` (o si ya se había elegido un destino y ahí tampoco entró).
* **Con las reglas de la subida:** la hora y los precios de la caja, a nombre de quien tenía la sesión en cada lote, y **todo o nada**. Lo que registró la caja (`datos`) no cambia: la elección, quién y cuándo se guardan aparte.
* **Respuesta (200 OK)**, aunque siga en conflicto (como la subida):

```json
{ "orden": "c9…", "estado": "APLICADA", "orden_id": 121, "motivo": null, "mensaje": null, "operaciones": 3, "avisos": 1 }
```

  Con `"estado": "CONFLICTO"` no se aplicó nada: `motivo` y `mensaje` dicen por qué, y quedan guardados en lugar de los anteriores. `avisos`: cuántas operaciones aplicadas quedaron con avisos por revisar.
* **En otra orden** (`destino.orden_id`), ⚠ valores de prueba (P-53):
  * lo pedido entra en **líneas nuevas**: no se suma a las que la orden ya tenía;
  * `ENTRADA_YA_CARGADA`: la orden elegida ya tiene entradas. No se suman ni se reemplazan, porque no se sabe si son las mismas personas;
  * `PRECIO_DE_ENTRADA_DISTINTO`: la orden elegida cobra la entrada a otro precio que el que la caja le dijo al cliente;
  * `DESCUENTO_EN_OTRA_ORDEN`: un descuento de un porcentaje de toda la cuenta descontaría también lo que esa orden ya tenía. Un monto, o el descuento de un ítem, sí se aplican;
  * `LIBERAR_OTRA_ORDEN`: la caja liberó la mesa de su orden, no la de la elegida.

  Con cualquiera de estos conflictos se puede elegir una mesa libre, o corregir a mano y resolver con una nota. Lo que la caja suba después de esa orden va a la orden elegida. No se avisa `CAMBIO_DURANTE_EL_CORTE`: quien eligió ya vio que la orden tenía otras cosas.
* **Dos a la vez:** dos reintentos de la misma orden, o un reintento y una subida o una resolución, aplican una sola vez.
* **Errores** (no cambia nada): **400** `orden` o `destino` inválidos; **404** `NO_EXISTE` (la caja no subió esa orden, o no existe la mesa u orden elegida); **409** `SIN_CONFLICTOS` (ya se aplicó o se resolvió), `DESTINO_NO_CORRESPONDE` o `MESA_DESACTIVADA` (la mesa elegida o su piso).

## 1. Módulo de Autenticación (`/api/v1/auth`)

Maneja el control de acceso inicial al sistema para todo el personal.

### Iniciar Sesión

* **Ruta:** `POST /api/v1/auth/login`
* **Acceso:** Público (Sin Token)
* **Cuerpo de la Solicitud (JSON):**
```json
{
  "ci": "1234567",
  "contrasenia": "password123"
}

```

* **Formato de las credenciales (#193):** `ci` y `contrasenia` tienen que ser texto, la CI de hasta **20 caracteres** (sin contar espacios; si solo hay espacios, falta la CI) y la contraseña de hasta **72 bytes** (bcrypt no usa más). Si no, responde **400** sin consultar la base ni comparar la contraseña, y no cuenta como intento fallido. Vale también para toda firma con CI y contraseña (abrir, cerrar y reabrir el día, confirmar y anular asistencias).
* **CI escrita distinto (#571):** la CI se compara sin espacios y en mayúsculas, aquí y en toda firma: `1234567lp` y `1234567 LP ` entran como `1234567LP`, y sus intentos fallidos se suman en la misma cuenta.
* `aplicacion` (opcional, #200): `"pedidos"` pide la sesión de la **PWA del personal**. El token lleva `alcance: "pedidos"` y esa sesión solo puede usar los permisos del rol que están en el alcance (la lista está en [permisos.md](permisos.md#alcance-de-sesión-200)): **no cobra, no anula cobros y no abre, cierra ni reabre el día**, aunque el rol pueda en la caja; lo que queda fuera del alcance responde 403 `FUERA_DE_LA_APLICACION`. Sin `aplicacion`, es la sesión de la web, sin alcance, como siempre. Cualquier otro valor (otro texto, un número) responde **400** sin mirar las credenciales.


* **Respuesta Exitosa (200 OK):**
```json
{
  "message": "Login exitoso",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "empleado": {
    "id": 1,
    "nombre": "Marcelo Quiroga",
    "rol": "ADMIN",
    "ci": "1234567"
  },
  "alcance": null,
  "permisos": ["catalogo.ver", "catalogo.gestionar", "..."]
}

```

* `alcance` (#200): `null` en la sesión de la web, `"pedidos"` en la de la PWA.
* `permisos`: los permisos del usuario según su rol (el ADMIN tiene todos, RN-17), para que la interfaz sepa qué mostrar (#25), ya recortados por el alcance si la sesión es de la PWA (#200). No van dentro del token: el servidor los calcula en cada petición.

* **Cookie de dispositivo (#303):** la respuesta 200 trae `Set-Cookie: drg_dispositivo=…` (`HttpOnly`, `SameSite=Strict`, `Path=/api/v1`, 30 días ⚠). No autentica: solo hace que los fallos de ese navegador se cuenten aparte de los de su IP. El navegador la guarda y la manda solo; un cliente que no la mande funciona igual, con los límites por IP.

* **Límite de intentos (#174, #303):** solo cuentan los intentos **fallidos**. Con credenciales incorrectas responde 401; cuando un origen, una CI desde un origen o una CI (desde todos los orígenes) agotó sus intentos, responde **429** con la cabecera `Retry-After` (segundos) y `codigo: "DEMASIADOS_INTENTOS"`, **sin comprobar la contraseña** (aunque sea la correcta). Lo mismo vale para toda firma con CI y contraseña: abrir, cerrar y reabrir el día, aprobar y anular asistencias y registrar la llegada. Los intentos fallidos se comparten entre el login y las firmas. ⚠ Valores de prueba, pendientes de definir con el dueño:

| Contador | Máximo de fallos | Ventana |
|----------|------------------|---------|
| Por origen (cualquier CI) | 20 | 15 min |
| Por CI y origen | 5 | 15 min |
| Por CI y origen (espera creciente) | 15 | 24 h |
| Por CI (todos los orígenes) | 30 | 1 h |

  El **origen** es el dispositivo, si trae una cookie válida, o la IP. El contador por CI y origen se borra con un inicio correcto. Los contadores viven en memoria: un reinicio del servidor los borra.

### Cerrar Sesión (Logout)

* **Ruta:** `POST /api/v1/auth/logout` (#191)
* **Acceso:** Autenticado (Cualquier Rol). Sin cuerpo.
* Cierra **en el servidor** las sesiones de ese empleado en la aplicación desde la que sale: la web (caja y panel) o la PWA del personal. La otra aplicación sigue abierta. Si el empleado tenía la misma aplicación abierta en dos equipos, se cierra en los dos.
* **Respuesta Exitosa (200 OK):** `{ "message": "Sesión cerrada." }`
* **401** si la sesión ya no valía.

### Cuándo deja de valer un token

Toda ruta con sesión responde **401** con `WWW-Authenticate: Bearer error="invalid_token"` y el motivo en `message`:

| Caso | `message` |
|------|-----------|
| Venció (`JWT_EXPIRATION`) | *"La sesión venció…"* |
| Se cerró con `POST /auth/logout`, el administrador cambió la contraseña, o el empleado fue desactivado y reactivado (#191). También los tokens emitidos antes de #191 | *"La sesión se cerró o la contraseña cambió…"* |
| El empleado está desactivado o ya no existe (#60) | *"La sesión ya no es válida…"* |
| Firma, formato o algoritmo incorrectos | *"Token inválido…"* |

---

## 2. Módulo de Empleados (`/api/v1/empleados`)

Gestión de perfiles de usuarios y personal del restaurante. Todas las rutas de este módulo requieren token JWT en la cabecera (`Authorization: Bearer <token>`).

### Obtener Perfil del Usuario Autenticado

* **Ruta:** `GET /api/v1/empleados/perfil`
* **Acceso:** Autenticado (Cualquier Rol)
* Los datos (`id`, `nombre`, `ci`, `rol`) y los `permisos` salen de la base, no del token (#60): si el administrador le cambió el rol, aquí ya sale el nuevo. La web lo usa para actualizar el menú. `empleado.alcance` es el de la sesión (`null` en la web, `"pedidos"` en la PWA, #200), y los `permisos` vienen recortados por él.
* **Respuesta Exitosa (200 OK):**
```json
{
  "message": "Perfil obtenido",
  "empleado": {
    "id": 1,
    "nombre": "Marcelo Quiroga",
    "rol": "ADMIN",
    "ci": "1234567",
    "alcance": null
  },
  "permisos": ["catalogo.ver", "catalogo.gestionar", "..."]
}

```



### Listar Todos los Empleados

* **Ruta:** `GET /api/v1/empleados`
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO` (permiso `asistencia.registrar`: la pantalla de asistencia lista a los empleados; el mesero, desde #25 por RN-16)
* **Parámetros Query (Opcional):** `?activo=true` (Para filtrar solo personal vigente)
* **Respuesta Exitosa (200 OK):**
```json
[
  {
    "id": 1,
    "nombre": "Marcelo Quiroga",
    "rol": "ADMIN",
    "ci": "1234567",
    "activo": true,
    "Horarios": [
      { "id": 2, "dia": "LUNES", "hora_entrada": "08:00:00", "hora_salida": "16:00:00" }
    ]
  }
]

```



### Crear Nuevo Empleado

* **Ruta:** `POST /api/v1/empleados`
* **Acceso:** `ADMIN`
* **Cuerpo de la Solicitud (JSON):**
```json
{
  "nombre": "Carlos Mendoza",
  "ci": "7654321",
  "contrasenia": "una-clave-de-ejemplo",
  "rol": "CAJERO"
}

```

* `rol`: `ADMIN`, `CAJERO`, `MESERO`, `COCINA` o `CAFETERIA` (los dos últimos desde #200), escrito así (#109). Cualquier otro valor, incluido el texto vacío, responde **400** y no crea el empleado.
* `activo` (opcional): `true` o `false`; sin él se crea activo. Otro valor, **400**. Quien se crea desactivado no puede entrar hasta que se lo active.
* `autoriza_asistencias` (opcional, RF-43, #331, [ADR-017](adr/017-permiso-por-empleado.md)), al crear y al editar: `true` o `false` da o quita el permiso `asistencia.aprobar` a ese empleado; `null` (por defecto) es lo que diga su rol. Otro valor, **400**. Al `ADMIN` no le cambia nada. `GET /empleados` también lo devuelve.
* `contrasenia` (RF-73, #190), al crear y al editar: texto de al menos **8 caracteres** y hasta 72 bytes (bcrypt no usa más). No puede ser igual a la CI (sin contar espacios ni mayúsculas) ni la pública del seed. Si no cumple, **400** con el motivo y no se guarda nada. Solo la cambia el `ADMIN`: no hay ruta para que el empleado cambie la suya.
* `direccion` (opcional, hasta 255 caracteres) se guarda desde #28; antes se descartaba (C3). Largos máximos: `nombre` 100, `ci` 20, `telefono` 20 y `correo` 100 (si no, 400).
* Formatos (#60), al crear y al editar: `ci` se guarda **normalizado**, como el de los clientes: sin espacios (ni en los bordes ni en medio) y en mayúsculas (`" 7654321 lp "` se guarda `"7654321LP"`, #571). Es único: repetirlo, aunque se escriba distinto, responde **400**; lo garantiza la base (índice `empleado_ci_unico`), también con dos pedidos a la vez. Solo espacios, **400**. `telefono` (opcional) se guarda normalizado con la misma regla que el de los clientes: solo dígitos, sin separadores ni el prefijo `591`, de 7 a 15 dígitos (si no, **400**). `correo` (opcional) tiene que ser un correo válido (si no, **400**). Un `telefono` o `correo` vacío se guarda como `null`.

* **Respuesta Exitosa (201 Created):**
```json
{
  "id": 2,
  "nombre": "Carlos Mendoza",
  "ci": "7654321",
  "rol": "CAJERO",
  "activo": true,
  "updatedAt": "2026-05-27T18:00:00.000Z",
  "createdAt": "2026-05-27T18:00:00.000Z"
}

```



### Actualizar Empleado

* **Ruta:** `PUT /api/v1/empleados/:id`
* **Acceso:** `ADMIN`
* **Cuerpo de la Solicitud (JSON):**
```json
{
  "nombre": "Carlos Mendoza Campos",
  "activo": false
}

```

* Solo se cambian los campos que vienen en el cuerpo. Una `contrasenia` vacía no cambia la actual ni la revisa (una anterior a la regla de 8 caracteres sigue sirviendo hasta que el administrador la cambie). Si viene `horarios`, reemplaza la agenda completa. Una lista vacía quita todos los días. Las asistencias conservan la entrada original aunque se cambie o quite el día. Solo se puede registrar una llegada con el ID vigente que devuelve el listado.
* Tanto al crear como al actualizar se puede enviar `"horarios": [{"dia":"LUNES","hora_entrada":"05:00","hora_salida":"13:00"}]`. Cada día de la semana aparece una sola vez. Ambas horas son obligatorias en formato de 24 horas (HH:MM o HH:MM:SS). Un día inválido o repetido, una hora inválida o una salida anterior o igual a la entrada devuelve **400** sin guardar cambios. Los horarios antiguos pueden tener `hora_salida: null`.
* `rol` (si viene): `ADMIN`, `CAJERO` o `MESERO`; otro valor → **400** (#109). `activo` (si viene): `true` o `false`; otro valor → **400**.
* `ci`, `telefono` y `correo`: los mismos formatos que al crear (#60). El `telefono` solo se revisa si cambia, para que un número guardado antes con otro formato no impida editar lo demás.
* Desactivar a un empleado o cambiarle el rol se aplica a su sesión abierta desde su siguiente petición (#60). Cambiarle la contraseña o desactivarlo **cierra sus sesiones** de la web y de la PWA (#191): si el administrador cambia la suya, vuelve al login.
* **409** si el cambio le quita el rol `ADMIN` o desactiva al **último administrador activo** (RN-18, #109). No se guarda ningún cambio.
* **404** si el empleado no existe.


* **Respuesta Exitosa (200 OK):**
```json
{
  "id": 2,
  "nombre": "Carlos Mendoza Campos",
  "ci": "7654321",
  "rol": "CAJERO",
  "activo": false
}

```



---

## 3. Módulo de Asistencias (`/api/v1/asistencias`)

Monitoreo de asistencia diaria y control de penalizaciones por atrasos. Requiere token JWT en la cabecera.

### Obtener Asistencias Registradas Hoy

* **Ruta:** `GET /api/v1/asistencias/hoy`
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO` (permiso `asistencia.registrar`; el mesero, desde #25 por RN-16)
* **`minutos`:** el atraso en minutos completos frente a la hora de entrada, calculado por el servidor (RN-01). Es `0` si llegó a tiempo y en un permiso o una falta.
* **Respuesta Exitosa (200 OK):**
```json
[
  {
    "id": 15,
    "estado": "PRESENTE",
    "aprobado": false,
    "fecha_hora_llegada": "2026-05-27T12:05:23.000Z",
    "Empleado": {
      "id": 3,
      "nombre": "Juan Pérez",
      "rol": "MESERO",
      "ci": "8888888"
    },
    "Horario": {
      "hora_entrada": "12:00:00"
    },
    "DescuentoAtraso": null,
    "minutos": 5
  }
]

```



### Registrar una Nueva Asistencia

* **Ruta:** `POST /api/v1/asistencias`
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO` (permiso `asistencia.registrar`; el mesero, desde #25 por RN-16)
* **Con un toque (RF-43, #335):** alcanza la sesión de la pantalla; no se piden el CI ni la contraseña del empleado (de #30 a #335, sí). El control es la confirmación: queda pendiente hasta que firma alguien con `asistencia.aprobar`.
* **`estado`:** `PRESENTE` (llegó) o `PERMISO`. Una `FALTA` no se registra a mano (400): la pone el sistema al [cerrar el día](#cerrar-el-día).
* **Una por día (RN-10, A1):** una segunda llegada del mismo empleado el mismo día (en hora de Bolivia) responde **`409`** *"El empleado ya registró su llegada hoy."*. Lo garantiza un índice único en la base, también con pedidos simultáneos. Las anuladas no cuentan.
* **Cuerpo de la Solicitud (JSON):**
```json
{
  "empleado_id": 3,
  "horario_id": 2,
  "estado": "PRESENTE"
}

```


* **Respuesta Exitosa (201 Created):**
```json
{
  "message": "Asistencia grabada con éxito.",
  "data": {
    "id": 15,
    "empleado_id": 3,
    "horario_id": 2,
    "estado": "PRESENTE",
    "fecha_hora_llegada": "2026-11-25T14:12:30.000Z",
    "descuento_id": 1,
    "aprobado": false
  },
  "atraso": { "minutos": 12, "segundos": 750, "descuento_porcentual": 10, "descuento_monto": 0 }
}

```

* **Errores:** `400` si falta `empleado_id` o `estado`, si el estado no es uno de esos dos, si el empleado está inactivo, si falta `horario_id` (*"El empleado no tiene un horario para hoy…"*; antes 500, T11), si el horario no existe o es de otro empleado (#28) o si el horario es de otro día de la semana (*"El horario indicado es del LUNES, no de hoy."*, #29). Una llegada sin horario se rechaza porque sin la hora de entrada no se puede calcular el atraso (RN-01).
* **Atraso y descuento (RN-01, #29):** los calcula el **servidor**. La hora de llegada es la del servidor, en hora de Bolivia; el atraso se mide contra `hora_entrada` del horario de hoy y se trunca al segundo (llegar antes o a la hora es 0). El descuento es el tramo vigente con el mayor umbral alcanzado (**inclusive**), y puede ser un porcentaje del pago del día (`descuento_porcentual`) o un monto fijo en Bs (`descuento_monto`); el otro queda en 0. Un `PERMISO` no se mide como atraso y lleva el descuento configurado para los permisos (0). Los valores se cambian en [Descuentos de Asistencia](#descuentos-de-asistencia-335) y cada registro conserva el suyo. Si el body trae `descuento_id`, **se ignora** (antes se guardaba el que mandaba el navegador, A6). `atraso` devuelve el resultado para que el frontend lo muestre.

### Confirmar las Llegadas

* **Ruta:** `POST /api/v1/asistencias/confirmar` (#331, RF-43). Reemplaza a `PUT /asistencias/:id/aprobar`, que confirmaba de a una.
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO` (permiso `asistencia.registrar`): la sesión solo presta la pantalla. **Quien firma** tiene que tener `asistencia.aprobar`, por su rol o por su excepción.
* **Qué hace:** confirma **todas** las llegadas pendientes, desde la fecha del día abierto (las mismas que avisa el cierre; sin un día abierto, las de hoy), y guarda `aprobada_por` y `aprobada_en`. ⚠ Incluye la de quien firma: si no debería, está pendiente de definir con el dueño.
* **Cuerpo de la Solicitud (JSON):** `{ "ci": "2345678LP", "contrasenia": "..." }`
* **Respuesta Exitosa (200 OK):** sin pendientes, `confirmadas` llega vacía.
```json
{
  "message": "Llegadas confirmadas.",
  "confirmadas": [
    { "id": 15, "estado": "PRESENTE", "fecha_hora_llegada": "2026-12-23T18:05:23.000Z", "empleado": { "id": 3, "nombre": "Juan Pérez" } }
  ]
}
```
* **Errores:** `400` si falta el CI o la contraseña; **`403`** si la firma no sirve o esa persona no tiene el permiso (no 401: la sesión de la caja sigue valiendo, #26).

### Quitar o Restaurar un Descuento

* **Ruta:** `PUT /api/v1/asistencias/:id/descuento` (#331, RF-44)
* **Acceso:** `ADMIN` (permiso `asistencia.quitar_descuento`)
* **Cuerpo de la Solicitud (JSON):** `{ "quitado": true }` para quitarlo o `{ "quitado": false }` para restaurarlo. Repetirlo no cambia nada.
* **Respuesta Exitosa (200 OK):** `{ "id": 15, "descuento_quitado": true }`. Deja de sumar en el reporte mensual y en el sueldo neto. Quedan guardados quién lo quitó y cuándo.
* **Errores:** `400` si `quitado` no es `true` ni `false`, o el id no es válido; `404` si no existe o está anulada; `409` si no tiene descuento.

### Anular Registro de Asistencia

* **Ruta:** `DELETE /api/v1/asistencias/:id`
* **Acceso:** `ADMIN`, `CAJERO` (permiso `asistencia.aprobar`)
* **Qué hace (RN-09, #30):** **anula sin borrar**: borrado lógico (`deletedAt`) y `anulada_por` con quién la anuló. La asistencia deja de aparecer en `GET /hoy`, el empleado vuelve a la lista de turnos y puede registrar su llegada otra vez. Antes era un borrado físico (A4).
* **Cuerpo:** solo si la asistencia **ya está confirmada**: la firma de alguien con el permiso `asistencia.aprobar` (queda como `anulada_por`). Sin confirmar, no hace falta cuerpo (`anulada_por` = quien hace la petición).
```json
{
  "ci": "1234567",
  "contrasenia": "password_admin"
}
```
* **Respuesta Exitosa (200 OK):**
```json
{
  "message": "Asistencia anulada, empleado regresado a turnos."
}
```
* **Errores:** `400` si está confirmada y falta la firma (también si la confirman mientras se anula); **`403`** si la firma no sirve (contraseña incorrecta o sin `asistencia.aprobar`); `404` si no existe o ya estaba anulada.


## 4. Módulo de Productos (`/api/v1/productos`)

Gestión del catálogo de comidas, bebidas y consumibles del establecimiento. Requiere token JWT en la cabecera (`Authorization: Bearer <token>`).

### POST `/api/v1/fotos` (foto de un producto o de un juego)

Con JWT y permiso `catalogo.gestionar`. Enviar un solo archivo en el campo `foto` de `multipart/form-data`. Se comprueba la firma de JPG, PNG o WebP. Responde 400 si falta el archivo, sobran campos o el formato no es válido, 413 si supera 2 MB, 401 sin sesión y 403 sin permiso.

Con 201 devuelve `{ "imagen": "/fotos/<uuid>.<ext>" }`. Enviar esa ruta en `imagen` al crear o editar el producto o juego. Al editar sin cambiar la foto se omite el campo. La lectura por `GET /fotos/<uuid>.<ext>` es pública, con caché inmutable de un año. Cada subida genera una ruta nueva y conserva las anteriores.

### Listar Todos los Productos

* **Ruta:** `GET /api/v1/productos`
* **Acceso:** Autenticado (`ADMIN`, `CAJERO`, `MESERO`)
* **Respuesta Exitosa (200 OK):**
```json
[
  {
    "id": 1,
    "nombre": "Hamburguesa Dragón",
    "zona": "COCINA",
    "precio": "35.00",
    "activado": true,
    "estado": true,
    "imagen": "hamburguesa_dragon.png"
  }
]

```



### Obtener Producto por ID

* **Ruta:** `GET /api/v1/productos/:id`
* **Acceso:** Autenticado (`ADMIN`, `CAJERO`, `MESERO`)
* **Respuesta Exitosa (200 OK):**
```json
{
  "id": 1,
  "nombre": "Hamburguesa Dragón",
  "zona": "COCINA",
  "precio": "35.00",
  "activado": true,
  "estado": true,
  "imagen": "hamburguesa_dragon.png"
}

```



### Crear Nuevo Producto

* **Ruta:** `POST /api/v1/productos`
* **Precio (#52).** Es obligatorio al crear y se valida igual al editar y al importar por Excel. Se acepta un número o texto decimal de 0 a 99999999.99 (capacidad de `DECIMAL(10, 2)`), con 2 decimales como máximo: `10.555` devuelve **400** en lugar de guardarse redondeado (#584). Un valor vacío, nulo o inválido devuelve **400**. Con precio 0 y los demás datos válidos se responde **201**. ⚠ Pendiente de confirmar con el dueño si se permiten productos y juegos a precio cero.
* **409 Conflict (RF-34):** otro producto activo tiene el mismo nombre, la misma zona y al menos una categoría en común. Los nombres se comparan sin mayúsculas, sin tildes (también la de la ñ) y sin espacios (#273): `Té frío`, `TE FRIO` y `Tefrío` son el mismo nombre. Un producto agotado sigue contando. Los desactivados y los eliminados no cuentan.
* **Pedidos simultáneos (#273):** el alta, la edición y la importación toman un bloqueo de PostgreSQL por zona + nombre comparable antes de validar. Dos altas iguales a la vez (por ejemplo, un doble clic en Guardar) se atienden una detrás de otra: la primera responde **201** y la segunda **409**. No hay un índice único porque la regla depende de las categorías.
* **Acceso:** `ADMIN`
* **Zona (#32):** obligatoria y de una lista cerrada: **`COCINA`** o **`CAFETERIA`** (RF-14; la lista está en `config/zonasProducto.js` y la base tiene el `CHECK producto_zona_valida`). Se guarda normalizada: `"cocina"` o `" Cafetería "` quedan como `COCINA` y `CAFETERIA`. Cualquier otro valor (`Barra`, `Postres`, vacío) o sin zona → `400` *"La zona tiene que ser COCINA o CAFETERIA."*. Lo mismo al editar (`PUT`). Antes se aceptaba cualquier texto y el producto no aparecía en ninguna pestaña del POS (P1).
* **Cuerpo de la Solicitud (JSON):**
```json
{
  "nombre": "Papas Fritas Medianas",
  "zona": "COCINA",
  "precio": 15.00,
  "imagen": "papas_medianas.png",
  "categorias": [1, 3]
}

```

* Al crear solo se aceptan los campos de este cuerpo, además de `descripcion` y `activado`; los demás se ignoran, también `estado` (#584).
* `categorias` (opcional): ids de categorías. El producto y sus categorías se guardan en una sola transacción: si una categoría no existe responde **400** y no se crea el producto (#78). Un id repetido se guarda una sola vez.
* Las categorías tienen que ser de **tipo `PRODUCTO`** (#216): una de juegos responde **400** *"La categoría "Cooperativo" es de juegos: un producto solo puede tener categorías de productos."* y no se crea el producto. Lo mismo al editar.
* `descripcion` (opcional, #216, RF-68): texto para el menú de la landing (por ejemplo, los ingredientes), hasta 1000 caracteres; más → **400**. Un texto vacío se guarda como `null`. Se puede cambiar con `PUT`. Las respuestas de productos la traen (`null` si no tiene).


* **Respuesta Exitosa (201 Created):**
```json
{
  "id": 5,
  "nombre": "Papas Fritas Medianas",
  "zona": "COCINA",
  "precio": "15.00",
  "activado": true,
  "estado": true,
  "imagen": "papas_medianas.png",
  "createdAt": "2026-05-27T18:10:00.000Z"
}

```



### Actualizar Producto

* **Ruta:** `PUT /api/v1/productos/:id`
* Solo se editan `nombre`, `zona`, `precio`, `imagen`, `descripcion`, `activado` y `categorias`. Los demás campos se ignoran. Para cambiar `estado` se usa la ruta de disponibilidad.
* **409 Conflict (RF-34):** se aplica la misma regla de duplicados que al crear, también al reactivar. Se excluye el propio producto y, si se omite `categorias`, se comparan sus categorías actuales.
* **Cuándo se valida (#273):** solo si el cambio puede crear un duplicado nuevo: el producto queda activo y se reactivó, cambió su nombre comparable o su zona, o ganó una categoría. Enviar los mismos datos que ya tiene (el formulario del admin manda todos los campos) o cambiar solo el precio, la imagen o la descripción responde **200** aunque la base ya tuviera un duplicado de antes de #55.
* **Acceso:** `ADMIN`
* **Cuerpo de la Solicitud (JSON):**
```json
{
  "precio": 18.00,
  "activado": false,
  "categorias": [3]
}

```

* `categorias` (opcional): si viene, **reemplaza** las categorías del producto por exactamente las de la lista (`[]` las quita todas); si no viene, no se tocan. Se puede conservar, agregar, quitar y volver a asignar una categoría (#78).
* Todo se guarda en una transacción: si una categoría no existe responde **400** y el producto queda como estaba (datos y categorías).


* **Respuesta Exitosa (200 OK):**
```json
{
  "id": 5,
  "nombre": "Papas Fritas Medianas",
  "zona": "COCINA",
  "precio": "18.00",
  "activado": false,
  "estado": true
}

```



### Eliminar Producto (Borrado Lógico)

* **Ruta:** `DELETE /api/v1/productos/:id`
* **Acceso:** `ADMIN`
* **Respuesta Exitosa (200 OK):**
```json
{
  "message": "Mesa eliminada."
}

```



### Marcar o desmarcar un producto agotado (#53, RF-33)

* `PUT /api/v1/productos/:id/disponibilidad` requiere `productos.disponibilidad` (solo ADMIN).
* Cuerpo `{ "disponible": false }` para marcarlo agotado o `true` para reponerlo. Devuelve el producto actualizado (200). Cambia `estado` sin modificar `activado`.
* Responde 400 si falta el booleano, 403 sin permiso y 404 si el producto no existe.
* El POS omite los agotados. Agregarlos a una orden o aumentar su cantidad devuelve 409, también en pedidos por lote (`PRODUCTO_AGOTADO`).
* Lo mismo con un producto desactivado (`activado: false`), por si la pantalla tiene el catálogo viejo: 409, y `PRODUCTO_DESACTIVADO` en los pedidos por lote (#563). Lo que sube la caja sin internet entra igual, con aviso.

---

## 5. Módulo de Juegos (`/api/v1/juegos`)

Administración de la ludoteca disponible para préstamo y consumo en salón.

**Precio por tamaño (#37, RF-57, ADR-007).** Un juego no tiene precio propio: tiene un **tamaño** (`tamano_id`) y el precio del préstamo es el de su tamaño. Las respuestas traen el tamaño (`tamano`: `id`, `nombre`, `precio`, `color`, `activo`) y siguen trayendo `precio`, que ahora es **de solo lectura**: es `tamano.precio`. Los tamaños se administran en [Tamaños de juego](#tamaños-de-juego-apiv1tamanos-juego), al final de este módulo.

**Campos de la landing (#216, RF-37).** Todos opcionales, en `POST` y `PUT`, y las respuestas los traen (`null` si no tienen):

| Campo | Qué es | Regla (400 si no se cumple) |
|-------|--------|-----------------------------|
| `enlace` | Enlace a las reglas | URL absoluta HTTP o HTTPS de hasta 255 caracteres. Vacío o `null` lo borra. Omitirlo en `PUT` conserva el valor |
| `descripcion` | Texto para la ficha del juego en la landing | Hasta 1000 caracteres |
| `dificultad` | Qué tan difícil es | `FACIL`, `MEDIO`, `MEDIO_DIFICIL` o `DIFICIL` (las de la landing). Se guarda normalizada: `"Medio-difícil"` → `MEDIO_DIFICIL`. `null` o `""` = por confirmar |
| `edad_minima` | Edad mínima recomendada, en años | Entero de 0 a 99 (`"8+"` → 400) |
| `tiempo_partida_min` | Duración mínima de una partida, en minutos | Entero ≥ 1 y no mayor que `tiempo_partida`, que pasa a ser el **máximo**. También responde 400 un `PUT` que baja `tiempo_partida` por debajo del mínimo guardado |

Un texto vacío en cualquiera de ellos se guarda como `null`. Las categorías de un juego (`Categoria`) traen su `tipo`, y tienen que ser de **tipo `JUEGO`**: una de productos responde **400** *"La categoría "Pizzas" es de productos: un juego solo puede tener categorías de juegos."* y no se guarda nada.

### Listar Todos los Juegos

* **Ruta:** `GET /api/v1/juegos`
* **Acceso:** sesión y `catalogo.ver` (401 sin sesión válida, 403 sin permiso).
* **Respuesta Exitosa (200 OK):**
```json
[
  {
    "id": 1,
    "nombre": "Catan",
    "tamano_id": 3,
    "precio": "25.00",
    "jugadores_min": 3,
    "jugadores_max": 4,
    "tiempo_partida": 60,
    "activado": true,
    "imagen": "catan.png",
    "enlace": "https://...",
    "descripcion": "Coloniza la isla de Catan comerciando recursos.",
    "dificultad": "MEDIO",
    "edad_minima": 10,
    "tiempo_partida_min": 60,
    "Categoria": [{ "id": 1, "nombre": "Estrategia", "tipo": "JUEGO" }],
    "tamano": { "id": 3, "nombre": "Grande", "precio": "25.00", "color": "#C62828", "activo": true }
  }
]

```



### Obtener Juego por ID

* **Ruta:** `GET /api/v1/juegos/:id`
* **Acceso:** sesión y `catalogo.ver` (401 sin sesión válida, 403 sin permiso).
* **Respuesta Exitosa (200 OK):**
```json
{
  "id": 1,
  "nombre": "Catan",
  "tamano_id": 3,
  "precio": "25.00",
  "jugadores_min": 3,
  "jugadores_max": 4,
  "tiempo_partida": 60,
  "activado": true,
  "imagen": "catan.png",
  "tamano": { "id": 3, "nombre": "Grande", "precio": "25.00", "color": "#C62828", "activo": true }
}

```



### Crear Nuevo Juego

* **Ruta:** `POST /api/v1/juegos`
* Un tamaño activo con precio 0 permite crear el juego (**201**) y la respuesta incluye `"precio": "0.00"` (#52). En Excel también se indica el tamaño.
* **Acceso:** `ADMIN` (Requiere Token)
* **Cuerpo de la Solicitud (JSON):**
```json
{
  "nombre": "Dixit",
  "tamano_id": 2,
  "jugadores_min": 3,
  "jugadores_max": 6,
  "tiempo_partida": 30,
  "tiempo_partida_min": 20,
  "dificultad": "FACIL",
  "edad_minima": 8,
  "descripcion": "Adivina la carta a partir de una pista.",
  "categorias": [2, 4]
}

```

* `categorias` (opcional): ids de categorías. El juego y sus categorías se guardan en una sola transacción: si una categoría no existe responde **400** y no se crea el juego (#24). Un id repetido se guarda una sola vez.
* `tiempo_partida` es **obligatorio**: duración de una partida en minutos, entero ≥ 1. Sin él responde **400** (antes 500, C2, #28). El formulario del panel lo pide desde #28.
* `tamano_id` es **obligatorio** desde #37 (**cambio que rompe el contrato**: antes se mandaba `precio`). El tamaño tiene que existir (si no, **400** `TAMANO_NO_EXISTE`) y estar activo (si no, **409** `TAMANO_INACTIVO`).
* Si llega `precio` responde **400** *"El precio de un juego sale de su tamaño: envíe tamano_id, no precio."*, en lugar de ignorarlo, para que nadie crea que lo guardó.


* **Respuesta Exitosa (201 Created):**
```json
{
  "id": 8,
  "nombre": "Dixit",
  "tamano_id": 2,
  "precio": "15.00",
  "jugadores_min": 3,
  "jugadores_max": 6,
  "tiempo_partida": 30,
  "activado": true,
  "tiempo_partida_min": 20,
  "dificultad": "FACIL",
  "edad_minima": 8,
  "descripcion": "Adivina la carta a partir de una pista.",
  "Categoria": [
    { "id": 2, "nombre": "Familiar", "tipo": "JUEGO" },
    { "id": 4, "nombre": "Party", "tipo": "JUEGO" }
  ],
  "tamano": { "id": 2, "nombre": "Mediano", "precio": "15.00", "color": "#1E88E5", "activo": true }
}

```



### Actualizar Juego

* **Ruta:** `PUT /api/v1/juegos/:id`
* Solo se editan `nombre`, `tamano_id`, `jugadores_min`, `jugadores_max`, `imagen`, `tiempo_partida`, `tiempo_partida_min`, `activado`, `enlace`, `descripcion`, `dificultad`, `edad_minima` y `categorias`. Los demás campos se ignoran, salvo `precio`, que devuelve **400**. Al crear se aceptan los mismos (#584).
* **400** si `jugadores_max` queda menor que `jugadores_min`, al crear y al editar cualquiera de los dos (#584).
* **Acceso:** `ADMIN` (Requiere Token)
* **Cuerpo de la Solicitud (JSON):**
```json
{
  "jugadores_max": 8,
  "enlace": "https://tutorial-dixit.com",
  "categorias": [4]
}

```

* `categorias` (opcional): si viene, **reemplaza** las categorías del juego por exactamente las de la lista (`[]` las quita todas); si no viene, no se tocan. Se puede conservar, agregar, quitar y volver a asignar una categoría (#24).
* Todo se guarda en una transacción: si una categoría no existe responde **400** y el juego queda como estaba (datos y categorías).
* `tamano_id` (opcional): pasa el juego a otro tamaño, con las mismas reglas que al crearlo (400 si no existe, 409 si está desactivado). Cambia el precio de los préstamos **desde ahora**; lo ya prestado conserva su `precio_unitario`.
* `precio` → **400**, como al crear (#37).

* **Respuesta Exitosa (200 OK):**
```json
{
  "id": 8,
  "nombre": "Dixit",
  "tamano_id": 2,
  "precio": "15.00",
  "jugadores_min": 3,
  "jugadores_max": 8,
  "tiempo_partida": 30,
  "enlace": "https://tutorial-dixit.com",
  "tamano": { "id": 2, "nombre": "Mediano", "precio": "15.00", "color": "#1E88E5", "activo": true }
}

```



### Asignar tamaño a varios juegos (#515)

* **Ruta:** `PATCH /api/v1/juegos/tamano` · **Acceso:** `catalogo.gestionar` (ADMIN).
* **Cuerpo:** `{"ids":[1,2],"tamano_id":3}`. Se admiten de 1 a 1000 ids enteros positivos, también como cadenas de dígitos, sin repetir tras normalizarlos.
* **200:** `{"actualizados":2}`. Solo cambia `tamano_id`, incluso en juegos desactivados. El precio nuevo rige para préstamos nuevos. Los anteriores conservan su `precio_unitario`.
* La operación es atómica. **400** si la lista es inválida o el tamaño falta o no existe, **404** si algún juego no existe o fue borrado y **409** si el tamaño está desactivado.

### Eliminar Juego (Borrado Lógico)

* **Ruta:** `DELETE /api/v1/juegos/:id`
* **Acceso:** `ADMIN` (Requiere Token)
* **Respuesta Exitosa (200 OK):**
```json
{
  "message": "Juego eliminado."
}

```

### Tamaños de juego (`/api/v1/tamanos-juego`)

Tamaños de juego con el precio del préstamo y el color de la etiqueta que tiene el juego en el local (#37, RF-57, ADR-007). Requieren token. No hay `DELETE`: un tamaño se **desactiva** (`PUT` con `activo: false`).

Cambiar el precio de un tamaño **no toca ninguna orden**: cada préstamo guarda el precio que se cobró (`contenedor_juego.precio_unitario`, #22). Solo cambia lo que se cobra en los préstamos que se hagan desde ese momento, también en una orden que ya estaba abierta (D4, ⚠ confirmar con el dueño).

#### Listar Tamaños

* **Ruta:** `GET /api/v1/tamanos-juego` · con `?activos=true`, solo los activos (el selector del formulario de juego)
* **Acceso:** los 3 roles (permiso `catalogo.ver`)
* **Respuesta Exitosa (200 OK):** ordenados por precio y nombre.
```json
[
  { "id": 2, "nombre": "Mediano", "precio": "15.00", "color": "#1E88E5", "activo": true },
  { "id": 3, "nombre": "Grande", "precio": "25.00", "color": "#C62828", "activo": true }
]
```

#### Crear Tamaño

* **Ruta:** `POST /api/v1/tamanos-juego`
* **Acceso:** `ADMIN` (permiso `catalogo.gestionar`)
* **Cuerpo de la Solicitud (JSON):**
```json
{ "nombre": "Mediano", "precio": 15, "color": "#1E88E5" }
```
* **Respuesta Exitosa (201 Created):** el tamaño creado, con `activo: true`.
* **Errores:**
  * `400`: nombre vacío o de más de 50 caracteres (se guardan sin espacios sobrantes), precio negativo, que no es un número o con más de 2 decimales, color que no es `#RRGGBB`.
  * `409` `TAMANO_DUPLICADO`: ya hay un tamaño con ese nombre, sin distinguir mayúsculas (`"mediano"` choca con `"Mediano"`). Lo sostiene el índice único de la base, también con dos pedidos a la vez.

#### Editar, Desactivar o Reactivar un Tamaño

* **Ruta:** `PUT /api/v1/tamanos-juego/:id`
* **Acceso:** `ADMIN` (permiso `catalogo.gestionar`)
* **Cuerpo de la Solicitud (JSON):** cualquiera de `nombre`, `precio`, `color` y `activo`.
```json
{ "precio": 20 }
```
* **Respuesta Exitosa (200 OK):** el tamaño actualizado.
* **Errores:**
  * `400` y `409` `TAMANO_DUPLICADO`: como al crear.
  * `404`: el tamaño no existe.
  * `409` `TAMANO_CON_JUEGOS` al desactivar un tamaño que todavía tiene juegos (D1, decisión de Marcelo del 08/12/2026): primero se pasan sus juegos a otro tamaño. Cuenta los juegos no borrados, activos o no. Así ningún juego apunta a un tamaño desactivado.
```json
{
  "success": false,
  "status": 409,
  "message": "El tamaño \"Grande\" tiene 4 juego(s): asígnales otro tamaño antes de desactivarlo.",
  "codigo": "TAMANO_CON_JUEGOS",
  "juegos": 4
}
```
* **Concurrencia:** desactivar bloquea la fila del tamaño (`FOR UPDATE`) antes de contar sus juegos, y crear o editar un juego toma el tamaño con `FOR SHARE`. Si las dos cosas pasan a la vez, una espera a la otra: no queda un juego nuevo en un tamaño recién desactivado.



---

## 6. Módulo de Clientes (`/api/v1/clientes`)

Registro de la clientela para control de reservas, consumos y cuentas recurrentes. Requiere token JWT en la cabecera.

### Listar Todos los Clientes

* **Ruta:** `GET /api/v1/clientes`
* El parámetro opcional `busqueda` busca una parte del nombre o del CI sin distinguir mayúsculas. Los caracteres `%`, `_` y `\` se buscan literalmente.
* **Acceso:** Autenticado (`ADMIN`, `CAJERO`, `MESERO`)
* **Respuesta Exitosa (200 OK):**
```json
[
  {
    "id": 12,
    "nombre": "Juan Pérez",
    "ci": "10203040",
    "telefono": "70012345",
    "puntos": 0
  }
]

```

* Desde #164 la lista incluye a los clientes que creó la caja al asignar Dragomonedas: tienen `nombre: null`. `puntos` es su saldo de Dragomonedas.



### Crear / Registrar Cliente (Registro Rápido)

* **Ruta:** `POST /api/v1/clientes`
* Si otro cliente vigente ya tiene el CI enviado, responde **409** con el mensaje «Ya existe un cliente con ese CI.». Lo garantiza la base (índice `cliente_ci_unico`, #274), también con dos pedidos a la vez.
* **Acceso:** Autenticado (`ADMIN`, `CAJERO`, `MESERO`)
* **Cuerpo de la Solicitud (JSON):**
```json
{
  "nombre": "Alejandro Mendoza",
  "ci": "9876543",
  "telefono": "75098765"
}

```


* **Respuesta Exitosa (210 Created / OK):**
```json
{
  "id": 13,
  "nombre": "Alejandro Mendoza",
  "ci": "9876543",
  "telefono": "75098765",
  "updatedAt": "2026-05-27T18:15:00.000Z",
  "createdAt": "2026-05-27T18:15:00.000Z"
}

```

* Largos máximos (los de la base): `nombre` 100, `ci` 20 y `telefono` 20 caracteres. Uno más largo responde **400** al crear y al editar (antes 500, #28).
* **Teléfono (#164):** se guarda **normalizado**: sin espacios, guiones, puntos ni paréntesis, y sin el prefijo `+591`, `591` o `00591` (`"+591 7509-8765"` se guarda `"75098765"`). Tiene que quedar un número de 7 a 15 dígitos (**400** si no). **Un número = un cliente vigente:** un teléfono que ya tiene otro cliente responde **409** *"Ya existe un cliente con ese teléfono."*, al crear y al editar (antes se guardaba repetido).
* **CI (#274):** se guarda **normalizado**: sin espacios (ni en los bordes ni en medio) y en mayúsculas (`" 7700123 lp "` se guarda `"7700123LP"`); vacío o solo espacios se guarda `null`. El 409 compara el CI normalizado: `7700123lp` choca con `7700123LP`, al crear y al editar.
* `puntos` no se escribe por aquí: se ignora al crear y al editar (las Dragomonedas se mueven solo con `/puntos`, sección 20).

### Actualizar Información del Cliente

* **Ruta:** `PUT /api/v1/clientes/:id`
* Se puede conservar el CI propio. Si el CI enviado pertenece a otro cliente vigente, responde **409** con el mensaje «Ya existe un cliente con ese CI.».
* **Acceso:** Autenticado (`ADMIN`, `CAJERO`, `MESERO`)
* **Cuerpo de la Solicitud (JSON):**
```json
{
  "telefono": "69011223"
}

```


* **Respuesta Exitosa (200 OK):**
```json
{
  "id": 13,
  "nombre": "Alejandro Mendoza",
  "ci": "9876543",
  "telefono": "69011223"
}

```



* `nombre` es opcional en la base desde #164, pero aquí no se puede vaciar: `"nombre": null` o `""` responde **400**.

### Eliminar Cliente (Borrado Lógico)

* **Ruta:** `DELETE /api/v1/clientes/:id`
* **Acceso:** `ADMIN`
* ⚠ Un cliente con Dragomonedas no se borra: **409** `CLIENTE_CON_PUNTOS` (#164, D10 del plan de puntos, valor de prueba).
* Tampoco un cliente con un canje en una orden abierta, aunque haya quedado en 0: **409** `CLIENTE_CON_CANJE` (#249). Si no, quitar ese descuento le devolvería las monedas a un cliente borrado. Con la orden cobrada, se puede borrar.
* **Respuesta Exitosa (200 OK):**
```json
{
  "message": "Cliente eliminado de los registros."
}

```


## 7. Módulo de Órdenes (`/api/v1/ordenes`)

Control operativo de consumos en mesa, procesamiento de cuentas y aplicación de descuentos. Todas las rutas requieren token JWT en la cabecera (`Authorization: Bearer <token>`)

**Pedidos simultáneos sobre una misma orden (#124).** Las rutas que cambian una orden o sus ítems (`POST` y `DELETE /ordenes/:id/cobros`, descuentos, `PUT` y `DELETE /ordenes/:id` (las notas desde #41), `POST /ordenes/:id/pedidos`, `PUT /ordenes/:id/entrada` y `/modo-juegos` (#231), `/ordenes-productos`, `/ordenes-juegos`, `POST /comandas/:id/preparar` y `POST /comandas/:id/entregar`) bloquean la fila de la orden mientras trabajan: si llegan varias a la vez para la misma orden (clics rápidos, dos meseros en la mesa), se atienden una detrás de otra. Así no se pierden unidades y `orden.total` siempre es la suma de las líneas menos los descuentos. En todas ellas:

* `404`: la orden no existe.
* `409`: la orden ya está cobrada (*"La orden ya está cobrada y no se puede modificar."*). La cocina sí puede seguir preparando y el mesero entregando las comandas de una orden cobrada (#204).

### Listar Todas las Órdenes

* **Ruta:** `GET /api/v1/ordenes`
* **Acceso:** Autenticado (Cualquier rol)
* **Respuesta Exitosa (200 OK):**
```json
[
  {
    "id": 45,
    "total": "120.00",
    "finalizado": false,
    "mesa_id": 3,
    "notas": "Cliente solicita vasos con hielo extra.",
    "createdAt": "2026-05-27T14:00:00.000Z"
  }
]

```

### Obtener Orden por ID
* **Ruta:** `GET /api/v1/ordenes/:id`
* **Acceso:** Autenticado (Cualquier rol)
* **Respuesta Exitosa (200 OK):**
  ```json
  {
    "id": 45,
    "total": "120.00",
    "finalizado": false,
    "mesa_id": 3,
    "abierta_por": 3,
    "notas": "Cliente solicita vasos con hielo extra.",
    "modo_juegos": "ENTRADA",
    "precio_entrada": "10.00",
    "reserva_id": 12,
    "Mesa": { "id": 3, "nombre": "Mesa 3", "numero": 3 },
    "Reserva": {
      "id": 12,
      "hora": "2026-12-16T23:00:00.000Z",
      "estado": "LLEGO",
      "cantidad_personas": 4,
      "cliente_id": 7
    }
  }
  ```
* **Quién la abrió (#46):** `abierta_por` es el id del empleado, o `null` en las órdenes de antes de ese cambio. El administrador ve los nombres en `GET /reportes/ordenes`.
* **De qué reserva vino (#250, D8 del plan de #244):** `reserva_id` y `Reserva` (hora, estado, personas y cliente) son la reserva que pasó a `LLEGO` al abrir la orden. Son `null` si la orden no vino de una reserva o si se abrió antes de este cambio: las órdenes viejas no se emparejan con una reserva por mesa y hora, porque mover la orden o cambiar las ventanas de reserva volvería falso el dato. Mover la orden a otra mesa no cambia su reserva.

### Crear una Nueva Orden

* **Ruta:** `POST /api/v1/ordenes`
* **Acceso:** Autenticado (Cualquier rol)
* **Cuerpo de la Solicitud (JSON):**
```json
{
  "mesa_id": 3,
  "clave": "9a4e2c7b-1d3f-4b6a-8c5e-2f7d0a9b3c41",
  "reserva_id": 12,
  "primer_item": { "juego_id": 1, "cantidad": 1, "comentario": "" }
}

```

* `clave` (opcional, #282): un UUID para que un reintento no falle ni abra otra orden. Ver [Claves de idempotencia](#claves-de-idempotencia-282) al final de este módulo.
* La mesa tiene que estar libre o reservada. Las notas se cargan después con `PUT /ordenes/:id`.
* `reserva_id` (opcional, #49): la reserva que el personal **confirmó**. Es un **cambio que rompe la API**: antes, abrir la orden marcaba sola la llegada.
* `primer_item` (opcional, #549): lo primero que se pide. La orden y el ítem se guardan **en la misma transacción**: si el ítem se rechaza, no se abre la orden, la mesa sigue libre y la reserva confirmada sigue `PENDIENTE`. Lleva **uno solo** de estos tres, con la misma forma, las mismas reglas y los mismos errores que su ruta:
  * `{ "producto_id", "cantidad", "comentario" }`, como `POST /ordenes-productos`.
  * `{ "juego_id", "cantidad", "comentario" }`, como `POST /ordenes-juegos`.
  * `{ "personas" }` (de 1 a 999), como `PUT /ordenes/:id/entrada`.

  Lo usa la caja, que abre la mesa al tocar el primer producto. La app del mesero no lo manda: ahí abrir la mesa es un paso aparte, y la orden nace vacía.
* **Mesa reservada (RF-06, RN-12, #49):** si la mesa tiene una reserva `PENDIENTE` que ya la aparta (desde `ventana_llegada` antes de la hora hasta que vence por `minutos_tolerancia`), la orden no se abre sin confirmar. Responde **409** con los datos para preguntar y no cambia nada:
  ```json
  {
    "success": false,
    "status": 409,
    "message": "La mesa tiene una reserva a las 20:00 a nombre de Ana Pérez. Confirma que es ese cliente para abrir la orden.",
    "codigo": "MESA_RESERVADA",
    "reserva": { "id": 12, "hora": "2026-12-17T00:00:00.000Z", "cantidad_personas": 4, "cliente": "Ana Pérez" }
  }
  ```
  La pantalla pregunta y, si es ese cliente, repite el pedido (con la misma `clave`) y `reserva_id`: la reserva pasa a `LLEGO` y la orden se abre. `cliente` y `cantidad_personas` pueden ser `null`; el teléfono y el CI no se envían. Se confirma **una** reserva: si `reserva_id` es otra, vuelve a preguntar por la que aparta la mesa. Para darle la mesa a otra persona hay que cancelar o mover la reserva antes (⚠ pendiente de definir con el dueño si hace falta otra salida).
* **La orden guarda esa reserva (#250):** si una reserva pasó a `LLEGO` al abrirla, la orden nace con su `reserva_id` (en la misma transacción; si algo falla, ni la reserva queda en `LLEGO` ni la orden existe). La reserva se lee con bloqueo, después de la mesa: si alguien la cancela en ese mismo instante, vale la cancelación. Una reserva queda en una sola orden vigente (índice único `orden_una_por_reserva`).
* **Quién la abre (#46, RF-13)** se guarda en `orden.abierta_por`, a partir de la sesión (lo que mande el navegador no cuenta), también desde la PWA. No cambia al mover la orden, al cobrarla ni con un reintento de otra persona.
* Una mesa tiene como máximo **una orden abierta**: si llegan dos pedidos a la vez para la misma mesa, se abre una sola orden y el otro recibe 409 (#45).
* **Modo de cobro de los juegos (#231, ADR-014):** la orden copia de la configuración del local `modo_juegos` (`modo_cobro_juegos`: `TAMANO` o `ENTRADA`) y, en modo entrada, `precio_entrada` (en modo por tamaño queda `null`). Se leen juntos, en una sola consulta. Si el administrador los cambia después (`PUT /configuracion/cobro`), **la orden abierta se queda con los que tenía**: una orden abierta a 10 Bs sigue cobrando 10 Bs por persona aunque la entrada suba a 12.

* **Respuesta Exitosa (201 Created):**
  ```json
  {
    "message": "Orden abierta exitosamente.",
    "orden": {
      "id": 46,
      "total": "0.00",
      "finalizado": false,
      "mesa_id": 3,
      "abierta_por": 3,
      "modo_juegos": "ENTRADA",
      "precio_entrada": "10.00",
      "clave": "9a4e2c7b-1d3f-4b6a-8c5e-2f7d0a9b3c41",
      "createdAt": "2026-05-27T14:18:00.000Z"
    },
    "repetido": false
  }
  ```
* **Reintento (200 OK, #282):** con una clave que ya abrió una orden **en la misma mesa y con el mismo `primer_item`**, responde esa orden con `"message": "La orden ya estaba abierta."` y `"repetido": true`, aunque después se haya cobrado o borrado.

* **Errores:**
  * `400`: falta `mesa_id`, la `clave` no es un UUID, `reserva_id` no es un entero mayor que cero o `primer_item` no es válido.
  * `409 CLAVE_USADA`: la `clave` ya abrió una orden en **otra** mesa (#282) o con **otro** `primer_item` (#549). En el segundo caso la orden existe y ese ítem no se agregó: la caja lo agrega con su ruta.
  * Los de `primer_item` (#549): por ejemplo, `409 JUEGO_SIN_TAMANO`, `409` si el producto está agotado o desactivado (#563) o `404` si no existe. No se abre nada.
  * `409 MESA_RESERVADA`: una reserva aparta la mesa y falta confirmarla (ver arriba, #49).
  * `409 RESERVA_CAMBIO`: la reserva confirmada ya no está pendiente en esa mesa (la cancelaron, venció, cambió o ya figura como llegada). No se abre nada; se puede volver a abrir la mesa sin `reserva_id` (#49).
  * `404`: la mesa no existe.
  * `409`: la mesa ya tiene una orden abierta, la mesa está desactivada o su piso está desactivado (#45), o el día está cerrado (`"codigo": "DIA_CERRADO"`, #34).

### Cobrar: un solo flujo, por persona (#36)

Desde #36 hay **un solo flujo de cobro** (RF-18, RF-20, RN-07, RN-14). Reemplaza a `POST /ordenes/:id/finalizar` (pedía el total exacto con 0.01 Bs de tolerancia e ignoraba los pagos parciales) y al módulo `/pagos` (0.50 Bs, aceptaba cualquier tipo y un QR mayor al total). Es un cambio que rompe la API (`BREAKING CHANGE`): el único cliente era el POS de este repo, que ya usa las rutas nuevas.

* **Un cobro** es lo que paga **una persona**: una línea `EFECTIVO`, una `QR` o las dos (pago mixto). Puede pagar **todo lo que falta**, **un monto** o **sus ítems** (las unidades que consumió).
* **Lo que falta** = total − pagado. La orden queda **cobrada** (`finalizado`, `cobrada_en`, la mesa se libera) cuando lo que falta es **≤ 0.50 Bs** (RN-07). Es la única tolerancia del sistema. Si no, queda **pagada parcialmente** y la mesa sigue ocupada.
* **Por ítems**, lo que paga la persona (a cobrar) lo calcula el servidor: el valor **neto** de sus unidades (`precio_unitario × cantidad`, menos su parte del descuento propio de la línea, #248) con el mismo % de descuento general que tiene la orden (`total / subtotal neto`), redondeado al centavo y como máximo lo que falta. Sin descuentos por ítem, el neto es el subtotal y el resultado es el de antes. ⚠ Reparto proporcional: valor de prueba hasta el 10/12 (P-02). Si elige **todas** las unidades que quedan sin pagar, paga exactamente lo que falta (absorbe los centavos del redondeo y lo que otros pagaron por monto). Se acepta pagar entre `a cobrar − 0.50` y `a cobrar`. Cada unidad queda asociada al cobro que la cubrió y no se cobra dos veces.
* **Nada por encima de lo que corresponde:** la suma de los pagos nunca supera el a cobrar (todo lo que falta, o lo de los ítems). Un **QR mayor se rechaza** (RN-14: la diferencia se devuelve aparte). En efectivo, el POS registra solo lo que corresponde y muestra el **vuelto** (RF-20), que no se guarda. Así lo pagado nunca supera el total.
* **Día abierto:** cobrar, cerrar sin pago y anular exigen el día abierto (`409 DIA_CERRADO`, #34). Bloqueos, siempre en este orden: jornada (`FOR SHARE`) → orden (`FOR UPDATE`) → mesa.
* **Montos:** números, como en el dashboard. En los pedidos, `monto` puede ser número o texto numérico, mayor a 0 y con hasta 2 decimales; `tipo` no distingue mayúsculas.

### Estado de Cuenta de una Orden

* **Ruta:** `GET /api/v1/ordenes/:id/cuenta` (permiso `ordenes.ver`)
* **Selección (opcional):** `?productos=31:1,32:2&juegos=7:1` (línea de la orden `:` unidades) agrega `seleccion.a_cobrar`: lo que paga esa selección. Solo lee; el POS lo pide cada vez que cambia la selección, así el único que calcula dinero es el servidor (P10).
* **Respuesta Exitosa (200 OK):** `estado` es `ABIERTA` (sin cobros), `PARCIAL` o `COBRADA`. `productos` y `juegos` son las líneas de la orden (`id` de `contenedor_producto` / `contenedor_juego`) con sus unidades `pagadas` y `pendientes`; `cobros`, los cobros activos. Cada línea de `juegos` trae `tipo`: `PRESTAMO` (un juego, con su nombre) o `ENTRADA` (la entrada por persona, con nombre `"Entrada"` y una unidad por persona, #231). Cada persona paga su entrada como cualquier ítem: con 4 entradas de 10.00 y un 10 % de descuento, una entrada cobra 9.00.
* **Descuentos (#248):** `descuentos` sigue siendo `subtotal − total` (todo lo descontado). `lista_descuentos` trae cada descuento vigente: `tipo` (`MONTO` o `PORCENTAJE`), `valor`, `motivo`, `item` (`null` si es de toda la cuenta, o `{ "tipo": "producto" | "juego", "id" }` con la línea), `descontado` (los Bs que de verdad descontó) y `canje` (#251: `null`, o `{ "telefono", "puntos" }` si el descuento es un canje de Dragomonedas, para que el POS muestre el número y las monedas). Una línea con descuento propio trae además `descuento` (Bs); las demás no traen el campo. Con 2 cafés de 10, un juego de 15 con 5 Bs propios y 10 % general: total 27.00, y en la cuenta por ítems el juego y cada café pagan 9.00.
* **Dragomonedas (#382):** `dragomonedas.valor_bs` es lo que vale cada una al canjearla, para mostrarlo antes de confirmar. `permitidas` es `false` en una orden con entrada por persona (⚠ P-45): la pantalla no ofrece ni canjear ni dar. `max_por_numero` es cuántas puede recibir como máximo un número en un cobro (RN-19, ⚠ valor de prueba, P-24; #438): la ventana de *Dar Dragomonedas* lo muestra, y quien lo comprueba es `POST /puntos/asignaciones`. También viene en la `cuenta` de un cobro.
```json
{
  "orden_id": 12, "mesa_id": 3, "estado": "PARCIAL",
  "subtotal": 61.00, "descuentos": 6.10, "total": 54.90, "pagado": 38.70, "falta": 16.20, "tolerancia": 0.50,
  "cobrada_en": null,
  "dragomonedas": { "permitidas": true, "valor_bs": 20.00, "max_por_numero": 5 },
  "productos": [{ "id": 31, "nombre": "Cappuccino", "precio_unitario": 18.00, "cantidad": 2, "pagadas": 1, "pendientes": 1 }],
  "juegos": [{ "id": 7, "nombre": "Catan", "precio_unitario": 25.00, "cantidad": 1, "pagadas": 1, "pendientes": 0 }],
  "cobros": [
    { "id": 5, "fecha": "2026-12-09T22:10:00.000Z", "monto": 38.70,
      "pagos": [{ "tipo": "QR", "monto": 20.00 }, { "tipo": "EFECTIVO", "monto": 18.70 }],
      "productos": [{ "id": 31, "cantidad": 1 }], "juegos": [{ "id": 7, "cantidad": 1 }],
      "registrado_por": { "id": 2, "nombre": "Cajero de Prueba" } }
  ],
  "seleccion": { "a_cobrar": 16.20 }
}
```
* **Errores:** `400` selección mal escrita o una línea que no es de la orden; `404` la orden no existe; `409 ITEM_YA_PAGADO` más unidades que las pendientes.

### Registrar un Cobro

* **Ruta:** `POST /api/v1/ordenes/:id/cobros` (permiso `ordenes.cobrar`: ADMIN, CAJERO y MESERO, RN-16)
* **Cuerpo de la Solicitud (JSON):** los pagos de esta persona y, si paga por ítems, sus unidades. Sin `productos` ni `juegos`, el cobro es por monto (todo lo que falta es un monto igual a `falta`).
```json
{
  "productos": [{ "id": 31, "cantidad": 1 }],
  "juegos": [{ "id": 7, "cantidad": 1 }],
  "pagos": [
    { "tipo": "QR", "monto": 20.00 },
    { "tipo": "EFECTIVO", "monto": 18.70 }
  ]
}
```
  * `pagos`: lista con **un pago de cada tipo como máximo** (`QR`, `EFECTIVO`).
  * **Cerrar sin pago** (`"pagos": []`): solo si lo que falta es ≤ 0.50 (descuento del 100 %, o un descuento después de pagos parciales) y la orden tiene al menos un ítem. Un descuento nunca cierra la orden solo: la caja la cierra.
  * Quién registra el cobro sale de la sesión (`cobro.registrado_por`).
  * `clave` (opcional, #282): un UUID que la caja genera para el cobro en curso y reusa si el pedido falla. Con pagos, nunca con `"pagos": []` (cerrar sin pago no registra dinero: `400`). Ver [Claves de idempotencia](#claves-de-idempotencia-282).
* **Respuesta Exitosa (201 Created):** el cobro y la cuenta nueva, con `"repetido": false`. Al cerrar sin pago, `200 OK` con `"cobro": null`.
```json
{
  "message": "Cobro registrado. Falta Bs 16.20.",
  "cobro": { "id": 5, "fecha": "2026-12-09T22:10:00.000Z", "monto": 38.70,
             "pagos": [{ "tipo": "QR", "monto": 20.00 }, { "tipo": "EFECTIVO", "monto": 18.70 }],
             "productos": [{ "id": 31, "cantidad": 1 }], "juegos": [{ "id": 7, "cantidad": 1 }],
             "registrado_por": { "id": 2, "nombre": "Cajero de Prueba" } },
  "cuenta": { "estado": "PARCIAL", "total": 54.90, "pagado": 38.70, "falta": 16.20, "…": "…" },
  "repetido": false
}
```
* **Reintento (200 OK, #282):** con una clave que ya registró un cobro (mismos pagos, mismos ítems, misma orden y la misma persona), responde ese cobro con `"message": "El cobro ya estaba registrado."`, `"repetido": true` y la cuenta como está ahora. No cobra de nuevo. Responde así aunque el cobro haya cerrado la orden, se haya anulado (el cobro trae `"anulado": true`) o se haya cerrado el día.
* **Errores:** `400` es un pedido mal escrito; `409`, un pedido que choca con el estado actual de la orden (otra persona pudo pagar un segundo antes). En ningún caso se registra nada.

| Código | Cuándo | `codigo` |
|--------|--------|----------|
| 400 | `pagos` no es una lista; un tipo que no es `QR` ni `EFECTIVO`; un tipo repetido; un monto ≤ 0, no numérico o con más de 2 decimales; una línea que no es de esta orden; una cantidad que no es un entero > 0; ítems con `pagos` vacío; una `clave` que no es un UUID, o una `clave` con `pagos` vacío (#282) | — |
| 400 | `pagos` vacío y falta más de 0.50. Trae `falta` (desde #288) | `FALTA_PAGAR` |
| 409 | La `clave` ya registró otro cobro (otros pagos, otros ítems, otra orden u otra persona, #282) | `CLAVE_USADA` |
| 404 | La orden no existe | — |
| 409 | El día está cerrado | `DIA_CERRADO` |
| 409 | La orden ya está cobrada | — |
| 409 | Más unidades que las pendientes de una línea | `ITEM_YA_PAGADO` |
| 409 | La suma supera el a cobrar. Con un QR de más, el mensaje de RN-14: *"…devuelve Bs 9.00 aparte y registra QR Bs 61.00 (RN-14)."* Trae `a_cobrar` y `falta` | `PAGO_SUPERA` |
| 409 | Por ítems, la suma es menor que `a cobrar − 0.50`. Trae `a_cobrar` y `falta` | `PAGO_INSUFICIENTE` |
| 409 | Cerrar sin pago una orden sin ítems (se borra, no se cobra) | `ORDEN_VACIA` |

### Anular un Cobro

* **Ruta:** `DELETE /api/v1/ordenes/:id/cobros/:cobroId` (permiso `pagos.anular`: ADMIN y CAJERO, ⚠ P-22)
* Anula el cobro y sus líneas de pago (borrado lógico, con `cobro.anulado_por` de la sesión) y libera sus unidades. Si la orden estaba cobrada y ahora falta más de 0.50, **se reabre** (`finalizado` false, `cobrada_en` NULL) y la mesa vuelve a ocupada.
* ⚠ Solo se anulan cobros **del día abierto** (valor de prueba, decisión de Marcelo del 07/12): el resumen de un día cerrado está congelado; un cobro de un día cerrado se corrige reabriendo ese día (#35). ⚠ No pide motivo (pendiente con el dueño, P-02).
* Bloquea jornada → orden → **mesa** antes de contar las órdenes abiertas de la mesa: así una orden nueva que se abre a la vez en la misma mesa no queda junto a la reabierta.
* **Revierte las Dragomonedas del cobro** (#164) en la misma transacción (bloquea después a esos clientes, por id): una operación `REVERSION` con una línea negativa por cada número que las recibió y que todavía no se revirtió. Si el cliente ya tiene menos de lo que recibió, se revierte lo que tiene (aunque sea 0) y **la anulación no falla**. La respuesta no cambia.
* **Respuesta Exitosa (200 OK):** `{ "message": "Cobro anulado.", "cuenta": { … } }`
* **Errores:** `400` id inválido; `403` sin `pagos.anular` (MESERO); `404` la orden no existe, o el cobro no existe, no es de esa orden o ya está anulado; `409` `DIA_CERRADO`, `COBRO_DE_DIA_CERRADO` (el cobro es de un día ya cerrado) o `MESA_OCUPADA` (la orden se reabriría y su mesa ya tiene otra orden abierta).

### Lo pagado nunca supera el total (#36)

Con pagos parciales, las operaciones que bajan el total se comprueban en un solo lugar (el recálculo del total, con la orden bloqueada). Si el total nuevo queda por debajo de lo pagado, `409 PAGADO_SUPERA_TOTAL` y no cambia nada:

* **Descuento:** "lo que queda por pagar" es total − pagado. Con cobros, un descuento mayor a lo que falta responde `409 PAGADO_SUPERA_TOTAL` aunque venga con `confirmar` (hay que anular un cobro primero). Un descuento igual a lo que falta se aplica y la caja cierra sin pago. Sin cobros, el aviso de #39 no cambia.
* **Bajar la cantidad o quitar un producto, quitar un juego:** no por debajo de las unidades ya pagadas por ítems (`409 ITEM_PAGADO`), ni dejando el total debajo de lo pagado.
* **Borrar la orden:** con cobros activos, `409 ORDEN_CON_COBROS` (anúlalos primero). Antes, borrar una orden cobrada hacía desaparecer su dinero del dashboard.
* **Agregar ítems** después de un pago parcial sí se puede (RN-05: se cobra al final) y sube lo que falta. **Mover** la orden (#38) lleva sus cobros.

### Aplicar Descuento a una Orden
* **Ruta:** `POST /api/v1/ordenes/:id/descuento`
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO` (permiso `ordenes.descontar`; RN-06: sin tope ni autorización)
* **Cuerpo de la Solicitud (JSON):** un monto en Bs **o** un porcentaje, y el motivo. Opcionales: `item` (descuento de una línea, #248) y `clave` (idempotencia, #248).
  ```json
  {
    "monto": 11,
    "comentario": "Cumpleaños"
  }
  ```
  ```json
  { "porcentaje": 10, "comentario": "Cliente frecuente" }
  ```
  ```json
  {
    "monto": 5,
    "comentario": "Canje de Dragomonedas",
    "item": { "tipo": "juego", "id": 7 },
    "clave": "3f1c2a8e-5b7d-4c1e-9a2f-6d8e0b4c7a19"
  }
  ```
* **Valor:** `monto` mayor a 0 con hasta 2 decimales, o `porcentaje` entero de 1 a 100 (`400` si no; antes un 12.5 % o un 150 % fallaban recién al guardar).
* **Cálculo único del total (#248, D2):** primero cada descuento por ítem baja **su línea** (un monto, o un porcentaje del valor de la línea), nunca por debajo de 0. Después los descuentos generales se aplican sobre el **subtotal neto** (la suma de las líneas ya con sus descuentos propios): un porcentaje general se calcula sobre ese neto. El total nunca baja de 0. Sin descuentos por ítem, el total es el de siempre. La mitad de un centavo se redondea hacia abajo en el descuento (como pasaba al redondear el total).
* **Descuento por ítem** (`item`: `{ "tipo": "producto" | "juego", "id" }`, el `id` de `contenedor_producto` o `contenedor_juego`; la entrada por persona es una línea de juegos). Reglas (D3, valores de prueba aprobados por Marcelo el 16/12/2026):
  * No puede superar lo que le queda a su línea (su valor menos sus otros descuentos propios): `409 DESCUENTO_SUPERA_ITEM` con `descuento_bs` y `queda_item`, sin opción de confirmar.
  * No se pone en una línea con unidades ya pagadas en la cuenta por ítems: `409 ITEM_PAGADO` (cambiaría lo que debía pagar alguien que ya pagó).
  * Con varias unidades, el descuento se reparte entre todas en la cuenta por ítems.
  * La línea ya no se quita, ni se baja su cantidad o sus personas por debajo de su descuento (`409 ITEM_CON_DESCUENTO`), y un producto igual pedido después va en una línea nueva (ver el módulo de productos en órdenes).
  * La entrada por persona es una sola línea y no se parte: con un descuento propio, sus personas **no suben** (`409 ITEM_CON_DESCUENTO`, #263), porque las nuevas heredarían el descuento. Primero se quita el descuento.
* **Clave (`clave`, opcional, H2 de #244):** un UUID que el POS y la app del mesero (#437) generan al abrir la ventana y reusan en cada reintento. Si la respuesta se pierde y el pedido vuelve con la misma clave y lo mismo (orden, valor, motivo e ítem, del mismo empleado), no se crea otro descuento: responde `200` con `"repetido": true` y el descuento ya guardado (aunque después se haya quitado). La misma clave con otra cosa responde `409 CLAVE_USADA`. Sin clave, cada pedido crea un descuento, como antes. La base no deja dos descuentos con la misma clave (índice único).
* **Motivo obligatorio** (RN-06, #39): `comentario` sin espacios en los bordes, de 1 a 255 caracteres.
* **Quién lo aplicó** se guarda en `descuento.empleado_id`, a partir de la sesión (lo que mande el navegador no cuenta).
* **Aviso si supera lo que queda por pagar** (#39): si el descuento en Bs (el monto, o el porcentaje del subtotal neto) es **mayor** que el total actual de la orden (con un descuento por ítem: si dejaría el total por debajo de 0), la orden quedaría en 0. El servidor no aplica nada y responde `409` con `"codigo": "DESCUENTO_SUPERA_TOTAL"`, `descuento_bs` y `por_pagar`. Para aplicarlo igual, se repite el pedido con `"confirmar": true`. Un descuento igual al total (100 %) no avisa.
* **Respuesta Exitosa (200 OK):**
```json
{
  "message": "Descuento aplicado correctamente.",
  "descuento": {
    "id": 14, "porcentaje": 0, "monto": "11.00", "comentario": "Cumpleaños", "empleado_id": 3,
    "contenedor_producto_id": null, "contenedor_juego_id": null, "clave": null, "huella": null
  },
  "repetido": false
}
```
* **Errores:**
  * `400`: sin monto ni porcentaje, un valor inválido, sin motivo (o de más de 255 caracteres), un `item` mal escrito, una línea que no es de la orden (`ITEM_DE_OTRA_ORDEN`) o una `clave` que no es un UUID.
  * `404`: la orden no existe. `409`: la orden ya está cobrada, o el descuento supera el total y no se confirmó, o la orden tiene cobros y el descuento supera lo que falta (`PAGADO_SUPERA_TOTAL`, #36), o la orden no tiene productos ni juegos (`ORDEN_SIN_ITEMS`, #44: no quedan órdenes solo con descuentos), o `DESCUENTO_SUPERA_ITEM`, `ITEM_PAGADO` o `CLAVE_USADA` (#248).

### Canjear Dragomonedas como descuento (#249, RF-72)
* **Ruta:** `POST /api/v1/ordenes/:id/canjes`
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO`, con los permisos `ordenes.descontar` **y** `puntos.canjear` (D7 del plan de #244). No desde la PWA del mesero (alcance `pedidos`): `403 FUERA_DE_LA_APLICACION`, porque se cobra en la caja.
* **Qué hace (ADR-015, D4):** crea un descuento (general o de un ítem, con **las mismas reglas** que `POST /ordenes/:id/descuento`) y una operación de Dragomonedas de tipo `CANJE` que resta monedas a **un** número, atada a ese descuento (`operacion_puntos.descuento_id`). Los dos se guardan en la misma transacción: o quedan los dos, o ninguno.
* **Cuerpo de la Solicitud (JSON):** el número, las monedas y, como en un descuento, el motivo en `comentario`, `item` opcional y `confirmar`. La `clave` es **obligatoria**. **Sin `monto` ni `porcentaje`** (400, desde #382): los Bs los calcula el servidor.
  ```json
  {
    "clave": "5c0a7f3e-2b1d-4e8a-9c6f-0d3b7e1a4f22",
    "telefono": "71234567",
    "puntos": 1,
    "comentario": "Canje de Dragomonedas",
    "item": { "tipo": "juego", "id": 7 }
  }
  ```
* **Cuánto descuenta (#382, ADR-018):** `puntos` × el valor de una Dragomoneda (`puntos_valor_bs`, 20.00 Bs), sin pasar de lo que queda: el neto de la línea si trae `item`, o el total menos lo pagado. Queda guardado en `descuento.monto`, así que cambiar el valor no cambia los canjes hechos.
  * **No se da vuelto.** Si las monedas valen más de lo que queda, `409 CANJE_CON_SOBRANTE` con lo que se pierde; se aplica con `confirmar: true`. Una moneda en un juego de 15 Bs descuenta 15.00 y se pierden 5.00.
  * Si alcanza con menos monedas, `409 MONEDAS_DE_MAS` con el máximo. No se confirma.
* **Valores de prueba** (⚠ a confirmar con el dueño):
  * ⚠ El valor de 20 Bs (P-43) y no dar vuelto.
  * ⚠ **Sin tope**, solo el saldo y lo que queda por pagar (D11, P-44). `puntos`: entero de 1 a 1 000 000 (límite técnico).
  * ⚠ En una orden en **modo entrada**, solo si el administrador prende `canje_modo_entrada` en `PUT /puntos/configuracion` (D12, P-45; apagado por defecto).
* **Solo con el día abierto**, como la asignación (RN-21). **El número tiene que tener saldo:** un número que no es cliente tiene saldo 0 (no se crea).
* **Idempotencia (D6):** la `clave` queda en `descuento.clave` (única). Un reintento con la misma clave y lo mismo (orden, motivo, ítem, número y monedas, del mismo empleado) responde `200` con `"repetido": true` y lo que se hizo, aunque después se haya cerrado el día, quitado el descuento o cambiado el valor. La misma clave con otra cosa (o en `POST /ordenes/:id/descuento`) responde `409 CLAVE_USADA`.
* **Concurrencia:** busca la clave → jornada `FOR SHARE` → orden `FOR UPDATE` → vuelve a buscar la clave → cliente `FOR UPDATE`. Dos canjes del mismo número a la vez se esperan en el cliente: el segundo lee el saldo ya bajado y recibe `409 SALDO_INSUFICIENTE`. Si dos reintentos llegan juntos, el índice único de la clave hace fallar al segundo, que responde como reintento. El `CHECK (puntos >= 0)` de la base frena un saldo negativo aunque una comprobación se escapara.
* **Respuesta Exitosa (201 Created; 200 si `repetido`):**
```json
{
  "message": "Canje aplicado correctamente.",
  "descuento": {
    "id": 31, "porcentaje": 0, "monto": "15.00", "comentario": "Canje de Dragomonedas", "empleado_id": 2,
    "contenedor_producto_id": null, "contenedor_juego_id": 7, "clave": "5c0a7f3e-…", "huella": "…"
  },
  "canje": { "operacion_id": 52, "telefono": "71234567", "puntos": 1, "saldo": 4 },
  "total": 21,
  "repetido": false
}
```
  `canje.puntos` son las monedas descontadas y `canje.saldo`, el saldo que dejó el canje. `total` es el total de la orden después del canje (en un reintento, el de ahora).
* **Lo canjeado vive con su descuento (D5):** quitar el descuento o borrar la orden devuelve las monedas con una `REVERSION` (ver abajo). ⚠ Anular un cobro **no** las devuelve: el descuento sigue en la orden (RN-22, valor de prueba, P-46). Un `CANJE` no se revierte desde el historial del administrador (`409 ES_CANJE`, sección 20).
* **Errores** (en ninguno se guarda nada):

| Código | Cuándo | `codigo` |
|--------|--------|----------|
| 400 | Falta la `clave` o no es un UUID; monedas que no son un entero de 1 a 1 000 000; viene `monto` o `porcentaje` (#382); los mismos 400 de un descuento (motivo, `item`, `ITEM_DE_OTRA_ORDEN`) | — |
| 400 | Un número que no es un celular válido (sección 20) | `NUMERO_INVALIDO` |
| 403 | Sin `ordenes.descontar` o sin `puntos.canjear` (trae `permiso`); desde la PWA, `FUERA_DE_LA_APLICACION` | — |
| 404 | La orden no existe | — |
| 409 | El día está cerrado | `DIA_CERRADO` |
| 409 | El saldo no alcanza, o el número no es cliente. Trae `telefono` y `saldo` | `SALDO_INSUFICIENTE` |
| 409 | ⚠ La orden cobra con entrada por persona y el interruptor está apagado | `CANJE_EN_MODO_ENTRADA` |
| 409 | ⚠ Las monedas valen más de lo que queda por pagar (#382). Trae `descuento_bs` y `sobra_bs`; se confirma con `confirmar: true` | `CANJE_CON_SOBRANTE` |
| 409 | ⚠ Alcanza con menos monedas, o no queda nada por descontar (#382). Trae `maximo` y `queda_bs`; no se confirma | `MONEDAS_DE_MAS` |
| 409 | Los mismos 409 de un descuento: orden cobrada, `DESCUENTO_SUPERA_TOTAL` (se confirma con `confirmar: true`; en un canje solo pasa con un `item`, si otro descuento general ya baja la cuenta), `PAGADO_SUPERA_TOTAL`, `ORDEN_SIN_ITEMS`, `ITEM_PAGADO` | |
| 409 | La `clave` ya se usó con otro contenido | `CLAVE_USADA` |

### Listar Descuentos Aplicados a una Orden
* **Ruta:** `GET /api/v1/ordenes/:id/descuentos`
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO`
* **Canje (#251):** cada descuento trae además `canje`: `null`, o `{ "telefono": "71234567", "puntos": 30 }` si es un canje de Dragomonedas (las monedas canjeadas, positivas). Solo lee: no cambia ningún cálculo. El POS prefiere `lista_descuentos` de `GET /ordenes/:id/cuenta`, que trae lo mismo más los Bs que descontó cada uno.
* **Respuesta Exitosa (200 OK):**
  ```json

  {
    "id": 2,
    "descripcion": "Descuento por Apertura",
    "porcentaje": 10.00
  }


### Quitar Descuento de una Orden

* **Ruta:** `DELETE /api/v1/ordenes/:ordenId/descuento/:descuentoId`
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO` (permiso `ordenes.descontar`)
* Con la orden bloqueada, busca el descuento **en esa orden** (H1 de #244, #248): antes daba de baja un descuento de otra orden y solo recalculaba esta, y la otra quedaba con un total viejo, más bajo. Recalcula el total.
* **Si el descuento es un canje de Dragomonedas (#249, D5):** en la misma transacción devuelve las monedas al cliente con una operación `REVERSION` (con el `descuento_id` y `revierte_a` apuntando al movimiento del canje). Bloquea orden → cliente, en el mismo orden que el canje. Una devolución suma, así que nunca falla por saldo. Pide además `puntos.canjear` (D7): sin él (por ejemplo, desde la PWA del mesero) responde `403 CANJE_REQUIERE_PERMISO` y no cambia nada.
* **Respuesta Exitosa (200 OK):**
```json
{
  "message": "Descuento eliminado."
}

```
* **Errores:** `403 CANJE_REQUIERE_PERMISO` el descuento es un canje y la sesión no tiene `puntos.canjear` (#249); `404` la orden no existe, o el descuento no es de esa orden, ya se quitó o el id no es válido (no cambia nada); `409` la orden ya está cobrada, el descuento es de una línea con unidades ya pagadas (`ITEM_PAGADO`, #248) o el total quedaría por debajo de lo pagado (`PAGADO_SUPERA_TOTAL`).

### Actualizar Notas o Comentarios de la Orden
* **Ruta:** `PUT /api/v1/ordenes/:id` 
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO` 
* **Cuerpo de la Solicitud (JSON):**
  ```json
  {
    "notas": "Notas actualizadas: El cliente pagará con QR."
  }

* **Respuesta Exitosa (200 OK):**
```json
{
  "message": "Notas actualizadas exitosamente.",
  "orden": {
    "id": 45,
    "notas": "Notas actualizadas: El cliente pagará con QR."
  }
}

```
* **Errores:** `400` falta el campo `notas`, no es un texto (o `null`) o pasa de **1000** caracteres (límite técnico, #563); `404` la orden no existe; `409` la orden ya está cobrada (*"La orden ya está cobrada y no se puede modificar."*, RF-12, #41). Bloquea la orden mientras guarda, como las demás rutas que cambian una orden (ver *Pedidos simultáneos* al inicio del módulo): si un cobro está en curso, espera a que termine y responde `409`.


### Eliminar una Orden (Borrado Lógico)
* **Ruta:** `DELETE /api/v1/ordenes/:id` 
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO` 
* **Qué borra (#44):** la orden y, en la misma transacción, todo lo que cuelga de ella: sus productos, sus juegos y sus descuentos (borrado lógico). Borrar una orden es quitar todos sus ítems de una vez, con las mismas reglas que quitar cada uno. La mesa queda libre.
* La pantalla de la orden lo usa en el botón **Liberar mesa**, que solo aparece con la orden vacía. Quitar el último ítem ya no borra la orden: queda abierta y vacía (#44).
* ⚠ Quién borró la orden no queda registrado (bitácora pendiente, #66) ni se pide un motivo: pendiente de definir con el dueño (P-21).
* **Canjes (#249, D5):** si un descuento de la orden es un canje de Dragomonedas, las monedas vuelven al cliente en la misma transacción (una `REVERSION` por descuento), antes de dar de baja los descuentos. Como al quitar el descuento, pide `puntos.canjear` (`403 CANJE_REQUIERE_PERMISO` desde la PWA del mesero).
* **Respuesta Exitosa (200 OK):**
  ```json
{
  "message": "Orden eliminada."
}
```
* **Errores:**
  * `404`: la orden no existe.
  * `403`: tiene un canje y la sesión no tiene `puntos.canjear` (`CANJE_REQUIERE_PERMISO`, #249).
  * `409`: la orden ya está cerrada (sus ítems y descuentos son el registro de lo vendido); o tiene cobros activos (`ORDEN_CON_COBROS`, hay que anularlos antes, #36); o ya se empezó a preparar algún producto de la orden (`ITEM_EN_PREPARACION`, con `empezadas`, #44). En esos casos no se borra nada (ni vuelven las monedas).

### Mover una Orden a Otra Mesa

* **Ruta:** `POST /api/v1/ordenes/:id/mover`
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO` (permiso `ordenes.tomar`; RF-55)
* **Cuerpo de la Solicitud (JSON):** `{ "mesa_id": 7 }` (la mesa de destino)
* Se mueve la orden completa: sus productos, juegos, descuentos y pagos parciales cuelgan de la orden y van con ella. La mesa de origen queda libre (`estado` 0) y la de destino ocupada (1). Las comandas pendientes muestran la mesa nueva.
* **RN-15:** la mesa de destino tiene que estar libre, activa (también su piso) y **sin una reserva `PENDIENTE` próxima**: desde las atrasadas que no pasaron `minutos_tolerancia` hasta las que empiezan dentro de `ventana_bloqueo` (120 min por defecto, la misma ventana que separa dos reservas).
* Todo en una transacción. Bloquea primero la orden y después las dos mesas **de menor a mayor id**, para que dos movimientos cruzados a la vez no se traben (deadlock).
* ⚠ Quién movió la orden no queda registrado: no hay bitácora todavía (#66).
* **Respuesta Exitosa (200 OK):** `{ "message": "Orden movida.", "orden": { "id": 46, "mesa_id": 7, … } }`
* **Errores:**
  * `400`: falta `mesa_id` (o no es un número), o la orden ya está en esa mesa.
  * `404`: la orden o la mesa de destino no existen.
  * `409`: la orden ya está cobrada; la mesa de destino está ocupada, desactivada (o su piso), o tiene una reserva próxima (`"La mesa de destino tiene una reserva a las 20:30."`).
* La orden conserva su modo de cobro de juegos y su precio de entrada (#231).

### Cargar las Personas con Entrada (#231)

* **Ruta:** `PUT /api/v1/ordenes/:id/entrada`
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO` (permiso `ordenes.tomar`; RF-70, RN-24, ADR-014)
* **Cuerpo de la Solicitud (JSON):** `{ "personas": 4 }`, el **total** de personas que pagan entrada, no cuántas se suman.
* Deja la orden con **una sola línea** de juegos `tipo: "ENTRADA"`, sin juego, con `cantidad = personas` y `precio_unitario = orden.precio_entrada` (el precio con que se abrió la orden). La crea, cambia su cantidad o, con `0`, la quita con las reglas de quitar un ítem (#44).
* **Idempotente:** repetir `{ "personas": 4 }` deja 4 personas, no 8. Si el POS reintenta por mala señal, no cobra dos veces.
* El total, los descuentos (también el porcentaje), la cuenta por ítems, el cierre del día y el panel suman la entrada como cualquier línea de juegos.
* Todo en una transacción. Bloquea la jornada (`FOR SHARE`, el día tiene que estar abierto) y la orden (`FOR UPDATE`): dos pedidos a la vez sobre la misma orden quedan en fila y dejan una sola línea con uno de los dos números, nunca la suma. La base además permite **una sola entrada viva por orden** (índice único).
* **Respuesta Exitosa (200 OK):** la línea (o `null` si quedó en 0) y el total de la orden.
```json
{
  "entrada": {
    "id": 81, "orden_id": 46, "tipo": "ENTRADA", "juego_id": null,
    "cantidad": 4, "precio_unitario": "10.00", "hora_inicio": "19:05:00", "hora_fin": null
  },
  "total": 40
}
```
* **Errores:**

| Código | Cuándo | `codigo` |
|--------|--------|----------|
| 400 | `personas` no es un entero de 0 a 999 (el máximo es un límite técnico contra errores de tipeo, no una regla del negocio) | — |
| 404 | La orden no existe | — |
| 409 | El día está cerrado | `DIA_CERRADO` |
| 409 | La orden ya está cobrada | — |
| 409 | La orden cobra los juegos por tamaño | `ORDEN_POR_TAMANO` |
| 409 | Bajar por debajo de las entradas ya pagadas en la cuenta por ítems (#36) | `ITEM_PAGADO` |
| 409 | Bajar las personas por debajo del descuento propio de la entrada, o quitarla (`0`) con un descuento propio (#248) | `ITEM_CON_DESCUENTO` |
| 409 | **Subir** las personas de una entrada con un descuento propio, en % o en Bs (#263): las personas nuevas lo heredarían. Primero se quita el descuento; repetir el mismo número sigue respondiendo 200 | `ITEM_CON_DESCUENTO` |
| 409 | `0` personas, la entrada es el último ítem y la orden tiene descuentos (#44: primero se quita el descuento) | `ORDEN_CON_DESCUENTOS` |
| 409 | El total quedaría por debajo de lo ya cobrado | `PAGADO_SUPERA_TOTAL` |

### Cambiar el Modo de Cobro de Juegos de una Orden (#231)

* **Ruta:** `PUT /api/v1/ordenes/:id/modo-juegos`
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO` (permiso `ordenes.tomar`, ⚠ valor de prueba aprobado por Marcelo el 16/12/2026)
* **Cuerpo de la Solicitud (JSON):** `{ "modo": "TAMANO" }` o `{ "modo": "ENTRADA" }`
* Una orden cambia solo **entre el modo con que empezó y `TAMANO`** (D7 del plan de #228): una orden que empezó en entrada puede pasar a cobro por juego y volver; una que empezó por tamaño no puede pasar a entrada, porque no tiene precio de entrada (`precio_entrada` es `null`).
* Solo si la orden **no tiene juegos ni entradas cargadas**: primero se quitan. Así no se pierde nada cobrado ni quedan préstamos y entradas mezclados. Los productos no importan.
* Pedir el modo que la orden ya tiene responde 200 y no cambia nada.
* Bloquea jornada (`FOR SHARE`) → orden (`FOR UPDATE`), como cargar personas. ⚠ Quién cambió el modo no queda registrado: no hay bitácora todavía (#66).
* **Respuesta Exitosa (200 OK):** `{ "id": 46, "modo_juegos": "TAMANO", "precio_entrada": "10.00" }`
* **Errores:** `400` el modo no es `TAMANO` ni `ENTRADA`; `404` la orden no existe; `409` el día está cerrado (`DIA_CERRADO`), la orden ya está cobrada, tiene juegos o entradas cargadas (`ORDEN_CON_JUEGOS`) o empezó por tamaño y se pide `ENTRADA` (`ORDEN_EMPEZO_POR_TAMANO`).

### Enviar un Pedido por Lote (PWA del personal, #202)

* **Ruta:** `POST /api/v1/ordenes/:id/pedidos`
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO` (permiso `ordenes.tomar`; RF-65). Está en el alcance `pedidos`: funciona con la sesión de la PWA y con la de la web.
* **Para qué:** el mesero arma el pedido de una mesa en el celular y lo envía **de una vez**. Si la respuesta no llega (mala señal) y reintenta, el pedido **no se duplica**: con la web de siempre (`POST /ordenes-productos`), cada reintento sumaba unidades y cobro de más.
* **Cuerpo de la Solicitud (JSON):**
  ```json
  {
    "clave": "3f1c2a9e-8b7d-4c1e-9f2a-6d5b4c3a2b10",
    "lineas": [
      { "producto_id": 5, "cantidad": 2, "comentario": "sin cebolla" },
      { "producto_id": 8, "cantidad": 1 }
    ]
  }
  ```
* **`clave`:** un UUID que genera el cliente **al tocar "Enviar"** y que **reusa en cada reintento** de ese mismo pedido. Se borra cuando el servidor confirma. Es única en la base (`pedido_clave_unica`).
* **`lineas`:** de 1 a **30** líneas. Cada una con `producto_id`, `cantidad` (entero de **1 a 50**) y `comentario` opcional (texto de hasta 255; vacío = sin comentario). Son límites técnicos, no del negocio: cuidan que un error de tipeo no mande 500 hamburguesas. Los demás campos se ignoran.
* **Qué guarda**, en una sola transacción (**todo o nada**):
  * Un `pedido` con la orden, quién lo envió (`empleado_id`, de la sesión) y la clave.
  * Cada línea como una **línea nueva** de la orden (`contenedor_producto` con `pedido_id`), con el precio del catálogo en ese momento (`precio_unitario`, ADR-007), su comentario y su hora. No se suma a las líneas que ya tenía la orden: así cocina ve cada pedido con su hora y su comentario. Dos líneas iguales del mismo pedido (mismo producto y comentario) se juntan en una.
  * Recalcula `orden.total` una vez.
* **Bloqueos:** jornada (`FOR SHARE`) → orden (`FOR UPDATE`), como las demás rutas que cambian una orden (#124, #34). Dos pedidos a la misma orden entran uno detrás del otro y se guardan los dos.
* **Respuesta Exitosa (201 Created):** el pedido con sus líneas.
  ```json
  {
    "repetido": false,
    "pedido": {
      "id": 12,
      "orden_id": 46,
      "empleado_id": 3,
      "clave": "3f1c2a9e-8b7d-4c1e-9f2a-6d5b4c3a2b10",
      "createdAt": "2026-12-11T23:05:00.000Z",
      "lineas": [
        {
          "id": 140,
          "orden_id": 46,
          "producto_id": 5,
          "pedido_id": 12,
          "cantidad": 2,
          "cantidad_recibido": 2,
          "cantidad_preparando": 0,
          "cantidad_terminado": 0,
          "cantidad_enviado": 0,
          "precio_unitario": "35.00",
          "comentario": "sin cebolla",
          "Producto": { "id": 5, "nombre": "Sandwich de Pollo", "precio": "35.00", "zona": "COCINA" }
        }
      ]
    }
  }
  ```
* **Reintento (200 OK):** si ya hay un pedido con esa clave **en esa orden y con el mismo contenido** (las mismas líneas, en cualquier orden), responde `200` con `"repetido": true` y ese pedido, con sus líneas como están ahora. No suma nada. Responde así aunque después se haya cerrado el día o cobrado la orden: el pedido sí se guardó. Si varios reintentos llegan a la vez, se guarda uno solo.
* **Errores** (en todos, no se guarda nada):
  * `400` `PEDIDO_INVALIDO`: falta la clave o no es un UUID; las líneas faltan, están vacías, no son una lista o pasan de 30.
  * `400` `LINEA_INVALIDA`, con `linea` (la posición en la lista, desde 0; el mensaje la cuenta desde 1): producto, cantidad o comentario inválidos, o líneas iguales que juntas pasan de 50 unidades.
  * `400`: el id de la orden no es un número.
  * `404`: la orden no existe. `404` `PRODUCTO_NO_EXISTE`, con `linea`: el producto no existe o se borró del catálogo.
  * `409` `CLAVE_EN_USO`: la clave ya se usó en **otra orden** o **con otro contenido** (no es un reintento). La pantalla tiene que revisar la orden y armar el pedido otra vez, con otra clave.
  * `409` `PRODUCTO_AGOTADO` (#53) o `PRODUCTO_DESACTIVADO` (#563), con `linea`: el producto está agotado o desactivado en el catálogo.
  * `409`: la orden ya está cobrada. `409` `DIA_CERRADO`: el día está cerrado (#34).

### Claves de idempotencia (#282)

Desde #282 ([ADR-016](adr/016-modo-sin-internet.md), decisión 14), **abrir una orden** (`POST /ordenes`), **prestar un juego** (`POST /ordenes-juegos`) y **cobrar** (`POST /ordenes/:id/cobros`) aceptan una `clave` opcional, como los descuentos (#248), los pedidos de la PWA (#202) y las Dragomonedas (#164). Sirve para que un reintento (la respuesta se perdió por mala señal, un doble clic) no duplique una orden, un préstamo ni un cobro, y es la base de la subida de lo hecho sin internet.

* La `clave` es un UUID que genera el cliente al empezar la acción y que **reusa en cada reintento** de esa misma acción. El servidor la guarda en minúsculas, con su **huella** (SHA-256 de lo pedido), en la fila que crea (`orden.clave`, `contenedor_juego.clave`, `cobro.clave`). La base no deja dos filas con la misma clave (`<tabla>_clave_unica`).
* **Misma clave y lo mismo:** es un reintento. Responde `200` con `"repetido": true` y lo que se guardó la primera vez. No crea nada, aunque después se haya cobrado la orden, quitado el préstamo, anulado el cobro o cerrado el día.
* **Misma clave con otra cosa:** responde `409` `CLAVE_USADA` y no crea nada. "Lo mismo" es: la mesa y el `primer_item`, si lo hay (orden); la orden, el juego, la cantidad y el comentario (préstamo); la orden, los pagos (en cualquier orden), las unidades por ítem y quién cobra (cobro).
* **Sin clave:** todo funciona como antes.
* **Pedidos simultáneos con la misma clave:** el servidor busca la clave antes de bloquear nada y otra vez después de bloquear la mesa o la orden; si el primero estaba en curso, el segundo lo espera y responde `repetido`. Si aun así los dos llegan a insertar, la restricción única hace fallar al segundo, que también responde `repetido`.
* La caja (POS) manda la clave al abrir la orden de una mesa y al cobrar; genera otra después de cada cobro registrado. Prestar un juego desde el POS todavía no la manda (cada toque es un préstamo nuevo): la usará la subida de lo hecho sin internet. Los productos no necesitan clave aquí: el pedido por lote (`POST /ordenes/:id/pedidos`) ya es idempotente.

### Historial de impresiones de la comanda (#293)

RF-15: el personal imprime la comanda de una orden **por zona** (`COCINA` o `CAFETERIA`), eligiendo qué productos y cuántas unidades. El servidor guarda cada impresión para que **lo impreso no se vuelva a imprimir**, y **desmarcar** deja unidades otra vez pendientes para reimprimirlas. Es un historial: desmarcar agrega un registro, no borra la impresión. El papel lo sigue sacando el navegador de la caja (`window.print()`); la caja registra la impresión **antes** de abrir el diálogo de impresión.

* **Impreso** de una línea = unidades impresas − unidades desmarcadas. **Pendiente** = `cantidad` − impreso, nunca menos de 0 (si bajaron la cantidad después de imprimir, no queda nada pendiente).
* **Clave obligatoria** ([ADR-016](adr/016-modo-sin-internet.md), decisión 6): cada impresión y cada desmarcado llevan su `clave` (UUID), para que un reintento o la subida de lo hecho sin internet no los duplique. Funciona como en [Claves de idempotencia](#claves-de-idempotencia-282): misma clave y lo mismo = `200` `"repetido": true` (aunque después se haya desmarcado); misma clave con otra cosa = `409 CLAVE_USADA`. "Lo mismo" es la orden, el tipo (imprimir o desmarcar), la zona, las líneas con sus unidades y quién imprime.
* **Se puede imprimir una orden ya cobrada:** la cocina sigue preparando y el mesero entregando sus comandas (#204), e imprimir no cambia dinero. No pide el día abierto.
* **Concurrencia:** bloquea la fila de la orden (`FOR UPDATE`), como toda operación que cambia sus líneas (#124). Dos impresiones a la vez de las mismas unidades: una imprime y la otra recibe `409 SUPERA_PENDIENTE`. Nadie baja la cantidad de una línea entre que se lee lo pendiente y se guarda.

#### Ver lo impreso y el historial

* **Ruta:** `GET /api/v1/ordenes/:id/impresiones` (permiso `ordenes.ver`)
* **Respuesta exitosa (200 OK):** `lineas` son las líneas de producto vigentes de la orden con su zona, lo impreso y lo pendiente; `impresiones`, el historial, lo más nuevo primero.
  ```json
  {
    "orden_id": 12,
    "lineas": [
      { "id": 31, "producto_id": 5, "nombre": "Cappuccino", "zona": "CAFETERIA", "comentario": "sin azúcar",
        "cantidad": 3, "cantidad_impresa": 2, "pendiente": 1 }
    ],
    "impresiones": [
      { "id": 7, "orden_id": 12, "tipo": "IMPRESION", "zona": "CAFETERIA", "clave": "5c0a7f3e-2b1d-4e8a-9c6f-0d3b7e1a4f22",
        "ocurrio_en": "2026-12-17T23:05:00.000Z", "empleado": { "id": 3, "nombre": "Mesero" },
        "lineas": [{ "linea": 31, "producto_id": 5, "nombre": "Cappuccino", "comentario": "sin azúcar", "cantidad": 2 }] }
    ]
  }
  ```
* **Errores:** `400` id inválido; `404` la orden no existe.

#### Imprimir

* **Ruta:** `POST /api/v1/ordenes/:id/impresiones` (permiso `ordenes.tomar`: ADMIN, CAJERO y MESERO, también en el alcance `pedidos`)
* **Cuerpo:** `linea` es el `id` de la línea de la orden (`contenedor_producto`).
  ```json
  { "clave": "5c0a7f3e-2b1d-4e8a-9c6f-0d3b7e1a4f22", "zona": "CAFETERIA", "lineas": [{ "linea": 31, "cantidad": 2 }] }
  ```
* **Respuesta exitosa (201 Created):** `{ "message": "Impresión registrada.", "impresion": { … como en el historial … }, "avisos": [], "repetido": false }`. Quién imprime sale de la sesión; `ocurrio_en` es la hora del servidor.
* **Reintento (200 OK):** `"repetido": true` y la impresión guardada. No imprime nada de nuevo.

#### Desmarcar para reimprimir

* **Ruta:** `POST /api/v1/ordenes/:id/impresiones/desmarcar` (permiso `ordenes.tomar`)
* **Cuerpo y respuesta:** como imprimir, con `"tipo": "DESMARCADO"` en la impresión. La caja desmarca todo lo impreso de una línea; la API acepta menos.

**Errores** de imprimir y desmarcar (en todos, no se guarda nada):

| Código HTTP | Cuándo | `codigo` |
|-------------|--------|----------|
| 400 | Falta la `clave` o no es un UUID; la zona no es `COCINA` ni `CAFETERIA`; `lineas` falta, está vacía (no se puede imprimir sin seleccionar nada) o pasa de 100; una cantidad que no es un entero > 0; una línea repetida | `IMPRESION_INVALIDA` |
| 400 | Una línea no es de esta orden o ya se quitó (con `lineas`) | `LINEA_DE_OTRA_ORDEN` |
| 400 | Una línea es de otra zona (con `lineas`) | `LINEA_DE_OTRA_ZONA` |
| 404 | La orden no existe | — |
| 409 | Imprimir más de lo pendiente (con `linea` y `pendiente`): para reimprimir, primero se desmarca | `SUPERA_PENDIENTE` |
| 409 | Desmarcar más de lo impreso (con `linea` e `impresa`) | `SUPERA_IMPRESO` |
| 409 | La `clave` ya se usó en otra impresión | `CLAVE_USADA` |

**Sin internet.** `IMPRIMIR` de `POST /sin-conexion/lotes` registra el papel con la clave de la operación, la hora acotada de la caja y el empleado de la sesión del corte. Si la zona normalizada no es `COCINA` ni `CAFETERIA`, avisa con `IMPRESION_ZONA_INVALIDA` y no crea historial. Omite los juegos (`IMPRESION_JUEGO`) y las líneas que no pertenecen a la orden (`IMPRESION_LINEA_NO_EXISTE`). Registra solo las líneas válidas y, si no queda ninguna, no crea historial. Suma las cantidades que apuntan a la misma línea por id o UUID. Una línea quitada conserva su historial y tiene cero unidades pendientes. Imprimir de más o en otra zona genera avisos (`IMPRESO_DE_MAS`, `ZONA_DISTINTA`). Si la clave ya se registró en línea, la operación queda `APLICADA` sin duplicar el historial cuando coinciden orden, tipo, zona y líneas con sus cantidades. Si difieren, avisa con `IMPRESION_CLAVE_USADA` sin agregar historial. Estos avisos dejan la impresión `APLICADA` y permiten cobrar en el mismo lote. `ORDEN_BORRADA` sigue siendo un conflicto.

---

## 8. Módulo de Reportes y Métricas (`/api/v1/reportes`)

Procesamiento de datos estadísticos agregados para auditoría del negocio. Requiere token JWT en la cabecera (`Authorization: Bearer <token>`).

### Obtener Datos Analíticos del Dashboard

* **Ruta:** `GET /api/v1/reportes/dashboard`
* **Acceso:** Exclusivo de **`ADMIN`**
* **Parámetros Query (Opcionales para filtrado personalizado):** `?inicio=YYYY-MM-DD&fin=YYYY-MM-DD`
  * Son días **de Bolivia** (`America/La_Paz`): `inicio` desde las 00:00 y `fin` hasta las 23:59:59.999 de ese día. Antes se leían en UTC y una venta a las 21:00 caía en el día siguiente (#27). Las `etiquetas` de las gráficas también son días de Bolivia.
  * Una fecha con otro formato responde `400`. También `400` si llega una sola de las dos fechas o si `inicio` es posterior a `fin` (#31). Sin ninguna, "Todo".
* **Ventas (#31):** solo las órdenes **cobradas** (`finalizado`, no borradas) y sus pagos. Cada orden cuenta el **día de su cobro** (`orden.cobrada_en`, desde #36; antes la fecha de su último pago), aunque se haya abierto el día anterior; una orden abierta no cuenta, aunque ya tenga pagos parciales. De ahí salen `ingresos`, `efectivo` y `qr` (suma de pagos), `ordenes`, las `graficas` (por día de cobro) y los `rankings` (suman **cantidades**, también el de juegos; las entradas por persona no aparecen en el ranking de juegos, #231). `distribucion` reparte lo pagado de cada orden en proporción a lo que valían sus productos y sus juegos (precio cobrado, #22; desde #248, el **neto** de cada línea, con su descuento propio: un juego pagado con un descuento propio no suma a "juegos" lo que entró por la comida), así que `comida + juegos = ingresos` aunque haya descuentos. Antes la gráfica y `ordenes` incluían las órdenes abiertas (`Orden.total`), y el ranking de juegos contaba filas.
* **Reservas (#332, #341)**. `totales.reservas` cuenta las reservas por el día reservado (`reserva.hora`, en hora de Bolivia). Sin rango cuenta todas las reservas. En ambos casos excluye las de estado `CANCELADA`.
* **Mesas ocupadas (#361)**. Estado actual al consultar, independiente del rango. De las mesas activas en pisos activos (`total`), se cuentan una sola vez las que tienen una orden abierta (`finalizado=false`). Una reserva sin orden no ocupa la mesa.
* **Atrasos (#361)**. Se cuentan las llegadas `PRESENTE` con descuento de atraso guardado, incluso sin confirmar, por el día boliviano de `fecha_hora_llegada` (sin rango, todas). Incluye empleados inactivos o borrados. Por empleado se acumulan por separado el porcentaje y los Bs (sumados en centavos). Los descuentos quitados suman cero y cuentan tanto en `cantidad` como en `quitados`. Sin atrasos se devuelve `{"cantidad": 0, "empleados": []}`.
* **Promedios:** se dividen por `dias`, los días reales del rango **contando los dos extremos** (del 09 al 15, 7 días). Antes, con `Math.ceil` sobre un rango que termina a las 23:59:59, salía un día de más. Sin rango, `dias` va del primer al último día con cobros. Una cuenta de total 0 (cerrada sin pagos, descuento del 100 %) **no cuenta como orden** desde #345 (RF-21): no suma en `ordenes`, en `ordenesPromedioDiario` ni en las gráficas, y un día que solo tuvo cuentas en 0 no aparece en `etiquetas`. Lo que se consumió en ella **sí** suma en `rankings`. Entre #36 y #345 sumaba 1 en `ordenes`. Una cuenta de hasta 0.50 Bs cerrada sin pago por la tolerancia (RN-07) sí cuenta: su total no es 0.
* **Respuesta Exitosa (200 OK):**
```json
{
  "mesas": { "ocupadas": 2, "total": 7 },
  "atrasos": {
    "cantidad": 3,
    "empleados": [
      {
        "empleado_id": 8,
        "nombre": "Ana",
        "cantidad": 3,
        "porcentaje_acumulado": 10,
        "monto_acumulado": 3.15,
        "quitados": 1
      }
    ]
  },
  "totales": {
    "ingresos": 5450.00,
    "efectivo": 2150.00,
    "qr": 3300.00,
    "ingresoPromedioDiario": 778.57,
    "ordenes": 84,
    "ordenesPromedioDiario": 12.0,
    "reservas": 14,
    "dias": 7
  },
  "distribucion": {
    "comida": 3850.00,
    "juegos": 1600.00
  },
  "entradas": {
    "personas": 96,
    "monto": 912.00
  },
  "graficas": {
    "etiquetas": ["2026-05-21", "2026-05-22"],
    "ingresos": [450.00, 890.00],
    "ordenes": [8, 14]
  },
  "rankings": {
    "comidas": [["Hamburguesa Dragón", 24], ["Papas Fritas", 18]],
    "juegos": [["Catan", 12], ["Dixit", 9]]
  }
}

```

* **Entradas por persona (#231):** suman en `distribucion.juegos`. `entradas.personas` es cuántas personas pagaron entrada en el rango y `entradas.monto`, lo cobrado por ellas: su parte de lo pagado de cada orden, repartido igual que `distribucion` (con un descuento del 10 %, 4 entradas de 10.00 suman 36.00). Por eso `entradas.monto` nunca supera `distribucion.juegos`.

### Reporte mensual de asistencias (RF-45, #62)

`GET /api/v1/reportes/asistencias?mes=AAAA-MM` requiere `reportes.ver` (solo ADMIN). Solo lectura. Devuelve 400 si falta el mes o es inválido.

La respuesta 200 incluye `mes` y `empleados`. Cada empleado activo o con registros del mes trae `empleado_id`, `nombre`, `dias_de_trabajo_del_mes` (fechas con horario vigente), `porcentaje_acumulado`, `monto_acumulado` y `asistencias`. También trae `sin_confirmar`, cuántas llegadas del mes nadie confirmó (RF-43). Cada registro incluye `id`, `fecha` de Bolivia, `estado` (PRESENTE, FALTA o PERMISO), `aprobado`, `minutos` de atraso y lo que se le descuenta: `descuento_porcentual` (del pago del día) o `descuento_monto` (Bs fijos, #335); el otro es 0. Es el descuento con el que se registró, aunque después se haya cambiado la configuración. Si el administrador lo quitó (RF-44), los dos son 0, `descuento_quitado` es `true` y `descuento_original` (%) y `monto_original` (Bs) dicen cuánto era. Los acumulados suman los porcentajes y los montos de los **atrasos** del mes, incluso pendientes de confirmación, sin los quitados, y excluye anulaciones (RN-11).

⚠ Valores de prueba pendientes de confirmar con el dueño. La ventana divide el sueldo entre los días con horario, aplica a ese pago diario el porcentaje de cada registro y después resta los montos fijos. El neto nunca es menor que 0. Solo se aplican las líneas aceptadas. Inicialmente se aceptan las confirmadas; las que están sin confirmar quedan sin marcar. El neto se redondea a dos decimales en Bs. El sueldo y las casillas se descartan al cerrar y nunca se envían al servidor.

### Órdenes de un Día (#46, RF-13)

* **Ruta:** `GET /api/v1/reportes/ordenes?fecha=AAAA-MM-DD` (sin `fecha`, hoy)
* **Permiso:** `reportes.ver` (solo ADMIN). Un cajero o un mesero recibe 403.
* **Qué lista:** las órdenes que se **abrieron** ese día de Bolivia, de la más nueva a la más vieja, con quién abrió cada una y quién registró cada cobro. Una orden cobrada después de la medianoche sale en el día en que se abrió. No salen las órdenes borradas ni los cobros anulados. Solo lee.
* **Respuesta Exitosa (200 OK):** `estado` es `ABIERTA` (sin cobros), `PARCIAL` o `COBRADA`. Una orden cobrada con `cobros` vacío se cerró sin pago (total 0 o dentro de la tolerancia).
```json
{
  "fecha": "2026-12-24",
  "ordenes": [
    {
      "id": 46,
      "mesa": { "id": 3, "nombre": "Mesa 3", "numero": 3 },
      "abierta_en": "2026-12-24T23:05:00.000Z",
      "abierta_por": { "id": 3, "nombre": "Mesero de Prueba" },
      "estado": "COBRADA",
      "total": 35,
      "cobrada_en": "2026-12-25T01:40:00.000Z",
      "cobros": [
        { "id": 5, "fecha": "2026-12-25T01:40:00.000Z", "monto": 35,
          "pagos": [{ "tipo": "EFECTIVO", "monto": 30 }, { "tipo": "QR", "monto": 5 }],
          "registrado_por": { "id": 2, "nombre": "Cajero de Prueba" } }
      ]
    }
  ]
}
```
* **Sin registro:** `abierta_por` es `null` en las órdenes de antes de #46, y `registrado_por`, en los cobros de antes de #36. No se deducen de otros datos.
* ⚠ Lo hecho sin internet queda a nombre de quien tenía la sesión abierta en la caja (P-51).
* **Errores:** `400` si `fecha` no es un día válido con el formato `AAAA-MM-DD`.

### Ventas por empleado (#47, RF-50)

Ambas consultas requieren `reportes.ver` (solo ADMIN). Sin sesión válida devuelven 401 y sin permiso, 403.

* `GET /api/v1/reportes/operaciones/empleados` devuelve una lista por nombre con solo `{ id, nombre, baja }`. El indicador `baja` es verdadero si el empleado fue dado de baja. Su historial sigue disponible.
* `GET /api/v1/reportes/operaciones?empleado_id=7&desde=2026-09-01&hasta=2026-09-02` incluye ambos días de Bolivia. Sin las dos fechas se consulta hoy. Devuelve 400 si falta el id, no es entero positivo, se envía una sola fecha, el formato no es AAAA-MM-DD, el día no existe o el rango está invertido. Devuelve 404 si el empleado no existe.

La respuesta incluye `empleado_id`, `desde`, `hasta` y dos listas independientes, de más reciente a más antigua.

* `ordenes` contiene `id`, `mesa`, `abierta_en`, `estado` actual (ABIERTA, PARCIAL o COBRADA) y `total` guardado. Se filtra por `abierta_por` y fecha de creación, aunque otro empleado haya cobrado.
* `cobros` contiene `id`, `orden_id`, `mesa`, `fecha`, `monto` y `pagos` con tipo y monto. Se filtra por `registrado_por` y fecha del cobro, incluso si otra persona abrió la orden o se abrió antes del rango. Se excluyen órdenes borradas y cobros anulados.
* En `totales`, `ordenes_abiertas` cuenta todas las aperturas del rango, `ordenes_cobradas` cuenta órdenes distintas con al menos un cobro del empleado y `cobros` cuenta los cobros individuales. Un pago mixto en un solo cobro cuenta una vez. `efectivo` y `qr` suman los pagos de cada método y `total` suma ambos en Bs. Se suma en centavos.

Aquí cada cobro cuenta cuando se recibe, incluso un pago parcial. El dashboard agrupa los pagos por el día en que la orden quedó cobrada (`cobrada_en`). Un cierre sin pago no genera un cobro.

No quedó registrado quién abrió órdenes anteriores a #46 ni quién registró cobros anteriores a #36. Las operaciones sin autor quedan fuera de la lista correspondiente. Sin conexión se atribuyen a la sesión de caja. El reporte no reconstruye quién editó ítems, cambió notas o movió una orden de mesa, ni muestra anulaciones como ingresos.

### Control de Descuentos (solo el administrador)

* **Ruta:** `GET /api/v1/descuentos`
* **Acceso:** `ADMIN` (permiso `descuentos.controlar`; RF-49). Los descuentos no tienen tope ni autorización (RN-06): el control es este listado.
* **Parámetros de consulta (opcionales):** `desde` y `hasta` (`YYYY-MM-DD`, días de Bolivia, los dos extremos incluidos; van juntos), `empleado_id` y `con_canje=1` (solo descuentos con canje, también en los totales).
* `hora` indica cuándo se aplicó el descuento y `orden.hora` cuándo se abrió la orden (HH:mm de Bolivia). Se conserva `mesa` también en la raíz de cada descuento.
* `orden.reserva` trae `{ id, hora, cliente }` con el instante de la reserva y el nombre del titular, o `null` si la orden no tiene reserva registrada.
* `item` trae `{ tipo, id, nombre }` de la línea (`producto` o `juego`, incluida la entrada), o `null` para toda la cuenta. `canje` trae `{ telefono, nombre, monedas }` con la cantidad positiva de Dragomonedas usadas, o `null` si no hubo canje.
* Lista los descuentos **vigentes** (los quitados de la orden no aparecen) de órdenes que no se borraron, del más nuevo al más viejo.
* `descontado`: lo que de verdad descontó en Bs, con el mismo cálculo del total (#248): un descuento por ítem, lo que bajó su línea; un porcentaje general, sobre el subtotal neto; y, si los descuentos suman más que el subtotal, solo hasta llegar a 0 (en el orden en que se aplicaron). La suma de `descontado` es lo que las órdenes dejaron de cobrar. En una orden abierta puede cambiar si se agregan ítems.
* Los descuentos de antes de #39 no guardaron quién los aplicó: llegan con `"empleado": null`.
* **Respuesta Exitosa (200 OK):**
```json
{
  "descuentos": [
    {
      "id": 14,
      "fecha": "2026-11-26T02:55:10.000Z",
      "hora": "22:55",
      "orden": {
        "id": 6, "cobrada": false, "total": 0, "hora": "21:10",
        "mesa": { "id": 1, "nombre": "Mesa 1 (Ventana)", "numero": 1 },
        "reserva": null
      },
      "item": null,
      "canje": null,
      "mesa": { "id": 1, "nombre": "Mesa 1 (Ventana)", "numero": 1 },
      "tipo": "MONTO",
      "valor": 100,
      "descontado": 36,
      "motivo": "Comida entregada por error",
      "empleado": { "id": 3, "nombre": "Mesero de Prueba" }
    }
  ],
  "totales": { "cantidad": 1, "descontado": 36 }
}
```
* **Errores:** `400` con una sola fecha, una fecha mal escrita, el rango al revés o un `empleado_id` que no es un número; `403` para cajero y mesero.

## 9. Módulo de Configuración del Sistema (`/api/v1/configuracion`)

Ajustes operativos globales del negocio y parámetros de penalizaciones. Requiere token JWT en la cabecera (`Authorization: Bearer <token>`).

### Descuentos de Asistencia (#335)

Cuánto descuentan los atrasos, una falta y un permiso (RN-01, RF-44). Reemplaza a `GET /configuracion/descuentos-atraso`, que ninguna pantalla usaba.

* **Rutas:** `GET /api/v1/configuracion/asistencias` y `PUT /api/v1/configuracion/asistencias`
* **Acceso:** `ADMIN` (permiso `configuracion.asistencias`)
* **Cuerpo del `PUT`:** todos los descuentos; reemplaza los anteriores.
```json
{
  "falta": { "tipo": "PORCENTAJE", "valor": 100 },
  "permiso": { "tipo": "PORCENTAJE", "valor": 0 },
  "atrasos": [
    { "condicion": "DESDE", "minutos": 10, "tipo": "MONTO", "valor": 12.5 },
    { "condicion": "DESDE", "minutos": 20, "tipo": "PORCENTAJE", "valor": 20 },
    { "condicion": "MAS_DE", "minutos": 25, "tipo": "PORCENTAJE", "valor": 100 }
  ]
}
```
* **`tipo`:** `PORCENTAJE` del pago del día (entero, hasta 100) o `MONTO` fijo en Bs (hasta dos decimales). `falta` y `permiso` pueden valer 0; un tramo de atraso, no.
* **`condicion`:** `DESDE` incluye el minuto exacto (10:00); `MAS_DE` empieza un segundo después (25:01). RN-01 usa las dos. Se aplica solo el tramo más alto que se alcanzó. Con `atrasos` vacío, ningún atraso descuenta.
* **Respuesta Exitosa (200 OK), en las dos:** la misma forma, con los tramos ordenados y `ultimo_cambio` (`{ "fecha": "…", "empleado": { "id": 1, "nombre": "…" } }`, o `null` si siguen los valores iniciales).
* **Los registros anteriores no cambian:** cada asistencia conserva el descuento con el que se registró.
* **Errores:** `400` con un valor fuera de rango, un tipo o una condición que no existe, más de 20 tramos o dos tramos con los mismos minutos. No se guarda nada.

### Listar Todas las Configuraciones Globales

* **Ruta:** `GET /api/v1/configuracion` 
* **Acceso:** Autenticado (Cualquier rol) 
* Desde #230 (ADR-014) la configuración es **tipada**: cada clave tiene `tipo` (`ENTERO`, `DINERO` u `OPCION`) y la respuesta trae también lo que dice el catálogo del código (`backend/src/config/configuracion.js`): `grupo` (`reservas`, `cobro`, `cierre` o `dragomonedas`), `etiqueta` (la pregunta corta de la pantalla y del historial), `ayuda` (la línea que la explica, #451; `null` en las de las Dragomonedas), `regla`, `unidad`, `minimo`, `maximo`, `opciones` y el `permiso` que la cambia. Así la pantalla no repite esos datos. Ordenada por `clave`.
* `valor`: los `ENTERO` salen como **número** (el modal de reservas no cambia), el `DINERO` como texto con dos decimales (`"10.00"`, como los demás montos de la API) y las `OPCION` como texto.
* **Respuesta Exitosa (200 OK)** (recortada a dos claves):
```json
[
  {
    "id": 1, "clave": "minutos_tolerancia", "tipo": "ENTERO", "valor": 30,
    "descripcion": "Minutos de espera antes de liberar una mesa reservada (RN-02)",
    "grupo": "reservas", "etiqueta": "¿Cuánto se espera a quien no llega?",
    "ayuda": "Pasado este tiempo, la reserva vence y la mesa queda libre.", "regla": "RN-02",
    "unidad": "min", "minimo": 0, "maximo": 1440, "opciones": null, "permiso": "configuracion.editar",
    "createdAt": "…", "updatedAt": "…"
  },
  {
    "id": 8, "clave": "precio_entrada", "tipo": "DINERO", "valor": "10.00",
    "grupo": "cobro", "etiqueta": "Entrada por persona", "ayuda": "Solo si se cobra por persona.", "unidad": "Bs",
    "minimo": 0, "maximo": 9999.99, "opciones": null, "permiso": "configuracion.cobro", "…": "…"
  }
]
```
* Claves: `minutos_tolerancia` (30, RN-02), `ventana_llegada` (60, RN-12: cuánto antes se aparta la mesa) y `ventana_bloqueo` (120, RN-12: separación entre reservas) de reservas; `modo_cobro_juegos` (`TAMANO` o `ENTRADA`) y `precio_entrada` (`10.00`, ⚠ valor de prueba, P-35) del cobro; `avisar_comida_sin_entregar` (`SI` o `NO`; `SI`, ⚠ valor de prueba, P-60) del cierre del día; y las tres `puntos_*` de las Dragomonedas (sección 20). Si a la base le falta una clave que el código necesita, la ruta que la usa responde `500` y el registro del servidor pide correr las migraciones (#70): ya no hay valores de respaldo en el código (antes la tolerancia caía en 20 min, contra los 30 de RN-02).

### Actualización Masiva de Configuraciones
* **Ruta:** `PUT /api/v1/configuracion`
* **Acceso:** `ADMIN`, `CAJERO`, `MESERO` (permiso `configuracion.editar`, RN-16)
* **Cuerpo de la Solicitud (JSON):**
```json
{
  "configuraciones": [
    { "clave": "minutos_tolerancia", "valor": "15" },
    { "clave": "ventana_llegada", "valor": 45 }
  ]
}
```

* `valor`: minutos, entero de 0 a 1440 (número o texto numérico). El máximo, un día, es un límite técnico contra errores de tipeo, no una regla del negocio (#230). Solo las claves de reservas (`minutos_tolerancia`, `ventana_llegada` y `ventana_bloqueo`), cada una una sola vez.
* Se guarda todo o nada: si un valor no sirve, no cambia ninguno (#25).
* Cada valor que cambia queda en el historial con quién lo cambió (`GET /configuracion/cambios`, #230). Guardar el mismo valor no deja fila.
* **Respuesta Exitosa (200 OK):**
```json
{
  "message": "Configuración actualizada con éxito."
}

```
* **Errores:** `400` si falta la lista o está vacía, una clave no existe o se repite, o un valor no es un entero de 0 a 1440 (antes se guardaba cualquier valor y una clave nueva creaba una fila, #25). También `400` con una clave `puntos_*` (Dragomonedas, #164) o del cobro (`modo_cobro_juegos`, `precio_entrada`, #230) o del cierre (`avisar_comida_sin_entregar`, #346), **aunque la mande el ADMIN**: esta ruta la usan el cajero y el mesero, y así podrían subirse el tope, habilitarse la carga masiva o cambiarse el precio de la entrada. Esas claves las cambia solo el administrador con su propia ruta: `PUT /puntos/configuracion` (sección 20, #167), `PUT /configuracion/cobro` y `PUT /configuracion/cierre` (abajo).

### Cambiar el cobro de los juegos (#230, ADR-014)
* **Ruta:** `PUT /api/v1/configuracion/cobro`
* **Acceso:** solo `ADMIN` (permiso `configuracion.cobro`). El precio es dinero, como los precios de los tamaños; el cajero y el mesero reciben `403`.
* **Cuerpo de la Solicitud (JSON):** uno de los dos valores o los dos.
```json
{ "modo_cobro_juegos": "ENTRADA", "precio_entrada": 12 }
```
* `modo_cobro_juegos`: `TAMANO` (por préstamo, según el tamaño del juego, RN-04) o `ENTRADA` (entrada por persona).
* `precio_entrada`: monto de 0 a 9999.99 Bs con hasta dos decimales, como número o texto (`12`, `"7.5"`). Se guarda con dos decimales (`"12.00"`). El 0 se acepta, como en los tamaños (ADR-007); el máximo es un límite técnico contra errores de tipeo.
* Todo o nada, en una transacción, y cada valor que cambia queda en el historial. Las órdenes que ya están abiertas no cambian: cada orden copia el modo y el precio al abrirse (#231).
* **Respuesta Exitosa (200 OK):** los valores que quedaron.
```json
{ "modo_cobro_juegos": "ENTRADA", "precio_entrada": "12.00" }
```
* **Errores:** `400` con un cuerpo vacío o que no es un objeto, una clave que no es del cobro, un modo desconocido o un precio que no es un monto válido; `403` sin el permiso.

### Cambiar los avisos del cierre del día (#346, RF-64)
* **Ruta:** `PUT /api/v1/configuracion/cierre`
* **Acceso:** solo `ADMIN` (permiso `configuracion.cierre`).
* **Cuerpo de la Solicitud (JSON) y Respuesta Exitosa (200 OK):** la misma forma.
```json
{ "avisar_comida_sin_entregar": "NO" }
```
* `avisar_comida_sin_entregar`: `SI` o `NO`. Con `NO`, [cerrar el día](#cerrar-el-día) no responde `COMIDA_SIN_ENTREGAR`. Sirve si el local trabaja solo con la comanda impresa y nadie marca "Entregado" (⚠ P-60). El cambio queda en el historial.
* **Errores:** `400` con un cuerpo vacío, otra clave u otro valor; `403` sin el permiso.

### Historial de la configuración (#230)
* **Ruta:** `GET /api/v1/configuracion/cambios?limite=50`
* **Acceso:** solo `ADMIN` (permiso `configuracion.cobro`).
* Cada cambio de cualquier clave (reservas, cobro, cierre y Dragomonedas), **el más reciente primero**. `limite` es opcional: de 1 a 200, 50 si no viene. Solo se agregan filas: el historial no se edita ni se borra.
* **Respuesta Exitosa (200 OK):**
```json
[
  {
    "id": 2, "clave": "precio_entrada", "etiqueta": "Entrada por persona",
    "valor_anterior": "10.00", "valor_nuevo": "12.00", "fecha": "2026-12-16T15:04:05.000Z",
    "empleado": { "id": 1, "nombre": "Admin" }
  }
]
```
* `empleado` es quien hizo el cambio, también si después lo dieron de baja. Los valores salen como se guardan, en texto.
* **Errores:** `400` con un `limite` que no es un entero de 1 a 200; `403` sin el permiso.

### Respaldos de la base (#75, RF-54)
* **Rutas:** `GET /api/v1/respaldos` (el estado) y `POST /api/v1/respaldos` (hacer uno ahora, sin cuerpo).
* **Acceso:** solo `ADMIN` (permiso `respaldos.gestionar`). El archivo no se descarga por la API: tiene los datos de clientes y empleados.
* **Respuesta Exitosa:** `200 OK` el `GET` y `201 Created` el `POST`, con la misma forma:
```json
{
  "configurado": true,
  "ultimo": {
    "archivo": "drg-20261224-041501.dump", "fecha": "2026-12-24T08:15:01.000Z", "origen": "DIARIO",
    "tamano": 2621440, "copia_externa": { "estado": "SUBIDA" }
  },
  "atrasado": false,
  "guardados": 17,
  "copia_externa_configurada": true,
  "ultima_copia_externa": "2026-12-24T08:15:01.000Z",
  "ultimo_error": null
}
```
* Sin `RESPALDOS_DIR` en el servidor, el `GET` responde solo `{ "configurado": false }`.
* `ultimo` es `null` si no hay ninguno. `origen`: `DIARIO`, `CIERRE` (al cerrar el día), `MANUAL` o `ACTUALIZACION`; `null` en un archivo sin sus datos. `tamano` en bytes.
* `copia_externa.estado`: `SUBIDA`, `FALLO` (con `error`), `SIN_CONFIGURAR` o `PENDIENTE` (se está subiendo, o se cortó). Que falle la copia no invalida el respaldo: el `POST` responde `201` igual.
* `atrasado`: el último tiene más de 26 horas (un día y un margen), o no hay ninguno.
* `ultimo_error`: `{ "fecha", "origen", "mensaje" }` del último intento fallido. Vuelve a `null` con el siguiente que sale bien.
* **Errores:** `403` sin el permiso; `409` `RESPALDOS_SIN_CONFIGURAR` o `RESPALDO_EN_CURSO` (solo el `POST`); `500` si no se pudo hacer (el motivo queda en `ultimo_error` del `GET` y en el registro del servidor, #70).


## 10. Módulo de Categorías (`/api/v1/categorias`)

Clasificación del catálogo de productos y juegos disponibles. Desde #216 cada categoría tiene un **`tipo`**: `JUEGO` (los géneros de los juegos) o `PRODUCTO` (las categorías del menú). Un juego solo acepta categorías `JUEGO` y un producto solo `PRODUCTO`.

### Listar Todas las Categorías

* **Ruta:** `GET /api/v1/categorias`

* **Acceso:** **Público (Sin Token)**

* **Filtro (opcional, #216):** `?tipo=JUEGO` o `?tipo=PRODUCTO` (sin importar mayúsculas). Sin el parámetro devuelve todas. Otro valor → **400** *"El tipo tiene que ser JUEGO o PRODUCTO."*

* **Respuesta Exitosa (200 OK):**
```json
[
{
"id": 1,
"nombre": "Comida Rápida",
"tipo": "PRODUCTO",
"createdAt": "2026-05-27T12:00:00.000Z"
},
{
"id": 2,
"nombre": "Estrategia",
"tipo": "JUEGO",
"createdAt": "2026-05-27T12:00:00.000Z"
}
]

```

### Crear Nueva Categoría
* **Ruta:** `POST /api/v1/categorias`
* **Acceso:** Exclusivo de **`ADMIN`** (Requiere Token JWT)
* **Cuerpo de la Solicitud (JSON):**
  ```json
  {
    "nombre": "Bebidas Calientes",
    "tipo": "PRODUCTO"
  }
  ```

* Al crear y editar, se recortan los espacios exteriores. Un nombre vacío o ausente devuelve **400**. Si otra categoría vigente **del mismo tipo** tiene el mismo nombre, sin distinguir mayúsculas, devuelve **409** *"Ya existe una categoría del mismo tipo con ese nombre."* (#56). Una de juegos y una de productos sí pueden llamarse igual (#274, decisión de Marcelo del 17/12/2026). Lo garantiza la base (índice `categoria_nombre_unico`), también con dos pedidos a la vez.

* `tipo` (#216): `JUEGO` o `PRODUCTO`, sin importar mayúsculas; otro valor → **400**. **Si no viene, crea una de `PRODUCTO`**: el panel todavía no lo manda y así sigue funcionando hasta #220, que lo enviará siempre.

* **Respuesta Exitosa (201 Created):**
```json
{
  "id": 3,
  "nombre": "Bebidas Calientes",
  "tipo": "PRODUCTO",
  "updatedAt": "2026-05-27T14:30:00.000Z",
  "createdAt": "2026-05-27T14:30:00.000Z"
}

```


### Editar el nombre de una categoría (#56)

* **Ruta:** `PUT /api/v1/categorias/:id`
* **Acceso:** solo ADMIN con JWT y permiso `catalogo.gestionar`.
* **Cuerpo JSON:** `{"nombre": "Infusiones"}`.
* **200:** devuelve la categoría actualizada. Conserva el id, el tipo y las asociaciones. Se puede enviar el mismo nombre. Se ignoran los demás campos.
* **Errores:** **400** por nombre inválido, **404** si la categoría no existe y **409** si otra categoría del mismo tipo ya tiene ese nombre (#274).

### Eliminar Categoría (Borrado Lógico)
* **Ruta:** `DELETE /api/v1/categorias/:id`
* **Acceso:** Exclusivo de **`ADMIN`** (Requiere Token JWT)
* **Respuesta Exitosa (200 OK):**
  ```json
  {
    "message": "Categoría eliminada correctamente."
  }



## 11. Módulo de Comandas (`/api/v1/comandas`)

Estado de preparación de los productos en las zonas de despacho (`COCINA` y `CAFETERIA`), para la pantalla de cocina y cafetería y la del mesero en la PWA del personal (#204, RF-64, RF-65, ADR-012). Requiere token JWT en la cabecera (`Authorization: Bearer <token>`).

**Estados de una unidad (#204).** Cada línea de la orden lleva cuatro contadores, y cada unidad avanza por separado (de 3 cafés pueden salir 2 primero). La API usa estos nombres; las columnas de la base no cambiaron, y la traducción está solo en `config/estadosComanda.js`:

| Estado en la API | Columna de `contenedor_producto` | Qué significa | Quién lo pone |
|------------------|----------------------------------|---------------|---------------|
| `PENDIENTE` (`pendiente`) | `cantidad_recibido` | Llegó a cocina y nadie lo empezó | Automático, al pedir |
| `PREPARANDO` (`preparando`) | `cantidad_preparando` | Alguien lo está haciendo | Cocina o cafetería, solo de su zona (`preparar`) |
| `LISTO` (`listo`) | `cantidad_terminado` | Está para llevar a la mesa | Cocina o cafetería, solo de su zona (`preparar`) |
| `ENTREGADO` (`entregado`) | `cantidad_enviado` | Ya está en la mesa | Mesero, cajero o admin; cocina o cafetería, solo de su zona (`entregar`, #423) |

**Zonas (#204, #423).** `COCINA` y `CAFETERIA` ven, preparan y entregan **solo su zona**; el ADMIN prepara y entrega todas; el mesero y el cajero ven y entregan de todas, y no preparan. El mapa está en `config/zonasProducto.js` (`ZONAS_QUE_PREPARA`). ⚠ Si el cajero también prepara bebidas, pendiente de definir con el dueño (P-30).

**Concurrencia (#124, #204).** `preparar` y `entregar` bloquean la jornada (`FOR SHARE`) y después la orden (`FOR UPDATE`), como las demás rutas que cambian una orden. Además cada petición dice **desde qué estado** mueve y **cuántas** unidades: si cuando le toca ya no hay esas unidades (otro cocinero las movió, el mesero bajó la cantidad o quitó la línea), responde `409 COMANDA_CAMBIO` o `404` y no mueve nada (*compare-and-set*). Así dos toques de "Listo" sobre la misma unidad no la mueven dos veces.

### Listar las comandas

* **Ruta:** `GET /api/v1/comandas`
* **Acceso:** permiso `comandas.ver` (todos los roles). Está en el alcance `pedidos`.
* **Parámetros Query (opcional):** `?zona=COCINA` o `?zona=CAFETERIA` (se normaliza: `cafetería` vale). Cocina y cafetería reciben **solo su zona aunque pidan otra**. Una zona que no existe: `400 ZONA_INVALIDA`.
* **Qué devuelve (#33, #204):** las líneas con unidades sin entregar (`entregado < cantidad`) de las órdenes **en curso** y, con el día abierto, también de las órdenes **cobradas en ese día**, con `orden_pagada: true`: si una mesa paga antes de que salga su comida, la cocina no la pierde de vista. ⚠ Propuesta del plan de la PWA, pendiente de definir con el dueño (P-34). No aparecen las de una orden **borrada** ni las cobradas en días anteriores. Las de un producto **borrado del catálogo** siguen, con su nombre y su zona, porque el pedido ya está hecho. Ordenadas de la más antigua a la más nueva. **Sin precios ni totales** (mínimo privilegio).
* **Cabecera:** `Cache-Control: no-cache, private` (la PWA consulta cada pocos segundos; con el `ETag` de Express, si nada cambió responde `304`).
* **Respuesta Exitosa (200 OK):**
```json
{
  "dia_abierto": true,
  "comandas": [
    {
      "id": 89,
      "orden_id": 45,
      "mesa": { "id": 3, "nombre": "Mesa 3", "numero": 3 },
      "producto": { "id": 12, "nombre": "Hamburguesa Dragón", "zona": "COCINA" },
      "comentario": "Sin cebolla",
      "cantidad": 3,
      "pendiente": 1,
      "preparando": 1,
      "listo": 1,
      "entregado": 0,
      "pedido_en": "2026-12-11T19:05:12.000Z",
      "orden_pagada": false
    }
  ]
}
```
* `comentario` es `null` si no hay. `pedido_en` es la hora en que se creó la línea.
* **Cambio (#204, rompe compatibilidad):** antes respondía un arreglo con los campos de la línea (`cantidad_recibido`, `precio_unitario`, `Producto`, `Orden`…). Ninguna pantalla lo usaba.

### Preparar: Pendiente, En preparación y Listo

* **Ruta:** `POST /api/v1/comandas/:id/preparar`
* **Acceso:** permiso `comandas.preparar` (ADMIN, `COCINA` y `CAFETERIA`; el mesero y el cajero no, por separación de funciones). Está en el alcance `pedidos`.
* **Cuerpo:** `{ "desde": "PENDIENTE", "hacia": "PREPARANDO", "cantidad": 1 }`. Los estados se aceptan en minúsculas. `cantidad` es un entero positivo y es obligatoria.
* **Cambios permitidos:** `PENDIENTE → PREPARANDO`, `PREPARANDO → LISTO`, `PENDIENTE → LISTO` (lo que no se prepara, como una gaseosa) y el deshacer de un paso: `PREPARANDO → PENDIENTE` y `LISTO → PREPARANDO`. Cualquier otro: `400 TRANSICION_INVALIDA`.
* Se puede preparar lo de una orden ya cobrada (lo que se cobró se entrega).
* **Respuesta Exitosa (200 OK):** `{ "comanda": { … } }`, con la misma forma que cada comanda de la lista.

### Entregar: de Listo a Entregado

* **Ruta:** `POST /api/v1/comandas/:id/entregar`
* **Acceso:** permiso `comandas.entregar` (todos los roles). ADMIN, CAJERO y MESERO, de cualquier zona; `COCINA` y `CAFETERIA`, solo de la suya, también para deshacer (#423, ADR-020). Está en el alcance `pedidos`.
* **Cuerpo:** `{ "cantidad": 2 }` pasa de `LISTO` a `ENTREGADO`; `{ "cantidad": 1, "deshacer": true }`, de `ENTREGADO` a `LISTO`. `deshacer` es `true` o `false` (por defecto `false`).
* **Respuesta Exitosa (200 OK):** `{ "comanda": { … } }`.

### Errores de `preparar` y `entregar`

| Código | Cuándo | `codigo` |
|--------|--------|----------|
| 400 | El id no es un entero positivo | `COMANDA_INVALIDA` |
| 400 | Un cambio de estado que no se permite, un estado que no existe o un `deshacer` que no es `true` ni `false` | `TRANSICION_INVALIDA` |
| 400 | Falta la cantidad o no es un entero positivo | `CANTIDAD_INVALIDA` |
| 403 | La comanda es de la otra zona (cocina con una bebida, cafetería con un plato). Trae `zona` | `ZONA_AJENA` |
| 404 | La comanda no existe o el mesero la quitó | `COMANDA_NO_EXISTE` |
| 409 | Ya no hay `cantidad` unidades en el estado `desde`. Trae `comanda` con `cantidad` y los cuatro contadores actuales, para que la pantalla se actualice | `COMANDA_CAMBIO` |
| 409 | El día está cerrado (#34) | `DIA_CERRADO` |

`POST /api/v1/comandas/:id/avanzar` **se quitó** en #204 (rompe compatibilidad; ninguna pantalla lo usaba): lo reemplazan `preparar` y `entregar`, que dicen desde dónde mueven.

### Aviso de "Listo" en el celular (`/api/v1/avisos`, #386, ADR-019)

Cuando `preparar` deja unidades en `LISTO`, el servidor envía una notificación a los celulares suscritos, con la app minimizada o la pantalla bloqueada. Se envía **después** de confirmar el cambio y sin esperarla: si falla, la respuesta de `preparar` es la misma.

**Quién la recibe:** los empleados activos con `ordenes.ver`, `ordenes.tomar`, `comandas.ver` y `comandas.entregar` (los que ven las mesas en la PWA), de cualquier mesa, mientras siga abierta la sesión con la que se suscribieron. ⚠ Avisar solo a quien tomó el pedido: pendiente de definir con el dueño. **Qué dice:** la mesa, el plato y cuántas unidades hay listas, sin clientes, comentarios ni precios.

* **Ruta:** `GET /api/v1/avisos/clave`
* **Acceso:** permiso `ordenes.tomar` (ADMIN, CAJERO y MESERO; era `comandas.entregar` hasta #423). Está en el alcance `pedidos`.
* **Respuesta Exitosa (200 OK):** `{ "clave": "BPx…" }`, la clave pública del servidor (VAPID) para `pushManager.subscribe`. `{ "clave": null }` si los avisos no están configurados: la app no los ofrece.

* **Ruta:** `POST /api/v1/avisos/suscripciones`
* **Acceso:** permiso `ordenes.tomar`, solo con la sesión de la PWA.
* **Cuerpo:** lo que da `PushSubscription.toJSON()` en el navegador: `{ "endpoint": "https://…", "keys": { "p256dh": "…", "auth": "…" } }`.
* **Respuesta Exitosa (200 OK):** `{ "message": "Este celular va a recibir los avisos." }`. Repetirlo no crea otra suscripción. Si el mismo celular entra con otro empleado, pasa a ser suyo. Se guardan los últimos 5 celulares de cada empleado.
* **No hay ruta para darse de baja:** `POST /auth/logout`, desactivar al empleado y cambiar su contraseña cierran la sesión y con ella los avisos. También se cortan cuando la sesión vence.

| Código | Cuándo | `codigo` |
|--------|--------|----------|
| 400 | Falta un dato, una clave no mide lo que debe o la dirección no es de un servicio de notificaciones conocido (Google, Apple, Mozilla o Microsoft) | `SUSCRIPCION_INVALIDA` |
| 403 | Se pidió con la sesión de la web de la caja | `SOLO_EN_PEDIDOS` |
| 409 | El servidor no tiene las claves (`AVISOS_*` en el `.env`) | `AVISOS_APAGADOS` |


## 12. Módulo de Juegos en Órdenes (`/api/v1/ordenes-juegos`)

Control detallado de los tiempos de juego prestados en las mesas y vinculados a una orden. Requiere token JWT en la cabecera (`Authorization: Bearer <token>`).

### Listar Juegos en Consumo Actual

* **Ruta:** `GET /api/v1/ordenes-juegos`

* **Acceso:** Autenticado (Cualquier rol operativo)


* **Respuesta Exitosa (200 OK):**
```json
[
  {
    "id": 34,
    "orden_id": 45,
    "tipo": "PRESTAMO",
    "juego_id": 1,
    "hora_inicio": "14:00:00",
    "hora_fin": null,
    "cantidad": 1,
    "precio_unitario": "25.00",
    "comentario": "Falta el dado azul",
    "Juego": {
      "nombre": "Catan"
    }
  }
]


```

* `precio_unitario` es el precio cobrado por unidad, fijado al agregar el juego (#22). Un juego borrado del catálogo sigue apareciendo con sus datos en `Juego`.
* `tipo` (#231): `PRESTAMO` (un juego prestado) o `ENTRADA` (la entrada por persona: `juego_id` y `Juego` son `null` y `cantidad` es el número de personas). La entrada se carga con `PUT /ordenes/:id/entrada`.

### Agregar un Juego a una Orden (Iniciar Préstamo)
* **Ruta:** `POST /api/v1/ordenes-juegos`
* **Acceso:** Autenticado (Cualquier rol operativo)
* **Cuerpo de la Solicitud (JSON):**
  ```json
  {
    "orden_id": 45,
    "juego_id": 1,
    "hora_inicio": "14:00:00",
    "cantidad": 1,
    "comentario": "Falta el dado azul",
    "clave": "1e8b3d5a-7c2f-4a9e-b6d0-3f5c8a2e7b14"
  }

* `clave` (opcional, #282): un UUID para que un reintento no preste el juego dos veces. Ver [Claves de idempotencia](#claves-de-idempotencia-282) en el módulo 7.

* **Respuesta Exitosa (201 Created):** la línea, con `"repetido": false`.
```json
{
  "id": 34,
  "orden_id": 45,
  "juego_id": 1,
  "hora_inicio": "14:00:00",
  "hora_fin": null,
  "cantidad": 1,
  "precio_unitario": "25.00",
  "comentario": "Falta el dado azul",
  "clave": "1e8b3d5a-7c2f-4a9e-b6d0-3f5c8a2e7b14",
  "createdAt": "2026-05-27T14:00:00.000Z",
  "repetido": false
}

```
* **Reintento (200 OK, #282):** con una clave que ya prestó un juego (misma orden, mismo juego, misma cantidad y mismo comentario), responde esa misma línea con `"repetido": true`, aunque después se haya quitado o la orden se haya cobrado. La misma clave con otra cosa responde `409 CLAVE_USADA`; una clave que no es UUID, `400`.

* El servidor guarda en `precio_unitario` el precio **del tamaño del juego** en ese momento (#22, #37). Si después cambia el precio del tamaño, este préstamo sigue cobrando el guardado. Prestar el mismo juego otra vez crea **otra línea**, con el precio de ese momento (D4).
* `cantidad`: entero de **1 a 50** (límite técnico, el mismo de los pedidos de la PWA); con otra cosa (negativa, decimales, un texto) responde `400` (#563). `comentario`: texto de hasta 255 (`400` si no); se guarda sin espacios a los lados, y vacío como `null`.
* Errores: `404` si no existe la orden o el juego, `409` si ya está cobrada (#124, ver *Pedidos simultáneos* en el módulo 7) o si el juego está desactivado en el catálogo (#563), `409` `ORDEN_EN_MODO_ENTRADA` si la orden cobra la entrada por persona (#231: en ese modo los juegos no se prestan sueltos; la orden pasa primero a cobro por juego con `PUT /ordenes/:id/modo-juegos`) y `409` `JUEGO_SIN_TAMANO` si el juego no tiene tamaño: pasa con los del catálogo inicial hasta que el administrador se lo asigna (P-36, #217). La caja muestra el `message` tal cual (#549).

### Cambiar la Cantidad o el Comentario de un Juego en la Orden
* **Ruta:** `PUT /api/v1/ordenes-juegos/:id` (#42)
* **Acceso:** `ordenes.tomar` (ADMIN, CAJERO y MESERO)
* **Cuerpo de la Solicitud (JSON):**
  ```json
  {
    "cantidad": 1,
    "comentario": "Falta el dado azul"
  }
  ```

* Solo se aceptan `cantidad` y `comentario`, ambos opcionales. Los demás campos (precio, juego, orden, tipo, horas) se ignoran: el precio cobrado no cambia (#22). Es lo que usan el "−" y la nota de un juego en el POS.
* `cantidad`: entero mayor que cero (`400` si no; para quitar el juego entero está `DELETE`). **Solo baja** o se queda igual: subirla responde `409` con `"codigo": "CANTIDAD_SOLO_BAJA"` y la cantidad actual. Otra copia del juego se presta otra vez con `POST /ordenes-juegos`, que crea otra línea con el precio del tamaño de ese momento (D4 de #37). Si el `PUT` subiera, las copias nuevas se cobrarían al precio viejo guardado en la línea y heredarían su descuento propio (como la entrada en #263).
* `comentario`: texto de hasta 255 (`400` si es más largo); se guarda sin espacios a los lados, y vacío como `null`. A diferencia de los productos, no hay cocina de por medio: el comentario de un juego siempre se puede cambiar.
* Al cambiar la cantidad se recalcula `orden.total`, con la orden bloqueada (#124).
* **Respuesta Exitosa (200 OK):** la línea, con `Juego.nombre`, como en `POST`.
* **Errores** (no se guarda nada, tampoco el comentario):
  * `404` si la línea no existe.
  * `409` si la orden ya está cobrada, o `DIA_CERRADO` con el día cerrado (#34).
  * `409 ITEM_PAGADO`: no baja por debajo de las copias ya pagadas en la cuenta por ítems (#36), con `pagadas`.
  * `409 ITEM_CON_DESCUENTO`: con un descuento propio en Bs, no baja si el descuento quedaría mayor que la línea (#248). Un porcentaje baja con la línea, así que no lo impide.
  * `409 LINEA_DE_ENTRADA`: la entrada por persona (`tipo: "ENTRADA"`) no se cambia aquí, sino con `PUT /ordenes/:id/entrada` (#231).

### Finalizar Préstamo de Juego (Fijar Hora de Fin)
* **Ruta:** `PATCH /api/v1/ordenes-juegos/:id/terminar`
* **Acceso:** Autenticado (Cualquier rol operativo)
* `hora_inicio` (al agregar el juego) y `hora_fin` las pone el servidor con la hora de Bolivia, en formato `HH:mm:ss` (#27). Antes `hora_fin` quedaba en hora UTC. El `hora_inicio` que llegue en el cuerpo se ignora.
* **Respuesta Exitosa (200 OK):**
  ```json
  {
    "message": "Uso del juego finalizado con éxito.",
    "data": {
      "id": 34,
      "hora_inicio": "14:00:00",
      "hora_fin": "15:30:00"
    }
  }


### Remover Juego de la Orden (Cancelación)

* **Ruta:** `DELETE /api/v1/ordenes-juegos/:id`
* Con el día cerrado o sin abrir, responde `409 DIA_CERRADO` sin modificar la orden (#299).

* **Acceso:** Autenticado (Cualquier rol operativo)

* **Errores `409`** (no se quita nada): el juego ya se pagó en la cuenta por ítems (`ITEM_PAGADO`, #36), tiene un descuento propio (`ITEM_CON_DESCUENTO`, #248: primero se quita el descuento), o es el último ítem y la orden tiene descuentos (`ORDEN_CON_DESCUENTOS`, #44: primero se quita el descuento). Quitar el último ítem deja la orden abierta y vacía.


* **Respuesta Exitosa (200 OK):**
```json
{
  "message": "Registro de juego removido de la orden correctamente."
}

```



## 13. Módulo de Productos en Órdenes (`/api/v1/ordenes-productos`)

Control e inserción detallada de los platos, bebidas y snacks vinculados a una orden abierta. Requiere token JWT en la cabecera (`Authorization: Bearer <token>`).

### Listar Elementos Consumidos en las Órdenes

* **Ruta:** `GET /api/v1/ordenes-productos`

* **Acceso:** Autenticado (Cualquier rol operativo)


* **Respuesta Exitosa (200 OK):**
```json




[
{
"id": 102,
"cantidad": 3,
"cantidad_recibido": 3,
"cantidad_preparando": 0,
"cantidad_terminado": 0,
"cantidad_enviado": 0,
"precio_unitario": "15.00",
"comentario": "Bien cocidas",
"orden_id": 45,
"producto_id": 5
}
]

```

* `precio_unitario` es el precio cobrado por unidad (#22). Un producto borrado del catálogo sigue apareciendo con sus datos en `Producto`.

### Agregar Producto a una Orden (Generar Comanda)
* **Ruta:** `POST /api/v1/ordenes-productos`
* **Acceso:** Autenticado (Cualquier rol operativo)
* **Cuerpo de la Solicitud (JSON):**
  ```json
  {
    "orden_id": 45,
    "producto_id": 5,
    "cantidad": 3,
    "comentario": "Bien cocidas"
  }

* **Respuesta Exitosa (201 Created):**
```json
{
  "id": 102,
  "orden_id": 45,
  "producto_id": 5,
  "cantidad": 3,
  "cantidad_recibido": 3,
  "precio_unitario": "15.00",
  "comentario": "Bien cocidas",
  "createdAt": "2026-05-27T14:45:00.000Z"
}

```

* El servidor guarda en `precio_unitario` el precio del producto en ese momento (#22). Si la orden ya tiene ese producto **con el mismo precio**, se suma la cantidad a esa línea; si el precio cambió desde entonces, se crea una línea nueva con el precio nuevo.
* Con varios pedidos del mismo producto a la vez se suman todas las unidades en **una sola línea** (#124). Errores: `404` si no existe la orden o el producto y `409` si ya está cobrada (ver *Pedidos simultáneos* en el módulo 7) o si el producto está agotado o desactivado en el catálogo (#563).
* `cantidad`: entero de **1 a 50** por vez (límite técnico, el mismo de los pedidos de la PWA). Con otra cosa (negativa, decimales, un texto) responde `400` y la línea no cambia (#563). Esta ruta solo suma: para bajar está `PUT`, que cuida lo ya cobrado y lo que cocina empezó.
* Desde #202 solo se suma a una línea **de la web** (`pedido_id` nulo) **con el mismo comentario** (sin comentario es lo mismo que `""`). Antes, "Hamburguesa normal" se sumaba a "Hamburguesa sin cebolla" y el comentario quedaba para todas. Las líneas de un pedido de la PWA (`POST /ordenes/:id/pedidos`) nunca se suman.
* Desde #248 (D3) **nunca se suma a una línea con un descuento propio**: el producto igual pedido después va en una línea nueva, sin descuento (si no, el 50 % de un café alcanzaría a los cafés de después). `comentario`: texto de hasta 255 (`400` si es más largo); se guarda sin espacios a los lados, y vacío como `null`.



### Actualizar Cantidad o Comentario de un Producto en la Orden
* **Ruta:** `PUT /api/v1/ordenes-productos/:id`
* Con el día cerrado o sin abrir, responde `409 DIA_CERRADO` sin modificar la orden (#299).
* **Acceso:** Autenticado (Cualquier rol operativo)
* **Cuerpo de la Solicitud (JSON):**
  ```json
  {
    "cantidad": 4,
    "comentario": "Bien cocidas y con salsa extra"
  }
  ```

* Solo se aceptan `cantidad` y `comentario`, ambos opcionales. Los demás campos se ignoran.
* Si se envía `cantidad`, debe ser un número entero mayor que cero. Una cantidad inválida responde `400 Bad Request` y no guarda cambios.
* Si cambia la cantidad, las unidades empezadas son la suma de `cantidad_preparando`, `cantidad_terminado` y `cantidad_enviado`. Se permite bajar hasta esa suma inclusive. Solo se recalcula `cantidad_recibido` como la cantidad nueva menos las unidades empezadas. Editar solo el comentario deja intactos los contadores.
* Si la cantidad cambia y queda por debajo de las unidades empezadas, la ruta responde `409 Conflict` con `codigo: "ITEM_EN_PREPARACION"` y `empezadas` (#44), y no guarda cambios, incluido el comentario. La regla del límite es un valor de prueba. ⚠ pendiente de definir con el dueño.
* Con un descuento propio (#248), la cantidad no baja si el descuento quedaría mayor que la línea: `409 ITEM_CON_DESCUENTO` ("quita primero el descuento"). Un porcentaje baja con la línea, así que nunca lo impide.
* **El comentario solo cambia mientras ninguna unidad empezó** (#202). Si cocina o cafetería ya empezó alguna (en preparación, lista o entregada), cambiarlo responde `409` con `codigo: "ITEM_EN_PREPARACION"` y `empezadas`, y no guarda nada: el producto se prepara con el comentario anterior. Lo que haga falta se pide en otra línea. Mandar el mismo comentario (o solo la cantidad) sí se acepta. ⚠ Propuesta del plan de la PWA (D5), pendiente de definir con el dueño.


* **Respuesta Exitosa (200 OK):**
```json
{
  "id": 102,
  "cantidad": 4,
  "comentario": "Bien cocidas y con salsa extra"
}

```


### Eliminar Producto de la Orden (Cancelación de Línea)
* **Ruta:** `DELETE /api/v1/ordenes-productos/:id`
* Con el día cerrado o sin abrir, responde `409 DIA_CERRADO` sin modificar la orden (#299).
* **Acceso:** Autenticado (Cualquier rol operativo)
* **Errores `409`** (no se quita nada):
  * `ITEM_PAGADO`: alguna unidad ya se pagó en la cuenta por ítems (#36).
  * `ITEM_EN_PREPARACION`: cocina o cafetería ya empezó alguna unidad (en preparación, terminada o entregada), con `empezadas` (#44). Misma regla que bajar la cantidad (#43). El mensaje indica el área según la zona del producto. Ejemplo para un cappuccino: «Cafetería ya empezó 2: no se puede quitar. Si no se van a cobrar, usa Descuento y escribe el motivo.» ⚠ Valor de prueba, pendiente de definir con el dueño.
  * `ITEM_CON_DESCUENTO`: la línea tiene un descuento propio (#248); primero se quita el descuento.
  * `ORDEN_CON_DESCUENTOS`: es el último ítem y la orden tiene descuentos; primero se quita el descuento (#44).
* Quitar el último ítem deja la orden abierta y vacía; no la borra (#44).
* **Respuesta Exitosa (200 OK):**
  ```json
  {
    "message": "Producto removido de la orden correctamente."
  }



## 14. Módulo de Mesas (`/api/v1/mesas`)

Administración de la distribución física de los muebles del establecimiento. Requiere token JWT en la cabecera (`Authorization: Bearer <token>`).

### Listar Todas las Mesas

* **Ruta:** `GET /api/v1/mesas`

* **Acceso:** Autenticado (Cualquier rol operativo)


* **Parámetros Query (Opcionales):** `?piso_id=1&activo=true` (Para filtrados de salón)
* `estado`: 0 libre, 1 ocupada, 3 reservada. La ruta **solo lee** (#51): el servidor aparta la mesa `ventana_llegada` antes de la reserva (RN-12) y la libera si la reserva vence (RN-02), con una tarea que corre cada 30 segundos. Un cambio que depende solo de la hora puede tardar eso en verse.
* **Respuesta Exitosa (200 OK):**
```json


[
{
"id": 1,
"nombre": "Mesa Dragón Imperial",
"numero": 10,
"estado": 0,
"piso_id": 1,
"cantidadMinima": 2,
"cantidadMaxima": 6,
"activo": true,
"Piso": { "nombre": "Planta Baja" },
"Reservas": [
  { "hora": "2026-12-25T00:00:00.000Z", "cantidad_personas": 4, "cliente": "Cliente de Prueba" }
],
"orden_abierta": { "id": 31, "total": 96.5, "abierta_en": "2026-12-24T22:55:00.000Z" }
}
]

```
* **`orden_abierta` (#403):** la orden sin cobrar de la mesa, o `null`. `total` es el mismo de `GET /ordenes/:id/cuenta`: el de la cuenta completa, con sus descuentos, **sin restar lo ya cobrado** si hay un pago parcial. `abierta_en` es cuándo se abrió.
* **`Reservas` (#403):** las pendientes, de la más próxima a la más lejana. Incluye la de un cliente **atrasado** mientras no pase `minutos_tolerancia` (RN-02); antes solo venían las de hora futura. `cantidad_personas` y `cliente` pueden ser `null`. Del cliente va **solo el nombre**, nunca el teléfono ni el CI.

### Crear Nueva Mesa
* **Ruta:** `POST /api/v1/mesas`
* **Acceso:** Exclusivo de **`ADMIN`**
* **Cuerpo de la Solicitud (JSON):**
  ```json
  {
    "nombre": "Mesa Esquina Lateral",
    "numero": 12,
    "piso_id": 2,
    "cantidadMinima": 1,
    "cantidadMaxima": 4
  }

* **Respuesta Exitosa (201 Created):**
```json
{
  "id": 25,
  "nombre": "Mesa Esquina Lateral",
  "numero": 12,
  "estado": 0,
  "piso_id": 2,
  "cantidadMinima": 1,
  "cantidadMaxima": 4,
  "activo": true,
  "createdAt": "2026-05-27T14:50:00.000Z"
}

```

* Solo se aceptan `nombre`, `numero`, `piso_id`, `cantidadMinima`, `cantidadMaxima` y `activo`; los demás campos se ignoran, también al editar (#584). `estado` (libre, ocupada o reservada) lo manejan las órdenes y las reservas.
* **400** si `cantidadMaxima` queda menor que `cantidadMinima`, al crear y al editar cualquiera de las dos.
* `nombre` (hasta 100 caracteres) y `numero` son obligatorios: sin ellos responde **400** (antes 500, T4, #28).
* **409** *"Ya existe una mesa con ese número en ese piso."* si otra mesa no borrada del mismo piso tiene ese número, también si está desactivada (#48, #274: índice `mesa_numero_por_piso`). Lo mismo al editar `numero` o `piso_id`.
* **409** `"codigo": "PISO_DESACTIVADO"` si el piso está desactivado y la mesa se crea activa; con `"activo": false` sí se crea (#48).

### Actualizar Mesa / Activar o Desactivar
* **Ruta:** `PUT /api/v1/mesas/:id`
* **Acceso:** Exclusivo de **`ADMIN`**
* **Cuerpo de la Solicitud (JSON):** los campos que cambian.
  ```json
  {
    "nombre": "Mesa VIP Central",
    "activo": false
  }
  ```
* **Respuesta Exitosa (200 OK):** la mesa actualizada.
  ```json
  {
    "id": 25,
    "nombre": "Mesa VIP Central",
    "activo": false
  }
  ```
* **Las mesas no se borran, se desactivan (RN-09, #48).** Una mesa desactivada no aparece en el mapa (`?activo=true`), no se le abre ni se le mueve una orden, y conserva su número en el piso: para reusarlo, se le cambia el número a la vieja.
* **Desactivar** (`activo` de `true` a `false`) responde **409** si la mesa tiene:
  * una orden abierta, aunque esté pagada en parte (`"codigo": "MESA_CON_ORDEN_ABIERTA"`): hay que cobrarla, liberar la mesa o mover la orden;
  * reservas `PENDIENTE` que todavía pueden llegar: las atrasadas dentro de `minutos_tolerancia` y **todas las futuras, aunque sean de otro día** (`"codigo": "MESA_CON_RESERVAS"`, `"reservas": [ids]`; el mensaje dice cuántas y la fecha y hora de la próxima). Hay que moverlas o cancelarlas. ⚠ Pendiente de definir con el dueño: si prefiere contar solo las reservas cercanas. Crear o mover una reserva bloquea la misma mesa y responde 409 si está desactivada (#289), así que una reserva no se cuela mientras se desactiva.
* **Una mesa activa está en un piso activo:** activarla, mudarla de piso estando activa o crearla activa (`POST /mesas`) en un piso desactivado responde **409** `"codigo": "PISO_DESACTIVADO"`. Una mesa desactivada sí se puede crear o editar en un piso desactivado.
* `piso_id` de un piso que no existe: **400**. Número repetido en el piso: **409** (ver *Crear Nueva Mesa*).
* **Concurrencia:** bloquea la mesa (`FOR UPDATE`) y después su piso (`FOR SHARE`). Abrir y mover una orden también bloquean la mesa, así que no se abre una orden en una mesa que se está desactivando; y desactivar el piso espera a quien activa una mesa en él (y al revés).

### Eliminar Mesa (ya no existe)
* `DELETE /api/v1/mesas/:id` se quitó en #48 (**BREAKING CHANGE**): responde **404**. Las mesas se desactivan con `PUT /api/v1/mesas/:id` y `{ "activo": false }`. Antes hacía un borrado lógico (`deletedAt`) y la mesa desaparecía también de las órdenes y comandas que la usaban.


## 15. Módulo de Pisos (`/api/v1/pisos`)

Control estructural de los diferentes niveles o plantas del local comercial. Requiere token JWT en la cabecera (`Authorization: Bearer <token>`).

### Listar Todos los Pisos

* **Ruta:** `GET /api/v1/pisos`

* **Acceso:** Autenticado (Cualquier rol operativo)


* **Parámetros Query (Opcionales):** `?activo=true` (Para el mapa del salón diario)
* **Respuesta Exitosa (200 OK):**
```json


[
{
"id": 1,
"nombre": "Planta Baja",
"numero": 1,
"activo": true
},
{
"id": 2,
"nombre": "Terraza Dragón",
"numero": 2,
"activo": true
}
]

```

### Crear Nuevo Piso
* **Ruta:** `POST /api/v1/pisos`
* **Acceso:** Exclusivo de **`ADMIN`**
* **Cuerpo de la Solicitud (JSON):**
  ```json
  {
    "nombre": "Piso Ejecutivo 3",
    "numero": 3
  }


* **Respuesta Exitosa (201 Created):**
```json
{
  "id": 3,
  "nombre": "Piso Ejecutivo 3",
  "numero": 3,
  "activo": true,
  "createdAt": "2026-05-27T14:55:00.000Z"
}



```

### Actualizar Nombre, Número o Estado de Actividad del Piso
* Al crear y al editar un piso solo se aceptan `nombre`, `numero` y `activo`; los demás campos se ignoran (#584).
* **Ruta:** `PUT /api/v1/pisos/:id`
* **Acceso:** Exclusivo de **`ADMIN`**
* **Cuerpo de la Solicitud (JSON):** los campos que cambian.
  ```json
  {
    "nombre": "Zona VIP Terraza",
    "activo": true
  }
  ```
* **Respuesta Exitosa (200 OK):** el piso actualizado.
  ```json
  {
    "id": 3,
    "nombre": "Zona VIP Terraza",
    "numero": 3,
    "activo": true
  }
  ```
* **Los pisos no se borran, se desactivan (RN-09, #48).** Desactivar un piso con mesas activas responde **409** `"codigo": "PISO_CON_MESAS_ACTIVAS"` con `mesas_activas` (cuántas): primero se desactivan sus mesas, cada una con sus reglas. Las mesas ya desactivadas no cuentan.
* Bloquea el piso (`FOR UPDATE`): si a la vez alguien activa o agrega una mesa en ese piso, uno de los dos espera al otro y responde 409.

### Eliminar Piso (ya no existe)
* `DELETE /api/v1/pisos/:id` se quitó en #48 (**BREAKING CHANGE**): responde **404**. Los pisos se desactivan con `PUT /api/v1/pisos/:id` y `{ "activo": false }`.


## 16. Módulo de Apertura y Cierre del Día (`/api/v1/jornadas`)

El día de trabajo (jornada) se abre, se cierra y se reabre en el servidor (#34, RF-22; #35, RF-56). Antes el cierre se guardaba solo en el `localStorage` del navegador que lo cerraba (T15): otro navegador no lo veía y el servidor seguía aceptando órdenes. `GET /api/v1/reportes/cierre-dia` nunca existió (T15, se eliminó en #15).

* **Permiso:** `dia.abrir_cerrar` (ADMIN, CAJERO y MESERO; RN-16), solo con la sesión de la web: la de la PWA del personal responde 403 `FUERA_DE_LA_APLICACION` (#200). Para reabrir, quien firma necesita además `dia.reabrir` (solo ADMIN, ⚠ valor de prueba, P-09).
* **Reglas:**
  * Un solo día abierto a la vez y una jornada por fecha (restricciones únicas en la base). La fecha es el día de Bolivia en que se abrió.
  * Abrir y cerrar piden el **CI y la contraseña de quien lo hace** (como la llegada, RF-43): quien tiene la sesión presta la pantalla. Tiene que ser un empleado activo con el permiso.
  * **Con el día cerrado (o sin abrir), estas rutas responden `409`** con `"codigo": "DIA_CERRADO"`: `POST /ordenes`, `POST /ordenes/:id/cobros`, `DELETE /ordenes/:id/cobros/:cobroId` (#36), `POST /ordenes/:id/pedidos` (#202), `POST /ordenes-productos`, `POST /ordenes-juegos`, `PUT /ordenes-juegos/:id` (#42), `PUT /ordenes-productos/:id`, `DELETE /ordenes-productos/:id` y `DELETE /ordenes-juegos/:id` (#299), `POST /comandas/:id/preparar` y `POST /comandas/:id/entregar` (#204). Lo demás (ver mesas, órdenes, reservas…) sigue funcionando.
  * No se puede cerrar con órdenes abiertas (⚠ decisión de Marcelo, confirmar con el dueño el 10/12): hay que cobrarlas o borrarlas antes.
  * **Reabrir** (#35) vuelve a poner abierta **la misma jornada**: el índice que garantiza un solo día abierto, el candado de `DIA_CERRADO` y el cierre no cambian. Solo se reabre el último día cerrado (⚠ valor de prueba, P-09). Cada reapertura queda en `jornada_reapertura`.

### Estado del Día

* **Ruta:** `GET /api/v1/jornadas/actual`
* **Respuesta Exitosa (200 OK):** la jornada abierta; si no hay ninguna, la última cerrada con su resumen; si nunca se abrió un día, `{ "abierta": false, "jornada": null }`.
  ```json
  {
    "abierta": false,
    "jornada": {
      "id": 12,
      "fecha": "2026-11-25",
      "abierta_por": 3,
      "abierta_en": "2026-11-25T13:02:11.000Z",
      "monto_inicial": "200.00",
      "cerrada_por": 2,
      "cerrada_en": "2026-11-26T02:40:05.000Z",
      "resumen": {
        "ordenes": 2,
        "ingresos": 68,
        "efectivo": 38,
        "qr": 30,
        "descuentos": { "cantidad": 1, "monto": 11 },
        "redondeo": 0,
        "caja": { "esperado": 238, "contado": 233, "diferencia": -5, "nota": "Se compró hielo" }
      },
      "abridor": { "id": 3, "nombre": "Mesero de Prueba" },
      "cerrador": { "id": 2, "nombre": "Cajero de Prueba" },
      "reaperturas": []
    }
  }
  ```
* `reaperturas` (#35): cada vez que se reabrió el día, en orden. Ver *Reabrir un Día Cerrado*.
* `monto_inicial` (#65): el dinero que había en la caja al abrir. `null` = no se anotó (días anteriores a #65), que no es lo mismo que `"0.00"`.
* `resumen.caja` (#65): el arqueo, ver *Cerrar el Día*. Los cierres anteriores a #65 no lo tienen.

### Saber si el Día está Abierto

* **Ruta:** `GET /api/v1/jornadas/estado` (#200)
* **Permiso:** `dia.ver` (todos los roles, también `COCINA` y `CAFETERIA`, y la sesión de la PWA)
* **Respuesta Exitosa (200 OK):** solo `{ "abierto": true }` o `{ "abierto": false }`: sin montos, fechas ni quién abrió, a diferencia de `GET /jornadas/actual`, que es la pantalla del día de la caja.
* Lleva `Cache-Control: no-cache, private`: la PWA la consulta seguido (cada 15 s con el día cerrado) y ningún intermediario guarda la respuesta. Con el `ETag` de Express, si no cambió responde 304.

### Cierres Anteriores

* **Ruta:** `GET /api/v1/jornadas/cierres?pagina=1` (#347)
* **Permiso:** `reportes.ver` (solo ADMIN). Un cajero o un mesero recibe 403.
* **Respuesta Exitosa (200 OK):** los días cerrados del más nuevo al más viejo, de a 20: `{ "pagina": 1, "por_pagina": 20, "total": 37, "cierres": [ { … } ] }`. Cada elemento tiene la forma de `jornada` en *Estado del Día*, con `abridor`, `cerrador` y `reaperturas`.
* **Solo lectura:** devuelve lo guardado en cada cierre, sin recalcular. Un cierre anterior a #65 no tiene `resumen.caja` y su `monto_inicial` es `null` (no se anotó); uno anterior a #345 puede contar las cuentas de total 0 en `ordenes`.
* Un día reabierto que sigue abierto no sale hasta que se vuelva a cerrar.
* **Errores:** `400` si `pagina` no es un entero de 1 o más.

### Abrir el Día

* **Ruta:** `POST /api/v1/jornadas`
* **Cuerpo de la Solicitud (JSON):** `{ "ci": "3456789LP", "contrasenia": "...", "monto_inicial": 200 }` (credenciales de quien abre). `monto_inicial` es obligatorio desde #65 (**BREAKING CHANGE**): el dinero que hay en la caja, de 0 o más y con hasta 2 decimales.
* **Respuesta Exitosa (201 Created):** `{ "message": "Día abierto.", "jornada": { … } }` con `abierta_por` = el empleado de esas credenciales.
* **Errores:**
  * `400`: falta el CI o la contraseña, o `monto_inicial` falta o no es válido.
  * `403`: CI o contraseña incorrectos, empleado inactivo o sin el permiso (no `401`: la sesión de quien presta la pantalla sigue siendo válida, #26).
  * `409`: ya hay un día abierto (`"El día 24/11/2026 sigue abierto: ciérralo primero."`), o el día de hoy ya se cerró (el administrador lo reabre: ver *Reabrir un Día Cerrado*).

### Cerrar el Día

* **Ruta:** `POST /api/v1/jornadas/actual/cerrar`
* **Cuerpo de la Solicitud (JSON):** `{ "ci": "2345678LP", "contrasenia": "...", "monto_contado": 233 }` (credenciales de quien cierra; puede ser otra persona que la que abrió).
  * `monto_contado`: obligatorio desde #65 (**BREAKING CHANGE**). El dinero que se contó en la caja, de 0 o más y con hasta 2 decimales.
  * `cerrar_sin_confirmar`, `cerrar_sin_entregar` y `aceptar_diferencia` (opcionales): solo `true` acepta el aviso `ASISTENCIAS_SIN_CONFIRMAR`, `COMIDA_SIN_ENTREGAR` o `ARQUEO_NO_CUADRA`. Cada uno acepta el suyo. Los avisos salen de a uno y en ese orden: al repetir la petición se mandan también los que ya se aceptaron.
  * `nota_arqueo` (opcional): texto de hasta 255 caracteres.
* **Respuesta Exitosa (200 OK):** `{ "message": "Día cerrado.", "jornada": { … } }` con `cerrada_por`, `cerrada_en` y el `resumen` guardado. También trae `faltas`, las que registró este cierre: `[{ "id": 5, "nombre": "Ana Pérez" }]` (vacía si no hubo).
* **Faltas (RF-43, #335):** en la misma transacción, cada empleado activo que tenía turno el día que se cierra y no marcó llegada ni permiso queda con una `FALTA`, ya confirmada y sin `aprobada_por` (la puso el sistema), con el descuento vigente. ⚠ Valor de prueba: el momento (al cerrar) y a quiénes. No hay falta si el turno todavía no empezó al cerrar, si se agregó a la agenda después de su hora de entrada, ni en un día que no se abrió. Reabrir y volver a cerrar no la duplica ni repone una que se anuló. Si alguien marca su llegada en ese mismo momento, vale la llegada.
* **Resumen** (valor de prueba hasta que el dueño responda P-09): órdenes cobradas, total, efectivo, QR y descuentos (cantidad y Bs) de lo cobrado **entre la apertura y el cierre**. Sale de la misma consulta que el dashboard (#31: órdenes cobradas, por `orden.cobrada_en` desde #36), así que coinciden. Una cuenta de total 0 no suma en `ordenes` desde #345 (RF-21), pero su descuento sí se suma en `descuentos`. Desde #36, los descuentos en Bs son lo que valían los ítems menos el **total** de las órdenes, y `redondeo` es el total menos lo cobrado (lo aceptado por la tolerancia de 0.50, RN-07): ítems = cobrado + descuentos + redondeo. Antes los descuentos eran "ítems − cobrado" y una orden de 61 cobrada con 60.60 sumaba 0.40 como descuento. Los resúmenes ya congelados no cambian: los de antes de #36 no tienen `redondeo`, y los de antes de #345 cuentan las cuentas de total 0, así que pueden mostrar más órdenes que el dashboard de ese día.
* **Arqueo** (RF-23, #65), en `resumen.caja`: `esperado` = `monto_inicial` + `efectivo` del resumen, `contado`, `diferencia` = contado − esperado (negativa si falta) y `nota`. El QR no entra. Se calcula en centavos, con la jornada bloqueada (`FOR UPDATE`): un cobro o una anulación a la vez esperan al cierre o el cierre los espera, así que ninguno queda fuera de la cuenta. Se guarda el resultado y no se recalcula después. En un día sin `monto_inicial`, `esperado` y `diferencia` son `null` y no hay aviso.
* **Respaldo** (#75, ADR-004): después de cerrar, el servidor respalda la base por su cuenta. La respuesta no lo espera, y si falla el día queda cerrado igual.
* **Volver a cerrar un día reabierto** (#35) es la misma ruta: el resumen se calcula otra vez desde la primera apertura, así que incluye lo de antes y lo de después de la reapertura. También se cuenta otra vez todo el dinero, con el mismo `monto_inicial`. El resumen anterior, con su arqueo, queda en la reapertura (`resumen_anterior`).
* **Errores:**
  * `400` y `403`: como al abrir. También `400` si `monto_contado` falta o no es válido, o si `nota_arqueo` no es un texto o pasa de 255 caracteres.
  * `409` `CONFLICTOS_SIN_RESOLVER` (#298, ADR-016 decisión 15): hay operaciones del modo sin internet en conflicto en lotes de este día. Se resuelven en la [revisión](#revisión-de-conflictos-y-avisos-298) antes de cerrar. Se comprueba antes que las órdenes abiertas:
    ```json
    {
      "success": false,
      "status": 409,
      "message": "No se puede cerrar el día: hay 2 operación(es) del modo sin internet en conflicto (1 orden(es)). El administrador las resuelve en Administración → Órdenes sin internet.",
      "codigo": "CONFLICTOS_SIN_RESOLVER",
      "conflictos": 2,
      "ordenesEnConflicto": [{ "orden": "c9…", "orden_id": null }]
    }
    ```
  * `409`: no hay un día abierto, o hay órdenes abiertas. En ese caso la respuesta trae la lista:
    ```json
    {
      "success": false,
      "status": 409,
      "message": "No se puede cerrar el día: hay 1 orden(es) abierta(s). Cóbralas o bórralas antes.",
      "codigo": "ORDENES_ABIERTAS",
      "ordenesAbiertas": [{ "id": 51, "total": 36, "mesa": { "id": 1, "nombre": "Mesa 1 (Ventana)", "numero": 1 } }]
    }
    ```
  * `409` `ASISTENCIAS_SIN_CONFIRMAR` (#331, RF-43): es un **aviso**. Se comprueba cuando nada más impide cerrar. Para cerrar igual, se repite la petición con `"cerrar_sin_confirmar": true`; las llegadas quedan sin confirmar y el administrador las ve en su reporte. Los elementos tienen la misma forma que en [Confirmar las Llegadas](#confirmar-las-llegadas):
    ```json
    {
      "success": false,
      "status": 409,
      "message": "Hay 1 llegada(s) sin confirmar.",
      "codigo": "ASISTENCIAS_SIN_CONFIRMAR",
      "asistenciasSinConfirmar": [{ "id": 15, "estado": "PRESENTE", "fecha_hora_llegada": "2026-12-23T18:05:23.000Z", "empleado": { "id": 3, "nombre": "Juan Pérez" } }]
    }
    ```
  * `409` `COMIDA_SIN_ENTREGAR` (#346, RF-64): también es un **aviso**. Lista las unidades que no están en *Entregado*, en cualquier otro estado y de las dos zonas, de las órdenes cobradas desde que abrió el día. Para cerrar igual, se repite la petición con `"cerrar_sin_entregar": true`. No aparece lo pedido sin internet (entra como entregado, ADR-016), lo quitado ni las órdenes borradas. El administrador lo puede apagar (`PUT /configuracion/cierre`, ⚠ P-60). `cantidad` son solo las unidades que faltan:
    ```json
    {
      "success": false,
      "status": 409,
      "message": "Quedó comida sin entregar: 2 unidad(es).",
      "codigo": "COMIDA_SIN_ENTREGAR",
      "comidaSinEntregar": [{ "id": 88, "orden_id": 51, "mesa": { "id": 1, "nombre": "Mesa 1 (Ventana)", "numero": 1 }, "producto": { "id": 7, "nombre": "Nachos", "zona": "COCINA" }, "cantidad": 2 }]
    }
    ```
  * `409` `ARQUEO_NO_CUADRA` (#65, RF-23): lo contado no coincide con lo esperado. También es un **aviso**, el último que se comprueba: se corrige `monto_contado`, o se cierra igual con `"aceptar_diferencia": true` (⚠ P-58). No dice montos ni si falta o sobra, porque quien cierra cuenta a ciegas (⚠ P-57):
    ```json
    {
      "success": false,
      "status": 409,
      "message": "El dinero contado no coincide con lo que debería haber en la caja. Cuéntalo otra vez.",
      "codigo": "ARQUEO_NO_CUADRA"
    }
    ```

### Reabrir un Día Cerrado

Para registrar lo que faltó después del cierre, por ejemplo un cliente que llegó tarde (#35, RF-56).

* **Ruta:** `POST /api/v1/jornadas/:id/reabrir`
* **Permiso:** la sesión necesita `dia.abrir_cerrar` (presta la pantalla del día); quien firma necesita `dia.reabrir` (solo ADMIN, ⚠ valor de prueba, P-09). Así el administrador reabre desde la caja sin cerrar la sesión del cajero, y queda registrado él.
* **Cuerpo de la Solicitud (JSON):** `{ "ci": "1234567LP", "contrasenia": "...", "motivo": "Llegó un cliente después del cierre" }`. El motivo es obligatorio, de hasta 255 caracteres (se quitan los espacios de los lados).
* **Reglas:**
  * Solo el **último día cerrado**, y solo si no hay otro día abierto (⚠ valor de prueba, P-09; también si hay un plazo para reabrir). La ruta lleva el id para no reabrir un día distinto del que se ve en pantalla.
  * La jornada vuelve a abierta en la misma fila: `cerrada_por`, `cerrada_en` y `resumen` vuelven a `null`; `monto_inicial` no cambia (#65). Se vuelven a aceptar órdenes y cobros.
  * El cierre que se deshace queda en la reapertura: quién y cuándo había cerrado y el resumen de ese cierre.
* **Respuesta Exitosa (200 OK):**
  ```json
  {
    "message": "Día reabierto.",
    "jornada": {
      "id": 12,
      "fecha": "2026-11-25",
      "cerrada_por": null,
      "cerrada_en": null,
      "resumen": null,
      "reaperturas": [
        {
          "id": 1,
          "jornada_id": 12,
          "reabierta_por": 1,
          "reabierta_en": "2026-11-26T02:55:40.000Z",
          "motivo": "Llegó un cliente después del cierre",
          "cierre_anterior_por": 2,
          "cierre_anterior_en": "2026-11-26T02:40:05.000Z",
          "resumen_anterior": { "ordenes": 2, "ingresos": 68, "efectivo": 38, "qr": 30, "descuentos": { "cantidad": 1, "monto": 11 } },
          "reabridor": { "id": 1, "nombre": "Admin Mesa Dragon" },
          "cerradorAnterior": { "id": 2, "nombre": "Cajero de Prueba" }
        }
      ]
    }
  }
  ```
  (más `abierta_por`, `abierta_en`, `abridor` y `cerrador`, como en *Estado del Día*)
* **Errores:**
  * `400`: falta el CI, la contraseña o el motivo, el motivo pasa de 255 caracteres, o el id no es un número.
  * `403`: CI o contraseña incorrectos, empleado inactivo, o quien firma no tiene `dia.reabrir` (un CAJERO o un MESERO).
  * `404`: no existe ese día.
  * `409`: el día ya está abierto, otro día sigue abierto (`"El día 26/11/2026 sigue abierto: ciérralo primero."`) o no es el último día (`"Solo se puede reabrir el último día (26/11/2026)."`).

---

## 17. Módulo de Reservas (`/api/v1/reservas`)

Control y agendamiento de mesas para asegurar la disponibilidad del espacio a los clientes. Requiere token JWT en la cabecera (`Authorization: Bearer <token>`).

### Listar Todas las Reservas
* **Ruta:** `GET /api/v1/reservas`
* **Acceso:** Autenticado (Cualquier rol operativo)
* **Solo lee** (#51). Sin `fecha` trae las `PENDIENTE` que todavía pueden llegar: las que ya pasaron `minutos_tolerancia` no salen. Con `?fecha=AAAA-MM-DD` trae todas las del día, y una recién vencida puede tardar hasta 30 segundos en figurar como `EXPIRADA`.
* `fecha` tiene que ser un día que existe; si no, **400** (#567).
* `Cliente` (nombre y teléfono) viene aunque se haya borrado al cliente, aquí y en `GET /reservas/:id` (#567).
* **Respuesta Exitosa (200 OK):**
  ```json

  {
    "id": 8,
    "hora": "2026-05-28T20:00:00.000Z",
    "estado": "PENDIENTE",
    "cliente_id": 12,
    "mesa_id": 4
  }


### Obtener Reserva por ID

* **Ruta:** `GET /api/v1/reservas/:id`

* **Acceso:** Autenticado (Cualquier rol operativo)


* **Respuesta Exitosa (200 OK):**
```json
{
  "id": 8,
  "hora": "2026-05-28T20:00:00.000Z",
  "estado": "PENDIENTE",
  "cliente_id": 12,
  "mesa_id": 4,
  "Cliente": { "nombre": "Juan Pérez", "telefono": "70012345" },
  "Mesa": { "nombre": "Mesa Dragón Imperial" }
}



```

### Crear una Nueva Reserva
* **Ruta:** `POST /api/v1/reservas`
* **Acceso:** Autenticado (Cualquier rol operativo)
* **Cuerpo de la Solicitud (JSON):**
  ```json
  {
    "hora": "2026-05-29T19:30:00.000Z",
    "cliente_id": 12,
    "mesa_id": 4,
    "cantidad_personas": 6
  }

* **`cantidad_personas`** (RF-25, #40): opcional. Si viene, entero mayor a 0 (también como texto, `"6"`). Vacío (`""`) o `null` es "sin dato". Otro valor (0, negativo, decimal, texto) → `400`.
* **Más personas que la capacidad de la mesa** (`cantidadMaxima`): **se guarda igual** y la respuesta trae `aviso`, porque se pueden juntar sillas (decisión de Marcelo, ⚠ confirmar con el dueño). Si no supera, `aviso` es `null`.
* **404** si no existe el cliente o la mesa. Una hora que no sea futura devuelve **400**.
* **Datos válidos (#567):** `cliente_id` y `mesa_id` son un id (número o texto, `"12"`) y `hora` es `AAAA-MM-DDTHH:MM`, con segundos y zona opcionales; sin zona es la hora de Bolivia. Si no, **400**. Solo se guardan los cuatro campos de arriba: la reserva siempre nace `PENDIENTE`.
* **Separación (RN-12, #51):** **409** si la mesa tiene otra reserva a menos de `ventana_bloqueo` minutos, antes o después. Justo a esa distancia se acepta: con 120 min, a las 20:00 y a las 22:00. No cuentan las canceladas, las expiradas ni las que ya pasaron la tolerancia.
* Si es para dentro de `ventana_llegada` o menos y la mesa está libre, la mesa queda reservada en el momento.
* **Mesa desactivada (RF-03, RN-09, #289):** **409** `"codigo": "MESA_DESACTIVADA"` si la mesa está desactivada, o `"codigo": "PISO_DESACTIVADO"` si su piso lo está. La reserva no se crea.
* **Concurrencia (#289):** bloquea la mesa (`FOR UPDATE`) y después lee su piso (`FOR SHARE`), igual que desactivar la mesa (#48). Si a la vez alguien desactiva la mesa, uno espera al otro: o la reserva responde 409, o la desactivación ya ve la reserva pendiente. Dos reservas que llegan juntas a la misma mesa y hora también van una detrás de la otra: la segunda responde 409 por el cruce de horario.
* **Respuesta Exitosa (201 Created):** la reserva y `aviso`.
```json
{
  "id": 9,
  "hora": "2026-05-29T19:30:00.000Z",
  "estado": "PENDIENTE",
  "cliente_id": 12,
  "mesa_id": 4,
  "cantidad_personas": 6,
  "createdAt": "2026-05-27T18:50:00.000Z",
  "aviso": "La reserva es para 6 personas y la mesa Mesa 4 tiene capacidad para 4."
}

```

### Actualizar Estado o Datos de la Reserva
* **Ruta:** `PUT /api/v1/reservas/:id`
* **Acceso:** Autenticado (Cualquier rol operativo)
* **Cuerpo de la Solicitud (JSON):**
  ```json
  {
    "estado": "LLEGO"
  }
  ```

* Se puede cambiar el estado de una reserva pasada y reenviar su misma hora. Al cambiar la hora, la nueva debe ser futura.
* **404** si no existe la reserva o la mesa de destino.
* **Campos que se pueden cambiar (#567):** `cliente_id`, `mesa_id`, `hora`, `cantidad_personas` y `estado` (`PENDIENTE`, `LLEGO`, `CANCELADA` o `EXPIRADA`). El que no viene no se toca y cualquier otro se ignora. Un valor que no es válido, también `null` (salvo en `cantidad_personas`), responde **400** y no cambia nada. Cambiar a un cliente que no existe responde **404**.
* **Reactivar una reserva (#567):** pasar una `CANCELADA` o `EXPIRADA` a `PENDIENTE` o `LLEGO`, o una `LLEGO` a `PENDIENTE`, tiene las mismas revisiones que crearla: **409** si otra reserva ya tomó ese horario (RN-12) o si la mesa o su piso están desactivados (`MESA_DESACTIVADA`, `PISO_DESACTIVADO`). Si vuelve a `PENDIENTE` y es próxima, su mesa queda apartada otra vez. Si su hora ya pasó la tolerancia, vuelve a vencer (RN-02).
* Un cambio de mesa u hora que se cruza con otra reserva devuelve **409** con el mensaje «La mesa ya tiene una reserva en ese horario.».
* **Mover la reserva a otra mesa** desactivada, o de un piso desactivado, responde **409** con el mismo `codigo` que al crear (`MESA_DESACTIVADA` o `PISO_DESACTIVADO`) y la reserva queda en su mesa (#289). Cambiar la hora, el estado o los datos de una reserva que ya estaba en una mesa desactivada sí se puede, para corregirla. Un cambio de mesa u hora bloquea la mesa final, como al crear.
* **La mesa vuelve a libre (#157):** si la mesa figuraba como reservada (`estado` 3) y la reserva se cancela o se cambia de mesa u hora, la mesa pasa a libre (`estado` 0) en la misma transacción, salvo que le quede otra reserva `PENDIENTE` próxima (de `minutos_tolerancia` de atraso a `ventana_llegada` de anticipación). Una mesa ocupada no se toca, y marcar `LLEGO` no la libera. Si la reserva se muda, la mesa nueva queda apartada con la misma regla (#51).
* **Concurrencia (#157):** todo cambio bloquea la mesa de la reserva y la de destino (de menor a mayor id) y después la reserva. Si mientras tanto otra persona la mudó de mesa, responde **409** `"codigo": "RESERVA_CAMBIO"` y se puede reintentar.
* También cambia `cantidad_personas` (`""` la borra), con las mismas reglas y el mismo `aviso` que al crear, calculado con la mesa final (#40).
* **Respuesta Exitosa (200 OK):** `{ "message": "Reserva actualizada.", "data": { …la reserva… }, "aviso": null }`
```json
{
  "message": "Reserva actualizada.",
  "data": {
    "id": 8,
    "hora": "2026-05-28T20:00:00.000Z",
    "estado": "LLEGO",
    "cliente_id": 12,
    "mesa_id": 4,
    "cantidad_personas": null
  },
  "aviso": null
}

```



### Cancelar Reserva
* **Ruta:** `DELETE /api/v1/reservas/:id`
* **Acceso:** Autenticado (Cualquier rol operativo)
* Guarda el estado `CANCELADA`, libera el horario y conserva la reserva para consultas por ID.
* Si la mesa figuraba como reservada, vuelve a libre, con las mismas reglas y el mismo **409** `RESERVA_CAMBIO` que `PUT /reservas/:id` (#157).
* **Respuesta Exitosa (200 OK):**
  ```json
  {
    "message": "Reserva cancelada."
  }
  ```


## 18. Módulo de Transacciones de Pago (`/api/v1/pagos`): quitado en #36

`GET /pagos`, `POST /pagos` y `DELETE /pagos/:id` se quitaron en #36: el cobro es un solo flujo, anidado en la orden. Ver *Cobrar: un solo flujo, por persona* en el §7 (`GET /ordenes/:id/cuenta`, `POST /ordenes/:id/cobros` y `DELETE /ordenes/:id/cobros/:cobroId`). Los pagos siguen guardándose en `contenedor_transaccion`, ahora agrupados por cobro.

---

## 19. Módulo de Importación (`/api/v1/importacion`)

Carga masiva de productos y juegos desde un archivo Excel (`.xlsx`), y descarga de las plantillas. Requiere token JWT en la cabecera (`Authorization: Bearer <token>`).

Cada importación corre dentro de una **transacción**: si una fila tiene un error, no se guarda ninguna. Lee solo la primera hoja del archivo y la primera fila son los encabezados.

En ambos POST se comprueba el permiso `importacion.usar` antes de leer el archivo. Se admite un solo archivo `.xlsx` de hasta **2 MB (2 097 152 bytes)** en el campo `archivoExcel` (#57).

* **413** si supera el límite. El mensaje es *"El archivo supera el límite de 2 MB."*
* **400** si falta el archivo, se envía en otro campo, hay varios archivos, la extensión es incorrecta o el contenido no es un libro .xlsx válido. El campo `message` explica el motivo.
* **400** si la planilla no tiene ninguna fila debajo de los encabezados (#579): *"La planilla está vacía: no tiene datos debajo de los encabezados."*
* **400** si los datos de la planilla son inválidos. Las validaciones de la importación indican la fila (el encabezado es la fila 1), incluso cuando PostgreSQL rechaza un valor por tipo, rango o longitud. Las validaciones del modelo conservan su mensaje original.
* **500** ante un fallo inesperado del servidor. El mensaje es *"Error interno del servidor."* y no incluye detalles internos.

### Importar Productos

* **Ruta:** `POST /api/v1/importacion/productos`
* **Duplicados (RF-34):** se aplica la regla de creación tanto contra el catálogo como contra las filas anteriores del archivo. El primer duplicado responde **400** con la fila (por ejemplo, *"Producto duplicado en la fila 3: ya existe en esa categoría y zona."*) y se revierte toda la importación. Antes de leer las filas se bloquean todos los nombres de la planilla (#273): un alta o una importación simultánea con el mismo nombre y zona espera a que esta termine.
* **Acceso:** `ADMIN`
* **Cuerpo:** `multipart/form-data` con el archivo en el campo `archivoExcel`.
* **Columnas del Excel:** `nombre`, `zona`, `precio`, `imagen`, `categoria_id`. Obligatorias: `nombre`, `precio` (acepta 0) y `categoria_id`, que tiene que existir y ser de tipo `PRODUCTO` (#216; una de juegos → `400` *"La categoría con ID 4 ("Estrategia") es de juegos; use una de productos (Fila 2)."*). `zona`: `COCINA` o `CAFETERIA`, sin importar mayúsculas, espacios ni tildes (#32); otra zona → `400` *"La zona "Barra" de la fila 3 no es válida: use COCINA o CAFETERIA."* y no se importa ninguna fila.
* **Respuesta Exitosa (200 OK):**
```json
{
  "message": "Productos importados con éxito."
}
```
* **Error (400 Bad Request):** los errores de datos indican la fila, por ejemplo:
```json
{
  "success": false,
  "status": 400,
  "message": "La categoría con ID 9 no existe (Fila 4)."
}
```

### Importar Juegos

* **Ruta:** `POST /api/v1/importacion/juegos`
* **Acceso:** `ADMIN`
* **Cuerpo:** `multipart/form-data` con el archivo en el campo `archivoExcel`.
* **Columnas del Excel:** `nombre`, `tamano`, `jugadores_min`, `jugadores_max`, `tiempo_partida`, `enlace`, `imagen`, `categoria_id`. Obligatorias: `nombre`, `tamano`, `jugadores_min`, `jugadores_max` y `categoria_id`, que tiene que ser de tipo `JUEGO` (#216; una de productos → `400` con la fila, como en productos). El `enlace` es opcional y sigue las mismas reglas que en el alta. Un valor inválido devuelve 400 con la fila y cancela toda la importación. Las plantillas todavía no traen los campos de la landing (descripción, dificultad, edad y tiempo mínimo).
* **`tamano` (#37, D2):** el **nombre** del tamaño (por ejemplo `Mediano`), sin distinguir mayúsculas ni espacios sobrantes; el precio del juego sale de ahí. Un tamaño que no existe o está desactivado → `400` con la fila (*"El tamaño "Enorme" de la fila 3 no existe."*).
* **Planilla vieja:** si alguna fila trae la columna `precio`, responde `400` y explica que el precio ahora sale del tamaño (antes, si faltaba el precio se guardaba 0).
* **Repetidos (#512):** después de comprobar la columna `precio` y los datos obligatorios, se omiten los nombres ya presentes en el catálogo o en filas anteriores, sin modificar el juego ni validar tamaño, categoría o enlace de esa fila. Como en `catalogo:cargar`, se ignoran mayúsculas, tildes y espacios sobrantes. Los desactivados cuentan y los borrados no. La respuesta indica cuántos juegos se crearon y lista cada fila omitida con su nombre como texto (encabezado en la fila 1).
* **Importaciones simultáneas (#579):** un bloqueo de PostgreSQL las pone en fila. La segunda espera a que la primera termine e informa sus juegos como repetidos, en lugar de duplicarlos.
* **Respuesta Exitosa (200 OK):**
```json
{
  "message": "Juegos importados con éxito.",
  "importados": 2,
  "omitidos": [{ "nombre": "1984", "fila": 3 }]
}
```
* **Error (400 Bad Request):** igual que en productos.

### Descargar Plantilla de Productos

* **Ruta:** `GET /api/v1/importacion/plantillas/productos`
* **Acceso:** `ADMIN` (permiso `importacion.usar`; antes cualquier rol, T17, #25)
* **Respuesta Exitosa (200 OK):** archivo `Plantilla_Importacion_Productos.xlsx` con una hoja `Plantilla` que solo tiene los encabezados `nombre`, `zona`, `precio`, `imagen`, `categoria_id`.

### Descargar Plantilla de Juegos

* **Ruta:** `GET /api/v1/importacion/plantillas/juegos`
* **Acceso:** `ADMIN` (permiso `importacion.usar`; antes cualquier rol, T17, #25)
* **Respuesta Exitosa (200 OK):** archivo `Plantilla_Importacion_Juegos.xlsx` con los encabezados `nombre`, `tamano`, `jugadores_min`, `jugadores_max`, `tiempo_partida`, `enlace`, `imagen`, `categoria_id` (desde #37, `tamano` en lugar de `precio`).

El límite de tamaño del archivo y el reemplazo de la librería `xlsx` se tratan en #57.

## 20. Módulo de Dragomonedas (`/api/v1/puntos`)

Puntos de fidelidad (plan de puntos v2). Cada cliente se identifica por su **número de celular** (`cliente.telefono`, sección 6) y tiene un saldo (`cliente.puntos`) y un historial (`movimiento_puntos`) que nunca se edita ni se borra ([modelo de datos](modelo-datos.md)). Cada issue del plan documenta sus rutas en su propia subsección.

**Reglas comunes**

* **Número:** el servidor lo guarda como en la sección 6, pero para los puntos es más estricto, porque el número decide de quién son las monedas (RN-23, #392). La regla está en un solo archivo, `frontend/puntos/telefono.js`, que usan el servidor, la caja, el panel y la PWA:
  * **Boliviano:** 8 dígitos que empiezan con 6 o 7, con o sin `+591`, `591` o `00591`.
  * **Extranjero:** con `+` y el código de país, de 7 a 15 dígitos en total (`"+54 9 11 2345-6789"`). ⚠ Valor de prueba: cualquier país (P-27).
  * **400** `NUMERO_INVALIDO` en los demás casos. Entre ellos: uno extranjero sin el `+` (puede ser uno boliviano con un dígito de más), un `+591` que no es un celular boliviano, y uno extranjero de 8 dígitos en total que empieza con 6 o 7 (`+682 50123`), porque la base no guarda el `+` y quedaría como el celular boliviano `68250123`.
  * **En las respuestas**, `telefono` viene como `"71234567"` o `"+5491123456789"`, y así se puede volver a mandar. Las rutas de clientes y reservas (sección 6) siguen devolviendo solo los dígitos.
* **Idempotencia (`clave`):** toda ruta que escribe pide una `clave` UUID que genera la pantalla (`crypto.randomUUID()`), **una por diálogo**, y que se reusa en cada reintento. Si la misma clave llega otra vez con el mismo contenido y del mismo empleado, responde **200** con el resultado original y `"repetida": true`, sin sumar nada (la conexión se cortó después de guardar). Con otro contenido u otro empleado, **409** `CLAVE_USADA`.
* **Respuesta de una operación** (201, o 200 si `repetida`):
```json
{
  "operacion": { "id": 8, "clave": "1b4e28ba-2fa1-11d2-883f-0016d3cca427", "tipo": "ASIGNACION", "cobro_id": 41,
                 "motivo": null, "registrado_por": 2, "createdAt": "2026-12-10T22:15:00.000Z" },
  "lineas": [
    { "movimiento_id": 15, "cliente_id": 9, "telefono": "71234567", "puntos": 5, "saldo": 12, "revierte_a": null }
  ],
  "repetida": false
}
```
* **Bloqueos:** jornada → orden → mesa(s) → cliente(s) por id, como todo el backend (`AGENTS.md`). Los números nuevos se crean con `INSERT … ON CONFLICT DO NOTHING`: dos cajas que crean el mismo número a la vez no fallan.

### #164: saldos, asignación después del cobro, ajustes y reversiones

#### Consultar saldos

* **Ruta:** `POST /api/v1/puntos/saldos` (permiso `puntos.asignar`: ADMIN, CAJERO y MESERO). Es `POST` para que los números no queden en la URL ni en los registros del servidor. Solo lee: no crea clientes.
* **Cuerpo:** `{ "telefonos": ["7123 4567", "61112222"] }` (de 1 a 50).
* **Respuesta (200 OK):**
```json
{ "saldos": [ { "telefono": "71234567", "puntos": 12, "nuevo": false },
              { "telefono": "61112222", "puntos": 0, "nuevo": true } ] }
```
  `nuevo: true`: el número todavía no es cliente (el diálogo del POS muestra "número nuevo", para que el cajero note un número mal escrito).
* **Errores:** `400` sin números, más de 50 o un número inválido.

#### Asignar después de un cobro

* **Ruta:** `POST /api/v1/puntos/asignaciones` (permiso `puntos.asignar`: ADMIN, CAJERO y MESERO; D5 del plan: el mesero también, porque también cobra).
* Va en **otra petición, después** de `POST /ordenes/:id/cobros`: `registrarCobro` no cambia, y un error en los puntos nunca deshace un cobro. Cerrar una orden sin pago no crea un cobro, así que no da puntos.
* **Cuerpo:**
```json
{ "clave": "1b4e28ba-2fa1-11d2-883f-0016d3cca427", "cobro_id": 41,
  "lineas": [ { "telefono": "71234567", "puntos": 5 }, { "telefono": "+591 6111 2222", "puntos": 5 } ] }
```
  Un número que todavía no es cliente se crea sin nombre. Quién asigna sale de la sesión.
* **Respuesta (201 Created):** la operación (ver arriba), con el saldo nuevo de cada número.
* **Errores** (en ninguno se guarda nada; todo o nada):

| Código | Cuándo | `codigo` |
|--------|--------|----------|
| 400 | Falta la `clave` o no es un UUID; `cobro_id` inválido; sin líneas; un número repetido en la misma operación; puntos que no son un entero ≥ 1 | — |
| 400 | Un número que no es un celular válido (sección 20) | `NUMERO_INVALIDO` |
| 400 | ⚠ Más números que `puntos_max_numeros` (prueba: 10, P-24). Trae `tope` | `TOPE_DE_NUMEROS` |
| 400 | ⚠ Más puntos a un número que `puntos_max_por_numero` (prueba: 5, P-24). Trae `tope` | `TOPE_DE_PUNTOS` |
| 404 | El cobro no existe o está anulado | — |
| 409 | El día está cerrado | `DIA_CERRADO` |
| 409 | El cobro es de un día ya cerrado (se corrige con un ajuste del administrador) | `COBRO_DE_DIA_CERRADO` |
| 409 | ⚠ La orden del cobro es con entrada por persona y el interruptor `canje_modo_entrada` está apagado (P-45, #382) | `ORDEN_EN_MODO_ENTRADA` |
| 409 | Un número ya recibió puntos en ese cobro (⚠ propuesta del plan: una vez por cobro). Trae `telefonos` | `NUMERO_YA_RECIBIO` |
| 409 | La `clave` ya se usó con otro contenido | `CLAVE_USADA` |

* Bloquea la **misma orden** que `DELETE /ordenes/:id/cobros/:cobroId`: una asignación y una anulación del mismo cobro se esperan, así nunca quedan puntos vivos en un cobro anulado.

#### Ajustar (administrador)

* **Ruta:** `POST /api/v1/puntos/ajustes` (permiso `puntos.ajustar`: solo ADMIN).
* **Cuerpo:** `{ "clave": "…", "telefono": "71234567", "puntos": -3, "motivo": "Se cargó de más" }`. `puntos`: entero distinto de 0, con signo (hasta 1 000 000, un límite técnico para que no se desborde la columna). `motivo`: obligatorio, hasta 200 caracteres.
* No pide el día abierto: con un ajuste se corrigen, por ejemplo, los puntos de un cobro de un día ya cerrado. Un ajuste positivo a un número que no es cliente lo crea.
* **Respuesta (201 Created):** la operación, de tipo `AJUSTE`.
* **Errores:** `400` datos inválidos; `409` `SALDO_INSUFICIENTE` si dejaría el saldo negativo (trae `telefono` y `saldo`; no cambia nada); `409` `CLAVE_USADA`.

#### Revertir un movimiento (administrador)

* **Ruta:** `POST /api/v1/puntos/movimientos/:id/reversion` (permiso `puntos.ajustar`: solo ADMIN).
* **Cuerpo:** `{ "clave": "…", "motivo": "Número mal escrito" }`.
* Crea un movimiento de signo contrario que apunta al original (`revierte_a`). Sirve, por ejemplo, para un número mal escrito: se revierte y se asigna al número correcto con un ajuste. Un número que ya recibió en un cobro no vuelve a recibir en ese cobro, aunque se haya revertido.
* **Respuesta (201 Created):** la operación, de tipo `REVERSION`.
* **Errores:** `400` id, clave o motivo inválidos; `404` el movimiento no existe; `409` `YA_REVERTIDO` (un movimiento se revierte una sola vez), `ES_REVERSION` (una reversión no se revierte), `ES_CANJE` (un canje se deshace quitando su descuento de la orden, #249; trae `descuento_id`), `SALDO_INSUFICIENTE` (el cliente ya no tiene esos puntos) o `CLAVE_USADA`.

### #167: carga masiva y configuración

#### Saber si se puede usar la carga masiva

* **Ruta:** `GET /api/v1/puntos/carga-masiva` (permiso `puntos.carga_masiva`: ADMIN y CAJERO; el MESERO recibe 403).
* **Respuesta (200 OK):** `{ "puede_usar": false, "habilitada_para_cajero": false }`. El ADMIN puede siempre; el CAJERO, solo si el administrador encendió el interruptor. La pantalla muestra la opción "Puntos" solo con `puede_usar` (y la oculta también con un 403). Es solo para la pantalla: `POST` lo vuelve a revisar.

#### Aplicar una carga masiva

* **Ruta:** `POST /api/v1/puntos/carga-masiva` (permiso `puntos.carga_masiva`).
* **Cuerpo:**
```json
{ "clave": "1b4e28ba-2fa1-11d2-883f-0016d3cca427", "motivo": "Torneo de Catan del 12/12",
  "lineas": [ { "telefono": "71234567", "puntos": 10 }, { "telefono": "6111 2222", "puntos": 10 } ] }
```
  De 1 a 50 números, sin repetir. `puntos`: entero distinto de 0 (hasta 1 000 000, con signo: `-10` resta). `motivo`: obligatorio, hasta 200 caracteres. Un número que todavía no es cliente se crea sin nombre.
* **Todo o nada:** una sola transacción. Si una línea falla, no se aplica ninguna (ni se crean los números nuevos del lote).
* **Quién:** el ADMIN siempre. El CAJERO, solo con `carga_masiva_cajero` encendido (D6 del plan: un sí/no). Los dos suman y restan (P-25; hasta #364 el CAJERO solo sumaba y restar respondía 403 `RESTA_SOLO_ADMIN`). El interruptor se lee **dentro de la transacción del lote**, no en un middleware: si el administrador lo apaga, el siguiente lote ya se rechaza.
* No pide el día abierto: no depende de un cobro, igual que un ajuste. Bloquea a los clientes ordenados por id, así dos lotes con los mismos números en otro orden se esperan y no quedan en *deadlock*.
* **Respuesta (201 Created):** la operación (ver arriba), de tipo `CARGA_MASIVA`, con el saldo nuevo de cada número.
* **Errores** (en ninguno se guarda nada):

| Código | Cuándo | `codigo` |
|--------|--------|----------|
| 400 | Falta la `clave` o el `motivo`; sin líneas o más de 50; un número repetido; puntos que no son un entero distinto de 0 | — |
| 400 | Un número que no es un celular válido (sección 20) | `NUMERO_INVALIDO` |
| 400 | ⚠ El CAJERO pasa el tope por número de la asignación (`max_por_numero`, prueba: 5, P-24), al sumar o al restar (⚠ tope al restar: valor de prueba, #364). Trae `tope`. El ADMIN no tiene este tope | `TOPE_DE_PUNTOS` |
| 403 | El CAJERO, con el interruptor apagado | `CARGA_MASIVA_DESHABILITADA` |
| 403 | El MESERO (no tiene `puntos.carga_masiva`) | — (trae `permiso`) |
| 409 | Una línea dejaría un saldo negativo (o resta a un número que no es cliente). Trae `telefono` y `saldo` | `SALDO_INSUFICIENTE` |
| 409 | La `clave` ya se usó con otro contenido | `CLAVE_USADA` |

#### Configuración de las Dragomonedas (administrador)

* **Rutas:** `GET` y `PUT /api/v1/puntos/configuracion` (permiso `puntos.ajustar`: solo ADMIN). Son las únicas que cambian las claves `puntos_*`: `PUT /configuracion` (sección 9) las rechaza, porque la usan el cajero y el mesero.
* **Respuesta (200 OK), de las dos:**
```json
{ "carga_masiva_cajero": false, "valor_bs": "20.00", "max_por_numero": 5, "max_numeros": 10, "canje_modo_entrada": false }
```
  `carga_masiva_cajero` es `puntos_carga_masiva_cajero` (0 o 1 en la tabla); `valor_bs` es `puntos_valor_bs`, cuántos Bs vale una Dragomoneda al canjearla (#382; ⚠ P-43), como texto con dos decimales; `max_por_numero` y `max_numeros`, los topes de la asignación después del cobro (⚠ valores de prueba, P-24). `max_por_numero` también es el tope del CAJERO en la carga masiva, al sumar y al restar. `canje_modo_entrada` es `puntos_canje_modo_entrada` (#249): si una orden con entrada por persona acepta canjes y, desde #382, si da Dragomonedas al cobrarla (⚠ P-45; apagado).
* **Cuerpo de `PUT`:** uno o varios de esos valores; los que no llegan no cambian. `carga_masiva_cajero` y `canje_modo_entrada`: `true` o `false`. `valor_bs`: de 0.01 a 9999.99, con hasta dos decimales. `max_por_numero`: entero de 1 a 1 000 000. `max_numeros`: entero de 1 a 50 (el diálogo del POS consulta los saldos de todos los números de una vez, y `POST /puntos/saldos` acepta 50 como máximo).
* Desde #230 cada valor que cambia queda en el historial de la configuración (`GET /configuracion/cambios`, sección 9), con quién lo cambió y el valor anterior.
* **Errores:** `400` sin valores, con un nombre que no existe o con un valor inválido (no cambia ninguno, ni los válidos que venían junto); `403` el CAJERO y el MESERO.

### Consulta pública del saldo (sin sesión, #170)

Es la **única ruta de DRG sin sesión que lee datos de clientes**: la usa la PWA del cliente (I-9). Por eso se cuida aparte (plan de puntos, §7). Vive en `routes/publicoRoute.js`, no en `/puntos`.

La PWA se abre en `/puntos/` y puede instalarse desde el navegador. Su cáscara abre sin conexión y la consulta del saldo requiere internet.

* **Ruta:** `POST /api/v1/publico/puntos`. **Sin sesión**: no lleva `Authorization` y no pide permiso (fila en [permisos.md](permisos.md)). Solo `POST`: el número no viaja en la URL, que queda en los registros del servidor y en el historial del navegador. Un `GET` responde 404.
* **Pedido:** `Content-Type: application/json` y un cuerpo de **128 bytes como máximo**:
```json
{ "telefono": "7123 4567" }
```
  El número se lee con la regla de la sección 20: un celular boliviano, o uno extranjero con `+` y el código de país.
* **Respuesta (200 OK):** solo el saldo.
```json
{ "puntos": 12 }
```
  Un número que **no es cliente** responde `{ "puntos": 0 }`, igual que un cliente con saldo 0: la ruta no revela quién es cliente. No devuelve nombre, id ni el número. Consultar no crea clientes ni cambia nada.
* **Cabeceras de la respuesta (también en los errores):** `Cache-Control: no-store` y `Referrer-Policy: no-referrer`. El saldo no se cachea en el navegador ni en un proxy.
* **Límites** (⚠ valores técnicos de prueba, plan §7): **30 consultas por minuto por IP** y **6 por minuto por IP y número**. Al pasarlos, **429** con `Retry-After` (segundos) y `codigo: "DEMASIADAS_CONSULTAS"`. Cada consulta cuenta para la IP aunque el número sea inválido. La cuenta vive en memoria (DRG corre como un solo proceso) y sus claves son HMAC: no queda ninguna IP ni número en claro. Nginx agrega su propio límite (`limit_req`) en el despliegue (S-1).
* **IP real:** detrás de Nginx, Express lee la IP del cliente de `X-Forwarded-For` (`trust proxy` limitado a un proxy local, `loopback`). Nginx tiene que mandar esa cabecera; una IP de afuera no puede cambiar la suya con ella.
* **Errores:**

| Código | Cuándo | `codigo` |
|--------|--------|----------|
| 400 | Falta el número o no es un celular válido (también si es una lista u objeto); JSON mal escrito | `NUMERO_INVALIDO` (el primero) |
| 413 | El cuerpo pasa los 128 bytes | — |
| 415 | El `Content-Type` no es `application/json` | — |
| 429 | Pasó el límite por IP o por IP y número. Trae `Retry-After` | `DEMASIADAS_CONSULTAS` |

* **Contrato para la PWA (I-9):** mandar `{ telefono }` con `fetch` y `Content-Type: application/json`, mismo origen (la PWA se sirve desde `/puntos/` de la misma instancia). Mostrar `puntos`; con 429, "Demasiadas consultas, intenta en un minuto" y esperar `Retry-After`; con 400, avisar que revise su número; con cualquier otro error o sin conexión, "Servicio no disponible". La respuesta nunca debe guardarse en el *service worker*.

### Catálogo público (sin sesión, #218)

Los juegos y el menú que muestra la landing de la página web (ADR-013). Es una ruta **anónima y de solo lectura**, en `routes/publicoRoute.js` junto a la consulta del saldo, pero a diferencia de ella no toca datos de clientes: es el mismo catálogo que ve cualquiera que abra la página.

* **Ruta:** `GET /api/v1/publico/catalogo` (también responde `HEAD`). **Sin sesión**: no lleva `Authorization` y no pide permiso (fila en [permisos.md](permisos.md)). Cualquier otro método responde `404` y ningún dato.
* **Qué incluye:** solo juegos y productos activos y sin borrar (RN-13, P-18). El QR de mesa abre `/#menu` y el de juegos abre `/#juegos`.
* **Respuesta (200 OK):** una **lista fija de campos** (se copian uno por uno; un campo nuevo de `juego` o `producto` no sale a internet hasta que se agregue a propósito). No trae ids, tamaño, precio de préstamo, zona, fechas ni nada del personal.
```json
{
  "juegos": [{ "nombre": "Pandemic", "imagen": "/img/pandemic.webp", "jugadores_min": 2, "jugadores_max": 4,
               "tiempo_min": 45, "tiempo_max": 60, "dificultad": "MEDIO_DIFICIL", "edad_minima": 8,
               "enlace": "https://example.org/reglas", "generos": ["Cooperativo"], "descripcion": "…" }],
  "menu": [{ "categoria": "Pizzas", "nombre": "Draco clásica", "descripcion": "…", "precio": "50.00", "disponible": true }]
}
```
  * `enlace` contiene una URL HTTP o HTTPS o `null` si falta o es inválida, incluso para datos antiguos.
  * `juegos` va ordenado por nombre. `tiempo_min` es la duración mínima de la partida (puede ser `null`) y `tiempo_max` es `tiempo_partida`. `dificultad` es `FACIL`, `MEDIO`, `MEDIO_DIFICIL`, `DIFICIL` o `null` (por confirmar). `edad_minima`, `descripcion` e `imagen` pueden ser `null`. `generos` son los nombres de sus categorías, por orden alfabético (lista vacía si no tiene).
  * Los productos activos agotados siguen en el menú con `disponible: false`.
  * `menu` va ordenado por categoría y nombre; los productos sin categoría van al final con `categoria: null`. Si un producto tuviera varias categorías se usa la primera por orden alfabético. `precio` es texto con dos decimales, como en el resto de la API.
* **Caché:** `Cache-Control: public, max-age=300` y `ETag`. Con `If-None-Match` igual responde **304** sin cuerpo. Un cambio en el catálogo tarda hasta 5 minutos en verse. (La consulta del saldo sigue con `no-store`.)
* **CORS (solo en esta ruta):** acepta únicamente los orígenes de `LANDING_ORIGINS` (mismas reglas que `CORS_ORIGINS`: esquema, servidor y puerto, sin ruta ni `*`). Solo `GET` y `HEAD`, sin credenciales, con `Vary: Origin`. Un origen que no está en la lista no recibe cabeceras CORS. El resto de la API **no** acepta el origen de la landing. Además responde `Cross-Origin-Resource-Policy: cross-origin`, porque helmet pone `same-origin` en toda la API y la landing, que es otro origen, tiene que poder leerla.
* **Límite** (⚠ valor técnico de prueba): **120 consultas por minuto por IP**. Al pasarlo, **429** con `Retry-After` (segundos), `codigo: "DEMASIADAS_CONSULTAS"` y `Cache-Control: no-store`. Nginx agrega su propio límite (`drg_publico`).
* **Errores:** `429` (arriba) y `500` si falla la base. No hay `400` ni `401`: la ruta no recibe parámetros ni pide sesión.

### I-6 del plan de puntos: pantallas del administrador

Las tres consultas de **Dragomonedas** (#175) exigen `puntos.ver` (solo ADMIN). Responden **200** con `pagina` (entero positivo, por defecto 1), `total` (cantidad con los filtros aplicados) y hasta 20 resultados. Una página fuera del total devuelve una lista vacía. El orden es de más reciente a más antiguo, con el ID descendente en caso de empate. Los parámetros inválidos devuelven **400**.

| Ruta | Parámetros | Resultados |
|------|------------|------------|
| `GET /api/v1/puntos/clientes` | `busqueda` opcional (parte del número o nombre, sin distinguir mayúsculas) y `pagina` | `clientes: [{ id, telefono, nombre, puntos, ultima_actividad }]`. Incluye clientes vigentes con al menos un movimiento, incluso si su saldo es 0. |
| `GET /api/v1/puntos/clientes/:id/movimientos` | ID del cliente y `pagina` | `cliente: { id, telefono, nombre, puntos }` y `movimientos: [{ id, fecha, tipo, puntos, saldo_resultante, empleado, cobro_id, motivo, revierte_a, descuento_id, orden_id, revertido }]`. Devuelve **404** si el cliente no existe o ya no está vigente. |
| `GET /api/v1/puntos/operaciones` | `desde` y `hasta` (ambas o ninguna, `AAAA-MM-DD`, días completos de Bolivia), `empleado_id`, `tipo` (`ASIGNACION`, `AJUSTE`, `CARGA_MASIVA`, `REVERSION`, `CANJE`) y `pagina` | `operaciones: [{ id, fecha, tipo, empleado, cobro_id, motivo, descuento_id, orden_id, lineas: [{ telefono, puntos }] }]`. Los filtros de empleado y tipo son opcionales. |

`empleado` contiene el nombre de quien registró la operación o `null` si no consta. `descuento_id` y `orden_id` (#249) solo vienen llenos en un `CANJE` y en la `REVERSION` que lo devuelve: el descuento y la orden del canje. El control devuelve también `empleados: [{ id, nombre }]` con los autores del historial para el selector, independientemente de los filtros aplicados. El administrador ve el número completo. Los ajustes y reversiones usan las rutas de escritura de esta sección con `puntos.ajustar`, motivo obligatorio y la misma `clave` al reintentar.
