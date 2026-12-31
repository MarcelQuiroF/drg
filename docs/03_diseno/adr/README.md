# Registro de decisiones de arquitectura (ADR)

Qué es un ADR y cómo se escribe: ver [`../README.md`](../README.md#adr-architecture-decision-record). Plantilla: [`000-plantilla.md`](000-plantilla.md).

| ADR | Decisión | Estado |
|-----|----------|--------|
| [001](001-migracion-typescript.md) | Migración gradual del backend a TypeScript | Aceptado |
| [002](002-frontend-vanilla-vite.md) | Frontend en JavaScript vanilla con Vite, sin framework | Aceptado |
| [003](003-despliegue-local.md) | Despliegue en la PC local del café con Docker Compose | Reemplazado por ADR-010 |
| [004](004-respaldos.md) | Respaldos con `pg_dump` diario y copia fuera de la PC | Aceptado |
| [005](005-cliente-movil.md) | Cliente móvil para meseros con React Native + Expo | Reemplazado por ADR-012 |
| [006](006-impresion-comandas.md) | Impresión de comandas desde el servidor local | Aceptado |
| [007](007-precios-juegos-por-tamano.md) | Precios de juegos por tamaño y precio cobrado en la orden | Aceptado, en parte reemplazado por ADR-014 |
| [008](008-rbac-permisos-por-accion.md) | Control de acceso por roles con permisos por acción (RBAC) | Aceptado |
| [009](009-cobro-por-persona.md) | Cobro por persona con un solo flujo de pago | Aceptado |
| [010](010-despliegue-internet.md) | Despliegue accesible desde internet en un servidor en la nube (reemplaza al ADR-003) | Aceptado |
| [011](011-historial-de-puntos.md) | Historial de movimientos de puntos (Dragomonedas) y asignación fuera del cobro | Aceptado |
| [012](012-pwa-del-personal.md) | PWA del personal para meseros, cocina y cafetería (reemplaza al ADR-005) | Aceptado |
| [013](013-landing-en-el-repo.md) | La landing entra al repo como un proyecto aparte, se publica en Cloudflare Pages y lee el catálogo del sistema | Aceptado, en parte reemplazado por ADR-021 |
| [014](014-configuracion-y-entrada-por-persona.md) | Configuración tipada del local y entrada por persona (modo por tamaño o entrada, en parte reemplaza al ADR-007) | Aceptado |
| [015](015-canje-y-descuento-por-item.md) | Canje de Dragomonedas como descuento y descuento por ítem con un cálculo único del total | Aceptado |
| [016](016-modo-sin-internet.md) | Modo sin internet de la caja: cola de operaciones en el navegador y sincronización idempotente con el servidor, con papel de respaldo | Aceptado |
| [017](017-permiso-por-empleado.md) | Excepción de un permiso por empleado, por encima del rol (autorizar asistencias) | Aceptado |
| [018](018-valor-de-la-dragomoneda.md) | Valor de una Dragomoneda en Bs y descuento del canje calculado por el servidor (completa el ADR-015) | Aceptado |
| [019](019-avisos-con-la-app-minimizada.md) | Avisos de "Listo" con la app minimizada o el celular bloqueado, con Web Push y claves propias (completa el ADR-012) | Aceptado |
| [020](020-cocina-tambien-entrega.md) | Cocina y cafetería también marcan "Entregado", solo lo de su zona (en parte reemplaza al ADR-012) | Aceptado |
| [021](021-landing-en-el-servidor.md) | La landing se publica en el mismo servidor que el sistema, con el proxy de Cloudflare delante (en parte reemplaza al ADR-013) | Propuesto |

Los ADR 001 a 008 se escribieron en la issue #10, uno por PR, y Marcelo los aprobó el 25/11/2026 (#91). Un ADR nuevo entra como **Propuesto**. Cuando Marcelo lo aprueba en la revisión del PR, el estado se cambia a **Aceptado** (en el ADR y en esta tabla) antes del merge.

Si una decisión cambia, no se edita el ADR aceptado: se escribe uno nuevo y el viejo pasa a **Reemplazado por ADR-00x**.
