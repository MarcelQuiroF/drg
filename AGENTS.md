# Guía para agentes: DRG – Mesa Dragón

Sistema de gestión para un café con juegos de mesa: mesas, órdenes, comandas, pagos, reservas, asistencia y dashboard. API en Node.js + Express 5 + Sequelize + PostgreSQL 16; frontend en HTML, CSS y JavaScript sin framework, servido por la misma API.

Este archivo resume lo que un agente (Claude, Codex u otro) necesita para trabajar en el repo. El detalle de las convenciones está en [`CONTRIBUTING.md`](CONTRIBUTING.md): si algo de aquí lo contradice, vale `CONTRIBUTING.md`, y hay que avisarlo en el PR.

## Dónde está cada cosa

| Carpeta | Qué hay |
|---------|---------|
| `backend/src/` | API: `routes/` → `controllers/` → `services/` → `models/`, más `middlewares/`, `migrations/`, `seeders/`, `config/` y `utils/` |
| `backend/tests/` | Pruebas con Jest + Supertest contra un PostgreSQL real (helpers en `tests/soporte/`) |
| `frontend/` | `html/`, `css/` y `js/` (módulos ES en `js/modules/`); pruebas sin DOM en `frontend/tests/` |
| `landing/` | Landing pública (React + Vite + Tailwind, de Alex). Se valida con `cd landing && npm ci && npm run build && npx tsc --noEmit`; el lint de la raíz no la revisa |
| `docs/` | Documentación por disciplina; índice en [`docs/README.md`](docs/README.md) |

Documentos que conviene leer según la tarea:

- Requisitos y reglas del negocio: `docs/02_requisitos/requisitos.md` (RF-xx, RN-xx).
- Qué rol puede hacer qué: `docs/03_diseno/permisos.md`.
- Rutas de la API: `docs/03_diseno/endpoints.md`. Tablas: `docs/03_diseno/modelo-datos.md`.
- Decisiones de arquitectura: `docs/03_diseno/adr/` (los ADR aceptados no se editan; una decisión nueva es un ADR nuevo).
- Cómo levantar el proyecto: `docs/04_implementacion/instalacion.md`. Cómo se prueba: `docs/05_pruebas/plan-de-pruebas.md`.

**No se inventan reglas del negocio** (montos, porcentajes, tiempos, quién autoriza). Si falta el dato, se pregunta o se deja marcado como `⚠ pendiente de definir con el dueño`.

## Flujo de trabajo

```
issue → rama desde main → commits → pull request → revisión → merge (lo hace Marcelo)
```

- **Rama:** `tipo/numero-descripcion-corta`, en minúsculas, sin tildes ni ñ (`fix/124-items-en-paralelo`).
- **Commits:** Conventional Commits en español, en imperativo y con el número de la issue: `fix(ordenes): bloquear la orden al agregar ítems (#124)`. Tipos y ámbitos en `CONTRIBUTING.md` §3. Un cambio que rompe la API lleva `!` y `BREAKING CHANGE:`.
- **PR:** título con formato de commit, plantilla completa y `Closes #n`. **Un PR = una issue.** Si aparece otro problema, se abre una issue nueva en lugar de arreglarlo en el mismo PR.
- **Todos los PRs salen de `main`**, sin encadenar uno sobre otro.
- **PRs en paralelo:** si dos PRs abiertos cambian el mismo archivo, sus cambios tienen que quedar separados por al menos una línea sin tocar, porque git no mergea solo dos cambios en líneas vecinas. Los cambios que chocarían (versión e historial de un documento, filas pegadas de una tabla) van a una issue de documentación aparte.
- `main` está protegida: PR obligatorio y los checks *Lint y formato*, *Pruebas* y *Dependencias* en verde.

## Antes de abrir un PR

Node 26 (`.nvmrc`). Desde la raíz del repo:

```bash
npm install && npm run check          # ESLint + Prettier (lo mismo que el CI)
npm run test:frontend                 # pruebas del frontend (node --test)
cd backend && npm install && npm test # pruebas del backend
```

- `npm test` necesita `DATABASE_URL_TEST` en `backend/.env` (o en el entorno): una base **aparte** cuyo nombre termine en `_test`. Las pruebas la crean, la vacían y se niegan a correr contra la base de `DATABASE_URL`. Ver `backend/.env.example`.
- Si el PR agrega una migración: probarla con datos, no solo en una base vacía (`up` → `down` → `up` sin perder filas). Toda migración tiene `down`. Una migración ya mergeada no se edita: se agrega otra.
- Si el PR cambia la API, se actualiza `endpoints.md`; si cambia tablas, `modelo-datos.md`; si cambia permisos, `permisos.md`. En el mismo PR.
- Si el PR agrega una pieza o un módulo, o cambia dónde corre algo, se actualiza `docs/03_diseno/arquitectura.md`. En el mismo PR.

## Pruebas

- **Bug que ya tiene un `test.failing`:** el PR lo pasa a `test`.
- **Bug o comportamiento sin prueba:** el PR agrega la prueba y comprueba que **falla con el código de `main`** (por ejemplo, con `git stash` de `backend/src`). Una prueba que pasa antes y después no prueba el arreglo (salvo que sea de regresión, y se dice en el PR).
- Un bug abierto se documenta con `test.failing` y el número de su issue, nunca con `skip`. Así el CI queda en verde y avisa cuando alguien lo arregla.
- Las pruebas arrancan en UTC a propósito; la app fija `America/La_Paz` sola. No fijar la zona en las pruebas (escondería los bugs de fechas).

## Reglas del código que más se olvidan

- **Capas:** Route → Controller → Service → Model. Los controladores no usan los modelos directo. Los errores van a `next(error)` y los responde `errorHandler`.
- **Códigos HTTP:** 400 datos inválidos · 401 la sesión no vale · 403 no tiene el permiso · 404 no existe · 409 choca con el estado actual (mesa ocupada, orden cobrada, día cerrado).
- **Permisos (ADR-008):** cada ruta lleva `requierePermiso('modulo.accion')`. El catálogo y los permisos de cajero y mesero están en `backend/src/config/permisos.js`; el ADMIN tiene siempre todos (RN-17). Una ruta o un permiso nuevo se agrega también a `permisos.md`.
- **Dinero:** el precio cobrado se guarda en el ítem (`precio_unitario`). Los totales nunca se recalculan con el precio actual del catálogo.
- **Concurrencia:**
  - Una regla del tipo "no puede haber dos" (una llegada por día, un día abierto a la vez) va como **restricción única en la base**.
  - Una operación que lee y después escribe filas que ya existen **bloquea esas filas dentro de su transacción** (`SELECT … FOR UPDATE`), siempre en el mismo orden: **jornada → orden → mesa(s) → cliente(s), cada grupo por id** (los clientes, desde las Dragomonedas, #164).
  - **Todas** las consultas de esa operación usan la transacción; si no, el pool se agota.
  - La comprobación no va en un middleware: entre comprobar y escribir se cuela otra petición.
- **Fechas:** el "día" es el de Bolivia. Usar `backend/src/utils/fechas.js` en el backend y `fechaLocalISO` / `horaLocal` de `frontend/js/utils.js` en el frontend.
- **Frontend:** todo dato de la API que entra con `innerHTML` pasa por `escaparHTML()`; los enlaces guardados, por `urlSegura()`; las peticiones con sesión, por `authFetch`. Un trozo de HTML armado a propósito va en una variable que termina en `HTML` (ESLint la revisa).
- **Nombres** en español y `camelCase`; tablas y columnas en `snake_case`. 4 espacios, punto y coma, comillas simples (Prettier).

## Lo que no se hace sin permiso explícito de Marcelo

- Hacer merge de un PR, hacer push a `main`, push forzado, o borrar ramas, issues o datos.
- Cambiar el CI, la protección de `main` o la configuración del repositorio.
- Agregar una dependencia nueva sin justificarla en el PR.
- Subir `.env`, credenciales, tokens o datos reales de clientes o empleados.
- Sacar a alguien de los créditos del README (`docs/01_negocio/creditos.md`).

## Code Review Rules

Reglas para la revisión automática de PRs. Los comentarios de la revisión se escriben **en español**. El estilo y el formato no se comentan: los revisan ESLint y Prettier en el CI.

### Dinero y datos

- Marcar todo cambio que pueda cobrar de más o de menos: totales, pagos, descuentos, cuenta dividida, dashboard o cierre del día.
- Marcar un total o un reporte calculado con el precio actual del catálogo en lugar de `precio_unitario`.
- Marcar una migración sin `down`, un `down` que borra datos sin decirlo en el PR, o un cambio a una migración que ya está en `main`.

### Concurrencia

- Marcar una operación que lee y después escribe una orden, una mesa o la jornada sin bloquear la fila dentro de una transacción.
- Marcar una consulta dentro de una transacción que no recibe esa transacción.
- Marcar bloqueos en un orden distinto de jornada → orden → mesa(s) → cliente(s) por id (riesgo de *deadlock*).

### Permisos y seguridad

- Marcar una ruta nueva sin `requierePermiso`, o con un permiso que no está en `backend/src/config/permisos.js` ni en `docs/03_diseno/permisos.md`.
- Marcar un dato de la API insertado en HTML sin `escaparHTML()`, o un enlace guardado que se abre sin `urlSegura()`.
- Marcar SQL armado concatenando datos del usuario, credenciales en el código o datos reales en pruebas, seeds o documentación.

### Pruebas y contrato

- Marcar un arreglo de bug o un comportamiento nuevo sin prueba automática, una prueba con `skip`, o un `test.failing` cuyo bug ya se arregló.
- Marcar un cambio de la API que no actualiza `docs/03_diseno/endpoints.md`, o que rompe compatibilidad sin `!` y `BREAKING CHANGE:`.
- Marcar una regla del negocio (monto, porcentaje, tiempo) que no aparece en `docs/02_requisitos/requisitos.md` ni en la issue.
