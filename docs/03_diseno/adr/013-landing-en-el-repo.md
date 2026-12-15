# ADR-013: La landing entra al repositorio como un proyecto aparte y lee el catálogo del sistema

- **Estado:** Propuesto
- **Fecha:** 2026-12-15
- **Issue:** #214 (plan en #213)
- **Relacionado:** [ADR-002](002-frontend-vanilla-vite.md) · [ADR-007](007-precios-juegos-por-tamano.md) · [ADR-010](010-despliegue-internet.md)

## Contexto

- Alex Ricardo Quispe Estrada hizo la landing pública en su propio repositorio (`MesaDragonLP`): React 19, TypeScript, Vite y Tailwind, generada con Figma Make. Marcelo tiene su permiso y el del dueño para traerla a DRG.
- Hoy la landing **no comparte nada con el sistema**: lee sus juegos (250) y su menú (29 ítems) de dos archivos Excel dentro de su propio repo, y las reservas salen solo por WhatsApp. Cada precio o juego nuevo hay que cambiarlo dos veces, en el sistema y en la landing.
- Pesa unos 28 MB en ~290 imágenes guardadas con Git LFS. Un clon sin LFS solo trae punteros, no las fotos.
- El ADR-002 decidió un frontend sin framework, y el ADR-010 puso el sistema, la landing y la PWA de puntos en un servidor en la nube. La guía `despliegue-nube.md` §7 servía la landing con Nginx; la guía de la cuenta de Cloudflare del negocio ya decía Cloudflare Pages.
- Los datos de la landing (juegos y menú) son los datos iniciales del catálogo del sistema.

## Opciones consideradas

**A. Dónde se publica**
1. **Nginx del mismo servidor**, archivos en `/var/www/landing`.
   - A favor: todo en un solo lugar.
   - En contra: el servidor reparte 28 MB de imágenes; hay que subir los archivos a mano; la landing se cae si el servidor se cae.
2. **Cloudflare Pages**, conectado al repo. **(elegida)**
   - A favor: gratis, red de reparto propia, publica solo al mergear, vistas previas por PR, la landing sigue arriba aunque el servidor no. El dominio ya está en Cloudflare.
   - En contra: una pieza más que mantener y una cuenta más que cuidar (⚠ de quién es, pendiente con el dueño).

**B. Cómo entra el código**
1. **Copiar los archivos.** A favor: simple. En contra: se pierde quién escribió qué (los créditos de Alex).
2. **`git subtree` con historial.** **(elegida)** A favor: conserva los commits de Alex y no obliga a usar submódulos. En contra: el historial queda mezclado con el de DRG.
3. **Submódulo.** En contra: dos repos que sincronizar, y Pages no construye bien un submódulo privado o ajeno.

**C. Imágenes**
1. **Seguir con Git LFS.** En contra: cuota de LFS en GitHub, y los clones y el CI no traen las fotos sin configuración.
2. **Archivos normales, optimizados.** **(elegida)** A favor: el clon y Pages las tienen sin pasos extra. En contra: el repo crece (se mitiga optimizándolas: formato y tamaño razonables).

**D. Cómo entran los datos iniciales al sistema**
1. **Seed.** En contra: las pruebas recargan el seed antes de cada archivo y dependen de datos fijos (Catan, Cappuccino); 280 filas nuevas las romperían, y el seed no se corre en producción (ADR-010).
2. **Migración de datos.** En contra: una migración no se edita después; los datos reales no deberían vivir en una migración.
3. **Comando idempotente que lee JSON del repo** (`npm run catalogo:cargar`). **(elegida)** A favor: se puede correr varias veces sin duplicar, también en producción, y no toca las pruebas. En contra: es un paso manual más.

## Decisión

Se aprueban las ocho decisiones del plan de #213 (Marcelo, 15/12/2026):

- **D1.** La landing se publica en **Cloudflare Pages**, en el dominio raíz, construida desde `landing/`. Reemplaza lo que decía `despliegue-nube.md` §7 sobre Nginx.
- **D2.** Entra con **`git subtree`** y conserva los commits de Alex.
- **D3.** **Sin Git LFS:** las imágenes son archivos normales, optimizadas.
- **D4.** **npm y Node 26**, como el resto del repo; se deja Figma Make.
- **D5.** `categoria.tipo` (`JUEGO` o `PRODUCTO`) separa los géneros de los juegos de las categorías del menú, para que las dos listas no se mezclen en un solo catálogo.
- **D6.** Los datos iniciales entran con un **comando idempotente** que lee JSON del repo; no con el seed ni con una migración de datos.
- **D7.** `landing/` queda **fuera de ESLint y Prettier de la raíz**, que están hechos para el JavaScript del sistema; se valida con su propio `build`. Un job de CI para la landing solo con permiso explícito de Marcelo (AGENTS.md prohíbe tocar el CI sin él).
- **D8.** Cada variante del menú es **un producto**, con la variante en el nombre («Draco clásica (entera)»): así el POS, la comanda y el precio cobrado funcionan igual que con cualquier otro producto.

La landing lee el catálogo por una ruta pública y de solo lectura (`GET /api/v1/publico/catalogo`, #218), sin sesión y sin datos de clientes ni de órdenes. El tamaño de cada juego no viene en los Excel (P-36): los juegos entran sin tamaño y el administrador los asigna.

## Consecuencias

- **Positivas:**
  - Una sola fuente de verdad: un precio o un juego se cambia en el panel y la página lo muestra.
  - Se conservan los créditos de Alex.
  - La landing no depende del servidor ni de LFS.
- **Negativas o riesgos:**
  - Una ruta pública más abierta a internet (se limita su ritmo, como la de puntos) y un `CORS_ORIGINS` con el origen de la landing.
  - Un segundo proyecto con su propio `package.json` y dependencias (el job de *Dependencias* del CI no lo cubre por ahora).
  - El repo pesa más por las imágenes.
  - Hasta resolver P-35 a P-40 rigen los valores de prueba; ⚠ pendiente de definir con el dueño, sobre todo el «Pase libre» de 10 Bs, que podría cambiar cómo se cobra (RN-04).
- **Qué hay que hacer ahora:** #215 (mudanza a `landing/`), #216 (migración: `categoria.tipo` y campos nuevos), #217 (carga inicial), #218 (ruta pública), #219 (la landing lee la API) y #220 (panel). El orden está en #213.
