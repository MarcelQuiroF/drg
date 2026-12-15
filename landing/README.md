# Sitio web móvil para café

Este proyecto es una landing page o sitio web móvil para una cafetería, desarrollado con React + Vite + Tailwind CSS.

## Menú y juegos desde Excel

Subir los archivos `Menu.xlsx` y `Juegos.xlsx` a la carpeta `public/`. La página lee la primera hoja de cada archivo (o las hojas llamadas `MenuMesaDragon` y `Juegos`). Para actualizar el catálogo, reemplaza esos archivos y recarga la página. Al publicar cambios, incluye los Excel actualizados.

Los encabezados son:

- Menú: `category`, `name`, `description`, `price`, `detail`. La categoría crea cada pestaña del menú; `description`, `price` y `detail` pueden quedar vacíos.
- Juegos: `name`, `image`, `minPlayers`, `maxPlayers`, `players`, `minMinutes`, `maxMinutes`, `time`, `difficulty`, `genres`, `age`, `description`. `minPlayers`, `maxPlayers`, `minMinutes` y `maxMinutes` aceptan celdas vacías; escribe los géneros separados por comas. `image` debe ser la ruta de una imagen dentro de `public` (por ejemplo, `/juegos/catan.jpg`) o quedar vacía.

Al iniciar con `npm run dev` o compilar con `npm run build`, se generan automáticamente variantes WebP de 160, 320 y 480 px para las imágenes de `public/juegos`. Las tarjetas cargan las imágenes al acercarse a la pantalla y el navegador elige el tamaño adecuado. Añade las nuevas imágenes originales a esa carpeta; no es necesario versionar las variantes generadas.

Las dificultades admitidas son `Fácil`, `Medio`, `Medio-difícil`, `Difícil` y `[por confirmar]`. Si faltan encabezados o datos obligatorios, la página muestra el error en la sección correspondiente.

## Google Analytics

La app envía eventos a `dataLayer` mediante el contenedor de Google Tag Manager `GTM-K99HXZZ5`, configurado en `index.html`. Para GA4, usa una única etiqueta base de Google Analytics para GA4 (en el contenedor publicado actual, tipo `Google Analytics`) con el ID de medición de tu propiedad y el activador `Initialization - All Pages`. No añadas otra etiqueta Google para el mismo ID, porque GTM detecta un conflicto. La etiqueta `Google Analytics: evento de GA4` usa `{{Event}}` como nombre y debe activarse con los eventos personalizados que coincidan con:

`^(origen_visita|vista_seccion|tiempo_en_menu|tiempo_en_juegos|tiempo_en_reserva|tiempo_en_seccion|clic_boton_reserva_1|clic_boton_reserva_2|clic_boton_reserva_3|clic_reserva_desde_juego|clic_filtro_juegos|clic_categoria_comida|clic_ver_ubicacion|clic_sigue_aventura|clic_boton|clic_enlace|clic_enviar_reserva)$`

En la etiqueta de evento, conserva el mapeo de parámetros del data layer (`source_app`, `referrer_host`, `utm_source`, `utm_medium`, `utm_campaign`, `button_label`, `section_name`, `destination`, `engagement_seconds`, `people_count` y `selected_game_count`). En GA4, las dimensiones personalizadas `source_app`, `button_label`, `utm_campaign`, `destination` y `section_name`, y la métrica `engagement_seconds` en segundos ya están registradas.

Los nombres de eventos personalizados se muestran en español y sin espacios porque GA4 requiere nombres compatibles: `clic_boton_reserva_1`, `_2` y `_3` identifican los tres botones principales; `tiempo_en_menu`, `tiempo_en_juegos` y `tiempo_en_reserva` agrupan el tiempo por área. `clic_filtro_juegos` y `clic_categoria_comida` se distinguen además por `button_label`; `clic_ver_ubicacion` mide Google Maps; `clic_sigue_aventura` mide los enlaces sociales; y `clic_enviar_reserva` se registra cuando se envía el formulario válido para abrir WhatsApp. El tiempo solo se acumula mientras la sección está visible y la pestaña activa.

GA4 seguirá mostrando eventos automáticos estándar en inglés, como `page_view`; no se pueden renombrar y no deben eliminarse. Los eventos históricos en inglés también permanecerán en los informes, pero la aplicación dejará de generarlos al desplegar este cambio. Para ver solo las mediciones del sitio, filtra la tabla de eventos por nombres que comienzan con `clic_` o `tiempo_`, o por `origen_visita`. El activador publicado en GTM conserva temporalmente los eventos anteriores durante la transición.

La atribución también depende de la información disponible del navegador. Para distinguir visitas de redes sociales, crear enlaces de entrada separados con `utm_source` específico, por ejemplo `tiktok`, `facebook`, `instagram` o `whatsapp`; usa `utm_medium=social` para las tres primeras y `utm_medium=messaging` para WhatsApp. Puedes añadir `utm_campaign` para identificar la publicación o campaña. Si usas enlaces acortados, conserva esos parámetros y usa un enlace distinto por plataforma. `source_app` prioriza `utm_source`, luego los identificadores de clic y finalmente el referrer del navegador.

Los valores de campos de reserva, como nombre, teléfono y comentarios, no se envían a Analytics.
