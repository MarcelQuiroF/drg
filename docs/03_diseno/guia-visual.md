# Guía visual de DRG – Mesa Dragón

> **Rediseño (#398 a #406).** Marcelo rediseñó el sistema en Figma (diciembre 2026), en modo claro y oscuro. La base (colores, letra, botones, ventanas, menú y animaciones) ya es la de esta guía; cada pantalla se termina de pasar en su issue.

Cómo se ve el sistema y por qué. Es la referencia para cualquier pantalla nueva: los valores están en `frontend/css/base/variables.css` y esta guía explica para qué sirve cada uno. La organización de los archivos CSS está en [`estilos-frontend.md`](estilos-frontend.md).

> **Créditos del diseño original.** La identidad visual sale de las primeras pantallas del frontend, diseñadas por **Alex Quispe** (menú lateral y cabecera de `index.html`, tarjetas de mesas de `mesas.html` y toma de pedidos de `productos.html`; commit `29146c6`, "Cajero", 10/12/2025). Esta guía no las rediseña: unifica el resto del sistema con ellas. Ver [`creditos.md`](../01_negocio/creditos.md).

## Regla para decidir

Las tres pantallas de referencia no usaban los mismos colores para lo mismo. Cuando chocan, **gana el color que mejor combina con el logo rojo sobre fondo blanco** (el logo es `#d01820`, prácticamente el `#d11d22` de `mesas.css`). Por eso hay **un solo color de marca** (el rojo del logo) y todo lo demás es neutro o es un estado.

| Referencia | Qué se tomó |
|------------|-------------|
| `index.html` (estructura) | Menú lateral, cabecera |
| `mesas.html` | El rojo como color de marca, tarjetas con borde suave, colores de estado de mesa |
| `productos.html` | Tarjetas blancas con borde, botones redondeados |

Capturas (estado actual): ![Mesas](img/guia-visual/mesas.png) ![Productos](img/guia-visual/productos.png)

## Paleta

Hay dos temas. Los dos usan los mismos nombres de variable: una hoja escribe `var(--color-panel)` y el modo oscuro cambia solo. Los fondos van de atrás hacia adelante: página, paneles y tarjetas.

| Uso | Variable | Claro | Oscuro |
|-----|----------|-------|--------|
| Fondo de la página | `--color-bg` | `#f1ebe3` | `#000000` |
| Paneles: menú, ventanas, columnas laterales | `--color-panel` | `#e8e0d6` | `#1b1b1d` |
| Tarjetas | `--color-surface` | `#ffffff` | `#0d0d0d` |
| Campos | `--color-campo` | `#ffffff` | `#0d0d0d` |
| Bordes y líneas | `--color-border` | `#cdbcab` | `#565656` |
| Botón neutro (y al pasar el cursor) | `--color-neutro` / `--color-neutro-hover` | `#cdbcab` / `#c0ac99` | `#565656` / `#666666` |
| Texto | `--color-text-primary` | `#1b1b1d` | `#ffffff` |
| Texto secundario | `--color-text-secondary`, `--color-texto-tenue` | `#685d57` | `#9a9a9a` |

El rojo de marca es el mismo en los dos temas:

| Uso | Variable | Valor |
|-----|----------|-------|
| **Primario** (marca, botones de acción, sección activa del menú) | `--color-primario` | `#cf2026` (5.4:1 con texto blanco) |
| Primario al pasar el cursor | `--color-primario-hover` | `#a8191e` |

**Estados.** Para *rellenar* (un botón verde, un fondo de aviso) se usan `--color-exito` / `--color-exito-fondo` y `--color-error` / `--color-error-fondo`, iguales en los dos temas. Para *escribir* sobre el fondo del tema se usan las variables que terminan en `-texto`:

| Estado | Variable | Claro | Oscuro |
|--------|----------|-------|--------|
| Aviso, ocupado, lo que falta | `--color-aviso-texto` | `#8f4a00` | `#ff9823` |
| Información, reserva | `--color-info-texto` | `#0a5f8f` | `#1f9ee8` |
| Éxito, disponible, pagado | `--color-exito-texto` | `#08703a` | `#00de60` |
| Error | `--color-error-texto` | `#b91c1c` | `#ff6b6b` |

`frontend/tests/estilos.test.js` mide el contraste (WCAG 2.1 AA, 4.5:1) de cada texto sobre cada fondo en los dos temas. El texto secundario claro es un poco más oscuro que en el Figma (`#6e625c`), porque sobre los paneles no llegaba a 4.5:1.

### Estados de mesa

La pantalla de Mesas (#403) tiene una columna por estado. El color va en el título, el número y la línea de la columna; las tarjetas son iguales para todas, con fondo `--color-surface`. El estado también se lee en el título, así que no depende solo del color.

| Columna | Variable |
|---------|----------|
| Ocupadas (y el tiempo de una mesa que lleva 2 horas o más abierta) | `--color-aviso-texto` |
| Reservadas (y la próxima reserva de cualquier mesa) | `--color-info-texto` |
| Disponibles | `--color-exito-texto` |

⚠ Las 2 horas son un valor de prueba, pendiente de definir con el dueño (`MINUTOS_MESA_LARGA`, en `frontend/js/mesasDelSalon.js`).

### Reservas (#439)

La lista dice primero **cuándo**: «Hoy 17:32», «Mañana 17:47» o la fecha, y debajo lo que pasa con esa reserva. Una línea de 2 px separa un día del siguiente. La mesa sale como «Mesa 1» y las acciones van escritas (*Editar*, neutro; *Cancelar*, en `--color-error-texto`).

| Aviso | Cuándo sale | Colores |
|-------|-------------|---------|
| Mesa ya apartada | Falta `ventana_llegada` o menos para la hora | `--color-info-suave` con `--color-info-texto` |
| Se espera hasta las 18:02 | Pasó la hora y todavía no venció (`minutos_tolerancia`) | `--color-aviso-suave` con `--color-aviso-texto` |
| La mesa es para 4 | El grupo es más grande que la mesa; se puede guardar igual | `--color-aviso-suave` con `--color-aviso-texto` |

Si no se pueden leer los tiempos, la lista sale sin los dos avisos de la hora. Los textos se arman en `js/listaReservas.js`. En *Nueva reserva* el orden es Cliente, Piso, Mesa, Fecha, Hora y Personas (#518). *Piso* filtra las mesas y empieza en «Todos»; cada mesa dice para cuántas personas es, con el piso solo si se ven todos y no es la planta baja. En *Tiempos de reserva*, un valor inválido se nombra con la pregunta de la pantalla.

![La ventana de reserva con el filtro de piso y el error de Tiempos, antes y después, en claro y oscuro](img/guia-visual/reservas.png) Las cuatro ventanas son `<dialog class="ventana">` y los errores del servidor se leen dentro.

### App del personal: pantallas del mesero (#405)

**Qué modo se ve** (#404). En la web de caja y administración, el que se eligió con el botón, que se recuerda en ese equipo (también al recargar, al cerrar sesión y al volver a entrar). Si nadie eligió, el del equipo. Lo aplica `js/tema.js` antes del primer dibujo, para que no haya un destello del otro modo.

La app de pedidos sigue el modo claro u oscuro del celular (`frontend/pedidos/tema.js`) y cambia sola si el celular cambia. Las mesas, las etiquetas de estado y los avisos usan un fondo suave con el texto del mismo estado encima. `estilos.test.js` también mide ese contraste.

| Estado | Fondo | Texto | Dónde |
|--------|-------|-------|-------|
| Aviso | `--color-aviso-suave` | `--color-aviso-texto` | Mesa ocupada, línea pendiente, envío en duda |
| Información | `--color-info-suave` | `--color-info-texto` | Mesa reservada, línea en preparación, versión nueva |
| Éxito | `--color-exito-suave` | `--color-exito-texto` | Mesa libre, línea lista, *Deshacer* |
| Error | `--color-error-suave` | `--color-error-texto` | *Quitar de la orden*, *Liberar mesa*, *Cerrar sesión* |
| Opción elegida | `--color-elegido-suave` | `--color-elegido-texto` | Piso, zona, categorías del menú, notas rápidas y producto ya sumado (con borde del mismo color) |

Se usa con una mano: las tres pestañas y los botones principales quedan abajo y siempre a la vista, y todo lo que se toca mide 44 px o más. El tiempo de *Por entregar* cuenta desde el pedido, porque el sistema no guarda cuándo quedó listo cada plato, y no cambia de color: ⚠ desde cuántos minutos una entrega está atrasada queda pendiente de definir con el dueño.

**Precios y reservas a la vista** (#443):

- La orden muestra el precio de cada línea, también de los juegos (etiqueta *Juego*) y de la entrada por persona, y la cuenta se lee como una resta: subtotal, cada descuento y total. Todos los montos salen de `GET /ordenes/:id/cuenta`.
- *Mesas* va en tres columnas del mismo alto (seis en una tablet). La tarjeta conserva el número grande y, debajo, «3 por entregar», la hora y el nombre completo de una reserva que aparta la mesa, o «Reserva 20:07» si una mesa libre tiene una reserva hoy.
- *Por entregar* dice lo que todavía falta de cada orden.
- Volver es una flecha a la izquierda del título, que dice la mesa y debajo el paso. El único botón rojo es el que sigue: el «+» del menú es neutro.

![Por entregar, mesas y la orden de una mesa, en oscuro y claro](img/guia-visual/app-mesero.png)

### App del personal: cocina y cafetería (#406)

Usan las mismas piezas que el mesero (cabecera, pestañas abajo, *Cuenta*, *Deshacer*) y siguen también el modo del celular. Cada pestaña es un estado y tiene un botón principal por comanda: *Empezar* en **Por hacer**, *Todo listo* en **Haciendo** (o tocar un producto suelto) y *Entregado* en **Listos** (#423), con *Volver a Haciendo* a su izquierda, en neutro. El plato es el texto más grande de la comanda (17,6 px) y la mesa va arriba, chica y gris. En **Por hacer**, *Empezar* mide 100 × 56 px y va al lado del plato, para que entren cinco comandas en el celular (#444; ⚠ falta probarlo en la cocina, #458). **Totales** se abre desde *Por hacer* y suma lo que falta hacer de cada producto entre todas las mesas; lo que tiene comentario sale aparte. En una tablet las comandas van en varias columnas.

| Elemento | Colores |
|----------|---------|
| Espera normal | `--color-panel` con `--color-texto-tenue` |
| Espera larga (⚠ desde 5 minutos) | `--color-aviso-suave` con `--color-aviso-texto` |
| Espera muy larga (⚠ desde 10 minutos) | `--color-error-suave` con `--color-error-texto` |
| Producto que ya salió | `--color-exito-suave` con `--color-exito-texto` |
| *Todo listo* y *Entregado* | `--color-exito-texto` con `--color-bg` |
| Comentario del cliente | `--color-aviso-texto` |
| Cantidad en *Totales* | `--color-elegido-texto` |

⚠ Los 5 y 10 minutos son valores de prueba, pendientes de definir con el dueño (`MINUTOS_COLOR`, en `frontend/pedidos/logica.js`). Cuentan desde el pedido. En **Listos** el tiempo no cambia de color, igual que en *Por entregar*: el sistema no guarda cuándo quedó listo cada producto.

![Por hacer, haciendo, listos y totales, en oscuro y claro](img/guia-visual/app-cocina.png)

## Tipografía

**Inter**, la única fuente del sistema (se carga en `css/base/fuentes.css`, pesos 100 a 900, servida por la propia app desde `/vendor/inter/`). Salvo el ticket impreso (`--fuente-ticket`, monoespaciada a propósito) y el reloj de asistencia (`--fuente-monoespaciada`), todo el texto usa `var(--fuente-base)`.

## Componentes

- **Formas:** campos `--radio-campo` (10 px), botones y tarjetas `--radio-boton` / `--radio-tarjeta` (12 px), ventanas `--radio-ventana` (16 px).
- **Botones:** `btn-primary` (rojo, texto blanco) para la acción principal y `btn-secondary` (neutro) para cancelar o lo secundario. `btn-verde` (éxito) se mantiene. Un botón destructivo usa `--color-error`.
- **Un solo rojo por pantalla: la acción principal.** Rojo quiere decir «esto hace algo»; lo que está elegido no es rojo.
- **Ventanas y avisos:** fondo `--color-panel`, título arriba, sin cabeceras de color.
- **Menú lateral:** fondo `--color-panel`; la sección activa, en rojo con texto blanco.
- **Modo claro u oscuro:** un botón flotante redondo de 44 px (`--color-panel`, con borde y sombra), que muestra la luna en claro y el sol en oscuro. En la computadora va abajo a la derecha (en la toma de pedidos, arriba, junto al nombre de la mesa); hasta 900 px, arriba a la derecha, frente al botón del menú. No tapa botones ni montos: el título le deja su lugar y las vistas que llegan a esa esquina le dejan espacio (#524).

![Antes y después del botón de modo oscuro, en claro y en oscuro](img/guia-visual/boton-modo-oscuro.png)
- **Tarjetas:** fondo `--color-surface`, separadas del fondo por color más que por borde.
- **Formularios:** fondo `--color-campo`; la etiqueta va arriba; el error de un campo, en `--color-error-texto`.
- **Íconos:** solo Font Awesome 7 (ver `estilos-frontend.md`).

### Piezas comunes (#429)

Se escriben una sola vez y cada pantalla las usa en su issue del diseño del 30/12.

| Pieza | Cuándo | Cómo se usa | Cómo se ve |
|-------|--------|-------------|------------|
| Botón apagado | La acción todavía no se puede hacer | `disabled` en el `<button>`, sin clase. Encima, `.motivo-apagado` con lo que falta | Sin relleno, borde `--color-border`, texto `--color-text-secondary` |
| Opción elegida | Elegir una entre varias (no es una acción) | `.opcion` en un botón con `aria-pressed`, o en la etiqueta de un radio | Fondo `--color-elegido-suave`, texto `--color-elegido-texto`, borde interior de 2 px |
| Texto de ejemplo | Mostrar la forma de lo que se escribe («Ej.: …») | `placeholder`, sin clase. No reemplaza a la etiqueta | `--color-text-secondary` |
| Ventana | Una tarea corta sin salir de la pantalla | `.ventana` con `.ventana-cabecera` (título y `.ventana-cerrar`), `.ventana-cuerpo` y `.ventana-pie` con `.ventana-botones` | Título y botones fijos; se desplaza solo el cuerpo |
| Campo | Cada dato de un formulario | `.campo` con la etiqueta, el campo y, si hace falta, `<small>` de ayuda | Etiqueta arriba, campo de 46 px |
| Fila de opciones (#437) | Pocas opciones cortas en una pregunta | `.segmento` con etiquetas `.opcion`, cada una con su radio | Del mismo ancho, sin el círculo; si no entran, la última baja |
| Unidad en el campo (#437) | Un número en Bs o en % | `.campo-unidad` con el campo y un `[data-unidad]`: `P` va detrás, `M` va delante | «Bs 10.00» o «10 %» dentro del campo |

Un botón que está guardando no está apagado: lleva `aria-busy="true"` y se ve trabajando. Mientras haya uno así en la pantalla, los demás botones frenados no pierden el relleno, para que no parpadeen.

En una ventana, el botón neutro va a la izquierda y el principal es el último y ocupa el resto:

```html
<dialog class="ventana" aria-labelledby="titulo">
    <header class="ventana-cabecera">
        <h2 id="titulo">Descuento · Mesa 1</h2>
        <button type="button" class="ventana-cerrar boton-plano close-btn" aria-label="Cerrar">×</button>
    </header>
    <div class="ventana-cuerpo">
        <label class="campo"><span>Motivo</span><input type="text" placeholder="Ej.: cumpleaños"></label>
    </div>
    <footer class="ventana-pie">
        <p class="motivo-apagado">Escribe el motivo.</p>
        <div class="ventana-botones">
            <button type="button" class="btn-secondary">Cancelar</button>
            <button type="submit" class="btn-primary" disabled>Aplicar descuento</button>
        </div>
    </footer>
</dialog>
```

### Tarjeta del menú de la caja (#432)

Lo que se toca para agregar al pedido: la foto a la izquierda, el nombre, el precio y «+». Toda la tarjeta agrega una unidad.

- Cuadrícula `repeat(auto-fill, minmax(250px, 1fr))` con 10 px de separación; la tarjeta mide al menos 76 px y va en una columna en el celular.
- La foto es de 56 × 56 px, recortada al cuadrado. Sin foto, o si no carga, va el dibujo de su pestaña sobre fondo claro (#517).
- El «+» va en un círculo neutro (`--color-panel`) de 34 px (40 en el celular): el único rojo de la pantalla es *Cobrar*.
- Un juego dice sus jugadores y lleva la etiqueta de color de su tamaño (⚠ colores pendientes de definir con el dueño, #455). Al buscar, cada tarjeta dice además de qué pestaña es (Comida, Bebidas o Juego).
- Las pestañas son **Comida**, **Bebidas** y **Juegos** (en cocina, la comanda y el formulario de producto las áreas siguen siendo Cocina y Cafetería); la abierta usa la *opción elegida*. Mientras se busca no hay ninguna elegida: el buscador mira todo el menú.

![Antes y después de las tarjetas del menú, en claro y en oscuro](img/guia-visual/menu-con-fotos.png)

### Panel de la orden (#433)

- **Cómo se escribe una mesa (#521, vale en todo el sistema):** «Mesa 1», por su número; nunca por su nombre ni por su id. Si otra mesa activa tiene el mismo número, se agrega el piso: «Mesa 1 · Primer Piso». Donde el piso ya está escrito al lado (la tabla de *Pisos y mesas*, las listas para elegir mesa) va solo «Mesa 1», y los mosaicos del mesero muestran solo el número. El nombre se sigue pidiendo en el formulario, sirve para buscar y sale en el papel de la comanda.

![Mesas, la orden de una mesa y la app del mesero con «Mesa N», antes y después, en claro y en oscuro](img/guia-visual/numero-de-mesa.png)
- **Líneas:** restar (40 × 40 px), «2 × Cappuccino», «+ Nota» y el monto. Con nota, se lee la nota en `--color-aviso-texto`, sin comillas, y tocarla la cambia.
- **Acciones:** *Descuento*, *Nota de la mesa*, *Imprimir* y *Mover a otra mesa*, en dos columnas de 44 px y en neutro. *Cobrar* va solo, abajo, de 56 px: es el único rojo.
- **La cuenta es una resta:** Subtotal, cada descuento con su monto y Total. Sin descuentos solo sale el total. Los montos son los de `GET /ordenes/:id/cuenta`.
- **Sin orden abierta:** «Sin orden abierta / Toca un producto para empezar.» y los cinco botones apagados.
- **En el celular** la orden va primero y el menú después; *Agregar productos* baja hasta él.

### Ventana de cobro (#436, #519)

`.ventana` de 900 × 592 px en dos columnas (`.cobro`). A la izquierda se decide y a la derecha se paga:

- **Izquierda, «¿Qué paga esta persona?»:** tres opciones de 46 px (radios con `.opcion`). Lo que hay que completar se abre dentro de la elegida, con el mismo borde. Debajo van *Descuento*, con los que ya tiene la cuenta al lado, y *Ya cobrado*.
- **Derecha (396 px), sobre `--color-surface`:** *A cobrar* en 1.9 rem y, debajo, cómo va toda la cuenta en 0.9 rem: *Falta* en `--color-aviso-texto` y *Pagado* en `--color-exito-texto`. Después, *Efectivo recibido*, *QR*, *Efectivo a registrar* (lo que queda en la caja) y *Vuelto* en 1.5 rem, que es lo que se le dice al cliente. *A cobrar* y *Vuelto* en 0 van en gris.
- **Los botones** (`.ventana-botones`, 56 px de alto): *Cancelar*, en neutro, cierra sin cobrar, igual que la ×. El de cobrar está siempre en el mismo lugar: el alto de la ventana es fijo y cada columna se desplaza sola. Dice qué se va a registrar (*Cobrar Bs 50.00 en efectivo*). Apagado dice *Cobrar* y, encima, `.motivo-apagado` con lo que falta; en `--color-error-texto` si hay algo que corregir.
- **Los mensajes del servidor** van aparte (`.cobro-mensaje`), encima de esa frase: ninguno tapa al otro.
- **Al abrir y después de cada cobro el foco va a la ×**, para que un segundo Enter no cobre. Mientras el cobro viaja, la ventana no se cierra.
- **En el celular** (700 px o menos) es una sola columna con el botón fijo abajo.

![La ventana de cobro antes y después de #519, en claro y en oscuro; sin internet, y sin nada por cobrar](img/guia-visual/cobrar.png)

### Aplicar un descuento (#437)

Las mismas preguntas en la caja y en el celular del mesero: **¿A qué se aplica?** (solo en la caja), **¿Cómo se descuenta?** y **Motivo**. Las reglas y los textos comunes están en `frontend/js/valorDescuento.js`.

- **Empieza en Porcentaje** en los dos lados. ⚠ Pendiente de definir con el dueño (#454): se cambia en `FORMA_INICIAL`.
- **La unidad va dentro del campo**, y al cambiar de porcentaje a monto el número se borra: un 10 no pasa a ser Bs 10.00 sin que nadie lo note.
- **El botón repite lo que va a pasar:** *Aplicar 10 %*, *Aplicar Bs 10.00* o *Canjear 2 Dragomonedas*. Apagado dice *Aplicar descuento* y, encima, `.motivo-apagado` con lo que falta; en `--color-error-texto` si el número está mal escrito.
- **«¿A cuál?» no trae nada elegido**, para no descontar el primer producto de la lista sin querer.
- **Los avisos del servidor** (la cuenta queda en 0, las monedas valen más de lo que descuentan) salen encima del botón, que pasa a decir *Aplicar igual*. Cambiar un dato vuelve a avisar.
- **En el celular** es una hoja que sube desde abajo (`.meseroHoja`), solo para toda la cuenta y sin Dragomonedas.

![Bs 10.00 a un producto en claro, canje de Dragomonedas en oscuro y la app del mesero](img/guia-visual/descuento.png)

### Imprimir la comanda (#435)

- **Arriba:** *Volver*, «Comanda · Mesa 1» y *Imprimir todo* (48 px), el único rojo.
- **Dos columnas, Cocina y Cafetería,** con una fila de 64 px por producto: nombre, nota en `--color-aviso-texto` y − «1 de 1» + (lo elegido sobre lo que falta; botones de 44 px). Debajo, *Imprimir solo cocina* y *Imprimir solo cafetería*, en neutro. El historial va al lado.
- **Lo que ya salió** dice «Ya impreso», con *Desmarcar* en lugar de − y +. Si salió una parte, dice cuántos («Ya salió 1») y deja elegir solo el resto.
- **Sin nada por imprimir,** los botones se apagan y la frase de arriba dice por qué.
- **Los tickets no se ven en pantalla,** solo en el papel: siguen en el HTML, escondidos con `@media screen`, porque `window.print()` imprime lo que hay en ellos.

### La caja sin internet (#453)

⚠ No se dibujó (#461): usa las piezas de las pantallas con internet para que no haya que aprender otra en pleno corte.

- **Franja de abajo:** a todo el ancho, con cada aviso como texto y cada acción como botón (*Trabajar sin internet*, *Ver*, *Entendido*). Las pantallas terminan donde empieza la franja, así que nunca tapa un botón. Cuenta **órdenes** por revisar, no operaciones.
- **Cabecera:** «Trabajando sin internet» en `--color-aviso-suave`, con la hora de los datos y los cambios sin subir. *Volver a la caja* va a la derecha, siempre a la vista.
- **Tres columnas:** mesas, orden y *Agregar*. Una mesa ocupada va en `--color-aviso-suave`. En la orden, la nota va en `--color-aviso-texto` y a la derecha está el monto de la línea, como en la caja.
- **Cobrar y Descuento** son las ventanas de #436 y #437, sin *Lo que consumió* ni Dragomonedas, que necesitan internet. En *Cobrar* no está el botón *Descuento*: se aplica desde la orden.
- **Después de cobrar**, el vuelto queda arriba, en grande, hasta lo siguiente que se haga.

![La franja con un corte, cobrar, el vuelto después de cobrar y la orden en oscuro](img/guia-visual/caja-sin-internet.png)

**Avisos (#528):** dicen «producto o juego», no «ítem», que no es una palabra del local. Vale con y sin internet.

![Un aviso antes y después, en claro y en oscuro](img/guia-visual/avisos-producto-o-juego.png)

### Asistencia (#440, #525)

- **Por llegar:** cada persona dice *Pendiente* en la columna *Estado actual*, en `--color-info-texto` para no confundirlo con *Sin confirmar*.
- **Ya marcaron:** *Confirmar llegadas*, en neutro y con la cantidad, va al pie de la caja, a la derecha. Está aunque la lista esté vacía: pasada la medianoche quedan por confirmar las llegadas de anoche.

![Antes y después de la pantalla de asistencia, en claro y en oscuro](img/guia-visual/asistencia.png)

## Panel de administración

`css/componentes/admin.css` tiene las piezas comunes a todas sus vistas: la cabecera (`.main-header`, con buscador y botones `.btn-add` o `.btn-add.btn-neutro`), las pestañas (`.filter-opt`, con línea roja en la activa) y las ventanas. El panel usa las mismas variables de tema que el resto del sistema, así que sigue el modo claro u oscuro.

Los botones de estado tenues (anular, agotado) usan `--color-error-suave` y `--color-aviso-suave` de fondo, con el texto en su variable `-texto`.

**Reportes y ajustes** (#402). Las tablas van dentro de una tarjeta, sin fondo en la cabecera; los filtros llevan la etiqueta arriba y el campo en `--color-panel`, también en modo oscuro; el estado de una orden es una etiqueta de color que además dice el estado. Estas piezas están en `css/componentes/reportes.css`; la etiqueta del estado de una orden, en `css/vistas/admin-ordenes.css`. En el panel financiero (#446), el período es una fila de *opciones elegidas* de 44 px; *Elegir fechas* abre *Desde* y *Hasta* con el período que se veía y cada cambio actualiza los datos; las cifras usan `.cifra`, con *Ingresos* más ancha y ninguna partida en dos líneas, y *Entradas* sale solo si el local cobra entrada por persona o si en el período se cobró alguna. Las gráficas del panel financiero toman sus colores de las variables y se vuelven a dibujar al cambiar de modo.

### Tabla de reportes y tarjeta de cifra (#445)

Las usan *Cierres de caja*, *Órdenes del día*, *Ventas por empleado* y *Descuentos* (`css/componentes/reportes.css`).

En *Cierres de caja* y *Órdenes del día*, una frase bajo el título explica qué muestra la tabla y en qué orden. Usa `--color-text-secondary` y se oculta al imprimir (#527).

| Pieza | Cómo se usa | Cómo se ve |
|-------|-------------|------------|
| Tabla | `.tabla-descuentos` dentro de `.tabla-descuentos-contenedor` | Línea debajo del encabezado y una más suave entre filas; la primera columna (`.clave`) en negrita |
| Monto | `.monto` en el `<th>` y en sus `<td>` | A la derecha, sin partirse y con cifras del mismo ancho (`tabular-nums`) |
| Quién y a qué hora | `.dato-dos` con la hora en un `<small>` | El nombre arriba y la hora abajo, en texto secundario |
| Diferencia de caja | `.etiqueta-diferencia` con `.cuadra`, `.faltan` o `.sobran` | Verde, roja o naranja, y siempre con el texto. Si no se anotó o no se puede calcular, texto sin etiqueta |
| Cifra | `.cifras` con una `.cifra` por dato | Qué es, el número grande y, debajo, lo que lo explica |

Los filtros miden 46 px y llevan el nombre arriba. En *Descuentos* se aplican al tocar *Filtrar* (rojo) y *Ver todo* (neutro) los limpia (#522); en *Ventas por empleado* y *Órdenes del día* se aplican al elegir, sin botón. Si se pide algo nuevo antes de que llegue la respuesta, la vieja no se pinta.

### Empleados (#447)

- **Lista:** tabla de *Nombre · Rol · CI · Acciones* (piezas de #445). *Editar* es un botón neutro de 40 px y *Anular* es solo texto en `--color-error-texto`. Con *Mostrar: Todos*, quien está anulado dice «Anulado» junto al nombre.
- **Formulario:** `.ventana` de 640 px con tres grupos separados por una línea: *Quién es*, *Cómo entra al sistema* y *Cuándo trabaja*. *Estado* (Activo o Inactivo) va al final del segundo (#520).
- **Horario:** `.ventana` de 560 px con una fila de 53 px por día. *Entra* y *Sale* se dicen una vez, arriba. Un día sin marcar dice «No trabaja». En el celular, las horas van debajo del día.

### Productos y juegos (#448)

- **Selección de juegos (#515):** la barra permite marcar los visibles y avisa cuántos seleccionados oculta el filtro. La ventana de confirmación muestra la lista completa, el tamaño y el precio para préstamos nuevos.
- **Lista:** tabla de *Producto · Área · Tamaño · Precio · Acciones*; en la pestaña *Juegos*, sin *Área*. Las acciones son las piezas `.btn-fila` y `.btn-fila-texto` (`css/componentes/reportes.css`), las mismas de *Empleados*. «Agotado» y «Anulado» van junto al nombre.
- **Formulario:** `.ventana` de 600 px (656 px para un juego). Lo primero es *¿Qué es?* (`.segmento`): un producto pide precio y un juego, su tamaño y sus datos. Los dos tienen *Estado*, con *Activo* al crear (#520).
- **Anular (#520):** productos, juegos y empleados dicen *Anular*; pisos, mesas y tamaños, *Desactivar*. Nada se borra. La marca y el filtro usan la misma palabra que el botón: *Anulado* y *Anulados* (#545).

![Productos, empleados, pisos y mesas con el campo Estado y el botón Anular, antes y después, en claro y en oscuro](img/guia-visual/estado-anular.png)
- **Tamaños de juego:** `.ventana` de 640 px con una fila por tamaño; la que se edita lleva el borde de «elegido» y la desactivada se ve más clara.

### Pisos y mesas, e Importar Excel (#449)

- **Pisos y mesas:** pestañas *Mesas* (la que se abre) y *Pisos*, con *Mostrar* a la derecha, y una tabla por pestaña (piezas de #445 y acciones `.btn-fila`). La mesa se llama por su número («Mesa 1», #521).
- **Agregar mesa / piso:** `.ventana` de 520 px. Sin ningún piso activo, *Agregar mesa* dice «Primero agrega un piso.» y ofrece *Agregar piso*. Los dos formularios tienen *Estado*, con *Activo* (o *Activa*) al crear (#520).
- **Importar Excel:** una tarjeta por Productos y por Juegos, cada una con tres pasos numerados. El campo de archivo no se ve pero recibe el foco del teclado; *Subir* queda apagado hasta elegir un archivo.

### Dragomonedas del administrador (#450)

- **Orden de la pantalla:** buscador y *Ajustar un saldo* arriba; pestañas *Clientes* y *Movimientos*; las reglas, al final de las dos, porque casi nunca cambian.
- **Buscar y filtrar:** el buscador se aplica solo, 300 ms después de la última tecla. En *Movimientos*, los filtros se aplican al tocar *Filtrar* y *Ver todo* los limpia (#522). Con una sola página no hay paginación.
- **Lista de clientes (#522):** se ven 6 y el resto se recorre dentro de la tarjeta, con el encabezado fijo. Las filas miden 63 px y un nombre muy largo se corta con «…» (entero al pasar el puntero). Así las reglas quedan a la vista sin recorrer toda la lista.
- **Ajustar:** `.ventana` con *¿Sumar o quitar?* (`.segmento`, sin ninguno elegido al abrir) y la cantidad siempre positiva. El botón dice lo que va a pasar (*Quitar 2 Dragomonedas*); apagado, `.motivo-apagado` dice qué falta.
- **Cantidades:** con signo, en negrita y antes del número: **+12** · 70000111.

![Clientes, Movimientos y Descuentos antes y después de #522, en claro y en oscuro](img/guia-visual/filtros-y-clientes.png)

### Órdenes sin internet (#452)

- **Sin nada pendiente:** ícono verde, el título *No hay nada por revisar* y una frase que dice para qué sirve la pantalla. No hay botones que explicar.
- **Con algo pendiente:** una línea arriba («1 orden por revisar · no deja cerrar el día») y una tarjeta por orden, con la tabla *Hora · Qué registró la caja · Qué pasó · Quién*. No se muestran códigos: manda el mensaje del servidor y, si no hay, la explicación de la pantalla. En el celular cada fila es una ficha.
- **Dos salidas, cada una con su explicación al lado de su botón:** *Volver a intentar* (*Reintentar*, rojo) y *Resolver sin aplicar*. *Aplicar ahí* y *Resolver sin aplicar* están apagados hasta elegir o escribir. Con solo avisos queda una: *Marcar como revisada*.
- La lista se vuelve a pedir al volver a la ventana y con *Recargar* (neutro, junto a *Mostrar*), que muestra el giro mientras pide. Lo que está a medio escribir o elegido se conserva.

![Órdenes sin internet antes y después de #526, en claro y en oscuro](img/guia-visual/recargar-sin-internet.png)

## Animaciones

En un sistema de trabajo una animación confirma que algo pasó; no decora ni hace esperar. El Figma son pantallas fijas y no las define, así que estas son las reglas (acordadas con Marcelo el 24/12/2026). Los valores están en `variables.css`.

| Regla | Cómo |
|-------|------|
| Botones y menú: 150 ms | `--duracion-boton`, `--transicion-boton` |
| Ventanas y paneles: 200 ms | `--duracion-ventana` |
| Sin rebotes | `--curva-animacion` (`ease-out`) |
| Al pasar el mouse cambia el tono | Sin moverse ni crecer |
| Al presionar se hunde apenas | `transform: scale(var(--escala-pulsado))` |
| Al guardar o cobrar se ve que está trabajando | `aria-busy="true"` en el botón: muestra un giro y no admite otro clic |
| Se apagan si la persona pidió menos movimiento | `prefers-reduced-motion`, en `componentes/accesibilidad.css` |

`aria-busy` queda definido aquí y cada pantalla lo conecta en su issue del rediseño.

## Pantallas de entrada (login, "Día" y catálogo de juegos)

El login y la pantalla del día tienen modo claro y oscuro (rediseño, #400). Como son páginas aparte, no tienen el botón de modo: usan el que se eligió en la caja. El recuadro del login lleva un contorno para separarlo del fondo, sobre todo en claro, y usa una foto del dragón del local (`assets/imagenes/dragon-entrada.jpg`), que en pantallas angostas se oculta. En el login, el título es *Bienvenido, inicia sesión.* y debajo va una frase en `--color-text-secondary`. A 650 px de alto se reducen el logo y los espacios para que también entre el aviso de error (#527). El catálogo de juegos se revisa en su propia issue.

![Frases del ingreso, Cierres de caja y Órdenes del día, antes y después](img/guia-visual/frases-de-presentacion.png)

### Pantalla del día (#441)

El título dice lo que se viene a hacer (*Cerrar el día*, *Abrir el día*) o, recién cerrado, *El día está cerrado*. El formulario mide hasta 460 px y va alineado a la izquierda, con la etiqueta arriba de cada campo y «Bs» dentro del monto.

- **El aviso de faltas va justo antes de los botones**, en `--color-aviso-suave`: cerrar le pone falta a quien tenía turno y no marcó, y eso se tiene que leer antes de pulsar. No se oculta mientras se resuelven los demás avisos.
- **Un solo botón rojo.** Los avisos del cierre (llegadas, comida y diferencia) salen de a uno y cambian *Cerrar el día* por el botón que acepta ese aviso. *Volver* queda siempre a la izquierda, en neutro, y no cierra nada.
- **Enter no acepta un aviso.** El navegador envía con el primer botón del formulario, que es *Cerrar el día*: por eso va primero en el HTML aunque no se vea.
- **Cuenta a ciegas:** mientras el día está abierto, la pantalla no dice cuánto debería haber (⚠ P-57). El resultado sale con el día cerrado.
- Los errores salen junto a los botones y el lector de pantalla los anuncia (`role="alert"`). En una pantalla baja, el mensaje y su botón se traen a la vista.

![Cerrar el día, en claro y oscuro](img/guia-visual/cerrar-el-dia.png)

## Página pública

La landing (`landing/`, de Alex) tiene su propio estilo, solo oscuro. Con la app comparte cómo se escribe el dinero: `Bs 50.00`, siempre con dos decimales (#529).

![Precios de la carta y del pase libre, antes y después](img/guia-visual/precios-de-la-pagina.png)

## Cómo agregar un color o un componente

1. ¿Es marca, error, éxito o neutro? Usa la variable que ya existe; no agregues otro rojo ni otro verde.
2. ¿Es un estado nuevo (como los de mesa)? Agrega una variable con el nombre del estado y verifica el contraste con la fórmula de arriba.
3. Todo color va en `variables.css`; `frontend/tests/estilos.test.js` falla si aparece uno suelto en otra hoja.
