# Datos reales para arrancar (sin el seed)

> Issue #197 · Qué hay que cargar en el servidor del negocio, en qué orden y desde dónde. El servidor se arma con la [guía de despliegue](despliegue-nube.md); en él **no se corre el seed** (#188).

Esta guía no fija ningún valor del negocio. Los que faltan van marcados como ⚠ pendiente de definir con el dueño, y las preguntas (`P-xx`) están en [`preguntas-dueno.md`](../02_requisitos/preguntas-dueno.md).

## 1. Qué queda cargado solo

`npm run db:preparar` crea las tablas y las migraciones cargan estos valores. No hay que escribirlos, solo **revisarlos con el dueño**. Correrlo otra vez no pisa lo que el administrador cambió.

| Dato | Valor inicial | Dónde se cambia | Estado |
|------|---------------|-----------------|--------|
| Tolerancia de una reserva | 30 min | *Configuración → Reservas* | Confirmado por el dueño (RN-02) |
| Cuánto antes se aparta la mesa | 60 min | *Configuración → Reservas* | Confirmado por el dueño (RN-12) |
| Separación entre dos reservas | 120 min | *Configuración → Reservas* | Confirmado por el dueño (RN-12) |
| Descuentos por atraso | desde 10 min 10 %, desde 20 min 20 %, más de 25 min 100 % | *Configuración → Descuentos de asistencia* | RN-01 |
| Descuento por falta y por permiso | 100 % y 0 % | *Configuración → Descuentos de asistencia* | P-07 |
| Cobro de los juegos | por tamaño (entrada: 10 Bs) | *Configuración → Cobro de juegos* | ⚠ pendiente de definir con el dueño (P-35) |
| Aviso de comida sin entregar | encendido | *Configuración → Cierre del día* | ⚠ pendiente de definir con el dueño (P-60) |
| Valor de una Dragomoneda | 20 Bs | *Dragomonedas → Reglas* | ⚠ pendiente de confirmar con el dueño (P-43) |
| Topes al dar Dragomonedas | 5 por número, 10 números | *Dragomonedas → Reglas* | El de 10 lo dio el dueño; el de 5 es ⚠ pendiente de confirmar (P-24) |
| Carga masiva del cajero y canje con entrada | apagados | *Dragomonedas → Reglas* | Canje con entrada: ⚠ pendiente de confirmar (P-45) |

## 2. Qué se carga, en orden

«Obligatorio» significa que sin ese dato no se puede tomar ni cobrar un pedido, o una parte del local queda sin poder usarse.

| # | Dato | ¿Obligatorio? | Desde dónde | Quién da los valores |
|---|------|---------------|-------------|----------------------|
| 1 | Primer administrador | Sí | Comando `npm run admin:crear` | Quien administra el sistema |
| 2 | Catálogo de la landing (juegos, menú y sus categorías) | Sí, el menú | Comando `npm run catalogo:cargar`, **una sola vez** | Precios: los de la landing (P-37). Zonas: ⚠ pendiente de definir con el dueño (P-38) |
| 3 | Tamaños de juego | Sí, si se cobra por tamaño | Panel: *Productos → Tamaños de juego* | Chico 7,50 Bs, Mediano 12,50 Bs y Grande 15 Bs (RF-57). Color de cada uno: ⚠ pendiente de definir con el dueño |
| 4 | Tamaño de cada juego | Sí, si se cobra por tamaño | Panel: *Productos*, editando cada juego | ⚠ pendiente de definir con el dueño (P-36) |
| 5 | Pisos | Sí | Panel: *Pisos y mesas → Pisos* | ⚠ pendiente de definir con el dueño |
| 6 | Mesas (piso, número, nombre y capacidad) | Sí | Panel: *Pisos y mesas → Mesas* | ⚠ pendiente de definir con el dueño |
| 7 | Empleados, con su rol, contraseña y horario | Sí, para que cada uno entre con su usuario | Panel: *Empleados* | ⚠ pendiente de definir con el dueño |
| 8 | Dragomonedas que hoy están en papel | No | Pantalla de la caja: *Dragomonedas* (carga masiva, como administrador) | El registro en papel del negocio |

No hace falta cargar clientes (se crean al reservar o al dar Dragomonedas) ni categorías aparte (el comando del paso 2 crea las suyas y el panel permite agregar más al editar un producto o un juego).

### Detalles que conviene saber

- **Orden de los comandos:** `db:preparar`, `admin:crear`, `catalogo:cargar`. Están en la [guía de despliegue, §5.1](despliegue-nube.md#51-crear-las-tablas-y-arrancar).
- **`catalogo:cargar` una sola vez:** compara por nombre. Si el administrador renombra un juego y el comando se repite, el juego original vuelve a aparecer.
- **Juegos sin tamaño:** el catálogo los carga así y el sistema no los presta hasta que tengan uno. Hoy el tamaño se asigna **juego por juego** y son 250: hay que reservar tiempo para eso.
- **Importar Excel** (*Importar Excel* en el panel) sirve para agregar productos y juegos **nuevos**. No se sube con él el catálogo que ya cargó el comando: la importación de juegos **no revisa nombres repetidos** y quedarían duplicados. Los juegos se importan con el nombre de un tamaño que ya exista, así que primero va el paso 3.
- **Contraseñas:** de 8 caracteres o más, distintas de la CI (RF-73).
- **Horarios:** sin el horario de un empleado, el sistema no puede calcular sus atrasos ni sus faltas.

## 3. Comprobar antes del primer día

- [ ] Los valores de la sección 1 se revisaron con el dueño.
- [ ] Todos los juegos que se prestan tienen tamaño (si se cobra por tamaño).
- [ ] Cada mesa del local aparece en la pantalla de Mesas, en su piso.
- [ ] Cada empleado entró una vez con su usuario.
- [ ] No hay datos ficticios ni usuarios del seed ([guía de despliegue, §12.1](despliegue-nube.md#121-cuentas-y-claves)).
