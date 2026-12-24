# Dependencias: cómo revisarlas y actualizarlas

> Versión 0.3 · 24/12/2026 · Issues #111, #57 y #189.

El sistema va a correr en la red del local, con los celulares de los meseros conectados a la PC. Una dependencia con una vulnerabilidad conocida es una puerta que ya está documentada en internet, así que las dependencias se revisan **antes de cada entrega** y **una vez al mes**.

## Qué se revisa

| Carpeta | Qué hay | Qué importa |
|---------|---------|-------------|
| `backend/` | La API (`dependencies`) y las herramientas de pruebas (`devDependencies`: Jest, Supertest, nodemon, sequelize-cli) | Sobre todo `npm audit --omit=dev`: es lo que se instala en la PC del local |
| raíz | ESLint y Prettier (solo desarrollo) | Que no haya altas ni críticas |

El frontend no tiene `package.json` de dependencias: Chart.js, los íconos y las fuentes se instalan en `backend/` con versión exacta y la API los sirve bajo `/vendor/` (#194, #285). No se actualizan solos: para subir una versión se sigue lo de abajo.

## El CI

El job **Dependencias** (`.github/workflows/ci.yml`) corre `npm audit --omit=dev --audit-level=high` en `backend/` en cada PR y en cada push a `main`:

- **Falla con una vulnerabilidad alta o crítica** en lo que va a producción. No falla con las moderadas ni mira las herramientas de pruebas.
- Es un **check obligatorio** para mergear en `main`. Las vulnerabilidades se publican todos los días, así que puede ponerse rojo en un PR que no tocó dependencias y bloquear todos los PRs hasta actualizar. En ese caso se arregla en un PR aparte (`chore`), no en el que lo descubrió.
- Si una alta no tiene arreglo publicado, se decide en su issue: reemplazar el paquete (como `xlsx` en #57) o bajar el umbral por un tiempo, anotando el motivo aquí.

## Cómo llegan los avisos

| Aviso | Qué hace | Dónde se configura |
|-------|----------|--------------------|
| *Dependabot alerts* | Avisa de una **vulnerabilidad** nueva, sin esperar a que alguien abra un PR | *Settings → Code security*. El 24/12/2026 GitHub ya informaba alertas al hacer `git push`; ⚠ falta que Marcelo confirme que le llegan los correos |
| *Dependabot version updates* | Abre PRs semanales con **versiones nuevas**, haya o no vulnerabilidades | `.github/dependabot.yml` |

El archivo no activa las alertas: son dos cosas distintas.

`dependabot.yml` revisa la raíz y `backend/` cada lunes. Las versiones menores y los parches llegan **agrupados en un PR por carpeta**; cada **versión mayor** llega en su propio PR y se trata como dice [Versiones mayores](#versiones-mayores). Un PR de Dependabot pasa el mismo CI y lo mergea Marcelo. No necesita issue: es la excepción a "un PR = una issue". `landing/` queda fuera.

## Cómo actualizar

1. Crear la issue y la rama (`chore/n-…`), como cualquier cambio.
2. Ver qué hay:
   ```bash
   cd backend
   npm audit --omit=dev      # lo que va a producción
   npm audit                 # todo, incluidas las herramientas de pruebas
   npm outdated              # versiones nuevas, haya o no vulnerabilidades
   ```
3. Aplicar los arreglos **sin versiones mayores**:
   ```bash
   npm audit fix             # nunca --force
   ```
   `npm audit fix` solo instala versiones dentro de los rangos de `package.json` (`^6.37.7` acepta 6.37.8 o 6.40.0, nunca 7.0.0). Por eso normalmente solo cambia `package-lock.json`.
4. Revisar el diff del lock. Para comparar versiones de un vistazo:
   ```bash
   npm ls --omit=dev --all > /tmp/despues.txt   # y lo mismo antes del cambio
   ```
   Si aparece una versión mayor de una dependencia **transitiva** (la eligió otra librería, no nosotros), se mira qué la trae con `npm ls <paquete>`.
5. Probar: `npm run check`, `npm test` y, si cambió algo que las pruebas no cubren (por ejemplo `multer` en la importación de Excel), una prueba a mano.
6. En el PR, anotar las versiones que cambiaron y lo que queda sin arreglar, con el motivo.

### `xlsx` (SheetJS) se actualiza a mano

SheetJS dejó de publicar en npm (allí quedó la 0.18.5, con fallas sin arreglo), así que `package.json` apunta al archivo que publica en `https://cdn.sheetjs.com` (#57). El lock guarda su huella (`integrity`): si el archivo cambiara, `npm ci` fallaría. La contra es que `npm outdated` no avisa de versiones nuevas, así que se revisan en esa página antes de cada entrega y se instala la nueva con `npm install <dirección del .tgz>`. Para instalar el backend hace falta llegar a ese servidor, además del registro de npm.

### Versiones mayores

`npm audit fix --force` y los arreglos que dicen *"Will install X@N, which is a breaking change"* **no se aplican sin leer**. A veces el "arreglo" es una versión **más vieja**: npm propone `sequelize@3` para la alerta de `uuid` de `sequelize@6`, y `jest@29` para la de `glob` de `jest@30`. Una versión mayor va en su propia issue, después de leer las notas de cambio (*changelog* o *release notes* del repo del paquete) y con las pruebas en verde.

## Lo que queda sin arreglar (24/12/2026)

`npm audit --omit=dev` en `backend/`: **2** moderadas. Ninguna alta ni crítica.

| Paquete | Nivel | Por qué queda | Qué hacer |
|---------|-------|---------------|-----------|
| `uuid` 8 (dentro de `sequelize` 6) | moderada | La falla está en `v3`, `v5` y `v6` cuando se les pasa un `buf`. `sequelize` solo llama a `v1()` y `v4()` sin `buf`. `sequelize` 6 exige `uuid ^8`, y el único "arreglo" que ofrece npm es bajar a `sequelize@3` | Nada por ahora. Se resuelve cuando `sequelize` actualice `uuid` (o con Sequelize 7, en un ADR) |
| `sequelize` | moderada | Es la misma alerta de `uuid` vista desde el paquete que la trae | — |

En `backend/` con las herramientas de pruebas: **24** en total (las 2 de arriba incluidas), todas moderadas. Las otras 22 vienen de `glob` y `minimatch` dentro de Jest, nodemon y sequelize-cli (con `js-beautify` y `editorconfig`), y el número es alto porque npm cuenta también cada paquete que los trae. Para todas, npm propone bajar de versión. No van a la PC del local.

### Las 26 de la issue #189 (10/12/2026)

| Qué | Resultado |
|-----|-----------|
| `xlsx` (alta, producción) | Arreglada (#57) |
| `cross-spawn` (crítica, desarrollo) | Arreglada (#146) |
| `uuid` y `sequelize` (moderadas, producción) | No aplicable: DRG no llega al código con la falla (tabla de arriba) |
| `glob`, `minimatch` y lo que los trae (moderadas, desarrollo) | No aplicable: solo corren al desarrollar y probar, con archivos del propio repo, y no hay arreglo sin bajar de versión |

En la raíz (ESLint y Prettier) y en `landing/`: **0**.

El 22/12/2026 se actualizaron, sin versiones mayores, `cross-spawn` 7.0.6 → 7.1.2 (crítica, solo desarrollo, #146) y `semver` 7.7.3 → 7.8.6 (moderada, producción).
