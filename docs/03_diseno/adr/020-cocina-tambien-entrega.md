# ADR-020: Cocina y cafetería también marcan "Entregado", solo lo de su zona

- **Estado:** Propuesto
- **Fecha:** 2026-12-24
- **Issue:** #423
- **Relacionado:** reemplaza en parte al [ADR-012](012-pwa-del-personal.md) (en la decisión 5, "el paso a Entregado es del mesero") · [ADR-008](008-rbac-permisos-por-accion.md) · [ADR-019](019-avisos-con-la-app-minimizada.md) · RF-64, RF-65

## Contexto

- El ADR-012 separó dos funciones: cocina y cafetería preparan, y el mesero entrega.
- En la entrevista, el dueño dijo que cocina y cafetería también entregan sus productos (RF-64), y Marcelo lo confirmó el 24/12/2026. Con la separación, lo que llevaban ellos quedaba en "Listo" hasta que un mesero lo marcara, y aparecía como comida sin entregar al cerrar el día.
- El permiso `comandas.entregar` se usaba además para otras dos cosas: quién se suscribe a los avisos de "Listo" y, en la app, quién ve las dos zonas.

## Opciones consideradas

1. **Darles `comandas.entregar` y limitar la zona en el servicio.** **(elegida)**
   - A favor: es la misma acción del negocio, con el mismo permiso (ADR-008). La zona ya se revisa así al preparar, porque es un dato de la comanda y no de la ruta.
   - En contra: el permiso solo ya no dice todo: hay que saber que la zona lo recorta.
2. **Un permiso nuevo, `comandas.entregar_zona`.**
   - A favor: el catálogo distingue los dos casos.
   - En contra: dos permisos para una acción, y la ruta tendría que aceptar cualquiera de los dos.
3. **Marcar "Entregado" solo al pasar a "Listo" desde cocina.**
   - A favor: un toque menos.
   - En contra: el mesero dejaría de ver lo que tiene que llevar, y el estado diría algo que todavía no pasó.

## Decisión

1. `COCINA` y `CAFETERIA` tienen `comandas.entregar`. El mesero, el cajero y el administrador lo conservan: se suma quien puede entregar, no se reemplaza a nadie.
2. **Cada uno entrega lo de las zonas que ve.** Cocina y cafetería, solo la suya (403 `ZONA_AJENA`, también al deshacer); los demás, todas. Lo revisa el servicio con la orden ya bloqueada.
3. **Preparar sigue separado:** el mesero y el cajero no marcan "Listo". Esa parte del ADR-012 no cambia.
4. **Los avisos de "Listo" pasan a pedir `ordenes.tomar`.** Son para quien atiende las mesas. La lista de quién los recibe (ADR-019) no cambia.
5. **Si dos personas entregan lo mismo a la vez**, vale la precondición de siempre: una recibe 200 y la otra 409 `COMANDA_CAMBIO`, que la app explica como "Otra persona ya entregó".

## Consecuencias

- **Positivas:** lo marca quien lo lleva, así que el estado se pone al día antes y el aviso del cierre tiene menos falsos pendientes. Sin migración.
- **Negativas o riesgos:**
  - No queda guardado quién entregó cada producto (tampoco antes): si hay un reclamo, el sistema no lo dice.
  - Cocina puede marcar "Entregado" algo que sigue en el mostrador, y entonces el mesero deja de verlo. *Deshacer* lo corrige durante 5 segundos; después ninguna pantalla lo ofrece, igual que cuando entrega el mesero.
- **Qué hay que hacer ahora:** ⚠ qué se marca cuando se trabaja con la comanda impresa sigue pendiente de definir con el dueño (P-60).
