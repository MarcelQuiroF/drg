# Sitio web móvil para café

Este proyecto es una landing page o sitio web móvil para una cafetería, desarrollado con React + Vite + Tailwind CSS.

## Menú y juegos desde Excel

Subir los archivos `Menu.xlsx` y `Juegos.xlsx` a la carpeta `public/`. La página lee la primera hoja de cada archivo (o las hojas llamadas `MenuMesaDragon` y `Juegos`). Para actualizar el catálogo, reemplaza esos archivos y recarga la página. Al publicar cambios, incluye los Excel actualizados.

Los encabezados son:

- Menú: `category`, `name`, `description`, `price`, `detail`. La categoría crea cada pestaña del menú; `description`, `price` y `detail` pueden quedar vacíos.
- Juegos: `name`, `image`, `minPlayers`, `maxPlayers`, `players`, `minMinutes`, `maxMinutes`, `time`, `difficulty`, `genres`, `age`, `description`. `minPlayers`, `maxPlayers`, `minMinutes` y `maxMinutes` aceptan celdas vacías; escribe los géneros separados por comas. `image` debe ser la ruta de una imagen dentro de `public` (por ejemplo, `/juegos/catan.jpg`) o quedar vacía.

Las dificultades admitidas son `Fácil`, `Medio`, `Medio-difícil`, `Difícil` y `[por confirmar]`. Si faltan encabezados o datos obligatorios, la página muestra el error en la sección correspondiente.

## Google Analytics

La app envía eventos a `dataLayer` mediante el contenedor de Google Tag Manager `GTM-K99HXZZ5`, configurado en `index.html`. Para GA4, usa una única etiqueta base de Google Analytics para GA4 (en el contenedor publicado actual, tipo `Google Analytics`) con el ID de medición de tu propiedad y el activador `Initialization - All Pages`. No añadas otra etiqueta Google para el mismo ID, porque GTM detecta un conflicto. Añade una etiqueta `Google Analytics: evento de GA4` con el mismo ID, activada por eventos personalizados que coincidan con:

`^(traffic_source_details|button_click|link_click|section_view|section_engagement|booking_request_sent)$`

En la etiqueta de evento, mapea los parámetros del data layer (`source_app`, `referrer_host`, `utm_source`, `utm_medium`, `utm_campaign`, `button_label`, `section_name`, `destination`, `engagement_seconds`, `people_count` y `selected_game_count`) según corresponda. En GA4, registra como dimensiones personalizadas los parámetros que quieras consultar; registra `engagement_seconds` como métrica personalizada para analizar el tiempo por sección. El tiempo se cuenta mientras la sección está visible y la pestaña está activa; el detalle de juegos y las categorías del menú se separan por nombre.

Los clics se consultan por `button_label`, `section_name` y `destination`: los tres botones principales de reserva se etiquetan como `Reserva - encabezado`, `Reserva - portada` y `Reserva - ubicación`; los filtros llevan el nombre del filtro y su opción, y cada categoría del menú lleva su nombre. Los clics de “Ver en Google Maps” y de “Sigue la aventura” también incluyen el texto del enlace y el dominio de destino.

La atribución también depende de la información disponible del navegador. Para distinguir visitas de redes sociales, crea enlaces de entrada separados con `utm_source` específico, por ejemplo `tiktok`, `facebook`, `instagram` o `whatsapp`; usa `utm_medium=social` para las tres primeras y `utm_medium=messaging` para WhatsApp. Puedes añadir `utm_campaign` para identificar la publicación o campaña. Si usas enlaces acortados, conserva esos parámetros y usa un enlace distinto por plataforma. `source_app` prioriza `utm_source`, luego los identificadores de clic y finalmente el referrer del navegador.

Los valores de campos de reserva, como nombre, teléfono y comentarios, no se envían a Analytics.
