# Guía de papel: qué hacer si se corta el internet

> **Versión 0.1 · 17/12/2026 · Estado: borrador de la issue #286 (ADR-016, decisión 22).** Los puntos marcados con ⚠ están **pendientes de definir con el dueño**; mientras tanto rige el valor de prueba que se indica y que se enlaza a su pregunta en [`preguntas-dueno.md`](../02_requisitos/preguntas-dueno.md#j-modo-sin-internet).

Esta guía es para quien atiende en el local (cajero, mesero). Explica cómo seguir trabajando **en papel** cuando el sistema no responde y cómo cargar todo después, **sin duplicar nada**. Es el respaldo que rige desde ya ([ADR-010](../03_diseno/adr/010-despliegue-internet.md)) y el que sigue sirviendo cuando el "modo sin internet" de la caja ([ADR-016](../03_diseno/adr/016-modo-sin-internet.md)) no alcanza: el día no se abrió, la PC se rompió o se borraron los datos del navegador.

## 1. Cuándo se usa

Se usa el papel cuando **la caja no puede hablar con el sistema**: las pantallas no cargan, los pedidos dan error de conexión o el sistema responde "sin conexión". Antes de pasar a papel:

1. Comprobar que no es solo el WiFi del celular: probar desde la PC de caja.
2. Esperar un par de minutos y reintentar. Un corte muy corto no justifica cambiar de forma de trabajar.
3. Avisar a todo el personal que se pasa a papel, porque **la aplicación de los empleados deja de funcionar** (los meseros no pueden mandar pedidos desde el celular) y los clientes no ven sus Dragomonedas (RNF-11).

⚠ **P-48 pendiente:** no se sabe cada cuánto ni por cuánto tiempo se corta el internet en el café. Esta guía supone cortes de minutos a horas, dentro del mismo día.

⚠ **P-47 pendiente:** si el dueño pone un respaldo de datos móviles para la caja, casi todos los cortes se vuelven innecesarios de pasar a papel. Mientras no haya respaldo, rige esta guía.

## 2. Qué se sigue haciendo y qué no

| Operación | En papel |
|-----------|----------|
| Tomar órdenes y pasar la comanda a cocina y cafetería | **Sí**, con la plantilla de comanda (sección 5) |
| Prestar juegos | **Sí**, anotando la hora de salida |
| Cobrar y dar descuentos | **Sí**, con la plantilla de cuenta (sección 6) |
| Canjear o dar Dragomonedas | **No**: se anota el número del cliente (sección 8) |
| Abrir o cerrar el día | Ver sección 7 |
| Reservas, asistencia, clientes, administración | No son imprescindibles: se hacen al volver |

## 3. Qué hacer al cortarse

1. **Anotar la hora del corte** en la hoja de cuentas (arriba, con la fecha).
2. **Una hoja por mesa abierta**: copiar de la pantalla de la caja lo que ya estaba pedido, antes de que se cierre el navegador, y dejar la hoja en la mesa o con quien atiende. Si la pantalla ya no muestra la orden, preguntar a la mesa lo que pidió.
3. **No cerrar el navegador de la caja ni apagar la PC** hasta que vuelva internet: puede conservar la pantalla que ayude a reconstruir las órdenes.
4. **Una sola persona lleva la hoja de cuentas** (el cajero). Los meseros entregan sus comandas a esa persona.

## 4. Cómo se anota (reglas)

- **Un renglón por producto**, con cantidad y, si hay, el comentario ("sin hielo").
- **Los precios son los del sistema.** ⚠ Se anota el precio que se le dijo al cliente; si no lo recuerdan, se anota "?" y se completa al cargar. No se inventan precios ni promociones.
- **Anotar la hora** de cada cobro y de cada entrega o devolución de un juego.
- **Nada se tacha sin dejar rastro**: un error se anula con una raya y se escribe al lado, para poder explicarlo después.
- **Los descuentos llevan siempre su motivo** (RN-06), igual que en el sistema.
- **Una mesa, una hoja.** Si el cliente cambia de mesa, se anota en la misma hoja.

## 5. Plantilla de comanda (cocina y cafetería)

Imprimir o copiar a mano. Una comanda por zona.

```
COMANDA (papel)            Fecha: ___/___/_____   Hora: ____:____
Mesa: ______   Zona:  [ ] Cocina   [ ] Cafetería   Atiende: __________

 Cant. | Producto                         | Comentario
-------+----------------------------------+-------------------------
  ___  | ______________________________ | ________________________
  ___  | ______________________________ | ________________________
  ___  | ______________________________ | ________________________

Se entregó:  [ ] Todo   [ ] Falta: _______________________   Hora: ____:____
```

Cocina y cafetería trabajan con esta hoja como siempre trabajan con la comanda impresa (RF-15). Al volver el sistema **no se reimprime** lo que ya se sirvió: ver sección 9.

## 6. Plantilla de cuenta (una por mesa)

```
CUENTA (papel)             Fecha: ___/___/_____
Mesa: ______   Abierta a las: ____:____   Personas: ____   Cajero/a: ________

 Cant. | Producto o juego                 | Precio unit. | Subtotal
-------+----------------------------------+--------------+---------
  ___  | ______________________________ | ______       | ______
  ___  | ______________________________ | ______       | ______
  ___  | ______________________________ | ______       | ______

Juegos prestados:  Juego __________  salió ____:____  volvió ____:____
                   Juego __________  salió ____:____  volvió ____:____

Descuento: [ ] % ___   [ ] Bs ___   De: [ ] toda la cuenta  [ ] un ítem: ________
           Motivo: ____________________________________  Autoriza: ________

TOTAL: ________ Bs

Pagos:  Efectivo ______ Bs   QR ______ Bs   (cada pago con su hora ____:____)
        Pagó (nombre o número, si es una cuenta dividida): ______________
Teléfono del cliente para sus Dragomonedas (opcional, ver sección 8): ___________
```

### Cómo se cobra en papel

- **Efectivo:** se anota el monto recibido. La cuenta se da por cerrada cuando falta **0.50 Bs o menos** (RN-07), igual que en el sistema.
- **QR:** ⚠ **P-49 pendiente.** Mientras tanto, se anota como QR solo si quien cobra **confirma la transferencia en un celular con datos móviles**. Si nadie puede confirmarla, se pide efectivo. El sistema nunca verifica la transferencia: la confirma una persona.
- **Cuenta dividida:** cada persona paga un monto y se anota cada pago por separado; el sistema no divide por ítems cuando se carga en papel.
- **No se paga de más:** si el cliente da un monto mayor, se anota el monto de la cuenta y se devuelve el cambio.
- **Cambio de turno durante el corte:** ⚠ **P-51 pendiente.** Mientras tanto, lo que se cargue después queda a nombre de quien tenía la sesión abierta en la caja; por eso, **un cambio de turno se anota en la hoja** (quién cobró cada cuenta y a qué hora).

## 7. Abrir y cerrar el día

⚠ **P-50 pendiente.** Abrir y cerrar el día piden CI y contraseña, y solo el sistema puede verificarlas (RF-22). Mientras no se defina:

- **Si el día no se abrió antes del corte:** se trabaja en papel todo el corte, con las hojas de las secciones 5 y 6. Al volver, se abre el día y se carga.
- **Si el corte sigue a la hora de cerrar:** se cuenta el dinero y se anota en la hoja de cuentas, con la hora y quién contó. **El día se cierra al volver internet**, después de cargar todo.

Cerrar el día con papel sin cargar daría un resumen que no cuadra con el dinero de la caja: **no se cierra hasta cargar**.

## 8. Dragomonedas

Sin internet no se ven ni se dan puntos. ⚠ **P-52 pendiente.** Mientras tanto, no se canjea nada; en la cuenta se anota el número del cliente y, **al volver internet, se asignan** las Dragomonedas del cobro. Al cliente se le dice que se le darán después.

## 9. Al volver el internet: cómo se carga

Cargar **antes de seguir con las mesas nuevas**, para que lo de papel no se mezcle con lo nuevo.

1. **Anotar la hora en que volvió** en la hoja de cuentas.
2. **Revisar el sistema primero:** ver si hay órdenes abiertas que quedaron del corte. Los celulares del personal pudieron seguir con datos móviles y crear órdenes, aunque la caja estuviera sin internet. **No duplicar:** si la mesa ya tiene una orden, se agrega a esa orden en vez de abrir otra.
3. **Una cuenta por vez**, en este orden: primero las que ya se cobraron en papel, después las que siguen abiertas.
   1. Abrir la orden en la mesa y agregar los productos y juegos de la hoja.
   2. Aplicar los descuentos con su motivo.
   3. Cobrar con los mismos pagos que dice la hoja. Si la cuenta tiene varios pagos, registrarlos todos.
4. **Marcar la hoja** (rayar la esquina y anotar "cargada" con la hora) apenas se carga. Así, si se corta otra vez, no se carga dos veces.
5. **No reimprimir comandas** de lo que ya se sirvió: la cocina ya lo hizo. Si el sistema ofrece imprimir, no marcar esos ítems.
6. **Dragomonedas:** asignar las anotadas (sección 8).
7. **Cerrar el día** solo cuando todo esté cargado y el dinero de la hoja coincida con el del resumen del día. Si no coincide, **no se corrige en silencio**: se anota la diferencia con su causa probable y se avisa al administrador.

### Lo que cambia al cargar

- **La hora del sistema será la de la carga**, no la del cobro. Mientras no exista el modo sin internet de la caja ([ADR-016](../03_diseno/adr/016-modo-sin-internet.md)), el resumen del día muestra los cobros a la hora en que se cargaron. La hora real queda en la hoja. ⚠ Si el dueño necesita reportes por hora exacta de un día con corte, hay que decidirlo con él.
- **El precio de la hoja manda.** Si el catálogo cambió durante el corte, se carga lo que se le dijo al cliente.

## 10. Guardar las hojas

⚠ **Pendiente de definir con el dueño:** cuánto tiempo se guardan las hojas de papel después de cargarlas. Mientras tanto, se guardan hasta que el administrador confirme que el día cuadró, y no se tiran sin su permiso.

## 11. Preguntas abiertas que afectan a esta guía

| Pregunta | Por qué afecta | Valor mientras tanto |
|----------|----------------|----------------------|
| [P-47](../02_requisitos/preguntas-dueno.md#j-modo-sin-internet) Respaldo de internet para la caja | Reduce los cortes | Sin respaldo |
| P-48 Cómo se corta hoy el internet | Define cuánto papel hace falta | Minutos a horas |
| P-49 Cobrar por QR sin internet | Quién confirma la transferencia | QR solo si se confirma con datos móviles; si no, efectivo |
| P-50 Abrir o cerrar el día sin internet | Papel antes de abrir y cierre al volver | Abrir y cerrar piden internet |
| P-51 A nombre de quién queda lo cargado | Cambio de turno | De quien tenía la sesión; el cambio de turno se anota |
| P-52 Dragomonedas de un cobro sin internet | Puntos del cliente | Se anotan y se asignan al volver |

El modo sin internet de la caja ya toma órdenes, imprime la comanda, cobra y aplica descuentos (#312, #316). Falta la prueba de corte de punta a punta: hasta entonces esta guía sigue completa, como respaldo. Después se **reduce** a lo que el modo no cubre (día sin abrir, PC rota, datos del navegador borrados, Dragomonedas) y a lo que se hace si el modo falla.
