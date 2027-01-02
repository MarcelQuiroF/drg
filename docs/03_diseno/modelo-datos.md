# Modelo de datos de DRG – Mesa Dragón

> **02/01/2027 · Versión 0.27** · Issues #11, #22, #28, #30, #32, #34, #39, #40, #46, #51, #65, #230, #231, #248, #249, #250, #274, #275, #282, #288, #298, #302, #322, #331, #335, #346, #382, #158, #386 y #571.
> Describe la base **tal como la dejan las migraciones de `main`** (76 migraciones, de noviembre de 2025 a enero de 2027). No sale de los modelos de Sequelize porque en varios puntos no coinciden con la base real (ver la sección 5).

## Cómo se obtuvo

1. Se corrieron las 36 migraciones con `npx sequelize-cli db:migrate` en una base PostgreSQL 16 vacía. Todas pasan.
2. Se leyó el esquema resultante de `information_schema` y `pg_catalog`: tablas, columnas, tipos, nulos, valores por defecto, claves primarias, claves únicas y claves foráneas con su regla de borrado.
3. El diagrama de la sección 2 se **generó** a partir de esa consulta, no se dibujó a mano.

Para repetirlo, después de migrar una base vacía:

```sql
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
ORDER BY table_name, ordinal_position;
```

## 1. Convenciones

- **Nombres de tabla** en `snake_case` y en singular (`orden`, `contenedor_producto`). Las columnas también, salvo `mesa.cantidadMinima` y `mesa.cantidadMaxima` (en `camelCase`) y las marcas de tiempo.
- **Marcas de tiempo:** todas las tablas tienen `createdAt` y `updatedAt` (`timestamptz`, en `camelCase`). No se muestran en el diagrama.
- **Borrado lógico:** todas las tablas menos `configuracion`, `producto_categoria` y `juego_categoria` (desde #78) y `tamano_juego` (#37: un tamaño no se borra, se desactiva) tienen `deletedAt` (Sequelize `paranoid`): borrar pone la fecha y la fila sigue en la base. Tampoco se muestra en el diagrama.
- **Claves:** `id` entero autoincremental (`SERIAL`) en las tablas principales; clave primaria **compuesta** en las tablas intermedias (`juego_categoria`, `producto_categoria`, `orden_descuento` y las `registro_*`).
- **Dinero** en `numeric` sin precisión fija (`orden.total`, `producto.precio`, `descuento.monto`, `contenedor_transaccion.cantidad`).

## 2. Diagrama entidad-relación

`PK` clave primaria · `FK` clave foránea · `UK` única · `"NULL"` admite nulos. Una línea `|o--o{` indica que la clave foránea admite nulos.

```mermaid
erDiagram
    descuento_atraso |o--o{ asistencia : "descuento_id"
    empleado ||--o{ asistencia : "empleado_id"
    horario ||--o{ asistencia : "horario_id"
    empleado |o--o{ asistencia : "anulada_por"
    empleado |o--o{ asistencia : "aprobada_por"
    empleado |o--o{ asistencia : "descuento_quitado_por"
    empleado |o--o{ descuento_atraso : "creado_por"
    empleado |o--o{ descuento_atraso : "quitado_por"
    juego |o--o{ contenedor_juego : "juego_id"
    orden ||--o{ contenedor_juego : "orden_id"
    orden ||--o{ contenedor_producto : "orden_id"
    producto ||--o{ contenedor_producto : "producto_id"
    pedido |o--o{ contenedor_producto : "pedido_id"
    orden ||--o{ pedido : "orden_id"
    empleado ||--o{ pedido : "empleado_id"
    orden ||--o{ impresion : "orden_id"
    empleado ||--o{ impresion : "empleado_id"
    impresion ||--o{ impresion_linea : "impresion_id"
    contenedor_producto ||--o{ impresion_linea : "contenedor_producto_id"
    cliente |o--o{ contenedor_transaccion : "cliente_id"
    orden |o--o{ contenedor_transaccion : "orden_id"
    cobro |o--o{ contenedor_transaccion : "cobro_id"
    orden ||--o{ cobro : "orden_id"
    empleado |o--o{ orden : "abierta_por"
    empleado |o--o{ cobro : "registrado_por"
    empleado |o--o{ cobro : "anulado_por"
    cobro ||--o{ cobro_item : "cobro_id"
    contenedor_producto |o--o{ cobro_item : "contenedor_producto_id"
    contenedor_juego |o--o{ cobro_item : "contenedor_juego_id"
    empleado |o--o{ descuento : "empleado_id"
    empleado ||--o{ configuracion_cambio : "empleado_id"
    configuracion ||--o{ configuracion_cambio : "clave"
    empleado ||--o{ horario : "empleado_id"
    empleado ||--o{ jornada : "abierta_por"
    empleado |o--o{ jornada : "cerrada_por"
    jornada ||--o{ jornada_reapertura : "jornada_id"
    empleado ||--o{ jornada_reapertura : "reabierta_por"
    empleado ||--o{ jornada_reapertura : "cierre_anterior_por"
    categoria ||--o{ juego_categoria : "categoria_id"
    juego ||--o{ juego_categoria : "juego_id"
    piso |o--o{ mesa : "piso_id"
    mesa |o--o{ orden : "mesa_id"
    descuento ||--o{ orden_descuento : "descuento_id"
    contenedor_producto |o--o{ descuento : "contenedor_producto_id"
    contenedor_juego |o--o{ descuento : "contenedor_juego_id"
    orden ||--o{ orden_descuento : "orden_id"
    categoria ||--o{ producto_categoria : "categoria_id"
    producto ||--o{ producto_categoria : "producto_id"
    asistencia ||--o{ registro_asistencia : "atraso_id"
    registro ||--o{ registro_asistencia : "registro_id"
    orden ||--o{ registro_orden : "orden_id"
    registro ||--o{ registro_orden : "registro_id"
    registro ||--o{ registro_reserva : "registro_id"
    reserva ||--o{ registro_reserva : "reserva_id"
    cliente ||--o{ reserva : "cliente_id"
    reserva |o--o| orden : "reserva_id"
    mesa ||--o{ reserva : "mesa_id"
    tamano_juego |o--o{ juego : "tamano_id"
    cliente ||--o{ movimiento_puntos : "cliente_id"
    operacion_puntos ||--o{ movimiento_puntos : "operacion_id"
    movimiento_puntos |o--o| movimiento_puntos : "revierte_a"
    cobro |o--o{ operacion_puntos : "cobro_id"
    cobro |o--o{ movimiento_puntos : "cobro_id"
    empleado |o--o{ operacion_puntos : "registrado_por"
    descuento |o--o{ operacion_puntos : "descuento_id"
    jornada ||--o{ lote_sin_conexion : "jornada_id"
    empleado ||--o{ lote_sin_conexion : "sesion_empleado_id"
    empleado ||--o{ lote_sin_conexion : "subido_por"
    lote_sin_conexion ||--o{ operacion_sin_conexion : "lote_id"
    orden |o--o{ operacion_sin_conexion : "orden_id"
    empleado |o--o{ operacion_sin_conexion : "resuelta_por"
    empleado |o--o{ operacion_sin_conexion : "reintentada_por"
    orden |o--o{ operacion_sin_conexion : "destino_orden_id"
    mesa |o--o{ operacion_sin_conexion : "destino_mesa_id"
    asistencia {
        int id PK
        int empleado_id FK
        int descuento_id FK
        timestamptz fecha_hora_llegada
        bool aprobado
        int horario_id FK
        varchar estado
        int anulada_por FK
        int aprobada_por FK
        timestamptz aprobada_en
        int descuento_quitado_por FK
        timestamptz descuento_quitado_en
    }
    categoria {
        int id PK
        varchar nombre
        varchar tipo
    }
    cliente {
        int id PK
        varchar nombre "NULL"
        varchar ci "NULL"
        varchar telefono "NULL"
        int puntos
    }
    operacion_puntos {
        int id PK
        uuid clave UK
        char huella
        varchar tipo
        int cobro_id FK "NULL"
        varchar motivo "NULL"
        int registrado_por FK "NULL"
        int descuento_id FK "NULL"
    }
    movimiento_puntos {
        int id PK
        int operacion_id FK
        int cliente_id FK
        int puntos
        int saldo_resultante
        int cobro_id FK "NULL"
        int revierte_a FK "NULL, UK"
    }
    configuracion {
        int id PK
        varchar clave UK
        varchar tipo "ENTERO, DINERO u OPCION"
        text valor
        varchar descripcion "NULL"
    }
    configuracion_cambio {
        int id PK
        varchar clave FK
        text valor_anterior
        text valor_nuevo
        int empleado_id FK
        timestamptz fecha
    }
    contenedor_juego {
        int id PK
        int orden_id FK
        varchar tipo
        int juego_id FK "NULL"
        time hora_inicio
        time hora_fin "NULL"
        int cantidad
        numeric precio_unitario
        varchar comentario "NULL"
        uuid clave UK "NULL"
        char huella "NULL"
        timestamptz cantidad_cambiada_en "NULL"
    }
    contenedor_producto {
        int id PK
        int orden_id FK
        int producto_id FK
        int cantidad
        int cantidad_recibido
        int cantidad_preparando
        int cantidad_terminado
        int cantidad_enviado
        numeric precio_unitario
        varchar comentario "NULL"
        int pedido_id FK "NULL"
        timestamptz cantidad_cambiada_en "NULL"
    }
    impresion {
        int id PK
        int orden_id FK
        varchar tipo
        varchar zona
        uuid clave UK
        char huella
        int empleado_id FK
        timestamptz ocurrio_en
    }
    impresion_linea {
        int id PK
        int impresion_id FK
        int contenedor_producto_id FK
        int cantidad
    }
    pedido {
        int id PK
        int orden_id FK
        int empleado_id FK
        uuid clave UK
        char huella
    }
    cobro {
        int id PK
        int orden_id FK
        timestamptz fecha
        int registrado_por FK "NULL"
        int anulado_por FK "NULL"
        uuid clave UK "NULL"
        char huella "NULL"
        timestamptz deletedAt "NULL"
    }
    cobro_item {
        int id PK
        int cobro_id FK
        int contenedor_producto_id FK "NULL"
        int contenedor_juego_id FK "NULL"
        int cantidad
    }
    contenedor_transaccion {
        int id PK
        int orden_id FK
        int cobro_id FK "NULL"
        int cliente_id FK
        timestamptz fecha
        bool activo
        numeric cantidad
        varchar tipo
    }
    descuento {
        int id PK
        int porcentaje
        numeric monto
        varchar comentario "NULL"
        int empleado_id FK "NULL"
        int contenedor_producto_id FK "NULL"
        int contenedor_juego_id FK "NULL"
        uuid clave UK "NULL"
        char huella "NULL"
    }
    descuento_atraso {
        int id PK
        varchar motivo
        time cantidad_tiempo "NULL"
        int descuento_porcentual "NULL"
        numeric descuento_monto "NULL"
        int creado_por FK
        int quitado_por FK
    }
    empleado {
        int id PK
        varchar nombre
        varchar ci UK
        varchar telefono "NULL"
        varchar contrasenia
        varchar rol
        bool activo
        varchar direccion "NULL"
        varchar correo "NULL"
        uuid sesion_web
        uuid sesion_pedidos
        bool autoriza_asistencias "NULL"
    }
    horario {
        int id PK
        varchar dia
        time hora_entrada
        time hora_salida "NULL"
        int empleado_id FK
    }
    jornada {
        int id PK
        date fecha UK
        int abierta_por FK
        timestamptz abierta_en
        numeric monto_inicial "NULL"
        int cerrada_por FK "NULL"
        timestamptz cerrada_en "NULL"
        jsonb resumen "NULL"
    }
    jornada_reapertura {
        int id PK
        int jornada_id FK
        int reabierta_por FK
        timestamptz reabierta_en
        varchar motivo
        int cierre_anterior_por FK
        timestamptz cierre_anterior_en
        jsonb resumen_anterior "NULL"
    }
    lote_sin_conexion {
        int id PK
        uuid clave UK
        char huella
        varchar dispositivo "NULL"
        int jornada_id FK
        timestamptz foto_en
        int sesion_empleado_id FK
        int subido_por FK
    }
    operacion_sin_conexion {
        int id PK
        uuid clave UK
        char huella
        int lote_id FK
        int posicion
        varchar tipo
        varchar orden_ref
        int orden_id FK "NULL"
        timestamptz ocurrio_en
        timestamptz aplicada_con_hora "NULL"
        jsonb datos
        varchar estado
        varchar motivo "NULL"
        text mensaje "NULL"
        jsonb avisos
        jsonb resultado "NULL"
        int resuelta_por FK "NULL"
        timestamptz resuelta_en "NULL"
        varchar nota_resolucion "NULL"
        int reintentada_por FK "NULL"
        timestamptz reintentada_en "NULL"
        int destino_orden_id FK "NULL"
        int destino_mesa_id FK "NULL"
    }
    juego {
        int id PK
        varchar nombre
        varchar imagen "NULL"
        int jugadores_min
        int jugadores_max
        bool activado
        int tiempo_partida
        varchar enlace "NULL"
        int tamano_id FK "NULL"
        text descripcion "NULL"
        varchar dificultad "NULL"
        smallint edad_minima "NULL"
        int tiempo_partida_min "NULL"
    }
    juego_categoria {
        int juego_id PK,FK
        int categoria_id PK,FK
    }
    mesa {
        int id PK
        varchar nombre
        int numero
        int estado
        int piso_id FK
        int cantidadMinima
        int cantidadMaxima
        bool activo
    }
    orden {
        int id PK
        numeric total
        bool finalizado
        timestamptz cobrada_en "NULL"
        int mesa_id FK
        int abierta_por FK "NULL"
        text notas "NULL"
        varchar modo_juegos
        numeric precio_entrada "NULL"
        int reserva_id FK "NULL"
        uuid clave UK "NULL"
        char huella "NULL"
    }
    orden_descuento {
        int orden_id PK,FK
        int descuento_id PK,FK
    }
    piso {
        int id PK
        varchar nombre
        int numero
        bool activo
    }
    producto {
        int id PK
        varchar nombre
        varchar zona
        bool activado
        numeric precio
        bool estado
        varchar imagen "NULL"
        text descripcion "NULL"
    }
    producto_categoria {
        int producto_id PK,FK
        int categoria_id PK,FK
    }
    registro {
        int id PK
        timestamptz fecha
    }
    registro_asistencia {
        int registro_id PK,FK
        int atraso_id PK,FK
    }
    registro_orden {
        int registro_id PK,FK
        int orden_id PK,FK
    }
    registro_reserva {
        int registro_id PK,FK
        int reserva_id PK,FK
    }
    reserva {
        int id PK
        int cliente_id FK
        timestamptz hora
        int mesa_id FK
        enum estado
        int cantidad_personas "NULL"
    }
    suscripcion_aviso {
        int id PK
        int empleado_id FK
        varchar endpoint UK
        varchar p256dh
        varchar auth
        uuid sesion
        timestamptz vence_en
    }
    tamano_juego {
        int id PK
        varchar nombre UK
        numeric precio
        varchar color
        bool activo
    }
```

## 3. Tablas por área

### Salón

| Tabla | Para qué | Notas |
|-------|----------|-------|
| `piso` | Pisos del local | `numero`, `nombre`, `activo` |
| `mesa` | Mesas de cada piso | `estado` entero: **0 libre, 1 ocupada, 3 reservada** (no hay 2; RF-05 "sucia" se descartó). Capacidad en `cantidadMinima` y `cantidadMaxima`. `piso_id` admite nulos y queda en `NULL` si se borra el piso. **Número único por piso** (#48, #274): índice único parcial `mesa_numero_por_piso` sobre `(piso_id, numero)` `WHERE "deletedAt" IS NULL`; el repetido responde 409. Una mesa desactivada (`activo = false`) conserva su número; una borrada lo libera |

### Catálogo

| Tabla | Para qué | Notas |
|-------|----------|-------|
| `categoria` | Categorías de productos (el menú) y de juegos (los géneros) | Una sola tabla para los dos, separada por `tipo`: `JUEGO` o `PRODUCTO`, obligatorio (`CHECK categoria_tipo_valido`, #216, D5 de #213). Un juego solo lleva categorías `JUEGO` y un producto solo `PRODUCTO`: lo validan los servicios y la importación por Excel (400). La migración clasificó las que ya existían por su uso; una usada por juegos y productos a la vez quedó como `PRODUCTO` y sus juegos pasaron a una copia de tipo `JUEGO` con el mismo nombre. **Nombre único dentro de cada tipo** (#56, #274): índice único parcial `categoria_nombre_unico` sobre `(tipo, lower(btrim(nombre)))` `WHERE "deletedAt" IS NULL`, sin distinguir mayúsculas ni espacios de los bordes; el repetido responde 409. La misma palabra sí puede ser categoría de juegos y de productos (decisión de Marcelo, 17/12/2026) |
| `producto` | Comida y bebida | `zona`: `COCINA` o `CAFETERIA` (lista cerrada desde #32: `CHECK producto_zona_valida` en la base e `isIn` en el modelo; antes texto libre, con `Barra`, `Cocina`…). Tiene **dos** booleanos, `activado` y `estado`, sin un propósito claro (#53). `descripcion` opcional, hasta 1000 caracteres (`CHECK producto_descripcion_largo`), para el menú de la landing (RF-68, #216) |
| `juego` | Juegos de mesa | `tamano_id`: su tamaño, del que sale el precio del préstamo (#37, ADR-007); todavía admite nulos, porque el catálogo inicial se carga sin tamaños (P-36, #217), y un juego sin tamaño no se presta (409). No tiene precio propio: `juego.precio` se borró en la migración `20261224150000-quitar-precio-de-juego` (#158), que se detiene si algún juego tiene precio pero no tamaño. Jugadores mínimo y máximo, `tiempo_partida` en minutos (obligatorio, #28; desde #216 es el tiempo **máximo**), `enlace` a las reglas. Campos de la landing (RF-37, #216), todos opcionales: `descripcion` (hasta 1000 caracteres, `CHECK juego_descripcion_largo`), `dificultad` (`FACIL`, `MEDIO`, `MEDIO_DIFICIL` o `DIFICIL`, las de la landing; `NULL` = por confirmar; `CHECK juego_dificultad_valida`), `edad_minima` (0 a 99, `CHECK juego_edad_minima_valida`) y `tiempo_partida_min` (al menos 1 y no mayor que `tiempo_partida`, `CHECK juego_tiempo_min_valido`) |
| `tamano_juego` | Tamaños de juego (RF-57, #37): el precio del préstamo y el color de la etiqueta del local | `nombre` `varchar(50)` único sin distinguir mayúsculas (índice `tamano_juego_nombre_unico` sobre `lower(nombre)`), `precio` `numeric(10,2)` (`CHECK tamano_juego_precio_no_negativo`), `color` `#RRGGBB` (`CHECK tamano_juego_color_hex`) y `activo`. Sin borrado lógico: se desactiva, y no se puede desactivar mientras tenga juegos (D1, 409). Cambiar su precio no toca las órdenes: cada préstamo guarda el suyo en `contenedor_juego.precio_unitario` |
| `producto_categoria`, `juego_categoria` | Relación N a N con `categoria` | Clave primaria compuesta y **sin** borrado lógico: quitar una categoría borra la fila, así que se puede volver a asignar (#78) |

### Órdenes y pagos

| Tabla | Para qué | Notas |
|-------|----------|-------|
| `orden` | Cuenta abierta de una mesa | `total` (se recalcula con precios actuales, #22), `finalizado`, `notas`. `mesa_id` admite nulos. `abierta_por` (desde #46, RF-13): quién la abrió, desde la sesión; FK a `empleado` con `RESTRICT`, índice `orden_abierta_por`; `NULL` en las órdenes de antes, que no lo guardaron. En una orden abierta sin internet es quien tenía la sesión en la caja (⚠ P-51). `cobrada_en` (desde #36): el momento en que quedó cobrada, con o sin pagos; `CHECK orden_cobrada_con_fecha`: va junto con `finalizado`. El dashboard y el cierre del día toman las órdenes por esta fecha; una cuenta de total 0 no suma en el número de órdenes, pero sí su descuento y lo consumido (RF-21, #345). `modo_juegos` (desde #231, ADR-014): `TAMANO` o `ENTRADA` (`CHECK orden_modo_juegos_valido`), copiado de la configuración al abrir la orden; las órdenes de antes quedaron en `TAMANO`. `precio_entrada` (`numeric(10,2)`, `CHECK orden_precio_entrada_no_negativo`): el precio de la entrada al abrir la orden, `NULL` si empezó por tamaño; `CHECK orden_entrada_con_precio`: en modo `ENTRADA` no puede faltar. Que no sea `NULL` también dice que la orden empezó en entrada y puede volver a ese modo (D7). Migración `20261216110000-agregar-entrada-a-orden`. `reserva_id` (desde #250, D8 del plan de #244): la reserva que pasó a `LLEGO` al abrir la orden (FK a `reserva`, `RESTRICT`); `NULL` si no vino de una reserva. Las órdenes de antes quedaron en `NULL`: no se emparejan por mesa y hora. Índice único parcial `orden_una_por_reserva` (`WHERE reserva_id IS NOT NULL AND "deletedAt" IS NULL`): una reserva queda en una sola orden vigente. Migración `20261216130000-agregar-reserva-a-orden`. **Idempotencia** (#282, ADR-016): `clave` (UUID, única: `orden_clave_unica`) y `huella` (SHA-256 de la mesa), `CHECK orden_clave_con_huella`: las dos o ninguna; nulas si se abrió sin clave |
| `contenedor_producto` | Productos de una orden | `cantidad`, `comentario` y los contadores de la comanda: `cantidad_recibido`, `cantidad_preparando`, `cantidad_terminado`, `cantidad_enviado`, que la API llama Pendiente, En preparación, Listo y Entregado (#204, `config/estadosComanda.js`; las columnas no se renombraron). `precio_unitario` (`numeric(10,2)`): precio cobrado por unidad, fijado al agregar el ítem (#22, ADR-007). `pedido_id` (#202): el pedido por lote de la PWA del que salió la línea (FK a `pedido`, `RESTRICT`, índice parcial `contenedor_producto_pedido`); `NULL` en las líneas de la web, que son las únicas que se suman a una línea igual (mismo producto, precio y comentario). `cantidad_cambiada_en` (`timestamptz`, #322): cuándo cambió por última vez `cantidad`; `NULL` si no cambió desde que se creó la línea (o si cambió antes de esa migración). La escribe el modelo y la usa el aviso `CAMBIO_DURANTE_EL_CORTE` de la subida sin internet; `updatedAt` no sirve, porque también lo mueve el avance de cocina |
| `pedido` | Un pedido por lote de la PWA del personal (#202, RF-65): lo que el mesero envió de una vez a una orden | `orden_id` (FK, `CASCADE`, índice `pedido_orden`), `empleado_id` (quién lo envió, desde la sesión; FK a `empleado`, `RESTRICT`), `clave` UUID **única** (`pedido_clave_unica`): la genera el celular y hace que un reintento devuelva el pedido ya guardado en lugar de duplicarlo, y `huella` (SHA-256 de las líneas, para saber si un reintento trae lo mismo). Sus líneas son las de `contenedor_producto` con su `pedido_id`. Solo `createdAt`, sin borrado lógico: un pedido no se edita (sus líneas sí, con las reglas de #43 y #44). Mismo patrón que `operacion_puntos` (#164). Migración `20261211100000-crear-pedido` |
| `impresion` | Historial de impresiones de la comanda (#293, RF-15): cada vez que alguien imprimió (`IMPRESION`) o desmarcó (`DESMARCADO`) unidades de una zona de la orden | `orden_id` (FK, `CASCADE`, índice `impresion_orden`), `tipo` (`CHECK impresion_tipo_valido`), `zona` (`COCINA` o `CAFETERIA`, `CHECK impresion_zona_valida`, la misma lista que `producto_zona_valida`), `clave` UUID **NOT NULL y única** (`impresion_clave_unica`): cada impresión tiene la suya para que un reintento o la subida sin internet no la duplique (ADR-016, decisión 6); `huella` (SHA-256 de lo pedido), `empleado_id` (quién, desde la sesión; FK `RESTRICT`), `ocurrio_en` (cuándo se imprimió: la hora del servidor, o la de la caja si fue sin internet) y `createdAt`. No se edita ni se borra: desmarcar agrega un registro. Lo impreso de una línea se calcula del historial (Σ impresas − Σ desmarcadas); no hay contador en `contenedor_producto` que se pueda desincronizar. Migración `20261217140000-crear-historial-de-impresiones`; su `down` borra las dos tablas (se pierde el historial, todo vuelve a figurar pendiente de imprimir; no cambia ninguna orden ni monto) |
| `impresion_linea` | Cuántas unidades de cada línea de la orden entraron en una impresión o un desmarcado | `impresion_id` (FK, `CASCADE`), `contenedor_producto_id` (FK, `CASCADE`, índice `impresion_linea_contenedor_producto`), `cantidad` (`CHECK impresion_linea_cantidad_positiva`: > 0). Una línea aparece una vez por impresión (`UNIQUE impresion_linea_una_por_impresion`). Sin marcas de tiempo |
| `contenedor_juego` | Juegos prestados en una orden | `cantidad`, `comentario`, `hora_inicio` y `hora_fin` (tipo `time`, sin fecha ni zona horaria; desde #27 las pone PostgreSQL con `LOCALTIME`, en hora de Bolivia). `precio_unitario` (`numeric(10,2)`): precio cobrado por unidad, fijado al agregar el juego (#22, ADR-007). `tipo` (desde #231, ADR-014): `PRESTAMO` (un juego prestado) o `ENTRADA` (la entrada por persona: `cantidad` = personas y `precio_unitario` = `orden.precio_entrada`), `CHECK contenedor_juego_tipo_valido`. `juego_id` admite nulos desde #231, con `CHECK contenedor_juego_juego_segun_tipo`: un préstamo tiene juego y una entrada no. Índice único parcial `contenedor_juego_una_entrada_por_orden`: una sola entrada viva por orden. Como la entrada es una línea más de juegos, el total, los descuentos, la cuenta por ítems, el cierre del día y el panel la suman sin cambiar sus cálculos (D1 del plan de #228). **Idempotencia** (#282, ADR-016): `clave` (UUID, única: `contenedor_juego_clave_unica`) y `huella` (SHA-256 de orden, juego, cantidad y comentario), `CHECK contenedor_juego_clave_con_huella`: las dos o ninguna. `cantidad_cambiada_en` (#322): igual que en `contenedor_producto`; en la entrada, cuándo cambió el número de personas |
| `descuento` | Un descuento aplicado | `porcentaje` y `monto` (los dos obligatorios; el que no se usa va en 0) y `comentario` (el motivo: obligatorio para los nuevos desde #39, lo exige el servidor; en la base sigue admitiendo vacío por los descuentos viejos). `empleado_id` (desde #39): quién lo aplicó, FK a `empleado` con `RESTRICT`; nulo en los descuentos de antes. Se crea uno **nuevo** por cada vez que se aplica, aunque sea el mismo motivo: por eso el par (orden, descuento) de `orden_descuento` nunca se repite. **Descuento por ítem** (desde #248, D1 del plan de #244): `contenedor_producto_id` o `contenedor_juego_id` (FK `RESTRICT`, con índice parcial) es la línea que baja; las dos nulas = descuento de toda la cuenta. `CHECK descuento_un_item`: a lo más una. El descuento sigue colgado de la orden por `orden_descuento`. **Idempotencia** (#248, H2): `clave` (UUID, única: `descuento_clave_unica`) y `huella` (SHA-256 de lo pedido), `CHECK descuento_clave_con_huella`: las dos o ninguna. Cómo se calcula el total con descuentos por ítem: `backend/src/utils/totales.js` y `endpoints.md` (aplicar descuento) |
| `orden_descuento` | Relación entre la orden y sus descuentos | Clave primaria compuesta y borrado lógico. Es la misma combinación que rompía `producto_categoria` (#78), pero aquí no falla: volver a aplicar un descuento quitado crea otro `descuento` (otro par). Lo vigila una prueba de #39 (DC5); si algún día se reutilizan descuentos (por ejemplo, un catálogo de descuentos fijos), hay que quitarle el borrado lógico como en #78 |
| `contenedor_transaccion` | Pagos de una orden: las líneas de cada cobro | `tipo` (`EFECTIVO` o `QR`, texto libre), `cantidad`, `fecha`, `activo` y `cliente_id` opcional. Anular un cobro hace un borrado lógico de sus líneas; `activo` se guarda siempre en `true`. `orden_id` admite nulos y queda en `NULL` si se borra la orden. `cobro_id` (desde #36): el cobro al que pertenece; `CHECK contenedor_transaccion_con_cobro`: solo un pago viejo sin orden puede quedar sin cobro |
| `cobro` | Lo que paga **una persona** de una orden (#36, RF-18) | Sus líneas de pago (una EFECTIVO, una QR o las dos) están en `contenedor_transaccion`; el monto **no se guarda**: es la suma de sus líneas. `fecha`, `registrado_por` y `anulado_por` (FK a `empleado`, `RESTRICT`; nulos en los cobros migrados). Anular = borrado lógico (`deletedAt`). La migración `20261208110000-crear-cobro` creó un cobro por cada pago con orden que ya existía. **Idempotencia** (#282, ADR-016): `clave` (UUID, única: `cobro_clave_unica`) y `huella` (SHA-256 de orden, pagos e ítems), `CHECK cobro_clave_con_huella`: las dos o ninguna. Las tres tablas usan la migración `20261217120000-agregar-claves-de-idempotencia`; qué hace un reintento está en `endpoints.md` (*Claves de idempotencia*) |
| `cobro_item` | Unidades de una línea de la orden que cubrió un cobro (cuenta por ítems, #36) | `contenedor_producto_id` **o** `contenedor_juego_id` (`CHECK cobro_item_un_item`: exactamente uno) y `cantidad` (`CHECK cobro_item_cantidad_positiva`). Una línea aparece una vez por cobro (índices únicos parciales). Sin borrado lógico: las filas de un cobro anulado quedan como historial y no cuentan. "Una unidad no se cobra dos veces" es una suma (pagadas ≤ cantidad de la línea) y la sostiene el bloqueo de la orden, no un índice |

### Clientes y reservas

| Tabla | Para qué | Notas |
|-------|----------|-------|
| `cliente` | Clientes que reservan y que juntan Dragomonedas (desde #164 son la misma tabla) | `nombre`, `ci` y `telefono` opcionales (`nombre` admite nulos desde #164: la caja crea clientes solo con su número; `POST /clientes` lo sigue exigiendo). `ci` (#274): **normalizado** (sin espacios y en mayúsculas; `utils/ci.js`; vacío = `NULL`) y **único entre los clientes vigentes** (índice único parcial `cliente_ci_unico` sobre la expresión normalizada, `WHERE "deletedAt" IS NULL AND ci IS NOT NULL`: también choca un CI escrito sin normalizar fuera del servicio; el duplicado responde 409). `telefono` (#164): **normalizado** (solo dígitos, sin el prefijo 591; `utils/telefono.js`), `CHECK cliente_telefono_formato` (de 7 a 15 dígitos) y **único entre los clientes vigentes** (índice único parcial `cliente_telefono_unico`, `WHERE "deletedAt" IS NULL AND telefono IS NOT NULL`; el duplicado responde 409). `puntos` (#164): el saldo de Dragomonedas, entero, `CHECK cliente_puntos_no_negativos` (≥ 0); lo escribe solo el servicio de puntos, junto con su movimiento |
| `reserva` | Reserva de una mesa | `hora` (`timestamptz`), `estado` ENUM `PENDIENTE`, `LLEGO`, `CANCELADA`, `EXPIRADA`. `cantidad_personas` (desde #40, RF-25): opcional, entero mayor a 0 (`CHECK reserva_personas_positiva`); puede superar la capacidad de la mesa (solo se avisa) |

### Dragomonedas (puntos de fidelidad, #164)

El saldo está en `cliente.puntos`; la **verdad** es el historial. Los dos se escriben en la misma transacción, y una prueba comprueba después de cada caso que `puntos = SUM(movimiento_puntos.puntos)`. El historial **nunca se edita ni se borra**: una corrección es otro movimiento de signo contrario (como un asiento de reversa en contabilidad). Migración `20261210100000-agregar-puntos-a-cliente`.

| Tabla | Para qué | Notas |
|-------|----------|-------|
| `operacion_puntos` | Cada vez que alguien mueve puntos: `ASIGNACION` (después de un cobro), `AJUSTE` (el administrador), `CARGA_MASIVA` (I-4 del plan de puntos), `REVERSION` o `CANJE` (#249: monedas que se descuentan como un descuento de la orden) | `clave` UUID **única** (`operacion_puntos_clave_unica`): la genera el navegador y hace que un reintento no sume dos veces. `huella`: SHA-256 del contenido, para saber si un reintento trae lo mismo. `tipo` (`CHECK operacion_puntos_tipo`). `cobro_id` (FK a `cobro`): obligatorio en `ASIGNACION` (`CHECK operacion_puntos_asignacion_con_cobro`); en la `REVERSION` automática, el cobro anulado. `motivo` (hasta 200): obligatorio en `AJUSTE` y `CARGA_MASIVA` (`CHECK operacion_puntos_con_motivo`). Una `REVERSION` dice de dónde viene: un cobro, un motivo o un descuento (`CHECK operacion_puntos_reversion_con_origen`, desde #249). `descuento_id` (FK a `descuento`, `RESTRICT`, #249): obligatorio en un `CANJE` (`CHECK operacion_puntos_canje_con_descuento`) y, en la `REVERSION` que lo devuelve al quitar el descuento, el descuento quitado; ningún otro tipo lo lleva (`CHECK operacion_puntos_descuento_solo_en_canje`). Índice único parcial `operacion_puntos_un_canje_por_descuento` (`descuento_id` donde `tipo = 'CANJE'`): un descuento tiene a lo más un canje. Que un canje sea de **un** número lo cuida el servicio. `registrado_por` (FK a `empleado`), desde la sesión. Solo `createdAt`. Migración del canje: `20261216140000-agregar-canje-de-puntos` |
| `movimiento_puntos` | Una línea por número de una operación | `puntos` (positivo suma, negativo resta; `CHECK movimiento_puntos_no_cero`: distinto de 0, salvo una reversión de 0 cuando el cliente ya no tenía nada que revertir) y `saldo_resultante` (`CHECK` ≥ 0). `cobro_id`: copia del cobro, **solo en las líneas de `ASIGNACION`**, para el índice único parcial `movimiento_puntos_un_numero_por_cobro` `(cobro_id, cliente_id)`: un número recibe puntos una sola vez por cobro (un índice no puede mirar otra tabla). `revierte_a` (FK a sí misma, **única**: un movimiento se revierte una vez). Un número aparece una vez por operación (`UNIQUE (operacion_id, cliente_id)`). Índice `(cliente_id, id DESC)` para el historial. Solo `createdAt` |

### Modo sin internet (#288, ADR-016)

Lo que la caja hizo sin internet y subió después por `POST /sin-conexion/lotes` (`endpoints.md`). Migración `20261217130000-crear-lotes-sin-conexion`. Su `down` borra las dos tablas: se pierde el registro de lo subido y los conflictos sin resolver; lo aplicado queda en sus tablas.

| Tabla | Para qué | Notas |
|-------|----------|-------|
| `lote_sin_conexion` | Cada subida de la cola | `clave` UUID **única** (`lote_sin_conexion_clave_unica`): la genera la caja; el mismo lote otra vez responde "repetido". `huella`: SHA-256 del contenido (misma clave con otra huella = 409 `CLAVE_USADA`). `dispositivo` (texto libre de la caja), `jornada_id` (el día de la foto; FK `RESTRICT`), `foto_en` (hora del servidor en la foto, para el aviso `CAMBIO_DURANTE_EL_CORTE`), `sesion_empleado_id` (quién tenía la sesión en la caja durante el corte: a su nombre queda lo hecho, ⚠ P-51) y `subido_por` (quién subió; FK a `empleado`, `RESTRICT`). Solo `createdAt`: no se edita |
| `operacion_sin_conexion` | Cada operación de la cola. Es a la vez la idempotencia, el registro de lo hecho sin internet y la lista de conflictos (ADR-016, decisión 18) | `clave` UUID **única** (`operacion_sin_conexion_clave_unica`) y `huella`. `lote_id` (el lote que la trajo primero) y `posicion` (su lugar en la cola de ese lote). `tipo`: `ABRIR_ORDEN`, `PEDIR`, `PRESTAR_JUEGO`, `ENTRADA`, `QUITAR`, `IMPRIMIR`, `DESCONTAR`, `QUITAR_DESCUENTO`, `COBRAR`, `CERRAR_SIN_PAGO` o `LIBERAR_MESA` (`CHECK operacion_sin_conexion_tipo_valido`). `orden_ref`: la orden como la nombró la caja (id del servidor o UUID de una orden abierta sin internet; índice); `orden_id`: la orden del servidor, cuando existe (FK `RESTRICT`, índice parcial). `ocurrio_en` (la hora que dice la caja) y `aplicada_con_hora` (la que se usó, acotada al día). `datos` (JSONB, tal como llegaron, ya validados). `estado`: `APLICADA`, `CONFLICTO` o `DESCARTADA` (`CHECK operacion_sin_conexion_estado_valido`); un conflicto lleva `motivo` (`CHECK operacion_sin_conexion_conflicto_con_motivo`) y `mensaje`. `avisos` (JSONB, lista: `PRECIO_DISTINTO`, `HORA_CORREGIDA`, `QUEDO_SALDO`...). `resultado` (JSONB): `{ ids: { uuid: id } }` con el id que le tocó a cada UUID creado, o los datos del conflicto. `resuelta_por`, `resuelta_en` y `nota_resolucion`: los completa la revisión (#298, `POST /sin-conexion/revision/resolver`) con quién, cuándo y la nota: un `CONFLICTO` pasa a `DESCARTADA` (no se aplica; lo que haga falta se hace en la caja de siempre y la nota lo dice) y una `APLICADA` con avisos sigue `APLICADA`, marcada como revisada. `reintentada_por` y `reintentada_en` (#302, migración `20261223110000-agregar-reintento-a-operacion-sin-conexion`): quién reintentó la orden y cuándo, el último reintento, haya funcionado o no (`CHECK operacion_sin_conexion_reintento_con_autor`: las dos o ninguna); si funcionó, la operación pasa a `APLICADA` y conserva el `motivo` del conflicto que tuvo. `destino_orden_id` o `destino_mesa_id` (FK `RESTRICT`; `CHECK operacion_sin_conexion_un_destino`: a lo más una, y solo con reintento): dónde eligió aplicarla el administrador, sin tocar `datos`; `NULL` si fue donde decía la caja. En `ABRIR_ORDEN` aplicada en otra orden, `orden_id` es esa orden: así lo que la caja suba después con el UUID de la suya la encuentra. Un `CONFLICTO` de un lote de la jornada abierta no deja cerrar el día (`409 CONFLICTOS_SIN_RESOLVER`). Índice parcial `operacion_sin_conexion_conflictos` (`WHERE estado = 'CONFLICTO'`). Lo creado sin internet guarda su UUID como `clave` de su propia fila (`orden`, `contenedor_juego`, `descuento`, `cobro`, `pedido`): así una operación de un lote siguiente lo encuentra |

### Personal

| Tabla | Para qué | Notas |
|-------|----------|-------|
| `empleado` | Usuarios del sistema | `ci` (#571): **normalizado** (sin espacios y en mayúsculas; `utils/ci.js`, la misma regla que `cliente`) y **único**, también contra los borrados: índice único `empleado_ci_unico` sobre `NULLIF(upper(regexp_replace(ci, '[[:space:]]', '', 'g')), '')`, así que `7654321lp` choca con `7654321 LP` aunque se escriba fuera de la API. Admite nulos. Migración `20270102100000-normalizar-ci-de-empleado`, que se detiene y nombra a los empleados si ya hay dos con el mismo CI; `contrasenia` con hash bcrypt, `rol` como texto (`ADMIN`, `CAJERO`, `MESERO`), `activo`, `direccion` y `correo`. `sesion_web` y `sesion_pedidos` (UUID, `NOT NULL`, desde #191): el identificador de las sesiones vigentes en la web y en la PWA del personal. El token lleva una copia y cada petición la compara; cambiarlo (salir, contraseña nueva, desactivar) cierra las sesiones abiertas. No salen en ninguna respuesta. Migración `20261222100000-agregar-sesion-a-empleado`. `autoriza_asistencias` (#331, ADR-017): excepción al permiso `asistencia.aprobar`; `NULL` = lo que diga su rol |
| `suscripcion_aviso` | Celulares que reciben el aviso de "Listo" con la app minimizada (#386, RF-65, ADR-019) | `empleado_id` (FK, `CASCADE`, índice `suscripcion_aviso_empleado`), `endpoint` (hasta 1024) **único** (`suscripcion_aviso_endpoint_unico`): un celular es una fila, y pasa a ser del último empleado que entró. `p256dh` y `auth`: las claves con las que se cifra cada aviso. `sesion` (copia de `empleado.sesion_pedidos`) y `vence_en`: se avisa solo mientras coincida y no haya vencido, así que cerrar la sesión corta los avisos sin tocar esta tabla. Sin borrado lógico: las que ya no valen se borran en la siguiente suscripción o cuando el servicio responde que el celular ya no existe |
| `horario` | Horario de cada empleado por día | `dia` como texto, en mayúsculas y sin tildes (`LUNES` … `DOMINGO`), `hora_entrada` obligatoria y `hora_salida` (la app la exige desde #61; en la base admite nulos por los horarios viejos). **Un solo horario vigente por empleado y día** (#275): índice único parcial `horario_un_vigente_por_dia` sobre `(empleado_id, dia)` `WHERE "deletedAt" IS NULL`. Al cambiar la hora de un día o quitarlo, el horario anterior se borra de forma lógica y, si cambió, se crea otro: las asistencias que ya lo usan lo leen con `paranoid: false` y conservan la hora de entrada con que se calculó su atraso |
| `asistencia` | Llegada de un empleado | `fecha_hora_llegada`, `estado` (`PRESENTE`, `FALTA`, `PERMISO`, validado solo en el modelo), `aprobado` (por defecto `false` desde #28), `horario_id` obligatorio (sin horario, 400) y `descuento_id` opcional. Desde #30: **una sola llegada por empleado y día** (índice único parcial `asistencia_una_llegada_por_dia` sobre `empleado_id` y el día de la llegada en hora de Bolivia, solo filas no anuladas) y **anular no borra**: borrado lógico (`deletedAt`) más `anulada_por` (quién anuló; FK a `empleado`, `RESTRICT`). Desde #331: `aprobada_por` y `aprobada_en` (quién confirmó y cuándo; nulas en las confirmadas antes) y `descuento_quitado_por` y `descuento_quitado_en` (el administrador quitó el descuento, RF-44; las dos o ninguna, `CHECK` `asistencia_descuento_quitado_completo`; `descuento_id` no se borra). Desde #335 una `FALTA` la registra el cierre del día, confirmada y con `aprobada_por` nula, y su `fecha_hora_llegada` es la hora de entrada que tenía |
| `descuento_atraso` | Descuentos de asistencia: los tramos de atraso, el de una falta y el de un permiso (#335) | `motivo` (`ATRASO`, `FALTA` o `PERMISO`), `cantidad_tiempo` (`time`, el atraso mínimo inclusive; solo en `ATRASO`) y **uno** de los dos valores: `descuento_porcentual` (0 a 100, del pago del día) o `descuento_monto` (Bs fijos). Lo garantizan cuatro `CHECK`. **Una fila no se edita:** cambiarla es borrarla (lógico, con `quitado_por`) y crear otra (con `creado_por`), así `asistencia.descuento_id` conserva el descuento con el que se registró, como `precio_unitario` en los ítems. Un solo vigente por motivo y tiempo: índice único parcial `descuento_atraso_un_vigente` (`WHERE "deletedAt" IS NULL`). La migración carga la tabla de RN-01 (desde `00:10:00` −10 %, desde `00:20:00` −20 %, desde `00:25:01` −100 %) si no hay ningún tramo, y `FALTA` 100 % y `PERMISO` 0 %, así que no depende del seed. El administrador los cambia con `PUT /configuracion/asistencias` |

### Configuración y bitácora

| Tabla | Para qué | Notas |
|-------|----------|-------|
| `configuracion` | Valores que el personal puede ajustar | `clave` única. Desde #230 (ADR-014) es **tipada**: `tipo` (`ENTERO`, `DINERO` u `OPCION`; `CHECK configuracion_tipo_valido`, `ENTERO` por defecto) y `valor` **texto** con la forma de su tipo (`CHECK configuracion_valor_segun_tipo`: `ENTERO` solo dígitos, `DINERO` con exactamente dos decimales como `10.00`, `OPCION` en mayúsculas). `modo_cobro_juegos` solo acepta `TAMANO` o `ENTRADA` (`CHECK configuracion_modo_cobro_juegos`) y `precio_entrada` tiene que ser `DINERO` (`CHECK configuracion_precio_entrada_es_dinero`). Qué claves hay, sus límites y quién las cambia está en el catálogo del código (`backend/src/config/configuracion.js`); se leen solo con `configuracionService.leer`, que convierte el texto (número, centavos o texto) y falla a la vista si falta una clave: **ya no hay valores de respaldo** (antes, sin la clave, la tolerancia era 20 min contra los 30 de RN-02). Claves: reservas `ventana_bloqueo` (120, separación entre reservas, RN-12), `minutos_tolerancia` (30, RN-02) y `ventana_llegada` (60, cuánto antes se aparta la mesa, RN-12; era 30 hasta #51, migración `20261224120000-apartar-mesa-una-hora-antes`, que no pisa el valor si el local ya lo cambió); cobro (#230) `modo_cobro_juegos` (`TAMANO`) y `precio_entrada` (`10.00`, ⚠ valor de prueba, P-35); Dragomonedas (#164, ⚠ valores de prueba, P-24) `puntos_max_por_numero` (5; era 100 hasta #382, migración `20261224130000-fijar-valor-de-dragomoneda`, que no pisa el valor si el administrador ya lo cambió), `puntos_max_numeros` (10) y `puntos_carga_masiva_cajero` (0 = no), y desde #249 `puntos_canje_modo_entrada` (0 = una orden con entrada por persona no acepta canjes ni, desde #382, da Dragomonedas; ⚠ P-45) y desde #382 `puntos_valor_bs` (`20.00`, cuántos Bs vale una Dragomoneda al canjearla; ⚠ P-43, ADR-018); cierre del día (#346, RF-64) `avisar_comida_sin_entregar` (`SI` o `NO`; `SI`, ⚠ valor de prueba, P-60; migración `20261224100000-agregar-aviso-de-comida-sin-entregar`). Todas las insertan las migraciones sin pisar las que ya existen (en producción no se corre el seed) y también el seed. `PUT /configuracion` cambia solo las de reservas (400 con las demás). Migración `20261216100000-tipar-configuracion` |
| `configuracion_cambio` | Historial de la configuración (#230, D4 del plan de #228) | `clave` (FK a `configuracion.clave`), `valor_anterior`, `valor_nuevo` (`CHECK configuracion_cambio_cambia_algo`: distintos), `empleado_id` (obligatorio, FK a `empleado`) y `fecha`. Solo se agregan filas: no se editan ni se borran y no tiene borrado lógico. La escribe `configuracionService.escribir` en la misma transacción que el cambio, después de bloquear la fila de `configuracion` (`FOR UPDATE`): así dos cambios a la vez dejan el valor anterior correcto. Índice `configuracion_cambio_recientes` (`id DESC`). Migración `20261216100000-tipar-configuracion` |
| `jornada` | El día de trabajo, abierto y cerrado en el servidor (#34) | `fecha` (día de Bolivia en que se abrió, única: `jornada_un_dia_por_fecha`), `abierta_por` / `abierta_en`, `cerrada_por` / `cerrada_en` (nulos mientras está abierta; `CHECK jornada_cierre_completo`: los dos o ninguno) y `resumen` (JSONB congelado al cerrar: órdenes, total, efectivo, QR y descuentos; valor de prueba de P-09). **Arqueo** (#65, RF-23): `monto_inicial` (`numeric(10,2)`, `CHECK jornada_monto_inicial_no_negativo`) es el dinero en la caja al abrir; `NULL` = no se anotó (días anteriores), que no es 0. Lo contado nace con el cierre y va en `resumen.caja` (`esperado`, `contado`, `diferencia`, `nota`): la base no lo valida, lo hace `jornadaService`. Al reabrir pasa con el resumen a `jornada_reapertura.resumen_anterior`. Migración `20261223140000-agregar-monto-inicial-a-jornada`. **Un solo día abierto a la vez:** índice único parcial `jornada_una_abierta` sobre `(true)` `WHERE cerrada_en IS NULL`. Con el día cerrado, abrir órdenes, agregar ítems y cobrar responden 409. **Reabrir** (#35) vuelve a poner abierta la misma fila (`cerrada_por`, `cerrada_en` y `resumen` en NULL), así que el índice la sigue protegiendo |
| `jornada_reapertura` | Cada vez que se reabrió un día cerrado (#35, RF-56) | `jornada_id`, quién reabrió (`reabierta_por`, el ADMIN que firmó), `reabierta_en` y `motivo` (obligatorio, hasta 255; `CHECK jornada_reapertura_motivo`: no vacío), y el cierre que se deshizo: `cierre_anterior_por`, `cierre_anterior_en` y `resumen_anterior` (el resumen congelado de ese cierre; al volver a cerrar, el de `jornada` se recalcula). Una tabla y no columnas en `jornada`: un día se puede reabrir más de una vez. Migración `20261208100000-crear-jornada-reapertura` |
| `registro`, `registro_orden`, `registro_reserva`, `registro_asistencia` | Pensadas como bitácora | **Nada las llena** (#66). En `registro_asistencia` la clave hacia `asistencia` se llama `atraso_id`, un nombre confuso |

## 4. Reglas de borrado de las claves foráneas

Hoy todo usa borrado lógico, así que estas reglas casi no se activan. Importan si alguna vez se borra algo **físicamente** (un `DELETE` a mano en la base o un `force: true`). `DELETE /asistencias/:id` hacía un borrado físico hasta #30; ahora anula con borrado lógico.

Desde la migración `20261125160000-alinear-base-con-modelos` (#28), lo que es **historial** (asistencias, ventas, reservas) ya no se borra en cascada: la base **rechaza** el borrado (`RESTRICT`) mientras haya filas que dependan. Solo se borra en cascada lo que es parte de la misma cosa: los ítems de una orden y las relaciones con categorías.

| Al borrar… | Pasa con… | Regla |
|------------|-----------|-------|
| `piso` | `mesa.piso_id` | `SET NULL` |
| `mesa` | `orden.mesa_id` | `SET NULL` |
| `mesa` | sus `reserva` | `RESTRICT` (antes `CASCADE`, #28) |
| `reserva` | las `orden` que vinieron de ella (`orden.reserva_id`) | `RESTRICT` (#250; la API no borra reservas, las cancela) |
| `orden` | `contenedor_transaccion.orden_id` | `SET NULL` (el pago queda sin orden) |
| `orden` | sus `cobro` | `RESTRICT` (historial: una orden con cobros no se borra físicamente, #36) |
| `cobro` | sus líneas en `contenedor_transaccion` y sus `cobro_item` | `CASCADE` (son parte del cobro, #36) |
| `contenedor_producto` o `contenedor_juego` | los `cobro_item` que los cubren | `RESTRICT` (#36) |
| `empleado` | los `cobro` que registró o anuló | `RESTRICT` (#36) |
| `orden` | `contenedor_producto`, `contenedor_juego`, `orden_descuento` | `CASCADE` (son parte de la orden) |
| `orden` | sus `pedido` | `CASCADE` (son parte de la orden, como sus líneas, #202) |
| `pedido` | las líneas de `contenedor_producto` que salieron de él | `RESTRICT` (#202). Borrar físicamente la orden se lleva las dos cosas |
| `empleado` | los `pedido` que envió | `RESTRICT` (#202) |
| `orden` | sus `impresion`, y estas sus `impresion_linea` | `CASCADE` (son parte de la orden, #293) |
| `contenedor_producto` | sus `impresion_linea` | `CASCADE` (#293). La API quita líneas con borrado lógico, así que su historial de impresión se conserva |
| `empleado` | las `impresion` que registró | `RESTRICT` (#293) |
| `cliente` | sus `reserva` | `RESTRICT` (antes `CASCADE`, #28) |
| `cliente` | `contenedor_transaccion.cliente_id` | `SET NULL` |
| `empleado` | sus `horario` | `CASCADE`; pero si el horario tiene asistencias, el borrado se rechaza |
| `empleado` | sus `suscripcion_aviso` | `CASCADE` (#386: no es historial) |
| `empleado`, `horario` o `descuento_atraso` | las `asistencia` que los usan | `RESTRICT` (antes `CASCADE`: borrar una fila de la tabla de atrasos borraba todas las asistencias con ese descuento, #28) |
| `empleado` | las `jornada` que abrió o cerró | `RESTRICT` (#34) |
| `empleado` | las `jornada_reapertura` que firmó o cuyo cierre se deshizo | `RESTRICT` (#35) |
| `jornada` | sus `jornada_reapertura` | `CASCADE` (son parte del día; la API no borra jornadas, #35) |
| `producto` o `juego` | sus ítems de orden (`contenedor_producto`, `contenedor_juego`) | `RESTRICT` (antes `CASCADE`: se borraban sus ventas, #28) |
| `empleado` | los `descuento` que aplicó | `RESTRICT` (#39) |
| `contenedor_producto` o `contenedor_juego` | los `descuento` propios de esa línea | `RESTRICT` (#248). La API quita líneas con borrado lógico, y no quita una con descuento propio (409 `ITEM_CON_DESCUENTO`) |
| `empleado` o `configuracion` | las filas de `configuracion_cambio` que los nombran | `NO ACTION` (#230): el historial no se pierde con un borrado físico |
| `producto`, `juego`, `categoria` | sus relaciones en `producto_categoria` y `juego_categoria` | `CASCADE` |
| `tamano_juego` | los `juego` de ese tamaño | `RESTRICT` (#37; la API no borra tamaños, los desactiva) |
| `cliente` | sus `movimiento_puntos` | `RESTRICT` (historial, #164). La API borra clientes con borrado lógico, y ⚠ no borra uno con saldo (409, D10 del plan de puntos) |
| `operacion_puntos` o `movimiento_puntos` (el revertido) | los `movimiento_puntos` que dependen de ellos | `RESTRICT` (#164: el historial no se borra) |
| `cobro` | las `operacion_puntos` y `movimiento_puntos` de ese cobro | `RESTRICT` (#164; anular un cobro es borrado lógico) |
| `empleado` | las `operacion_puntos` que registró | `RESTRICT` (#164) |
| `descuento` | las `operacion_puntos` de su canje y de su devolución | `RESTRICT` (#249). `descuento` tiene borrado lógico: quitarlo lo marca con `deletedAt` y el canje sigue apuntando a él |

## 5. Diferencias entre la base y los modelos de Sequelize

Las diferencias encontradas en #11 y en las pruebas (T4, T11, C2, C3) se resolvieron en **#28**, cada una donde estaba la regla correcta:

| Dónde | Diferencia | Se resolvió en | Cómo |
|-------|------------|----------------|------|
| `mesa.nombre`, `mesa.numero` | NOT NULL en la base, opcionales en el modelo: 500 (T4) | el modelo | Obligatorios: 400 con un mensaje claro |
| `juego.tiempo_partida` | NOT NULL en la base; el modelo y el formulario del panel no lo pedían: crear un juego desde el panel daba 500 (C2) | el modelo y el frontend | Obligatorio, entero ≥ 1 (minutos); campo *Tiempo de partida* en el formulario (decisión de Marcelo) |
| `asistencia.horario_id` | NOT NULL en la base, `null` desde el controlador: 500 (T11) | el modelo y el controlador | Una llegada sin horario se rechaza con 400 (decisión de Marcelo: sin horario no se calcula el atraso); el horario tiene que ser del empleado |
| `empleado.direccion` | En la base, no en el modelo: se descartaba (C3) | el modelo | Campo agregado |
| `varchar(n)` (`cliente.telefono` y `ci` 20, nombres 100, `empleado.rol` 50, `producto.zona` 50…) | El modelo decía `STRING` (255): un texto más largo daba 500 | el modelo | `STRING(n)` con el largo de la base y validación de largo: 400 |
| `orden.finalizado`, `asistencia.aprobado` | Por defecto `true` en la base y `false` en el modelo | la base (migración) | `DEFAULT false` |
| Claves foráneas de `asistencia`, de los ítems de venta y de `reserva` | `ON DELETE CASCADE` | la base (migración) | `RESTRICT` (sección 4) |

Siguen sin lista de valores en la base `asistencia.estado`, `contenedor_transaccion.tipo` y `empleado.rol` (texto libre). La app valida `estado`, `tipo` (#21; desde #36 en el único flujo de cobro, que también rechaza un tipo repetido en un mismo cobro) y `rol` (#109). `producto.zona` tiene un `CHECK` desde #32 (migración `20261125180000-cerrar-zonas-de-producto`, que normalizó los datos viejos). Los `CHECK` de #36 (`orden_cobrada_con_fecha`, `contenedor_transaccion_con_cobro`, `cobro_item_un_item` y `cobro_item_cantidad_positiva`) están en la base; el modelo `CobroItem` valida además `cantidad ≥ 1` para responder 400 en lugar de 500. Los de `tamano_juego` (#37: precio ≥ 0 y color `#RRGGBB`) también: el modelo `TamanoJuego` valida lo mismo, más hasta 2 decimales en el precio, y el índice único del nombre se responde como 409 `TAMANO_DUPLICADO`. Los de #216 (`juego_dificultad_valida`, `juego_edad_minima_valida`, `juego_tiempo_min_valido`, `juego_descripcion_largo`, `producto_descripcion_largo` y `categoria_tipo_valido`) también: los modelos `Juego`, `Producto` y `Categoria` validan lo mismo (400), y la regla del tiempo mínimo es una validación del modelo para que corra también cuando solo cambia `tiempo_partida`. Las listas están en `config/catalogo.js`.

## 6. Próximos cambios previstos

| Cambio | Issue / ADR |
|--------|-------------|
| `juego.tamano_id` pasa a obligatorio (lo que falta del paso 4 del ADR-007), cuando cada juego tenga su tamaño. ⚠ pendiente de definir con el dueño (P-36) | #158, ADR-007 |
| Vencimiento de Dragomonedas (el canje se hizo en #249) | ⚠ pendiente de definir con el dueño |
| Tabla de tickets de impresión | ADR-006, #67 |

## Historial

| Versión | Fecha | Cambio |
|---------|-------|--------|
| 0.1 | 25/11/2026 | Primera versión, a partir de las migraciones de `main` (issue #11) |
| 0.2 | 25/11/2026 | `precio_unitario` en `contenedor_producto` y `contenedor_juego` (#22) |
| 0.3 | 25/11/2026 | #28: `DEFAULT false` en `orden.finalizado` y `asistencia.aprobado`; claves foráneas de historial con `RESTRICT`; sección 5 con cómo se resolvió cada diferencia |
| 0.4 | 25/11/2026 | #30: `asistencia.anulada_por` e índice único parcial de una llegada por empleado y día (migración `20261125170000-una-llegada-por-dia-y-anulacion`) |
| 0.5 | 25/11/2026 | #32: `producto.zona` como lista cerrada (`COCINA`, `CAFETERIA`) con `CHECK producto_zona_valida` (migración `20261125180000-cerrar-zonas-de-producto`); se quita de *Próximos cambios* (#136) |
| 0.6 | 25/11/2026 | #34: tabla `jornada` (migración `20261126100000-crear-jornada`). #39: `descuento.empleado_id` y motivo obligatorio para los descuentos nuevos (migración `20261126110000-agregar-empleado-a-descuento`). #40: `reserva.cantidad_personas` con `CHECK reserva_personas_positiva` (migración `20261126120000-agregar-personas-a-reserva`) |
| 0.7 | 16/12/2026 | #230 (ADR-014): `configuracion` tipada (`tipo`, `valor` texto con `CHECK` por tipo, claves `modo_cobro_juegos` y `precio_entrada`) y tabla `configuracion_cambio` (migración `20261216100000-tipar-configuracion`) |
| 0.8 | 16/12/2026 | #231 (ADR-014): `orden.modo_juegos` y `orden.precio_entrada`; `contenedor_juego.tipo`, `juego_id` opcional según el tipo e índice de una entrada viva por orden (migración `20261216110000-agregar-entrada-a-orden`) |
| 0.9 | 16/12/2026 | #248: descuento por ítem (`descuento.contenedor_producto_id` y `contenedor_juego_id`, `CHECK descuento_un_item`) e idempotencia (`descuento.clave` única y `huella`) (migración `20261216120000-agregar-descuento-por-item`) |
| 0.10 | 16/12/2026 | #249 (ADR-015): canje de Dragomonedas. `operacion_puntos.descuento_id`, tipo `CANJE`, sus `CHECK`, el índice de un canje por descuento y la clave `puntos_canje_modo_entrada` (migración `20261216140000-agregar-canje-de-puntos`) |
| 0.11 | 16/12/2026 | #250 (plan de #244, D8): `orden.reserva_id`, el índice único parcial `orden_una_por_reserva` y el `RESTRICT` desde `reserva` (migración `20261216130000-agregar-reserva-a-orden`). Solo se actualiza el encabezado y el historial: el cuerpo ya lo describía |
| 0.12 | 17/12/2026 | #274: índices únicos parciales `categoria_nombre_unico` (tipo + nombre), `cliente_ci_unico` (CI normalizado) y `mesa_numero_por_piso`, y los CI de clientes normalizados (migración `20261217100000-agregar-restricciones-unicas`); se quita *Número de mesa único por piso* de *Próximos cambios* |
| 0.13 | 17/12/2026 | #275: índice único parcial `horario_un_vigente_por_dia`; las versiones viejas de un día que seguían vigentes pasan a borrado lógico y el día de los vigentes se normaliza (migración `20261217110000-un-horario-vigente-por-dia`) |
| 0.14 | 17/12/2026 | #282 (ADR-016): claves de idempotencia `clave` (única) y `huella` en `orden`, `contenedor_juego` y `cobro` (migración `20261217120000-agregar-claves-de-idempotencia`) |
| 0.15 | 17/12/2026 | #288 (ADR-016): tablas `lote_sin_conexion` y `operacion_sin_conexion` para subir lo hecho sin internet (migración `20261217130000-crear-lotes-sin-conexion`) |
| 0.16 | 17/12/2026 | #298 (ADR-016): cómo la revisión usa `resuelta_por`, `resuelta_en` y `nota_resolucion` de `operacion_sin_conexion`, y el candado del cierre con conflictos (sin migración) |
| 0.17 | 23/12/2026 | #322 (ADR-016): `cantidad_cambiada_en` en `contenedor_producto` y `contenedor_juego`, para que el aviso `CAMBIO_DURANTE_EL_CORTE` vea las unidades sumadas a una línea que ya estaba (migración `20261223100000-agregar-hora-del-cambio-de-cantidad`) |
| 0.18 | 23/12/2026 | #302 (ADR-016): `reintentada_por`, `reintentada_en`, `destino_orden_id` y `destino_mesa_id` en `operacion_sin_conexion`, para reintentar una orden en conflicto o aplicarla en otra mesa u orden (migración `20261223110000-agregar-reintento-a-operacion-sin-conexion`) |
| 0.19 | 23/12/2026 | #331 (ADR-017): `empleado.autoriza_asistencias`; `aprobada_por`, `aprobada_en`, `descuento_quitado_por` y `descuento_quitado_en` en `asistencia` (migración `20261223120000-completar-flujo-de-asistencias`) |
| 0.20 | 23/12/2026 | #335: `descuento_atraso` guarda también el descuento de una falta y de un permiso (`motivo`), en porcentaje o en monto fijo (`descuento` pasa a ser `descuento_monto`), con `creado_por` y `quitado_por` (migración `20261223130000-configurar-descuentos-de-asistencia`) |
| 0.21 | 23/12/2026 | #65: `jornada.monto_inicial` y el arqueo en `resumen.caja` (migración `20261223140000-agregar-monto-inicial-a-jornada`) |
| 0.22 | 24/12/2026 | #346: clave `avisar_comida_sin_entregar` en `configuracion` (migración `20261224100000-agregar-aviso-de-comida-sin-entregar`) |
| 0.23 | 24/12/2026 | #46: `orden.abierta_por`, quién abrió la orden (migración `20261224110000-agregar-abierta-por-a-orden`) |
| 0.24 | 24/12/2026 | #51: `ventana_llegada` pasa de 30 a 60 min (migración `20261224120000-apartar-mesa-una-hora-antes`, solo datos) |
| 0.25 | 24/12/2026 | #382: clave `puntos_valor_bs` y `puntos_max_por_numero` pasa de 100 a 5 (migración `20261224130000-fijar-valor-de-dragomoneda`, solo datos) |
| 0.26 | 24/12/2026 | #158: se borra `juego.precio` (migración `20261224150000-quitar-precio-de-juego`). #386 (ADR-019): tabla `suscripcion_aviso` (migración `20261224160000-crear-suscripcion-aviso`). El cuerpo ya lo describía |
| 0.27 | 02/01/2027 | #571: CI de los empleados normalizado, e índice único `empleado_ci_unico` en lugar de la restricción `empleado_ci_key` (migración `20270102100000-normalizar-ci-de-empleado`) |
