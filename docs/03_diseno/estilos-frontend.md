# Organización de las hojas de estilo del frontend

Guía de dónde va cada regla CSS. La comprueba `frontend/tests/estilos.test.js`.

## Estructura

```
frontend/css/
├── base/          variables.css · fuentes.css · reset.css
├── componentes/   barra-lateral · pagina · botones · modales · formularios · admin · utilidades
└── vistas/        una hoja por pantalla (mesas, productos, ordenes, reservas, asistencia, admin-*, …)
```

Orden de enlace en cada HTML: `base/` → Font Awesome → `componentes/` → `vistas/` → `utilidades.css` al final (las utilidades tienen que ganar a lo demás).

## Reglas

1. **Un solo `:root`**, en `base/variables.css`. Ningún color literal (`#fff`, `rgb(...)`) fuera de ese archivo; las fuentes salen de `--fuente-*`.
2. **Un solo reset**, en `base/reset.css`. El selector `*` y los estilos de `html`/`body` solo viven ahí.
3. **Lo compartido va en `componentes/`**; lo que es de una pantalla, en `vistas/`. Un mismo selector no se define en dos hojas que se cargan juntas (la excepción es `admin.css`, que es la base del panel y las vistas admin la redefinen).
4. **Las vistas se aíslan con `[data-vista="nombre"]`**. `cargarHTML` (y `cargarProductosPage`) pone `document.body.dataset.vista` con el nombre del fragmento, así una vista puede cambiar una clase compartida solo mientras está activa. Antes esto dependía del orden en que se navegaba.
5. **Sin `style="…"`** en HTML ni JS, salvo `display: none` que alterna el JS y los valores realmente dinámicos (color elegido de un tamaño, alturas de submenú). Para lo demás se usa una clase.
6. **Un solo juego de íconos: Font Awesome 6.5**. Boxicons ya no se usa.

## Cómo agregar estilos

- ¿Lo usan varias pantallas? → `componentes/`. ¿Una sola? → su hoja en `vistas/`.
- ¿Necesitas un color nuevo? → agrégalo como variable en `variables.css`. Unificar la paleta es la issue #72.
- Si una clase de componente no gana por especificidad, usa un selector compuesto o `[data-vista]`; no `!important`.

## Pendientes conocidos (para #72)

- `--color-text-light` no está definida: el texto de las mesas en estado 2/3 no sale blanco.
- Montserrat se declara pero nunca se carga.
