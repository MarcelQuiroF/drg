# ADR-019: Avisos de "Listo" con la app minimizada (Web Push)

- **Estado:** Propuesto
- **Fecha:** 2026-12-24
- **Issue:** #386
- **Completa:** la decisión 10 del [ADR-012](012-pwa-del-personal.md), que dejó Web Push como mejora si el dueño la pedía

## Contexto

- El dueño prefiere que el aviso de "Listo" suene también con la app minimizada (P-33, RF-65). Hoy la app pregunta cada 6 segundos, pero el celular pausa esas consultas al minimizarla o bloquear la pantalla: el mesero no se entera hasta que la vuelve a abrir.
- Cada empleado usa su propio celular, Android o iPhone (P-32), y la app es una PWA: no hay una app nativa que corra de fondo.
- Una página web solo puede despertar a un celular con una notificación del sistema, enviada por el servicio del fabricante del navegador: Google (Chrome), Apple (Safari) o Mozilla (Firefox).
- **iPhone pone condiciones** ([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/), [Apple](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)): iOS 16.4 o posterior, app agregada a la pantalla de inicio, permiso pedido como respuesta a un toque, y cada aviso que llega se tiene que mostrar; si no, le quita el permiso.

## Opciones consideradas

1. **Web Push con claves propias (VAPID).** **(elegida)**
   - A favor: es el estándar que entienden Android y iPhone; no tiene costo, cuenta ni contrato; el mensaje viaja cifrado de punta a punta, así que Google y Apple no lo leen.
   - En contra: exige HTTPS, una tabla nueva y una dependencia; la entrega depende de un tercero y no está garantizada.
2. **Firebase Cloud Messaging u OneSignal.**
   - A favor: panel con estadísticas de entrega.
   - En contra: una cuenta de un tercero a nombre del negocio y su librería dentro de la app, para llegar a los mismos servicios que la opción 1.
3. **Mantener la app despierta** (bloqueo de pantalla o audio de fondo).
   - En contra: gasta batería, no funciona con el celular bloqueado y iPhone lo corta.
4. **App nativa.**
   - En contra: es lo que el ADR-012 descartó, con dos tiendas y dos proyectos para un solo aviso.

## Decisión

1. **Web Push con la librería `web-push`.** El cifrado (RFC 8291) y la firma (RFC 8292) no se escriben a mano: un error ahí no se nota, porque el aviso simplemente no llega.
2. **A quién se avisa:** a los mismos que hoy ven el aviso con la app abierta, o sea todos los que tienen la pantalla de mesas (`ordenes.ver`, `ordenes.tomar`, `comandas.ver` y `comandas.entregar`), de cualquier mesa. ⚠ Si conviene avisar solo a quien tomó el pedido, pendiente de definir con el dueño.
3. **Cuándo:** al pasar unidades a Listo desde cocina o cafetería. Deshacer una entrega también las devuelve a Listo, pero no envía nada: el que lo hizo ya sabe que están ahí.
4. **Qué dice:** la mesa, el plato y cuántas unidades hay listas. Se ve en una pantalla bloqueada: no lleva clientes, comentarios ni precios. Un aviso nuevo de la misma línea reemplaza al anterior.
5. **El envío va después de confirmar la transacción y sin esperarlo.** Si Google o Apple tardan o fallan, cocina no se entera: el cambio ya está guardado y respondido. No hay reintentos ni cola: la app abierta sigue preguntando cada 6 segundos, y un aviso tarde confunde. Por lo mismo, un aviso que no se pudo entregar en 10 minutos se descarta.
6. **La suscripción vive lo que vive la sesión.** Cada fila guarda el identificador de sesión del empleado (`sesion_pedidos`, #191) y cuándo vence. Al enviar se compara con el actual, y se miran también si está activo y sus permisos. Salir, desactivar al empleado y cambiar su contraseña ya cambian ese identificador, así que cortan los avisos sin código propio que alguien pueda olvidar. Al volver a entrar, la app suscribe el celular sin preguntar otra vez.
7. **Solo se escribe a los servicios conocidos.** La dirección la manda el celular; sin una lista, alguien con una sesión podría hacer que el servidor le escriba a una máquina interna (SSRF).
8. **Con la app a la vista** el aviso se muestra igual, en silencio, porque iPhone lo exige; la app lo quita de la bandeja cuando ella misma lo muestra.
9. **Las claves son opcionales.** Sin las tres variables `AVISOS_*` no hay avisos y todo funciona como antes. Con una sola o con claves que no son pareja, el servidor no arranca y dice cuál.

## Consecuencias

- **Positivas:**
  - El mesero se entera sin tener la app abierta, sin costo mensual ni una cuenta nueva.
  - Una sesión cerrada no deja avisos sueltos en un celular.
- **Negativas o riesgos:**
  - La entrega no está garantizada: un Android con ahorro de batería agresivo puede demorarla, y No molestar la silencia. El aviso ayuda, pero no reemplaza mirar la app.
  - En iPhone cada mesero tiene que instalar la app y aceptar el permiso.
  - ⚠ Sin probar en celulares reales: se hace en la demo, que tiene HTTPS.
  - Si se cambian las claves, cada celular vuelve a suscribirse la próxima vez que abre la app; hasta entonces no recibe avisos.
  - `web-push` suma 10 paquetes a producción, sin vulnerabilidades conocidas al 24/12/2026.
- **Qué hay que hacer ahora:** generar las claves en el servidor ([despliegue-nube.md](../../04_implementacion/despliegue-nube.md#75-avisos-de-listo-en-el-celular-386), sección 7.5) y probarlo en un Android y en un iPhone.

**Relacionado:** RF-65 · P-32 y P-33 · ADR-008 · ADR-012 · #191 · #338
