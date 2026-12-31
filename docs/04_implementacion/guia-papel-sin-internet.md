# Guía de papel: cuando el modo sin internet no alcanza

> **Versión 0.4 · 31/12/2026 · Issues #286, #329, #65 y #453 ([ADR-016](../03_diseno/adr/016-modo-sin-internet.md), decisión 22).** Los puntos con ⚠ están **pendientes de definir con el dueño**; mientras tanto rige el valor de prueba indicado ([`preguntas-dueno.md`](../02_requisitos/preguntas-dueno.md#j-modo-sin-internet)).

Esta guía es para quien atiende en el local. Si se corta el internet, **lo primero es la caja**, no el papel: la PC de caja sigue trabajando sin conexión. El papel es para lo que ese modo no cubre.

## 1. Si se corta el internet

1. En la PC de caja, abajo aparece una franja que dice **Sin conexión**: pulsar su botón **Trabajar sin internet**. Si la pantalla quedó vacía, recargar la página y pulsarlo. **Volver a la caja** regresa a la pantalla de siempre y no borra nada.
2. Avisar al personal: **los celulares de meseros, cocina y cafetería no sirven** si dependen del WiFi del local. Los pedidos se llevan a la caja, y cocina y cafetería trabajan con la comanda impresa.
3. **No cerrar el navegador, no borrar sus datos y no apagar la PC** hasta que todo haya subido. Lo anotado sin internet está guardado solo en ese navegador.

La caja sin internet ya hace esto, y **no se anota en papel**: abrir órdenes, pedir productos, prestar juegos, cargar la entrada por persona, quitar ítems, imprimir las comandas, poner y quitar descuentos (**Descuento**), cobrar (**Cobrar**; efectivo, QR o ambos, en uno o varios pagos), cerrar una cuenta sin pago y liberar una mesa.

- **QR:** sí se acepta sin internet. ⚠ El sistema nunca verifica la transferencia: quien cobra la confirma en un celular con datos móviles; si nadie puede, se pide efectivo (prueba).
- ⚠ Todo queda a nombre de quien tenía la sesión abierta (P-51). **Un cambio de turno durante el corte se anota en papel**, con la hora.

## 2. Qué no cubre el modo

| Operación | Qué se hace |
|-----------|-------------|
| Dar Dragomonedas | Anotar el número del cliente y los puntos (sección 3) |
| Canjear Dragomonedas o quitar un canje | No se hace hasta que vuelva internet |
| Cobrar la cuenta **por ítems** | Cobrar **por monto**, calculando cada parte aparte |
| Abrir, cerrar o reabrir el día; iniciar sesión | ⚠ Se espera a que vuelva internet (P-50, sección 4) |
| Anular un cobro, mover una orden de mesa | Anotar en papel y hacerlo al volver |
| Marcar que un juego volvió | Anotar la hora en papel |
| Reservas, asistencia, clientes, administración | Se hacen al volver |

**Además, todo pasa a papel** si la caja no puede trabajar sin internet: el día no estaba abierto, la PC se rompió o se apagó sin volver a abrir, se borraron los datos del navegador o ese navegador nunca se marcó como caja (ver la sección 5).

## 3. Dragomonedas

Anotar en una hoja: fecha y hora, mesa, número del cliente y cuántos puntos. **Se cargan después, sin fecha límite.** Con el día del cobro todavía abierto se asignan desde el cobro; si el día ya se cerró, se cargan con la carga masiva o con un ajuste del administrador (RN-21).

## 4. Al volver el internet

1. Iniciar sesión si la caja lo pide y **esperar a que suba todo**: la franja deja de decir «3 cambios sin subir» (el botón **Ver** muestra cuáles son). No cargar a mano lo que se hizo en la caja: se duplicaría.
2. Si la franja dice **«1 orden por revisar»** (por ejemplo, un mesero abrió la misma mesa), avisar al administrador y pulsar **Entendido**. La resuelve el administrador en **Administración → Órdenes sin internet**.
3. Cargar lo anotado en papel (Dragomonedas, anulaciones, movimientos de mesa).
4. Cerrar el día, con el dinero que se contó en la caja. El sistema no deja hacerlo con órdenes de la caja sin resolver.

⚠ **P-50:** si el corte sigue a la hora de cerrar, se cuenta el dinero, se anota con la hora y quién contó, y el día se cierra al volver internet escribiendo **ese monto**. Si el corte es a la hora de abrir, se anota igual el dinero con que empezó la caja: es el monto inicial que pide el sistema.

## 5. Solo si la caja no sirve: todo en papel

**Una sola persona lleva la hoja de cuentas** (el cajero), con una hoja por mesa. Anotar la hora del corte y copiar lo que ya estaba pedido. Los precios son los del sistema; si no se recuerdan, se anota "?" y no se inventan.

```
COMANDA (papel)            Fecha: ___/___/_____   Hora: ____:____
Mesa: ______   Zona:  [ ] Cocina   [ ] Cafetería   Atiende: __________

 Cant. | Producto                         | Comentario
-------+----------------------------------+-------------------------
  ___  | ______________________________ | ________________________
  ___  | ______________________________ | ________________________

Se entregó:  [ ] Todo   [ ] Falta: _______________________   Hora: ____:____
```

```
CUENTA (papel)             Fecha: ___/___/_____
Mesa: ______   Abierta a las: ____:____   Personas: ____   Cajero/a: ________

 Cant. | Producto o juego                 | Precio unit. | Subtotal
-------+----------------------------------+--------------+---------
  ___  | ______________________________ | ______       | ______
  ___  | ______________________________ | ______       | ______

Juegos prestados:  Juego __________  salió ____:____  volvió ____:____
Descuento: [ ] % ___   [ ] Bs ___   De: [ ] toda la cuenta  [ ] un ítem: ________
           Motivo: ____________________________________  Autoriza: ________
TOTAL: ________ Bs
Pagos:  Efectivo ______ Bs   QR ______ Bs   (cada pago con su hora ____:____)
Celular del cliente para sus Dragomonedas (opcional): ___________
```

La cuenta se cierra cuando falta **0.50 Bs o menos** (RN-07). No se registra de más: se devuelve el cambio.

### Cómo se carga al volver

1. Revisar primero las órdenes abiertas: si la mesa ya tiene una, se agrega a esa y no se abre otra.
2. Una cuenta por vez: primero las cobradas, después las abiertas. Agregar lo pedido, aplicar los descuentos con su motivo y cobrar con los mismos pagos de la hoja. El precio de la hoja manda.
3. Marcar cada hoja como **cargada**, con la hora, apenas se carga. No reimprimir comandas de lo ya servido.
4. Cerrar el día solo cuando todo esté cargado y el dinero cuadre. Si no cuadra, el sistema avisa: se cuenta otra vez y, si sigue igual, se cierra con la diferencia y una nota, y se avisa al administrador.

El sistema guarda como hora de estos cobros la de la carga; la hora real queda en la hoja.

⚠ **Pendiente de definir con el dueño:** cuánto tiempo se guardan las hojas. Mientras tanto no se tiran sin permiso del administrador.
