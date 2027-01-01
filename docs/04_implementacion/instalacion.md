# Guía de instalación

> Versión 0.2 · 25/11/2026 · Issues #20 y #113 · RNF-10
> **Probada en Linux y en Windows** desde un clon limpio, siguiendo esta guía al pie de la letra (detalle en los PRs de #20 y #113).

Esta guía deja el sistema funcionando **en una computadora de desarrollo**, con PostgreSQL y Node.js instalados directamente (instalación nativa). El sistema final no corre en la PC del local sino en un servidor en la nube (ADR-010, reemplaza al ADR-003): ver la [guía de despliegue en la nube](despliegue-nube.md).

## 1. Resumen: tres comandos

Con Node.js 26 y PostgreSQL ya instalados, el repositorio clonado y `backend/.env` completo (sección 3):

```bash
cd drg/backend
npm install            # 1. instala las dependencias
npm run db:preparar    # 2. crea la base, aplica las migraciones y carga el seed
npm start              # 3. arranca el servidor
```

Después se abre **http://localhost:3000** en el navegador y se entra con un usuario de la sección 4.

## 2. Requisitos

| Programa | Versión | Para qué | Cómo comprobarlo |
|----------|---------|----------|------------------|
| **Node.js** | **26** (LTS) | Corre el backend. Trae `npm` | `node -v` → `v26.x.x` |
| **PostgreSQL** | **16** | Base de datos | `psql --version` → `16.x` (en Windows, ver la sección 7) |
| **Git** | cualquiera reciente | Clonar el repositorio | `git --version` |
| Navegador | Chrome, Edge o Firefox actuales | El frontend usa módulos de JavaScript | — |

- **Por qué Node 26:** es la versión LTS activa (soporte hasta abril de 2029). Está fijada en `.nvmrc` y en `engines` de los `package.json`, y el CI usa la misma. Con otra versión, `npm install` muestra un aviso `EBADENGINE`: el sistema puede funcionar, pero no es la versión probada. Con [nvm](https://github.com/nvm-sh/nvm) basta `nvm install` y `nvm use` en la raíz del repositorio.
- **Por qué PostgreSQL 16:** es la versión que fija el ADR-010 y la que usan las pruebas del CI.
- Hace falta saber el **usuario y la contraseña** de PostgreSQL (en Linux suele ser el usuario `postgres`; en Windows, la contraseña que se elige al instalarlo).

## 3. Instalación paso a paso

### 3.1 Clonar el repositorio

```bash
git clone https://github.com/MarcelQuiroF/drg.git
cd drg
```

### 3.2 Crear `backend/.env`

```bash
cp backend/.env.example backend/.env
```

Abrir `backend/.env` y completar:

| Variable | Qué poner | Ejemplo |
|----------|-----------|---------|
| `DATABASE_URL` | Usuario, contraseña, servidor, puerto y **nombre de la base**. La base **no** hace falta crearla: la crea el paso 3.4 | `postgres://postgres:mi_clave@localhost:5432/mesa_dragon_db` |
| `JWT_SECRET` | Una cadena aleatoria de **32 caracteres o más** (si es más corta, el servidor no arranca, #191). Se genera con el comando de abajo | `3f9a…` (64 caracteres) |
| `PORT` | Opcional (3000 por defecto) | `3000` |
| `JWT_EXPIRATION` | Opcional (8 h por defecto) | `8h` |
| `CORS_ORIGINS` | Opcional. Otros orígenes que pueden llamar a la API desde un navegador, separados por comas y sin ruta ni `*`. La web propia no lo necesita (se sirve desde la misma API). Sin esta variable solo se aceptan `localhost` y `127.0.0.1` en el `PORT`. Un valor inválido detiene el arranque | `https://mesadragon.example` |
| `LANDING_ORIGINS` | Opcional. Origen(es) de la landing pública, con las mismas reglas que `CORS_ORIGINS`. Solo la ruta `GET /api/v1/publico/catalogo` los acepta. Sin esta variable, ningún sitio de otro origen puede leer el catálogo desde un navegador. Un valor inválido detiene el arranque | `https://mesadragon.example` |
| `REGISTRO_ACCESOS_DIR` | Opcional. Carpeta del registro de accesos (`backend/logs/` por defecto, #192) | `/var/log/drg` |
| `AVISOS_CLAVE_PUBLICA`, `AVISOS_CLAVE_PRIVADA`, `AVISOS_CONTACTO` | Opcionales. Avisos de "Listo" en el celular con la app minimizada (#386). Van las tres juntas; cómo generarlas está en `.env.example`. En desarrollo funcionan en `localhost`; desde un celular hace falta HTTPS | `https://demo.example` (el contacto) |
| `SQL_LOG` | Opcional, solo para depurar. Con `1`, la consola muestra cada consulta SQL **con sus valores** (CI incluidas). Nunca en un servidor real | `1` |
| `PERMITIR_SEED` | Solo en desarrollo. Ya viene como `1` en `.env.example`: es el permiso para que el paso 3.4 cargue el seed. **Nunca** se pone en un servidor real (ver la sección 4) | `1` |
| `DATABASE_URL_TEST` | Solo para las pruebas automáticas (sección 5). Otra base, terminada en `_test` | `postgres://postgres:mi_clave@localhost:5432/mesa_dragon_test` |

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

- Si la contraseña tiene caracteres especiales (`@`, `:`, `/`, `#`, `%`), hay que escribirlos codificados en la URL: `@` → `%40`, `#` → `%23`, `%` → `%25`.
- `backend/.env` está en `.gitignore`: **nunca** se sube al repositorio.

### 3.3 Instalar las dependencias

```bash
cd backend
npm install
```

### 3.4 Preparar la base: `npm run db:preparar`

```bash
npm run db:preparar
```

El script (`backend/scripts/prepararBase.js`) hace tres cosas:

1. **Crea la base** de `DATABASE_URL` si no existe. No hace falta `psql` ni pgAdmin.
2. **Aplica las migraciones** pendientes (`sequelize-cli db:migrate`).
3. **Carga el seed** de desarrollo, solo si la base todavía no tiene empleados **y** `backend/.env` tiene `PERMITIR_SEED=1` (#188). Sin esa variable, o con `NODE_ENV=production`, no lo carga y avisa cómo crear el administrador (`npm run admin:crear`).

Termina con `Base lista. Siguiente paso: npm start`.

Se puede **repetir sin riesgo**: si la base ya tiene datos, solo aplica las migraciones nuevas y no vuelve a cargar el seed. Por eso es también el comando para **actualizar** después de un `git pull`.

### 3.5 Arrancar el servidor

```bash
npm start
```

Entre otras líneas, tiene que mostrar:

```
Conexión a la base de datos exitosa.
Servidor Express escuchando en http://localhost:3000/api/v1
```

El backend sirve también el frontend. Se abre **http://localhost:3000** y aparece la pantalla de inicio de sesión.

**Zona horaria:** el servidor trabaja siempre en la hora de Bolivia (`America/La_Paz`), sin importar la zona de la PC: la fija el propio código al arrancar (`backend/src/config/env.js`) y la usa también la conexión a PostgreSQL (#27). No hace falta configurar nada. Para desarrollar, `npm run dev` reinicia el servidor al guardar un archivo (nodemon).

Para detenerlo: `Ctrl + C` en la terminal.

## 4. Primer ingreso y contraseñas iniciales

El seed carga datos **ficticios** (pisos, mesas, catálogo, tabla de descuentos por atraso, configuración de reservas) y cinco usuarios:

| Rol | CI | Contraseña inicial | Al entrar va a |
|-----|----|--------------------|----------------|
| `ADMIN` | `1234567LP` | `drg-desarrollo` | Panel de administración |
| `CAJERO` | `2345678LP` | `drg-desarrollo` | Pantalla operativa |
| `MESERO` | `3456789LP` | `drg-desarrollo` | Pantalla operativa |
| `COCINA` | `4567890LP` | `drg-desarrollo` | App de pedidos del personal (`/pedidos/`, #200) |
| `CAFETERIA` | `5678901LP` | `drg-desarrollo` | App de pedidos del personal (`/pedidos/`, #200) |

Estas contraseñas están publicadas en el repositorio: **sirven solo para desarrollo**. Por eso el seed **se niega a correr** si falta `PERMITIR_SEED=1` en `backend/.env` o si `NODE_ENV=production` (#188). Si tu `backend/.env` es anterior a ese cambio, agrega la línea `PERMITIR_SEED=1` (está en `.env.example`) antes de `npm run db:preparar` en una base nueva.

### Instalar y probar la caja (#285)

1. Instala las dependencias del backend. Express publica Font Awesome Free, Inter de Fontsource y Chart.js bajo `/vendor/`, en las versiones exactas que fija `backend/package.json`. Sus licencias acompañan a los paquetes en `backend/node_modules/@fortawesome/fontawesome-free/LICENSE.txt` y `backend/node_modules/@fontsource/inter/LICENSE`.
2. En la PC del local, abre el sistema por HTTPS en el perfil del navegador que usará la caja. En desarrollo también se admite `localhost` como contexto seguro. Como administrador entra en **Órdenes sin internet** y pulsa **Marcar este navegador como caja**. Acepta el almacenamiento persistente si el navegador pregunta. Si lo deniega, comprueba que se vea la advertencia.
3. Espera que se active `/html/sw.js` y la franja de abajo diga «Datos de las» y la hora. Instala la aplicación desde el menú del navegador si lo permite. La dirección inicial es `/html/index.html`. Mantén la sesión iniciada. El inicio de sesión requiere red.
4. En las herramientas del navegador comprueba que la foto de IndexedDB (`drg-caja`) cambie cada 30 segundos y tras una acción. Incluye el desfase estimado en milisegundos entre servidor y navegador. Comprueba que no haya solicitudes a Google Fonts, cdnjs ni jsDelivr, errores de CSP ni respuestas de la API en Cache Storage.
5. Con el día abierto, corta la red (o detén el servidor), vuelve a abrir la caja y pulsa **Trabajar sin internet** cuando falle la comprobación de salud (#312). Abre una mesa, agrega productos con comentario y un juego, imprime la comanda, quita un ítem y recarga la página: todo tiene que seguir ahí. Aplica un descuento, cobra una parte y después el resto (#316): la mesa queda libre y el total es el mismo que se ve después en la caja normal. Restablece la red: en menos de 30 segundos la cola se sube sola, la franja deja de decir «cambios sin subir» y las órdenes aparecen en la caja normal. Mientras haya operaciones sin subir, la foto no cambia y la pantalla del día no deja cerrar. Repite con un corte breve sin pulsar el botón y verifica que la pantalla no cambie. Si algo queda en conflicto (por ejemplo, otra persona ocupó la mesa durante el corte), la franja dice «1 orden por revisar» y el administrador lo ve en **Órdenes sin internet**.
6. Comprueba en otro perfil sin marcar que no aparece el aviso de corte ni se crea la base local. Verifica también que `/pedidos/` y `/puntos/` mantienen sus propios workers.

Al arrancar, Express lee los archivos de la caja y sirve su lista y versión en `/html/archivos-caja.js`. Reinicia el servidor después de cambiar los recursos. El worker pide primero la versión de red y conserva una copia de respaldo para cortes o peticiones que superen tres segundos.

### Probar la app de pedidos (#206)

Abre **http://localhost:3000/pedidos/** en el mismo servidor. En un celular, usa la URL HTTPS de una instancia de prueba para poder instalar la PWA. El código está en `frontend/pedidos/`.

1. Entra con los usuarios de desarrollo de Cocina, Cafetería, Admin y Mesero o Cajero. Comprueba la zona asignada, que Admin elija una pantalla al entrar y la cambie en **Cuenta**, y el aviso de la próxima versión. Cierra la sesión de Pedidos y verifica que la de caja sigue abierta en otra pestaña.
2. Con el día cerrado, verifica que Pedidos oculta las comandas. Abre el día desde caja y espera hasta 15 s o pulsa **Reintentar**. Registra desde caja un pedido con productos de ambas zonas y un comentario. En Pedidos comprueba la espera, las cantidades, el comentario y la separación por zona, y que **Totales** junte el mismo producto de dos mesas.
3. Usa **Empezar**, toca un producto suelto en **Haciendo**, usa **Todo listo**, **Deshacer** y, en **Listos**, **Volver a Haciendo** y **Marcar entregado**. Con dos ventanas en la misma zona, toca **Todo listo** de la misma comanda a la vez: cada unidad se marca una sola vez y el aviso dice qué marcó la otra persona. Deja unidades listas sin entregar y verifica que sigan visibles. Cobra una orden de prueba con comida por entregar y comprueba la marca **Pagada** mientras el día esté abierto (P-34, ⚠ pendiente de definir con el dueño).
4. En una tablet apaisada y en un celular, prueba los botones y el cambio de orientación. Desconecta la red, verifica **Sin conexión** y que no se pueda preparar. Reconecta y comprueba que las comandas se recuperan. En la pestaña de red del navegador comprueba las pausas al ocultar la app y la consulta inmediata al volver.
5. Comprueba el alcance `/pedidos/` y el contenido de `drg-pedidos-*` en las herramientas del navegador. Solo debe aparecer la cáscara. En una instancia de prueba, modifica un recurso de la cáscara y vuelve a abrir la app. Comprueba que se carga el cambio desde la red y que, al quedar sin conexión, se usa la última copia guardada. Luego modifica `frontend/pedidos/sw.js` y comprueba que al pulsar **Hay una versión nueva: tocar para actualizar** se activa el worker nuevo y se recarga la pantalla.
6. Entra como Mesero: la app abre en **Por entregar**. En **Mesas** toca una libre, arma un pedido con una nota rápida y envíalo. Márcalo **Listo** desde Cocina, usa **Marcar entregado** y después **Deshacer**. En **Cuenta** apaga y enciende los avisos, y cambia el celular entre claro y oscuro: la app lo sigue sin recargar.

Desde la raíz, `npm run check` y `npm run test:frontend` cubren formato, estilos, lógica, polling y caché de la PWA. Los recursos de la cáscara se consultan primero en la red. Incrementa la versión de caché en `frontend/pedidos/sw.js` cuando cambie la estructura del almacenamiento.

### Crear el administrador real sin el seed: `npm run admin:crear`

Para un sistema con datos reales (un servidor), el primer administrador se crea así, sin pasar por las contraseñas públicas:

```bash
cd backend
npm run admin:crear
```

Pide la CI, el nombre y la contraseña (dos veces; no se ve al escribirla ni queda en el historial de la terminal). También acepta las variables `ADMIN_CI`, `ADMIN_NOMBRE` y `ADMIN_CONTRASENIA` para usarlo sin terminal. Si ya existe un empleado con esa CI (aunque esté desactivado), pasa a ser `ADMIN` activo con la contraseña nueva. La contraseña tiene al menos 8 caracteres (RF-73) y no puede ser la del seed ni la misma CI.

### Cargar el catálogo real de la landing: `npm run catalogo:cargar` (#217)

El seed trae un catálogo **ficticio** de pocos juegos y productos. Los 250 juegos y los 29 productos del menú de la landing de Alex están en `backend/datos/catalogo-inicial/` y se cargan aparte:

```bash
cd backend
npm run catalogo:cargar
```

- Agrega los juegos y productos cuyo nombre (sin distinguir mayúsculas ni tildes) todavía no existe, con sus categorías. **Lo que ya existe no se toca**: se puede correr otra vez sin duplicar nada ni pisar lo que el admin cambió. Todo va en una transacción: si algo falla, la base queda como estaba.
- No crea usuarios, mesas, tamaños ni configuración.
- Los juegos quedan **sin tamaño**: el POS no los presta (responde 409 `JUEGO_SIN_TAMANO`) hasta que el admin les asigne uno en **Productos → Juegos**. ⚠ El tamaño de cada juego, los precios del menú y la zona de cada categoría son valores de prueba, pendientes de definir con el dueño (P-36 a P-38).
- Las fotos están en `landing/public/juegos/` y el servidor las sirve en `/juegos/`.
- En desarrollo es opcional. Si se corre sobre el seed, "Exploding Kittens" ya existe y no se vuelve a agregar.
- Si un juego o producto cargado se **renombra** y después se corre el comando otra vez, el nombre original vuelve a agregarse (se compara por nombre). Por eso en un servidor se corre una sola vez.

Cómo se armaron los JSON desde los Excel, y qué se corrigió, está en [`backend/datos/catalogo-inicial/README.md`](../../backend/datos/catalogo-inicial/README.md).

### Cambiar una contraseña

Se cambia **editando al empleado desde el panel del ADMIN**:

1. Entrar como `ADMIN`.
2. En el menú de la izquierda, abrir **Empleados**.
3. En la tarjeta del empleado, pulsar el **lápiz** (editar).
4. Escribir la contraseña nueva en el campo **Contraseña** (al menos 8 caracteres; si se deja vacío, la contraseña no cambia). No tocar los demás campos.
5. Pulsar **Guardar Empleado**.

Desde ese momento el empleado entra con la contraseña nueva, la anterior deja de funcionar y sus sesiones abiertas se cierran (#191). Probado con el ADMIN, el cajero y el mesero.

**Lo primero al instalar con datos reales: cambiar la contraseña del ADMIN.** El ADMIN se edita igual que los demás y conserva su rol (corregido en #109). El panel no acepta volver a poner la contraseña pública del seed (#190).

> El sistema no deja quitarle el rol ni desactivar al **último administrador activo** (responde "No se puede quitar el rol ADMIN ni desactivar al último administrador activo"). Para cambiar de administrador, primero se le da el rol `ADMIN` a otro empleado.

## 5. Lint y pruebas automáticas

**Lint y formato** (ESLint + Prettier). Las herramientas se instalan en la **raíz** del repositorio:

```bash
cd drg            # la raíz, no backend/
npm install
npm run check     # lint + revisión de formato
```

**Pruebas** (Jest + Supertest). Necesitan `DATABASE_URL_TEST` en `backend/.env`: una base **aparte**, con un nombre terminado en `_test`. Las pruebas la crean si falta y la vacían en cada corrida, así que nunca tiene que ser la base de `DATABASE_URL` (si lo es, se niegan a correr).

```bash
cd backend
npm test          # unas 370 pruebas, menos de 20 segundos
```

El CI corre lo mismo (`npm run check` y `npm test`) en cada PR. Más detalle en el [plan de pruebas](../05_pruebas/plan-de-pruebas.md) y en [`CONTRIBUTING.md`](../../CONTRIBUTING.md).

## 6. Problemas comunes

| Mensaje | Causa | Solución |
|---------|-------|----------|
| `Faltan variables de entorno obligatorias: …` (al arrancar) o `Falta DATABASE_URL` (en `db:preparar`) | No existe `backend/.env` o está incompleto | Repetir el paso 3.2 |
| `No se pudo preparar la base: connect ECONNREFUSED 127.0.0.1:5432` | PostgreSQL no está corriendo, o escucha en otro puerto | Iniciar el servicio de PostgreSQL; revisar el puerto en `DATABASE_URL` |
| `password authentication failed for user "…"` | Usuario o contraseña incorrectos en `DATABASE_URL` | Corregirlos (y codificar los caracteres especiales, paso 3.2) |
| `permission denied to create database` | El usuario de PostgreSQL no puede crear bases | Usar el usuario `postgres`, o crear la base a mano y volver a correr `npm run db:preparar` |
| `npm warn EBADENGINE Unsupported engine` con `required: { node: '26.x' }` | La versión de Node no es la 26 | Instalar Node 26 (sección 2) |
| `Error al iniciar el servidor: El puerto 3000 ya está en uso…` y el comando termina | Ya hay algo en el puerto 3000 (¿otro `npm start` en otra terminal?) | Cerrar el otro proceso, o cambiar `PORT` en `backend/.env`. (Antes de #110 decía `Servidor Express escuchando…` y a los segundos se cerraba sin avisar) |

**Volver a empezar con una base limpia** (borra **todos** los datos de la base de `DATABASE_URL`; solo en desarrollo):

```bash
cd backend
npx sequelize-cli db:drop
npm run db:preparar
```

## 7. Windows

> ✅ **Probada en Windows** el 25/11/2026 (Marcelo), desde un clon nuevo: todo funcionó tal cual, sin cambios. Los pasos de las secciones 3 a 6 son los mismos; aquí solo van las diferencias.

**Instalar los programas**

1. **Node.js 26 LTS:** instalador `.msi` de [nodejs.org](https://nodejs.org/). Dejar marcada la opción que lo agrega al `PATH`.
2. **PostgreSQL 16:** instalador de EDB desde [postgresql.org/download/windows](https://www.postgresql.org/download/windows/). Anotar la **contraseña del usuario `postgres`** que pide y dejar el puerto **5432**. pgAdmin viene incluido. El instalador no agrega `psql` al `PATH`; no hace falta para esta guía (`npm run db:preparar` crea la base).
3. **Git for Windows:** [git-scm.com](https://git-scm.com/). Los finales de línea los fija `.gitattributes` (LF), sin configurar nada.

Después de instalar, **abrir una terminal nueva** (para que tome el `PATH`) y comprobar: `node -v` → `v26.x.x`.

**Comandos que cambian (PowerShell)**

| Paso | Linux / macOS | Windows (PowerShell) |
|------|---------------|----------------------|
| 3.2 Copiar el `.env` | `cp backend/.env.example backend/.env` | `Copy-Item backend\.env.example backend\.env` |
| 3.2 Editar el `.env` | cualquier editor | `notepad backend\.env` (o VS Code) |
| 3.3 Entrar a la carpeta | `cd backend` | `cd backend` |

El resto (`node -e …`, `npm install`, `npm run db:preparar`, `npm start`, `npm test`) se escribe igual.

**Si algo falla en Windows** (ninguno de estos problemas apareció en la prueba; quedan como ayuda)

- **`npm : No se puede cargar el archivo …\npm.ps1 porque la ejecución de scripts está deshabilitada`:** es la política de ejecución de PowerShell. Usar la terminal *Símbolo del sistema* (cmd), o permitir scripts locales solo para el usuario: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
- **El servicio de PostgreSQL no está iniciado:** *Servicios* (`services.msc`) → `postgresql-x64-16` → *Iniciar*.
- **Aviso del Firewall de Windows** al hacer `npm start`: para usar el sistema solo en esta PC, alcanza con *Redes privadas*. Abrirlo a la red del local (celulares de los meseros) es parte de la Etapa 7.
- **`bcrypt`** trae binarios precompilados para Windows; si `npm install` intentara compilarlo, avisar en una issue (no debería hacer falta instalar herramientas de compilación).

## Fotos de productos y juegos

- Se guardan en `FOTOS_DIR` (ruta completa); sin esa variable, en `backend/fotos`, que git ignora. En el servidor conviene una carpeta fuera del código. La base guarda solo la ruta `/fotos/<nombre>`.
- El navegador reduce la foto a 800 px de lado antes de subirla, y el servidor rechaza lo que pese más de 2 MB. Con Nginx delante hace falta `client_max_body_size 3m` en `/api/v1/fotos`.
- Cada respaldo copia las fotos nuevas a `RESPALDOS_DIR/fotos/` y no borra ninguna. Con `RESPALDO_SUBIR`, cada una sale cifrada como `foto-<nombre>.gpg`, así que la regla que borra los respaldos viejos del destino tiene que limitarse al prefijo `drg-`.
- `npm run respaldo:restaurar` devuelve las fotos de la carpeta `fotos/` que esté junto al `.dump` (con o sin el prefijo `foto-`), sin sobrescribir ninguna.

## 8. Fuera de esta guía

- **Servidor en la nube con HTTPS** (ADR-010): [guía de despliegue en la nube](despliegue-nube.md).
- **Docker Compose:** el ADR-003 lo planteaba para la PC del local y quedó reemplazado; la guía de la nube instala Node, PostgreSQL y Nginx directamente. `backend/docker-compose.yml` sigue vacío.
- **Respaldos** de la base: se activan en el servidor ([despliegue-nube.md](despliegue-nube.md#9-respaldos-de-postgresql), secciones 9 y 10). En desarrollo están apagados; para probarlos, pon en `backend/.env` una ruta completa en `RESPALDOS_DIR` y corre `npm run respaldo:crear`. Usa `pg_dump` y `pg_restore`, que tienen que ser de la misma versión que el servidor: un `pg_restore` más nuevo no restaura en uno viejo. Los busca en la carpeta de esa versión (en Windows, `C:\Program Files\PostgreSQL\16\bin`) o en `PG_BIN_DIR`.
- El **manual de usuario** (mesero, cajero, administrador): Etapa 7, en `docs/06_proyecto/`.
