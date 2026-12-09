# Guía visual de DRG – Mesa Dragón

Cómo se ve el sistema y por qué. Es la referencia para cualquier pantalla nueva: los valores están en `frontend/css/base/variables.css` y esta guía explica para qué sirve cada uno. La organización de los archivos CSS está en [`estilos-frontend.md`](estilos-frontend.md).

> **Créditos del diseño original.** La identidad visual sale de las primeras pantallas del frontend, diseñadas por **Alex Quispe** (menú lateral y cabecera de `index.html`, tarjetas de mesas de `mesas.html` y toma de pedidos de `productos.html`; commit `29146c6`, "Cajero", 10/12/2025). Esta guía no las rediseña: unifica el resto del sistema con ellas. Ver [`creditos.md`](../01_negocio/creditos.md).

## Regla para decidir

Las tres pantallas de referencia no usaban los mismos colores para lo mismo. Cuando chocan, **gana el color que mejor combina con el logo rojo sobre fondo blanco** (el logo es `#d01820`, prácticamente el `#d11d22` de `mesas.css`). Por eso hay **un solo color de marca** (el rojo del logo) y todo lo demás es neutro o es un estado.

| Referencia | Qué se tomó |
|------------|-------------|
| `index.html` (estructura) | Menú lateral blanco, cabecera, fuente Poppins, azul pizarra `#3f435d` (`--pizarra-azulada`) para texto secundario |
| `mesas.html` | Rojo `#d11d22`, tarjetas con borde suave, colores de estado de mesa |
| `productos.html` | Tarjetas blancas con borde, botones redondeados |

Capturas (estado actual): ![Mesas](img/guia-visual/mesas.png) ![Productos](img/guia-visual/productos.png)

## Paleta

Contraste medido con la fórmula WCAG 2.1 (AA pide 4.5:1 para texto normal).

| Uso | Variable | Valor | Contraste |
|-----|----------|-------|-----------|
| **Primario** (marca, botones de acción, enlaces activos) | `--color-primario` | `#d11d22` | 5.4:1 con texto blanco |
| Primario al pasar el cursor | `--color-primario-hover` | `#a8161b` | 7.5:1 con blanco |
| Primario muy oscuro (pulsado, bordes) | `--color-primario-oscuro` | `#7f1115` | — |
| **Error** (mensajes, acciones destructivas, validación) | `--color-error` / `--color-error-fondo` | `#b91c1c` sobre `#fdecec` | 5.7:1 (texto sobre su fondo), 6.5:1 con blanco |
| **Éxito** (pago correcto, activo, aprobado) | `--color-exito` / `--color-exito-fondo` | `#2e7d32` / `#e8f5e9` | 5.1:1 con blanco; texto `--color-exito-oscuro` `#1b5e20` sobre el fondo: 7.0:1 |
| Fondo de la aplicación | `--color-bg` | `#f4f5f8` (casi blanco) | — |
| Superficie (tarjetas, modales) | `--color-surface` | `#ffffff` | — |
| Texto principal | `--color-text-primary` | `#000000` | 19:1 sobre el fondo |
| Texto secundario / botones neutros | `--color-text-secondary` · `--pizarra-azulada` | `#3f435d` | 9.7:1 con blanco |
| Texto sobre mesas en uso/reservada | `--color-texto-estado` | `#111111` | 6.6:1 sobre beige, 8.4:1 sobre celeste |

Por qué **el error no es el mismo rojo que el primario**: si ambos fueran iguales, un botón normal ("Guardar") y un aviso de fallo se verían igual. El error es un rojo más oscuro y se usa casi siempre con su fondo rosado.

Los neutros siguen la escala `--gris-N` (de oscuro a claro) y el modo oscuro redefine solo las variables `--color-*` de la estructura (`body.dark-mode`).

### Estados de mesa

| Estado | Color | Variable |
|--------|-------|----------|
| Disponible | blanco con borde | `--color-surface` |
| En uso | beige `#b29374` | `--beige-mesa-en-uso` |
| Reservada | celeste `#38b6ff` | `--azul-mesa-reservada` |

Son los únicos colores fuera de la paleta de marca y se mantienen porque representan un estado, no la identidad (son los mismos de los íconos de la leyenda). El blanco sobre estos dos fondos no llega a 3:1, por eso el texto de las tarjetas en uso y reservada es casi negro (`--color-texto-estado`).

## Tipografía

**Poppins**, la única fuente del sistema (se carga en `css/base/fuentes.css`, pesos 100 a 900). Antes había tres más: Roboto en "Día cerrado", Montserrat en el login (declarada pero nunca cargada, así que el navegador usaba Arial) y Arial en las mesas. Salvo el ticket impreso (`--fuente-ticket`, monoespaciada a propósito) y el reloj de asistencia (`--fuente-monoespaciada`), todo el texto usa `var(--fuente-base)`.

## Componentes

- **Botones:** `btn-primary` (rojo primario, esquinas redondeadas, texto blanco), con variantes `btn-verde` (éxito), `btn-azul-gris` (acción neutra) y los botones del pie de la pantalla de productos, en azul pizarra que se vuelve rojo al pasar el cursor. Un botón destructivo usa `--color-error`.
- **Tarjetas:** fondo blanco o `--color-bg`, borde de 1 px, radio 10–16 px y sombra suave (`--negro-a10`). No se separan por color de fondo sino por borde y sombra.
- **Formularios:** campos blancos con borde gris; la etiqueta va arriba; el error de un campo, en `--color-error`.
- **Íconos:** solo Font Awesome 6.5 (ver `estilos-frontend.md`).
- **Modales y avisos:** cabecera blanca con título en negro o, para avisos de error, `--color-error`; botón principal en rojo primario.

## Pantallas de entrada (login, "Día cerrado", catálogo de juegos)

Se mantienen sobre fondo oscuro a propósito: son las pantallas de afuera (el login y el catálogo que ve el cliente) y la de "Día cerrado", donde el logo luce más. Comparten los mismos colores de marca, error y éxito y la misma tipografía. ⚠ Pendiente de definir con el dueño (10/12): si prefiere que también sean blancas.

## Cómo agregar un color o un componente

1. ¿Es marca, error, éxito o neutro? Usa la variable que ya existe; no agregues otro rojo ni otro verde.
2. ¿Es un estado nuevo (como los de mesa)? Agrega una variable con el nombre del estado y verifica el contraste con la fórmula de arriba.
3. Todo color va en `variables.css`; `frontend/tests/estilos.test.js` falla si aparece uno suelto en otra hoja.
