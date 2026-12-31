# Seguridad del despliegue en internet

> Versión 0.2 · 24/12/2026 · Issues #186 y #189 · [ADR-010](adr/010-despliegue-internet.md) (Aceptado)

Con el sistema en internet (RNF-01), el login, el cobro, el admin y la importación de Excel quedan alcanzables para cualquiera. Este documento junta **en un solo lugar** qué medidas existen, dónde viven y con qué valores. El detalle de cada ruta está en [`endpoints.md`](endpoints.md) y los pasos del servidor en la [guía de despliegue](../04_implementacion/despliegue-nube.md).

> ⚠ **Todos los valores numéricos de este documento son valores técnicos de prueba**, no reglas del negocio: se ajustan con el uso real y **están pendientes de definir con el dueño**.

## 1. Capas de defensa

| Capa | Quién la pone | Qué hace |
|------|---------------|----------|
| 1. Firewall del proveedor (NSG) | Oracle Cloud | Solo deja entrar los puertos 22, 80 y 443 |
| 2. Firewall del servidor (`iptables`) | Ubuntu | Lo mismo, dentro del servidor |
| 3. Nginx | Servidor | HTTPS, redirección de HTTP, HSTS, tamaño máximo del cuerpo y límite de ritmo por IP |
| 4. Aplicación (Express) | Código del repo | CORS, cabeceras de seguridad (CSP), límite de intentos, permisos por acción |
| 5. Base de datos | PostgreSQL | Escucha solo en `127.0.0.1`; nada de PostgreSQL hacia internet |

*Por qué dos límites de ritmo (Nginx y app):* Nginx corta el tráfico bruto antes de que llegue a Node; la app conoce las reglas finas (por CI, por número de celular).

## 2. Límite de intentos de login y firmas (#174, RNF-13, #303)

Solo cuentan los **intentos fallidos**. Aplica al login y a toda firma con CI y contraseña (abrir, cerrar y reabrir el día, confirmar y anular asistencias). Cuando algo está bloqueado responde **429** con `Retry-After` **sin comprobar la contraseña**, aunque sea la correcta.

| Contador | Máximo de fallos | Ventana |
|----------|------------------|---------|
| Por origen (cualquier CI) | 20 | 15 min |
| Por CI y origen | 5 | 15 min |
| Por CI y origen (espera creciente) | 15 | 24 h |
| Por CI (todos los orígenes) | 30 | 1 h |

El **origen** es el dispositivo si es conocido, y la IP si no lo es.

*Por qué así:* la CI de un empleado no es secreta, así que solo protege la contraseña. Un límite solo "por CI" permitiría bloquear a un empleado a propósito; por eso la clave incluye el origen, y el contador global por CI es alto y dura poco. Código: `backend/src/utils/limiteDeCredenciales.js`.

**Dispositivo conocido (RNF-13, #303).** Todo el local sale a internet por la misma IP, y el dueño pidió que la equivocación de un empleado no frene a los demás. Al iniciar sesión bien, el servidor deja en ese navegador una cookie que dice "desde aquí ya entró alguien". Desde entonces sus fallos se cuentan aparte: ni él frena al local, ni lo frena otro equipo o un cliente que pruebe contraseñas desde el wifi.

| Medida | Cómo |
|--------|------|
| No autentica | No dice quién es ni da permisos: sin token, la API responde 401. Quien la robe solo consigue un contador propio, con los mismos topes |
| No se inventa | Va firmada (HS256) con una clave derivada de `JWT_SECRET`, así que una cookie no sirve de token ni un token de cookie. Falsa, alterada o vencida: se trata como desconocido |
| Atributos | `drg_dispositivo`, `HttpOnly`, `SameSite=Strict`, `Path=/api/v1` y `Secure` cuando se entra por HTTPS |
| Duración | 30 días, que se renuevan en cada inicio de sesión. ⚠ Valor de prueba, pendiente de definir con el dueño |

*Por qué una cookie y no solo subir el límite de la IP:* un límite alto para todos también lo aprovecha quien ataca desde afuera. Así, el que nunca entró sigue con el límite de siempre. *Por qué no una tabla de dispositivos:* la firma alcanza para comprobarla. El costo es que no se puede revocar una cookie suelta; no hace falta, porque no abre nada (cambiar `JWT_SECRET` las anula todas).

**Lo que no cubre:** un empleado puede juntar varias cookies entrando muchas veces con su cuenta. Lo frena el contador por CI (30 por hora, venga de donde venga), y cada intento queda en el registro de accesos (sección 2.2). Ese mismo contador es el único con el que alguien de afuera puede dejar esperando a un empleado, hasta 1 hora. El primer ingreso de un equipo nuevo depende todavía del límite de la IP. Código: `backend/src/utils/dispositivo.js`.

## 2.1 Sesión (RF-74, #60, #191)

| Medida | Cómo |
|--------|------|
| Empleado activo y rol | Se leen de la base en cada petición, no del token (#60) |
| Cierre real | "Salir" llama a `POST /auth/logout`: el token deja de servir en el servidor, no solo en el navegador |
| Contraseña cambiada o empleado desactivado | Se cierran todas sus sesiones, en la web y en la PWA. Reactivarlo no las revive |
| Firma | HS256 fijo al firmar y al verificar. `JWT_SECRET` de 32 caracteres o más; si no, el servidor no arranca |
| Duración | 8 h (`JWT_EXPIRATION`). ⚠ Pendiente de definir con el dueño: cuánto dura y si se cierra sola al terminar el turno, como prefiere (RF-74) |

*Por qué así:* cada empleado tiene en su fila un identificador al azar por aplicación (`sesion_web` y `sesion_pedidos`), y el token lleva una copia. Cerrar es cambiar el de la fila. No hace falta una tabla de tokens anulados ni una consulta más, porque esa fila ya se lee en cada petición. El costo: "Salir" cierra esa aplicación en todos los equipos donde ese empleado la tenga abierta. Son dos y no uno para que el mesero que cobra en la caja y sale no pierda la sesión de su celular.

**Lo que no cubre:** si "Salir" se pulsa sin conexión, el token se borra del equipo pero vale en el servidor hasta que vence. Con un equipo robado, el administrador cambia la contraseña del empleado o lo desactiva. Una sesión cerrada sigue sirviendo para decir **quién** hizo lo que la caja anotó sin internet (ADR-016, decisión 9), nunca para autorizar. Código: `backend/src/services/authService.js`.

## 2.2 Registro de accesos (RNF-12, #192)

Responde "¿quién entró, qué falló, desde cuándo y desde dónde?". Una línea de JSON por evento:

| `evento` | `resultado` | Cuándo |
|----------|-------------|--------|
| `login` | `correcto` | Alguien inició sesión |
| `login` | `fallido` | `motivo`: `ci_desconocida`, `contrasenia` o `inactivo` (al navegador se le responde lo mismo en los tres casos) |
| `firma` | `fallido` | Una firma con CI y contraseña que no sirve. `motivo`: `contrasenia` o `ci_desconocida_o_inactivo` |
| `firma` | `denegado` | La firma es correcta, pero ese empleado no tiene el permiso |
| `login`, `firma` | `bloqueado` | El límite de la sección 2 respondió 429 |
| `permiso` | `denegado` | Un 403: `permiso` dice cuál y `motivo`, si fue por el `rol` o por la `aplicacion` (algo de la caja pedido desde la PWA) |

```json
{"fecha":"2026-12-22T20:15:03-04:00","nivel":"warn","evento":"login","resultado":"fallido","motivo":"contrasenia","ip":"203.0.113.7","empleado_id":2,"ci":"***8LP","aplicacion":"web"}
```

| Medida | Cómo |
|--------|------|
| Qué equipo | `dispositivo`: los primeros 8 caracteres del id de la cookie (al azar), si el equipo es conocido. Todo el local comparte la IP, así que la IP sola no lo distingue |
| Sin datos personales | Nunca la contraseña, el token ni el nombre. El empleado va por su id. La CI escrita, solo en los fallos y con los últimos 3 caracteres; si tiene 5 o menos, no se muestra nada |
| Una semana | Un archivo por día (`accesos-AAAA-MM-DD.log`, día de Bolivia). El servidor borra los viejos al arrancar y cada hora: cada evento dura 7 días completos y se borra al terminar el octavo día, contando el suyo |
| Quién lo lee | Solo el usuario del servidor (carpeta `700`, archivos `600`). No hay pantalla |
| Si el disco falla | El empleado entra igual y el error va a la consola |

*Por qué archivos y no una tabla:* los respaldos de la base se guardan meses (sección 6), así que en ellos el registro duraría mucho más que la semana que pidió el dueño. *Por qué lo borra el sistema y no `pm2-logrotate`:* ese cuenta archivos, no días, y depende de que alguien lo configure en cada servidor. Código: `backend/src/utils/registroDeAccesos.js`; cómo leerlo, en la [guía de despliegue](../04_implementacion/despliegue-nube.md#13-mantenimiento-y-si-algo-falla).

## 2.3 Avisos en el celular (#386, ADR-019)

| Riesgo | Qué se hace |
|--------|-------------|
| Que siga avisando a quien ya no trabaja o perdió el celular | La suscripción está atada a la sesión: salir, desactivar al empleado, cambiar su contraseña o que la sesión venza cortan los avisos (sección 2.1). El rol se mira en cada envío |
| Que el servidor le escriba a una dirección interna (SSRF) | La dirección la manda el celular: solo se acepta `https`, sin puerto, de los servicios de Google, Apple, Mozilla y Microsoft (`backend/src/utils/notificacionPush.js`) |
| Que se lea en una pantalla bloqueada o en el camino | Lleva la mesa, el plato y la cantidad, sin clientes, comentarios ni precios, y viaja cifrado hasta el celular |
| Que alguien envíe avisos a nombre del sistema | Hace falta la clave privada, que solo está en el `.env`. La API no devuelve las suscripciones y la consola no las escribe |

**Lo que no cubre:** si "Salir" se pulsa sin conexión, la app borra la suscripción del celular, pero la sesión vale en el servidor hasta que vence, como en la sección 2.1.

## 2.4 Registro de errores (RNF-06, #70)

Para cada respuesta 5xx, Pino escribe en la salida estándar el método, el patrón de ruta, el estado y, si hay sesión, el id y el rol del empleado. Se conservan el tipo de error, la traza técnica y las causas. De PostgreSQL solo se extraen SQLSTATE, restricción, tabla y columna.

Se registran mensajes de `TypeError`, `ReferenceError`, `RangeError`, errores con estado 5xx explícito, fallos del sistema y diagnósticos de respaldo escritos por la aplicación. Se enmascaran los JWT y las secuencias de cinco o más dígitos. Se excluyen los mensajes de base de datos y de `SyntaxError`, la salida de programas externos, las consultas SQL y sus valores, el cuerpo, los parámetros de la petición, las cabeceras y las cookies. En producción, mantén desactivado `SQL_LOG` y usa `NODE_ENV=production`. En desarrollo la respuesta al cliente incluye la traza original.

## 3. Consulta pública del saldo de Dragomonedas (#170)

Es la única ruta sin sesión que lee datos de clientes (`/api/v1/publico/puntos`).

| Medida | Valor de prueba |
|--------|-----------------|
| Consultas por IP | 30 por minuto |
| Consultas por IP y número de celular | 6 por minuto |
| Tamaño máximo del cuerpo | 128 bytes |
| Cabeceras | `Cache-Control: no-store` y `Referrer-Policy: no-referrer` |

Código: `backend/src/middlewares/consultaPublica.js`. Los límites viven en memoria y las claves se guardan con HMAC (no queda una IP ni un celular en claro en memoria).

## 3.1 Catálogo público de la landing (#218)

`GET /api/v1/publico/catalogo` es anónima y de solo lectura. No lee datos de clientes ni del personal: devuelve una **lista fija de campos** de los juegos y productos activos (nada de ids, tamaños, precios de préstamo ni zonas).

| Medida | Valor de prueba |
|--------|-----------------|
| Consultas por IP | 120 por minuto (la respuesta se cachea 5 minutos, así que una visita normal consulta una vez) |
| Métodos | solo `GET` y `HEAD`; los demás responden 404 |
| Cabeceras | `Cache-Control: public, max-age=300`, `ETag` y `Cross-Origin-Resource-Policy: cross-origin` |
| CORS | solo los orígenes de `LANDING_ORIGINS`; sin credenciales |

Código: `backend/src/middlewares/catalogoPublico.js`. **`LANDING_ORIGINS` es una variable aparte de `CORS_ORIGINS`** a propósito: si la landing se agregara a `CORS_ORIGINS`, el sitio de la landing podría llamar también al login y al resto de la API desde un navegador. Con una variable propia, ese origen solo puede leer esta ruta.

En el servidor queda **vacía** ([ADR-021](adr/021-landing-en-el-servidor.md)): Nginx sirve la landing y esta ruta en el mismo dominio, detrás del proxy de Cloudflare, y toma la IP real del visitante de `CF-Connecting-IP` solo cuando la petición viene de un rango de Cloudflare ([guía de despliegue](../04_implementacion/despliegue-nube.md), §6.4).

## 4. CORS y cabeceras de seguridad (#179, S-2)

- **CORS:** solo los orígenes de `CORS_ORIGINS`; por defecto, `localhost` y `127.0.0.1` en el `PORT`. La web propia no lo necesita (se sirve desde la misma API). Un valor inválido detiene el arranque. La ruta del catálogo público tiene su propio CORS con `LANDING_ORIGINS` (sección 3.1). Código: `config/cors.js`.
- **helmet con CSP** (`config/seguridad.js`): scripts solo propios (Chart.js se sirve desde `/vendor/`, #194), sin `inline` ni `onclick="…"`; hojas, fuentes, manifiestos y service workers solo del propio origen; `connect-src 'self'`; `frame-ancestors 'none'`; `object-src 'none'`. Un CDN nuevo se agrega en ese archivo.
- **HSTS y redirección a HTTPS:** los pone Nginx, no la app (si no, saldrían dos cabeceras). `trust proxy` está limitado a `loopback` para que `req.ip` sea la IP real que pasa Nginx.

## 5. Nginx (guía de despliegue, sección 6)

| Zona | Dónde | Valor de prueba |
|------|-------|-----------------|
| `drg_login` | `/api/v1/auth/` | 30 por minuto por IP, ráfaga 20 |
| `drg_publico` | `/api/v1/publico/puntos` y `/api/v1/publico/catalogo` | 60 por minuto por IP, ráfaga 20 |
| `drg_api` | resto de `/api/v1/` | 30 por segundo por IP, ráfaga 60 |

Cuerpo máximo: 1 MB en el sistema (10 MB en la importación), 1 KB en el subdominio público. HSTS arranca con `max-age=300` y se sube después de comprobar que todo funciona. Todo el personal comparte una IP pública, por eso los límites no son bajos.

## 6. Servidor, secretos y datos

- SSH solo con llave, sin contraseñas ni login de root; `fail2ban` opcional; actualizaciones automáticas (`unattended-upgrades`).
- **Subdominios separados:** el público (`puntos.`) solo deja pasar la PWA y una ruta de la API; el login y el panel no se alcanzan desde ahí.
- **Contraseñas del seed:** son públicas (el repo es público), por eso **el seed se niega a correr** (#188): solo corre con `PERMITIR_SEED=1` y nunca con `NODE_ENV=production`. Se exige una variable explícita porque la guía de despliegue deja `NODE_ENV` sin definir a propósito, y comprobar solo `NODE_ENV` no protegería ese servidor. `backend/.env.example` trae `PERMITIR_SEED=1` para desarrollo; el `.env` del servidor se escribe a mano y **no lo lleva**. `npm run db:preparar` respeta la misma regla.
- **Primer administrador real:** `npm run admin:crear` (CI, nombre y contraseña por terminal sin eco, o por `ADMIN_*`). Crea o reemplaza al ADMIN sin pasar por el seed y no imprime la contraseña ni el hash.
- **Contraseñas de los empleados (RF-73, #190):** al menos 8 caracteres (respuesta del dueño) y hasta 72 bytes, el máximo que usa bcrypt; no pueden ser la CI ni la del seed. Solo las cambia el administrador, desde el panel. La regla está en un solo lugar, `backend/src/utils/contrasenia.js`, que usan la API y `npm run admin:crear`. Las contraseñas anteriores a la regla siguen sirviendo hasta que se cambien: el sistema guarda solo el hash y no puede saber cuáles son cortas.
- **Respaldos (#75):** `pg_dump` cada madrugada y al cerrar el día, en una carpeta que solo lee el usuario de la app. La copia que sale del servidor va **cifrada con una llave pública** (la privada se guarda fuera del servidor), y el sistema no arranca si se configura la subida sin la llave. La contraseña de la base va a `pg_dump` por variables de entorno, no como argumento, porque los argumentos se ven con `ps`. El archivo no se descarga por la API. Se conservan los de 14 días y uno por mes de 12 meses (⚠ valores de prueba del ADR-004; los decide Marcelo, P-14).
- Los datos personales (CI y teléfonos) no se escriben en el repo ni en los logs: el login ya no imprime la CI ni el nombre, y las consultas SQL (que llevan sus valores) no se imprimen salvo con `SQL_LOG=1`, solo para depurar en desarrollo (#192). Ordenar el resto de los mensajes de la consola es #70.
- **Dependencias (#189):** el CI falla con una vulnerabilidad alta o crítica en lo que va a producción y Dependabot propone actualizaciones cada semana. Al 24/12/2026 no hay altas ni críticas; quedan 2 moderadas en producción (`uuid` dentro de `sequelize`, no aplicable a DRG). El detalle está en la [guía de dependencias](../04_implementacion/dependencias.md).

## 7. Límites conocidos

- Los contadores de intentos viven **en memoria**: un reinicio los borra, y no sirven si algún día hay más de un proceso.
- **Caja sin internet (#285)**. El administrador marca un perfil de navegador por HTTPS. La marca es local y no concede permisos de API. La foto requiere `sin_conexion.usar` y queda en IndexedDB del mismo origen, incluso al cerrar el navegador. Restringe el acceso físico a ese perfil. El worker de `/html/` solo guarda recursos estáticos de una lista generada por el servidor al arrancar. Para marcar el navegador se exige un contexto seguro (HTTPS o localhost en desarrollo). La foto, la salud y las demás rutas de API quedan fuera.
- El token vive en `localStorage`; hoy lo protegen la CSP, `escaparHTML()` y su regla de ESLint.
- La guía de despliegue **no se ha probado de punta a punta en un servidor real** (su sección 15 lista lo que falta).
- ⚠ Pendiente con el dueño: qué hace el café si se corta internet, quién es dueño del servidor y del dominio, y dónde se guarda la copia de los respaldos (P-14).
