# Arquitectura de DRG – Mesa Dragón

> **25/11/2026 · Versión 0.1** · Issue #11.
> Describe el sistema **tal como está hoy** en `main`, antes de las correcciones de las Etapas 3 y 4 y de la migración a TypeScript. Las decisiones sobre cómo va a cambiar están en los [ADR](adr/README.md). El modelo de datos está en [`modelo-datos.md`](modelo-datos.md), la API en [`endpoints.md`](endpoints.md) y los permisos en [`permisos.md`](permisos.md).

## 1. Vista general

Es una aplicación web clásica de tres capas: un navegador con una SPA en JavaScript vanilla, un backend Node.js + Express que expone una API REST en `/api/v1` y una base PostgreSQL. **El mismo proceso de Express sirve el frontend como archivos estáticos y la API.**

```mermaid
flowchart LR
    subgraph Navegador
        L[login.html]
        I["index.html<br/>mesero y cajero"]
        A["indexAdmin.html<br/>administrador"]
        C["Landing React<br/>clientes, sin sesión"]
    end
    subgraph "Servidor Node.js (un solo proceso)"
        S["express.static<br/>frontend/"]
        API["API REST /api/v1<br/>Express 5"]
        ORM[Sequelize 6]
    end
    DB[(PostgreSQL)]

    L & I & A -- "HTML, CSS, JS" --> S
    C -- "GET /publico/catalogo" --> API
    L & I & A -- "fetch + JWT" --> API
    API --> ORM --> DB
```

| Pieza | Tecnología | Dónde |
|-------|------------|-------|
| Backend | Node.js 26 (fijado en `.nvmrc` y `engines`), CommonJS | `backend/src/` |
| Acceso a datos | Sequelize 6 + `pg`; migraciones y seed con `sequelize-cli` | `backend/src/models/`, `migrations/`, `seeders/` |
| Base de datos | PostgreSQL | variable `DATABASE_URL` |
| Frontend | HTML, CSS y JavaScript vanilla con módulos ES6, sin compilación | `frontend/` |
| Despliegue | Servidor en la nube con Nginx (HTTPS) delante de Node, que escucha solo en `127.0.0.1`: [`despliegue-nube.md`](../04_implementacion/despliegue-nube.md). La instalación de desarrollo es nativa: [`instalacion.md`](../04_implementacion/instalacion.md). Las medidas de seguridad: [`seguridad.md`](seguridad.md). `backend/docker-compose.yml` sigue vacío | ver ADR-010 (reemplaza al ADR-003) |

## 2. Backend

### 2.1 Arranque

1. `server.js` comprueba la conexión a la base (`sequelize.authenticate()`) y levanta Express en `PORT` (3000 por defecto) con `escuchar()` (`utils/escuchar.js`). En Windows, para un puerto fijo, comprueba primero el enlace IPv4 comodín y las direcciones IPv4 locales (#150). Express usa la escucha predeterminada de Node, que admite doble pila cuando hay IPv6 y usa IPv4 cuando falta. Si la base no responde o el puerto está ocupado (o sin permiso), muestra un mensaje claro y el proceso termina con código 1 (#110).
2. `app.js` arma la aplicación, en este orden:
   1. Cabeceras de seguridad (`config/seguridad.js`, helmet) y CORS (`config/cors.js`) (#179): CORS acepta solo los orígenes de `CORS_ORIGINS` (por defecto, `localhost` y `127.0.0.1` en el `PORT`); la ruta pública del catálogo (#218) tiene su propio CORS con `LANDING_ORIGINS`. La CSP solo deja cargar scripts propios y de jsDelivr (Chart.js), hojas y fuentes propias, y nada inline: un HTML nuevo no puede traer `<script>` ni `onclick="…"`, y un CDN nuevo se agrega en `config/seguridad.js`. HSTS y la redirección a HTTPS los pone Nginx (S-3 del ADR-010), no la app. Después, `express.json()` y `express.urlencoded()`.
   2. `express.static(frontend/)` y `GET /`, que devuelve `html/login.html`.
   3. Las 18 rutas de la API bajo `/api/v1` (`auth`, `empleados`, `categorias`, `productos`, `juegos`, `pisos`, `mesas`, `ordenes`, `ordenes-productos`, `ordenes-juegos`, `pagos`, `clientes`, `reservas`, `comandas`, `asistencias`, `reportes`, `configuracion` e `importacion`).
   4. `notFoundHandler` y `errorHandler`.

Antes de cargar `app.js`, `server.js` llama a `validarEntorno()` (`config/env.js`), que lee `backend/.env` con `dotenv` y detiene el arranque con un mensaje claro si falta `DATABASE_URL` o `JWT_SECRET` (#14).

### 2.2 Capas

El patrón previsto es **Route → Controller → Service → Model**:

```mermaid
flowchart LR
    R["routes/*Route.js<br/>URL y middlewares"] --> M["authenticate / authorize<br/>middlewares/"]
    M --> Ctl["controllers/<br/>lee req, responde res"]
    Ctl --> Svc["services/<br/>reglas del negocio,<br/>transacciones"]
    Svc --> Mod["models/<br/>Sequelize"]
    Mod --> DB[(PostgreSQL)]
    Ctl -. "6 controladores<br/>saltan el servicio" .-> Mod
```

| Capa | Qué hace | Observaciones |
|------|----------|---------------|
| Rutas (`routes/`, un archivo por módulo) | Definen método, URL y middlewares | `configuracionRoutes.js` usa plural, a diferencia del resto |
| Middlewares (`middlewares/`) | `authenticate` (token JWT), `requierePermiso(...)` (permiso por acción, #25), `errorHandler`, `notFoundHandler` | No hay validación de entrada: llega en la Etapa 5, con Zod |
| Controladores (`controllers/`, 18) | Leen `req`, llaman al servicio y arman la respuesta | **Seis usan los modelos directamente**, sin servicio: `asistencia`, `configuracion`, `empleado`, `importacion`, `reportes` y, en parte, `juego` (`listar` no usa el servicio, por eso ignora el filtro de categoría) |
| Servicios (`services/`, 13) | Reglas del negocio y transacciones (crear orden, finalizar, pagos, descuentos, comandas, importación) | Las faltas se registran dentro de la transacción del cierre del día (`jornadaService`, #335) |
| Modelos (`models/`, 24) | Definición de tablas con `sequelize.define` | Todas las asociaciones están en `models/index.js`, no en `associate()` de cada modelo. Casi todos usan borrado lógico (`paranoid`) |

### 2.3 Módulos

| Módulo | Ruta | Controlador / servicio | Tablas principales |
|--------|------|------------------------|--------------------|
| Autenticación | `/auth` | `authController` / `authService` | `empleado` |
| Empleados y horarios | `/empleados` | `empleadoController` (sin servicio) | `empleado`, `horario` |
| Asistencia | `/asistencias` | `asistenciaController` / `asistenciaService` y `descuentosAsistenciaService` | `asistencia`, `descuento_atraso`, `horario` |
| Catálogo | `/categorias`, `/productos`, `/juegos` | sus controladores y servicios | `categoria`, `producto`, `juego` y sus tablas intermedias |
| Espacio | `/pisos`, `/mesas` | sus controladores y servicios | `piso`, `mesa` |
| Órdenes | `/ordenes`, `/ordenes-productos`, `/ordenes-juegos` | `ordenService`, `contenedorProductoService`, `contenedorJuegoService` | `orden`, `contenedor_producto`, `contenedor_juego`, `descuento`, `orden_descuento` |
| Pagos | `/pagos` y `/ordenes/:id/finalizar` | `transaccionService` y `ordenService` | `contenedor_transaccion` |
| Comandas | `/comandas` | `comandaService` | `contenedor_producto` (contadores por estado) |
| Clientes y reservas | `/clientes`, `/reservas` | sus controladores y servicios | `cliente`, `reserva` |
| Reportes | `/reportes/dashboard` | `reportesController` (sin servicio) | lee órdenes, transacciones, ítems, reservas y asistencias |
| Configuración | `/configuracion` | `configuracionController` (sin servicio) | `configuracion`, `descuento_atraso` |
| Importación | `/importacion` | `importacionController` / `importacionService` | `producto`, `juego`, `categoria` |

### 2.4 Autenticación y roles

```mermaid
sequenceDiagram
    participant N as Navegador
    participant A as /auth/login
    participant DB as PostgreSQL
    N->>A: CI + contraseña
    A->>DB: busca el empleado por CI
    A->>A: bcrypt.compare y revisa "activo"
    A-->>N: token JWT {id, rol, nombre, sesion} + datos del empleado
    N->>N: guarda token_drg y usuario_rol en localStorage
    N->>A: siguientes peticiones con "Authorization: Bearer <token>"
```

- Las contraseñas se guardan con **bcrypt**, en los *hooks* `beforeCreate` y `beforeUpdate` del modelo `Empleado`, y no se devuelven en las respuestas.
- El token dura lo que diga `JWT_EXPIRATION` y se firma con `JWT_SECRET` y el algoritmo fijo HS256. Si `JWT_SECRET` falta (#14) o tiene menos de 32 caracteres (#191), el backend no arranca.
- `authenticate` responde **401** sin token o con un token inválido o vencido, y `requierePermiso` **403** cuando el rol no tiene el permiso de la ruta (#26, #25). En el frontend, `manejarSesion` (`js/api.js`) borra la sesión y vuelve al login ante un 401, con el motivo, y muestra un aviso ante un 403.
- El token solo identifica al empleado: `authenticate` lee de la base, en cada petición, si sigue activo y qué rol tiene (#60, ADR-008). Un empleado desactivado o borrado recibe **401** desde su siguiente petición, y un cambio de rol se aplica enseguida. `GET /empleados/perfil` devuelve esos datos de la base, y la web actualiza el menú si el rol cambió. Es una consulta por clave primaria sin caché, para no volver a abrir la ventana en la que un desactivado sigue operando. En esa misma consulta compara el `sesion` del token con `empleado.sesion_web` o `sesion_pedidos` (#191): si no coincide, la sesión se cerró (con "Salir", al cambiar la contraseña o al desactivar) y responde **401**.
- Hay tres roles: `ADMIN`, `CAJERO` y `MESERO`. Cada ruta pide un **permiso por acción** con `requierePermiso('...')` (ADR-008, #25); el mapa rol → permisos está en un solo archivo, `backend/src/config/permisos.js`, y el ADMIN tiene siempre todos (RN-17). Qué puede hacer cada rol está en [`permisos.md`](permisos.md), y las pruebas comprueban que el código coincide. `usuario_rol` en `localStorage` solo decide qué menú se muestra; la protección real es la del servidor.

### 2.5 Errores

`errorHandler` traduce los errores de Sequelize: validación y clave única → 400; error de base de datos → 500. Los errores de negocio se lanzan como `new Error("...")` sin código, así que salen como **500** aunque sean errores del usuario (por ejemplo "La mesa ya está ocupada"). Hay un `if` que compara el texto de un error puntual. El formato de las respuestas no es uniforme (`{message, data}`, el arreglo directo u otros). Todo esto se ordena en #68.

### 2.6 Lógica que conviene conocer

- **Total de la orden:** `utils/orderUtils.actualizarTotalOrden` lo recalcula sumando precio actual × cantidad de productos y juegos, menos los descuentos. Los ítems no guardan el precio cobrado (#22, ADR-007).
- **Estados de mesa:** la mesa pasa a ocupada (1) al abrir una orden y a libre (0) al cobrarla; las reservas próximas la marcan como reservada (3). En una mesa reservada, la orden se abre solo si el personal confirma que es ese cliente (RF-06, #49): lo exige el servidor, así que vale igual para la caja y para la PWA.
- **Reservas (#51):** `services/vencimientoReservasService.js` es el único lugar que cambia una reserva y su mesa porque pasó el tiempo: aparta la mesa `ventana_llegada` antes (RN-12) y, pasada la tolerancia, pone la reserva en `EXPIRADA` y libera la mesa (RN-02). Lo corre `server.js` al arrancar y cada 30 segundos, con una transacción corta por mesa (mesa → reserva); `GET /mesas` y `GET /reservas` solo leen. Las reglas no dependen de que la tarea sea puntual: reservar, abrir o mover una orden y desactivar una mesa comparan la **hora** de la reserva con los límites de `leerVentanas`, no el estado. Si algún día corren dos servidores a la vez, los bloqueos hacen que repetir la tarea dé el mismo resultado.
- **Comandas:** cada ítem de producto tiene contadores `cantidad_recibido`, `cantidad_preparando`, `cantidad_terminado` y `cantidad_enviado`; desde #204 la API los llama Pendiente, En preparación, Listo y Entregado (`config/estadosComanda.js`). `POST /comandas/:id/preparar` (cocina y cafetería, solo su zona) y `POST /comandas/:id/entregar` (mesero, cajero y admin, de cualquier zona; cocina y cafetería, de la suya, #423) mueven unidades dentro de una transacción, con la orden bloqueada y una precondición de desde dónde y cuántas (*compare-and-set*). **Hoy ningún módulo del frontend llama a `/comandas`** (la usará la PWA del personal, ADR-012): la vista de impresión lee los ítems con `/ordenes-productos`.
- **Asistencia:** la llegada se registra con un toque y el atraso y el descuento los calcula el **servidor** (RN-01, #29, #335). Confirmar las llegadas pide el CI y la contraseña de alguien con el permiso `asistencia.aprobar`, que el administrador da por empleado (#331, ADR-017).
- **Apertura y cierre del día (#34):** tabla `jornada`, una abierta a la vez (índice único parcial). Abrir una orden, agregar ítems y cobrar llaman a `utils/jornada.bloquearDiaAbierto(t)` al empezar su transacción (`SELECT … FOR SHARE` sobre la jornada abierta); el cierre la lee con `FOR UPDATE`. Así un cierre espera a las operaciones en curso y las que llegan durante el cierre reciben 409. Orden de los bloqueos: jornada → orden → mesa. El resumen del cierre usa la misma consulta que el dashboard (`services/cobrosService.js`).
- **Zona horaria (#27):** todo trabaja en `America/La_Paz`. `config/env.js` fija `TZ` al arrancar (para `new Date()`, `setHours`, etc.) y Sequelize usa la misma zona en la conexión (`timezone` en `config/config.js`, para `now()`, `LOCALTIME` y la conversión de un `Date` a `time`). Los días se arman con `utils/fechas.js` (`fechaLocal`, `inicioDelDia`, `finDelDia`), nunca con `toISOString()`. En el frontend, `fechaLocalISO` y `horaLocal` de `utils.js` usan `Intl` con la zona fija, sin depender de la configuración del navegador. Las columnas `timestamptz` guardan instantes y no cambian; las `time` guardan la hora del reloj de Bolivia.

## 3. Frontend

### 3.1 Páginas

| Página | Para quién | Qué carga |
|--------|------------|-----------|
| `html/login.html` | Todos | `js/login.js`: guarda el token y redirige según el rol |
| `html/index.html` | MESERO y CAJERO | `js/main.js` + vistas de mesas, toma de pedidos, impresión de comandas, reservas, clientes y asistencia |
| `html/indexAdmin.html` | ADMIN | `js/main.js` + vistas de administración y dashboard (Chart.js) |
| `landing/` (React) | Clientes por QR, sin sesión | `src/catalog.ts` consulta `GET /api/v1/publico/catalogo` para el menú y los juegos activos. La ficha revalida el enlace HTTP o HTTPS antes de mostrar «Ver reglas». |
| `html/cerrado.html` | Todos | Pantalla de "día cerrado" |

### 3.2 SPA casera

- `cargarHTML(ruta, callback)` (`js/utils.js`) detiene el auto-refresco, trae una de las **21 vistas parciales** de `html/` (los otros 5 archivos son las páginas de la tabla anterior) con `fetch`, la inserta con `innerHTML` en `#cuerpo` y llama a la función `init…()` del módulo.
- Los **12 módulos** de `js/modules/` (mesas, productos, órdenes, reservas, clientes, asistencia, impresión, admin…) arman la interfaz con plantillas de texto e `innerHTML`. Desde #23 todo dato de la API pasa por `escaparHTML()` (`js/utils.js`) y una regla de ESLint lo exige.
- `js/api.js` tiene `authFetch()`, que agrega el token y vuelve al login ante un 401.
- `iniciarAutoRefresco()` vuelve a pedir los datos de la vista cada 30 segundos y se detiene al cambiar de vista.
- El estado compartido vive en variables de los módulos (por ejemplo `ORDEN_ACTUAL_ID`) y en `sessionStorage` (`mesaSeleccionada`).
- **Impresión de comandas:** `imprimir-comanda.html` deja elegir qué imprimir de cada zona, arma los tickets (solo se ven en el papel) y usa `window.print()` del navegador (ADR-006).

### 3.3 Estilos y dependencias

- 16 hojas de estilo; cada vista parcial trae la suya con un `<link>`, y las hojas se van acumulando. Hay cuatro `:root` con variables distintas que se pisan entre sí (#71, #72).
- Chart.js (#194), Font Awesome (#285) e Inter (#398) los sirve la propia app desde `/vendor/`: se instalan con npm en `backend/` y no se carga nada de un CDN.
- **Imágenes:** las fotos de productos y juegos están en `frontend/assets/imagenes/` y `assets/productos/` tiene solo las imágenes por defecto (`default-*.png`). `producto.imagen` y `juego.imagen` guardan el nombre del archivo (o una URL, o la imagen subida como `data:`). El POS y el panel del admin arman la ruta con `rutaImagen()` de `utils.js` (#96).

## 4. Configuración y entorno

| Variable | Para qué | Observación |
|----------|----------|-------------|
| `DATABASE_URL` | Conexión que usan `sequelize-cli` (migraciones y seed) y la app | Obligatoria. `config/config.js` es la única fuente: lo leen `sequelize-cli` y `models/index.js` (#14) |
| `PORT` | Puerto de Express | 3000 por defecto |
| `JWT_SECRET`, `JWT_EXPIRATION` | Firma y duración del token | `JWT_SECRET` es obligatoria, de 32 caracteres o más (#191); `JWT_EXPIRATION` vale `8h` si falta (#14) |

`.sequelizerc` apunta `sequelize-cli` a `src/config/config.js`, `src/models`, `src/migrations` y `src/seeders`. Las variables están documentadas en `backend/.env.example` (#14).

## 5. Cómo va a cambiar

| Tema | Hoy | Después | Dónde se decide |
|------|-----|---------|-----------------|
| Lenguaje | JavaScript | TypeScript gradual + Zod | ADR-001 |
| Frontend | Archivos sueltos y CDN | Vanilla + Vite, dependencias empaquetadas | ADR-002 |
| Despliegue | Ninguno | Servidor en la nube con HTTPS (guía escrita, falta probarla en un servidor real) | ADR-010 (reemplaza al ADR-003) |
| Respaldos | `pg_dump` cada madrugada, al cerrar el día y a mano, con prueba de restauración (#75) | Copia externa en un destino por decidir (⚠ P-14) | ADR-004 |
| Clientes de la API | Web | Web + PWA del personal (meseros, cocina y cafetería) | ADR-012 (reemplaza al ADR-005) |
| Impresión | `window.print()` | Servicio de impresión en el servidor | ADR-006 |
| Precio de juegos | Por juego, recalculado | Por tamaño, guardado en el ítem | ADR-007 |
| Permisos | Listas de roles escritas en cada ruta (`authorize`) | Permisos por acción (`requierePermiso`), con el mapa en código y, si el dueño lo pide, editable desde el panel | ADR-008 |

Este documento se actualiza cuando termine cada etapa que cambie la arquitectura (por lo menos al cerrar la Etapa 5).
