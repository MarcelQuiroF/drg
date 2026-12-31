# Organización de las hojas de estilo del frontend

Guía de dónde va cada regla CSS. La comprueba `frontend/tests/estilos.test.js`.

## Estructura

```
frontend/css/
├── base/          variables.css · fuentes.css · reset.css
├── componentes/   barra-lateral · pagina · botones · modales · formularios · cobro · caja · admin · utilidades
└── vistas/        una hoja por pantalla (mesas, productos, ordenes, reservas, asistencia, admin-*, …)
```

Orden de enlace en cada HTML: `base/` → Font Awesome → `componentes/` → `vistas/` → `utilidades.css` al final (las utilidades tienen que ganar a lo demás).

## Reglas

1. **Un solo `:root`**, en `base/variables.css`. Ningún color literal (`#fff`, `rgb(...)`) fuera de ese archivo; las fuentes salen de `--fuente-*`.
2. **Un solo reset**, en `base/reset.css`. El selector `*` y los estilos de `html`/`body` solo viven ahí.
3. **Lo compartido va en `componentes/`**; lo que es de una pantalla, en `vistas/`. Un mismo selector no se define en dos hojas que se cargan juntas (la excepción es `admin.css`, que es la base del panel y las vistas admin la redefinen).
4. **Las vistas se aíslan con `[data-vista="nombre"]`**. `cargarHTML` (y `cargarProductosPage`) pone `document.body.dataset.vista` con el nombre del fragmento, así una vista puede cambiar una clase compartida solo mientras está activa. Antes esto dependía del orden en que se navegaba.
5. **Sin `style="…"`** en HTML ni JS, salvo `display: none` que alterna el JS y los valores realmente dinámicos (color elegido de un tamaño, alturas de submenú). Para lo demás se usa una clase.
6. **Un solo juego de íconos: Font Awesome 6.7**. Boxicons ya no se usa.

## Piezas comunes (#429)

Cuándo usar cada una está en [`guia-visual.md`](guia-visual.md#piezas-comunes-429). Ninguna vista define su propio botón apagado ni su `::placeholder`: la prueba de estilos lo comprueba.

| Pieza | Clase | Hoja en `componentes/` | La cargan |
|-------|-------|------------------------|-----------|
| Botón apagado y la frase de lo que falta | `button:disabled`, `.motivo-apagado` | `accesibilidad.css` | Todas, menos la consulta pública |
| Texto de ejemplo | `::placeholder` | `accesibilidad.css` | Todas, menos la consulta pública |
| Ventana | `.ventana*` | `modales.css` | Caja, administración y app del personal |
| Opción elegida | `.opcion` | `formularios.css` | Caja, administración y app del personal |
| Campo | `.campo` | `formularios.css` | Caja, administración y app del personal |
| Ventana de cobro (#436) | `.cobro*` | `cobro.css` | Caja, administración y pantalla del día: el modo sin internet se abre desde las tres (#453) |

**La franja de la caja no tapa nada (#453).** `caja.js` mide la franja de abajo y escribe su alto en `--alto-franja` (0 si no está). Lo que ocupa todo el alto de la pantalla usa `calc(100vh - var(--alto-franja))`, no `100vh`; lo pegado abajo, `bottom: var(--alto-franja)`.

La regla del botón apagado usa `!important`, igual que el foco visible: tiene que ganar a las vistas que pintan el botón con selectores más fuertes.

## Celular y tablet (RNF-03, #73)

- **Dos puntos de corte:** `900px` (tablet: el menú lateral pasa a abrirse con un botón y la página entera se desplaza) y `600px` (celular: las tablas `.tabla-fichas` se ven como fichas).
- Las reglas se escriben con `@media screen and (max-width: …)`. Sin `screen` también se aplicarían **al imprimir**, porque el papel de la comanda es angosto.
- Van en la misma hoja que la regla que cambian. Las variables CSS no sirven dentro de una `@media`, por eso el número se repite.
- En una tabla `.tabla-fichas`, cada `<td>` lleva `data-label` con el nombre de su columna.
- Lo que se toca con el dedo mide al menos 44 × 44 px.

## Accesibilidad básica (RNF-09, #74)

- **Todo lo que se pulsa es un `<button>`** (o un enlace). Si antes era un ícono o una tarjeta, lleva la clase `boton-plano` (`componentes/accesibilidad.css`) para no verse como botón, y `aria-label` si no tiene texto.
- **Todo campo tiene etiqueta:** un `<label>` que lo envuelve o con `for`, o `aria-label`.
- **Ventanas:** `js/accesibilidad.js` reconoce las que usan `custom-modal-visible`. Mete el foco, no deja salir con Tab, cierra con Escape pulsando su `.close-btn` (o `[data-cerrar]`) y devuelve el foco. `data-foco` marca dónde empieza. Una ventana nueva puede ser un `<dialog>` con `showModal()`, que ya lo hace solo.
- **Foco visible:** no se quita con `outline: none`; el contorno sale de `--color-foco`.
- **Texto secundario:** `--color-texto-tenue`, que se lee en modo claro y oscuro (4.5:1).

## Cómo agregar estilos

- ¿Lo usan varias pantallas? → `componentes/`. ¿Una sola? → su hoja en `vistas/`.
- ¿Necesitas un color nuevo? → agrégalo como variable en `variables.css`. La paleta está en [`guia-visual.md`](guia-visual.md) (#72): reutiliza `--color-primario`, `--color-error` y `--color-exito` en vez de crear otro rojo o verde.
- Si una clase de componente no gana por especificidad, usa un selector compuesto o `[data-vista]`; no `!important` (las excepciones, el foco visible y el botón apagado, llevan el motivo en un comentario).
