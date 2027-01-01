# ADR-021: La landing se publica en el mismo servidor que el sistema, con el proxy de Cloudflare delante

- **Estado:** Aceptado (01/01/2027, aprobado por Marcelo)
- **Fecha:** 2026-12-31
- **Issue:** #500
- **Relacionado:** [ADR-010](010-despliegue-internet.md) · [ADR-013](013-landing-en-el-repo.md) (reemplaza su decisión D1) · #463

## Contexto

- El ADR-013 decidió publicar la landing en Cloudflare Pages. Todavía no se publicó, así que cambiarlo cuesta poco.
- El sistema y la PWA de puntos ya van en un servidor en la nube (ADR-010).
- Las fotos de productos y juegos que se suban desde el panel se guardarán en el disco del servidor (#463). Con la landing en Pages, la página tendría que pedirlas a otro dominio.

## Opciones consideradas

1. **Cloudflare Pages** (lo que decía el ADR-013).
   - A favor: gratis, publica solo al mergear, vistas previas por PR, la página abre aunque el servidor esté caído.
   - En contra: las fotos subidas quedan en otro dominio que la página; dos lugares que publicar y revisar.
2. **El mismo servidor, sin proxy** (nube gris).
   - A favor: un solo lugar; la configuración más simple.
   - En contra: el servidor entrega todas las fotos a todo el público.
3. **El mismo servidor, con el proxy de Cloudflare solo delante de la landing.** **(elegida)**
   - A favor: un solo lugar para publicar, revisar y respaldar; las fotos salen de la misma carpeta; Cloudflare guarda copias y ahorra tráfico al servidor.
   - En contra: Nginx tiene que saber la IP real detrás del proxy; hay que compilar la landing al actualizar.

## Decisión

(Marcelo, 31/12/2026.) La landing, la PWA de puntos y el sistema van en **el mismo servidor, cada uno en su subdominio**. La landing lleva el proxy de Cloudflare (nube naranja); el sistema y la PWA siguen en solo DNS (nube gris).

- Nginx sirve la landing compilada y pasa a la app **solo** `GET /api/v1/publico/catalogo`, en el mismo dominio: `VITE_API_URL` y `LANDING_ORIGINS` quedan vacías.
- Los subdominios se mantienen separados para que un error en la página pública no alcance la sesión del personal.

Las demás decisiones del ADR-013 (D2 a D8) siguen igual.

## Consecuencias

- **Positivas:** un solo lugar para publicar y respaldar; las fotos no dependen de dos dominios; la landing no necesita CORS.
- **Negativas o riesgos:**
  - **Si se cae el servidor, se cae todo**, también la página y su botón de reservar por WhatsApp. Las copias de Cloudflare no lo cubren: el HTML y el catálogo no se guardan.
  - Se pierden la publicación automática al mergear y las vistas previas por PR.
  - El proxy no esconde la IP del servidor, porque `drg.` y `puntos.` van en gris.
  - El público de la landing comparte recursos con el sistema del café.
- **Qué hay que hacer:** seguir la [guía de despliegue](../../04_implementacion/despliegue-nube.md) (§6.4, §7.2 y §7.3); las fotos subidas dependen de #463.
