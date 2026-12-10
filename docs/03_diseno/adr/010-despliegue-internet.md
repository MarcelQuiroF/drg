# ADR-010: Despliegue accesible desde internet en un servidor en la nube

- **Estado:** Aceptado (10/12/2026). El dueño aceptó que el sistema esté en internet. ⚠ Siguen pendientes con el dueño el proveedor y dominio definitivos y quién paga (ver `despliegue-nube.md`, sección 0)
- **Fecha:** 2026-12-10
- **Issue:** #162
- **Reemplaza a:** [ADR-003](003-despliegue-local.md)

## Contexto

- El ADR-003 (RNF-01) decidió que el sistema corre en una PC del local, por HTTP dentro del WiFi, y que **no se abre ningún puerto hacia internet**. La nube quedaba para la Etapa 9.
- El 09/12/2026 Marcelo decidió que el sistema (DRG), la landing y el módulo de puntos de fidelidad (Dragomonedas) viven **en la misma instancia, en un servidor en la nube**. El dueño ya expresó que quiere el sistema en internet. El dueño aceptó la propuesta (10/12/2026).
- Antes, atacar DRG exigía estar conectado al WiFi del café. Abierto a internet, el login, el cobro, el admin y la importación de Excel quedan alcanzables para cualquiera y para los bots que recorren las IP públicas.
- Lo que hay hoy en el código no está pensado para eso:
  - El login **no limita los intentos**: la CI de un empleado no es secreta y un bot puede probar contraseñas sin freno.
  - El tráfico es **HTTP**: CI, contraseña y token viajarían en claro.
  - `app.use(cors())` acepta **cualquier origen** y no hay cabeceras de seguridad.
  - Las contraseñas del seed son públicas (el repo es público).
  - El token vive en `localStorage`; hoy lo protege `escaparHTML()` y su regla de ESLint.
  - Hay datos personales (CI y teléfonos de empleados, teléfonos de clientes).
- Los ADR-004 (respaldos) y ADR-005 (cliente móvil) también suponían la PC del local.

## Opciones consideradas

1. **Seguir con la PC del local y sin internet (ADR-003).**
   - A favor: cobrar no depende de internet; sin costo mensual; sin superficie de ataque externa.
   - En contra: no permite la landing, los puntos ni consultas desde fuera; es justo lo que el dueño quiere cambiar.
2. **PC del local abierta en el router.**
   - A favor: cobrar dentro del local no depende de internet.
   - En contra: muchos proveedores en Bolivia dan IP compartida (CGNAT) y no permiten abrir puertos; si se puede, la IP cambia y hace falta DNS dinámico; expone la red del café; con la PC apagada nadie consulta.
3. **Servidor en la nube** (VPS) con dominio y HTTPS. **(elegida)**
   - A favor: IP fija, HTTPS con Let's Encrypt, no expone la red del café, disponible aunque la PC del local esté apagada, aloja las tres piezas y permite una PWA instalable (requiere HTTPS).
   - En contra: si se corta el internet del café, no se cobra; costo mensual del servidor y del dominio; hay que mantener un servidor expuesto.
4. **Dos instancias** (local para cobrar y una copia en la nube para consultas).
   - A favor: cobrar sigue sin depender de internet.
   - En contra: hay que sincronizar dos bases y resolver conflictos; mucho más trabajo y riesgo para un solo desarrollador.

## Decisión

Se elige la **opción 3: un servidor en la nube accesible desde internet**, con Docker Compose como en el ADR-003 (`db`, `backend` y `nginx`, sin puerto de PostgreSQL publicado). Reemplaza al ADR-003; la PC del local deja de ser el servidor.

- **Por qué:** es la única opción simple que da HTTPS, disponibilidad y un lugar único para el sistema, la landing y los puntos, y no expone la red del café. El costo es depender de internet para cobrar, y eso lo acepta o no el dueño.
- **Condiciones para abrir el puerto.** Mientras no estén hechas, el servidor no se publica con datos reales (se puede desarrollar y probar en local, donde `localhost` cuenta como origen seguro):
  - **S-1, límite de intentos de login:** limitar por CI y por IP, con espera creciente, en `utils/limiteDeIntentos.js` (lo reusa después la consulta anónima de saldo de la PWA).
  - **S-2, CORS y cabeceras de seguridad:** CORS solo para el dominio propio; en Nginx, CSP, HSTS, `X-Frame-Options` y `X-Content-Type-Options`.
  - **S-3, guía de despliegue:** HTTPS con dominio y Let's Encrypt, PostgreSQL solo en `localhost` del servidor, SSH solo con llave, firewall en dos capas (el del proveedor y el del sistema), actualizaciones automáticas, **cambiar las contraseñas del seed y no correr nunca el seed en producción**, respaldos cifrados fuera del servidor y el procedimiento para volver al Excel si se corta internet.
- **Efecto en otros ADR (no se editan, se avisa):**
  - **ADR-004:** el respaldo diario con `pg_dump` sigue valiendo, pero la copia ya no puede quedar en la misma máquina: va cifrada fuera del servidor. Lo aterriza S-3.
  - **ADR-005:** descartó una PWA para meseros por no tener HTTPS. Con este ADR esa opción vuelve a ser posible; no se decide aquí.
  - **ADR-002:** el frontend compilado se sirve por Nginx igual que antes; no cambia.

## Consecuencias

- **Positivas:**
  - HTTPS y un solo servidor para el sistema, la landing y los puntos.
  - El sistema no depende de la PC del local ni de su WiFi.
  - Se puede instalar la PWA de los clientes.
- **Negativas o riesgos:**
  - **Cobrar depende de internet.** Si se corta en el café, se cobra en Excel hasta que vuelva y luego se cargan los datos. ⚠ pendiente de definir con el dueño.
  - Hay un costo mensual (servidor y dominio) y alguien tiene que ser dueño de ambas cuentas. ⚠ pendiente de definir con el dueño.
  - Superficie de ataque nueva con datos personales; se controla con S-1 a S-3 y se vigila después del lanzamiento.
  - Si el dueño no acepta, se vuelve al ADR-003 y los puntos pasan a su plan B (la PWA con copia de saldos en un servicio externo).
- **Qué hay que hacer ahora:**
  - Presentar este ADR al dueño y registrar su respuesta (P-13 y la dependencia de internet). Hasta entonces el ADR queda **Propuesto** y el ADR-003 sigue siendo el que rige.
  - Crear las issues S-1, S-2 y S-3 una vez aceptado.
  - Elegir proveedor y dominio con el dueño (⚠ pendiente de definir con el dueño).
  - Actualizar RNF-01 en `requisitos.md` cuando el dueño acepte (no se toca en este PR para no afirmar una decisión que aún no toma).

**Relacionado:** RNF-01, RNF-02, RNF-05, RNF-10 · ADR-002 · ADR-003 · ADR-004 · ADR-005 · P-13 · #162
