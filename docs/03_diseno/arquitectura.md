# Arquitectura de DRG – Mesa Dragón

> **31/12/2026 · Versión 1.0** · Issues #11 y #502.
> Describe el sistema como está en `main`. Los **porqués** están en los [ADR](adr/README.md); las tablas, en [`modelo-datos.md`](modelo-datos.md); las rutas, en [`endpoints.md`](endpoints.md); los permisos, en [`permisos.md`](permisos.md).
> Un PR que agrega una pieza o un módulo, o que cambia dónde corre algo, actualiza este documento en el mismo PR.

## 1. Vista general

Un solo backend (Node.js + Express) con una sola base PostgreSQL atiende a todos. No hay copias ni sincronización entre aplicaciones: lo que cambia una, las demás lo leen de la misma base.

```mermaid
flowchart LR
    subgraph Local["En el local"]
        CAJA["Web de caja<br/>cajero y mesero"]
        ADM["Web de administración"]
        PED["PWA del personal<br/>mesero, cocina, cafetería"]
    end
    subgraph Publico["Público, sin sesión"]
        PUN["PWA de Dragomonedas<br/>consulta de saldo"]
        LAN["Landing (React)<br/>juegos y menú"]
    end
    subgraph Servidor["Servidor en la nube"]
        NG["Nginx<br/>HTTPS y límites"]
        APP["Node + Express<br/>un solo proceso<br/>API /api/v1 y archivos"]
        DB[(PostgreSQL 16)]
        BK["Respaldos<br/>pg_dump"]
    end
    PUSH["Servicio de avisos<br/>del navegador (Web Push)"]

    CAJA & ADM & PED & PUN & LAN --> NG
    NG --> APP --> DB
    DB --> BK
    APP -- "aviso de Listo" --> PUSH --> PED
```

| Pieza | Para quién | Dónde está | Cómo se entra |
|-------|------------|------------|---------------|
| Web de caja | Cajero y mesero | `frontend/html/index.html` y `frontend/js/` | `drg.` con CI y contraseña |
| Web de administración | Administrador | `frontend/html/indexAdmin.html` y `frontend/js/` | `drg.` con CI y contraseña |
| PWA del personal | Mesero, cocina y cafetería, en el celular | `frontend/pedidos/` ([ADR-012](adr/012-pwa-del-personal.md)) | `drg./pedidos/`, con su propia sesión |
| PWA de Dragomonedas | Clientes | `frontend/puntos/` | `puntos.`, sin sesión |
| Landing | Público | `landing/`, proyecto React aparte ([ADR-013](adr/013-landing-en-el-repo.md)) | El dominio principal, sin sesión |
| API | Todas las anteriores | `backend/src/` | `/api/v1` |
| Base de datos | Solo la API | migraciones en `backend/src/migrations/` | Solo desde el propio servidor |

`drg.`, `puntos.` y el dominio principal son subdominios del mismo servidor ([ADR-021](adr/021-landing-en-el-servidor.md), que reemplaza la publicación en Cloudflare Pages del ADR-013). Se separan para que un problema en una página pública no alcance la sesión del personal: `puntos.` solo deja pasar la PWA y la ruta del saldo, y el dominio de la landing solo sus archivos y la ruta del catálogo. Cloudflare hace de proxy únicamente delante de la landing.

| Tecnología | Detalle |
|------------|---------|
| Backend | Node.js 26 (`.nvmrc`), CommonJS, Express 5, Sequelize 6 |
| Frontend del sistema | HTML, CSS y JavaScript con módulos ES, **sin compilación** |
| Landing | React + Vite + Tailwind; se compila a archivos estáticos |
| Producción | Nginx + pm2 en un servidor Ubuntu: [`despliegue-nube.md`](../04_implementacion/despliegue-nube.md). La guía todavía no se probó completa en un servidor real (ver su sección 15) |
| Desarrollo | Instalación nativa: [`instalacion.md`](../04_implementacion/instalacion.md) |

## 2. Backend

### 2.1 Arranque

1. `server.js` llama a `validarEntorno()` (`config/env.js`): lee `backend/.env` y detiene el arranque con un mensaje claro si falta una variable obligatoria o una opcional está mal escrita.
2. Comprueba la conexión a la base y levanta Express en `PORT` (3000 por defecto) con `escuchar()`, que avisa claro si el puerto está ocupado (#110, #150).
3. Programa las tareas en segundo plano (§2.7).

`app.js` arma la aplicación en este orden, y el orden importa:

1. Cabeceras de seguridad (helmet, `config/seguridad.js`) y CORS (`config/cors.js`).
2. `/salud` y las rutas públicas `/publico`, **antes** de `express.json()`: la consulta de saldo lee su propio cuerpo, de 128 bytes como máximo. También antes van la subida de fotos (`/api/v1/fotos`), que pide sesión y permiso antes de leer el cuerpo, las fotos subidas en `/fotos` (§3.5) y `/sin-conexion`, que también pide sesión y permiso antes de leer el cuerpo y acepta lotes de hasta 1 MB (#576).
3. `express.json()` (hasta 100 KB) y `express.urlencoded()`.
4. Los archivos estáticos: `frontend/`, las librerías en `/vendor/` (Chart.js, Font Awesome, Inter, instaladas con npm), las fotos de juegos de `landing/public/juegos` en `/juegos` y la lista de archivos de la caja sin internet (`/html/archivos-caja.js`).
5. Las rutas de la API bajo `/api/v1` y, al final, `notFoundHandler` y `errorHandler`.

### 2.2 Capas

**Route → Controller → Service → Model.**

```mermaid
flowchart LR
    R["routes/<br/>URL y middlewares"] --> M["middlewares/<br/>sesión y permiso"]
    M --> C["controllers/<br/>lee req, responde res"]
    C --> S["services/<br/>reglas del negocio<br/>y transacciones"]
    S --> Mo["models/<br/>Sequelize"]
    Mo --> DB[(PostgreSQL)]
    U["utils/ y config/"] -.-> S
```

| Capa | Qué hace |
|------|----------|
| `routes/` | Método, URL y middlewares (`authenticate`, `requierePermiso`) |
| `controllers/` | Leen la petición, llaman al servicio y arman la respuesta |
| `services/` | Reglas del negocio, bloqueos y transacciones |
| `models/` | Una tabla por archivo; las asociaciones están juntas en `models/index.js` |
| `utils/`, `config/` | Lo que comparten los servicios (dinero, fechas, bloqueos, idempotencia, límites) y los catálogos fijos (permisos, claves de configuración, zonas, estados) |

Excepciones que quedan: `asistenciaController`, `importacionController` y `reportesController` todavía usan modelos directamente en una parte.

La validación de entrada está escrita a mano en cada servicio; Zod llega con la migración a TypeScript ([ADR-001](adr/001-migracion-typescript.md)), que no empezó.

### 2.3 Módulos

| Módulo | Rutas (`/api/v1/…`) | Servicios principales | Tablas principales |
|--------|---------------------|-----------------------|--------------------|
| Sesión | `auth` | `authService` | `empleado` |
| Empleados y horarios | `empleados` | `empleadoService` | `empleado`, `horario` |
| Asistencia | `asistencias` | `asistenciaService`, `descuentosAsistenciaService` | `asistencia`, `descuento_atraso` |
| Catálogo | `categorias`, `productos`, `juegos`, `tamanos-juego` | un servicio por recurso | `categoria`, `producto`, `juego`, `tamano_juego` |
| Importación desde Excel | `importacion` | `productoService`, `tamanoJuegoService` | `producto`, `juego`, `categoria` |
| Espacio | `pisos`, `mesas` | `pisoService`, `mesaService` | `piso`, `mesa` |
| Órdenes | `ordenes`, `ordenes-productos`, `ordenes-juegos` | `ordenService`, `pedidoService`, `entradaService`, `contenedor*Service` | `orden`, `contenedor_producto`, `contenedor_juego`, `pedido`, `orden_descuento` |
| Cobro | `ordenes/:id/cuenta` y `ordenes/:id/cobros` | `cuentaService` | `cobro`, `cobro_item`, `contenedor_transaccion` |
| Comandas | `comandas` e impresiones de cada orden | `comandaService`, `impresionService` | `contenedor_producto`, `impresion`, `impresion_linea` |
| Avisos de "Listo" | `avisos` | `avisosService` | `suscripcion_aviso` |
| Día y caja | `jornadas` | `jornadaService`, `cobrosService` | `jornada`, `jornada_reapertura` |
| Clientes y reservas | `clientes`, `reservas` | `clienteService`, `reservaService`, `vencimientoReservasService` | `cliente`, `reserva` |
| Dragomonedas | `puntos`, `publico/puntos` y el canje en `ordenes` | `puntosService`, `puntosAdminService`, `puntosPublicoService` | `cliente`, `operacion_puntos`, `movimiento_puntos` |
| Control y reportes | `reportes`, `descuentos` | `reporte*Service`, `cobrosService`, `descuentoService` | lee las de órdenes, cobros, reservas y asistencia |
| Configuración | `configuracion` | `configuracionService`, `descuentosAsistenciaService` | `configuracion`, `configuracion_cambio`, `descuento_atraso` |
| Modo sin internet | `sin-conexion`, `salud` | `sinConexionService`, `loteSinConexionService`, `revisionSinConexionService`, `reintentoSinConexionService` | `lote_sin_conexion`, `operacion_sin_conexion` |
| Respaldos | `respaldos` | `respaldoService` | ninguna: archivos en disco |
| Catálogo público | `publico/catalogo` | `catalogoPublicoService` | lee `juego`, `producto`, `categoria` |

### 2.4 Sesión y permisos

```mermaid
sequenceDiagram
    participant N as Navegador
    participant A as API
    participant DB as PostgreSQL
    N->>A: CI + contraseña
    A->>DB: busca al empleado
    A-->>N: token JWT (8 h por defecto)
    N->>A: cada petición, con el token
    A->>DB: ¿sigue activo? ¿qué rol tiene? ¿la sesión sigue abierta?
    A-->>N: 401, 403 o la respuesta
```

- Las contraseñas se guardan con **bcrypt**. El token se firma con `JWT_SECRET` (32 caracteres o más) y el algoritmo fijo HS256.
- El token solo identifica: el rol y si está activo se leen de la base **en cada petición**, así un empleado desactivado queda fuera enseguida (#60). "Salir", cambiar la contraseña o desactivar cierra la sesión en el servidor (#191).
- Cada ruta pide un **permiso por acción** (`requierePermiso`, [ADR-008](adr/008-rbac-permisos-por-accion.md)). Los roles son `ADMIN`, `CAJERO`, `MESERO`, `COCINA` y `CAFETERIA`; el mapa está en `config/permisos.js`. Se puede dar un permiso puntual a un empleado ([ADR-017](adr/017-permiso-por-empleado.md)).
- La sesión de la PWA del personal tiene un **alcance** (`pedidos`) que recorta los permisos del rol: desde el celular no se cobra ni se abre el día, aunque el rol pueda hacerlo en la caja.
- El login y toda firma con CI y contraseña tienen límite de intentos fallidos (#174), y los accesos se anotan en un archivo que se guarda una semana (RNF-12). Más en [`seguridad.md`](seguridad.md).
- Lo que se oculta en pantalla es comodidad; la protección real es la del servidor.

### 2.5 Errores

Los errores de negocio se lanzan como `AppError` con su código (400, 401, 403, 404, 409, 429) y, si la pantalla lo necesita, datos como `codigo`. `errorHandler` traduce además los errores de Sequelize, convierte en 409 los índices únicos que son reglas del negocio y no muestra el detalle de un error 500. El formato de las respuestas de **éxito** no es uniforme: está documentado y no se cambia antes de la entrega (#68).

### 2.6 Reglas que explican el diseño

- **El precio se guarda en la línea.** Cada producto o juego de una orden guarda `precio_unitario`: cambiar el catálogo no cambia órdenes anteriores (#22, [ADR-007](adr/007-precios-juegos-por-tamano.md)). Los juegos se cobran por tamaño o por entrada por persona ([ADR-014](adr/014-configuracion-y-entrada-por-persona.md)).
- **Un solo cálculo del total.** `frontend/js/compartido/totales.js` y `dinero.js` los usan el servidor y la caja sin internet. Viven en `frontend/` porque el navegador solo carga lo que esa carpeta publica.
- **Un solo flujo de cobro**, por persona ([ADR-009](adr/009-cobro-por-persona.md)): efectivo, QR o mixto. Lo pagado nunca supera el total. El canje de Dragomonedas es un descuento que calcula el servidor ([ADR-015](adr/015-canje-y-descuento-por-item.md), [ADR-018](adr/018-valor-de-la-dragomoneda.md)).
- **Concurrencia.** Cada operación bloquea lo que va a cambiar (`SELECT … FOR UPDATE`) en un orden fijo: **jornada → orden → mesa(s) → cliente(s)**. Las reglas del tipo "no puede haber dos" son índices únicos en la base.
- **Día abierto.** Las operaciones leen la jornada con `FOR SHARE` y el cierre con `FOR UPDATE`: el cierre espera a las que están en curso y las que llegan después reciben 409. El cierre incluye el arqueo de la caja y registra las faltas.
- **Reintentos.** Abrir una orden, prestar un juego, cobrar, aplicar un descuento, enviar un pedido, mover Dragomonedas y subir un lote llevan una clave del navegador: repetir la petición no duplica nada.
- **Comandas.** Cada línea de producto cuenta las unidades Pendientes, En preparación, Listas y Entregadas. Cocina y cafetería preparan lo de su zona; entregan el mesero, el cajero y el administrador y, de su zona, también cocina y cafetería ([ADR-020](adr/020-cocina-tambien-entrega.md)).
- **Dragomonedas.** El saldo y su movimiento se escriben en la misma transacción y el historial no se edita ([ADR-011](adr/011-historial-de-puntos.md)).
- **Zona horaria.** Todo trabaja en `America/La_Paz`, en el servidor y en el navegador (#27), sin depender de cómo esté configurado el equipo.

### 2.7 Tareas en segundo plano

| Tarea | Cuándo corre | Dónde |
|-------|--------------|-------|
| Apartar mesas y vencer reservas (RN-02, RN-12) | Al arrancar y cada 30 s | `vencimientoReservasService` |
| Borrar el registro de accesos viejo | Al arrancar y cada hora | `utils/registroDeAccesos` |
| Aviso de "Listo" (Web Push, [ADR-019](adr/019-avisos-con-la-app-minimizada.md)) | Cuando una comanda pasa a Listo, fuera de la transacción | `avisosService` |
| Respaldo de la base ([ADR-004](adr/004-respaldos.md)) | Cada madrugada (cron), al cerrar el día y a mano | `respaldoService`, `npm run respaldo:crear` |

## 3. Frontend

### 3.1 Web de caja y administración

| Página | Para quién |
|--------|------------|
| `html/login.html` | Todos: guarda el token y lleva a cada rol a su pantalla (cocina y cafetería van a `/pedidos/`) |
| `html/index.html` | Cajero y mesero |
| `html/indexAdmin.html` | Administrador |
| `html/cerrado.html` | Pantalla del día cerrado |

Es una SPA sin framework ([ADR-002](adr/002-frontend-vanilla-vite.md); el paso a Vite no se hizo):

- `cargarHTML()` (`js/utils.js`) trae una vista parcial de `html/`, la inserta y llama a la función `init…()` de su módulo en `js/modules/`.
- La lógica que se puede probar sin navegador está en archivos sin DOM de `js/` y se prueba con `node --test` (`frontend/tests/`).
- Todo dato de la API que entra con `innerHTML` pasa por `escaparHTML()` (#23); las peticiones con sesión van por `authFetch()`.
- El mapa de mesas y las reservas vuelven a pedir sus datos solos (cada 15 y 30 segundos).
- Los estilos están en `css/` (`base/`, `componentes/`, `vistas/`), con modo claro y oscuro: [`estilos-frontend.md`](estilos-frontend.md) y [`guia-visual.md`](guia-visual.md).
- **Comandas en papel:** se imprimen con `window.print()`; el servidor guarda qué se imprimió de cada orden. Imprimir desde el servidor ([ADR-006](adr/006-impresion-comandas.md)) está pendiente (#67).

### 3.2 PWA del personal (`frontend/pedidos/`)

- El mesero toma y envía pedidos, aplica descuentos y entrega; cocina y cafetería preparan.
- Consulta al servidor cada pocos segundos (no usa WebSockets) y espera más si falla la red.
- Su service worker guarda los archivos de la app, pero **no las respuestas de la API**: sin conexión abre, pero no toma pedidos.
- Con los avisos activados, el celular recibe "Listo" aunque la app esté minimizada. Sin las claves en el servidor no hay avisos y lo demás funciona igual.

### 3.3 Caja sin internet ([ADR-016](adr/016-modo-sin-internet.md))

El sistema vive en la nube, así que un corte en el local dejaría al café sin cobrar. Para eso, **un solo navegador** (el que el administrador marca como caja) puede seguir trabajando:

```mermaid
flowchart LR
    F["Con internet:<br/>guarda una foto<br/>(mesas, órdenes, precios)"] --> C["Sin internet:<br/>anota operaciones<br/>en una cola"]
    C --> S["Vuelve internet:<br/>sube la cola en lotes"]
    S --> A["Se aplica con las<br/>reglas de siempre"]
    S --> X["Conflicto:<br/>lo resuelve el administrador"]
```

- La foto y la cola se guardan en IndexedDB (`js/almacenCaja.js`); los archivos de la web, con el service worker `html/sw.js`.
- La pantalla es la foto con la cola aplicada encima (`js/colaCaja.js`, `js/modules/sinInternet.js`).
- El servidor nunca descarta ni cambia en silencio lo que subió la caja: lo que no puede aplicar queda como conflicto.
- La PWA del personal no tiene este modo. Como último respaldo está el [papel](../04_implementacion/guia-papel-sin-internet.md).

### 3.4 Público

- **PWA de Dragomonedas** (`frontend/puntos/`): el cliente escribe su número y ve su saldo. Es la única lectura de datos de clientes sin sesión, por eso devuelve solo el saldo y tiene límite de consultas.
- **Landing** (`landing/`): lee los juegos y el menú de `GET /api/v1/publico/catalogo`, que copia campo por campo lo que puede salir a internet.

### 3.5 Imágenes

`producto.imagen` y `juego.imagen` guardan el nombre de un archivo, una ruta o una URL; `rutaImagen()` arma la ruta.

Las fotos que se suben desde el panel van al disco del servidor, no a la base (#463):

- El navegador reduce la foto a 800 px de lado y la sube aparte del formulario (`js/fotos.js`).
- `POST /api/v1/fotos` pide `catalogo.gestionar`, acepta JPG, PNG o WebP de hasta 2 MB y comprueba el contenido, no el nombre. La base guarda solo `/fotos/<uuid>.<ext>`, sin dominio.
- `services/almacenFotos.js` es el único módulo que sabe que es disco (`FOTOS_DIR`): para pasar a un almacenamiento de objetos como R2 o S3 se cambia ese módulo.
- Las fotos son **públicas** y cada una tiene un nombre nuevo, así que se guardan un año en caché. Al cambiarla, la anterior no se borra.
- Los respaldos las copian (`RESPALDOS_DIR/fotos/`) y `respaldo:restaurar` las devuelve.
- En producción las entrega Nginx en el dominio de la landing ([`despliegue-nube.md`](../04_implementacion/despliegue-nube.md)).

## 4. Configuración

Hay dos lugares, según quién la cambia:

| Qué | Dónde | Quién |
|-----|-------|-------|
| Conexión a la base, secretos, orígenes, respaldos y claves de avisos | `backend/.env`; cada variable está explicada en [`backend/.env.example`](../../backend/.env.example) | Quien despliega |
| Valores del local (tiempos de reserva, cobro de juegos, descuentos de asistencia, avisos del cierre…) | Tabla `configuracion`, desde la pantalla de Configuración; cada cambio queda anotado | El personal, según sus permisos |

Las migraciones crean y cambian las tablas; `npm run db:preparar` las aplica. El seed (datos ficticios) solo corre en desarrollo, con `PERMITIR_SEED=1`.

## 5. Lo que está decidido y falta

| Tema | Hoy | Falta | Dónde |
|------|-----|-------|-------|
| Lenguaje | JavaScript | TypeScript gradual y Zod | ADR-001 |
| Compilación del frontend | Sin compilación | Vite | ADR-002 |
| Copia externa de los respaldos | El programa la soporta; sin destino elegido | Elegir el destino (⚠ P-14) | ADR-004, #75 |
| Impresión de comandas | `window.print()` | Imprimir desde el servidor | ADR-006, #67 |
| Tamaño de cada juego | Opcional en la base | Obligatorio | #158 |
| Permisos | Mapa en código | Editarlos desde el panel, si el dueño lo pide | ADR-008, #87 |
| Bitácora de cambios | Solo la de la configuración | La del resto | #66 |
| Despliegue | Guía escrita y una demo | Probarla completa en el servidor definitivo | ADR-010 |
