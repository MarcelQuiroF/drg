# ADR-017: Excepción de un permiso por empleado, por encima del rol

- **Estado:** Propuesto
- **Fecha:** 2026-12-23
- **Issue:** #331
- **Relacionado:** [ADR-008](008-rbac-permisos-por-accion.md) · RF-43, RN-10, RN-17, P-22

## Contexto

- El dueño (entrevista, 16/12/2026) quiere elegir **persona por persona** quién autoriza las asistencias, desde el panel de empleados (RF-43, RN-10).
- Con el ADR-008 los permisos dependen solo del **rol**. Dárselo a un mesero obligaba a dárselo a todos o a cambiarle el rol, que también le daría anular cobros.
- El ADMIN tiene siempre todos los permisos (RN-17).

## Opciones consideradas

1. **Una columna por permiso en `empleado`, que puede quedar vacía** (`autoriza_asistencias`: sí, no o "según su rol").
   - A favor: una columna y ninguna consulta más, porque la fila del empleado ya se lee en cada petición. Al migrar nadie gana ni pierde el permiso. Quien no tiene excepción sigue a su rol, también si le cambian el rol.
   - En contra: otro permiso configurable por persona necesita otra columna.
2. **Una casilla obligatoria (sí o no), sin mirar el rol.**
   - A favor: más simple de leer.
   - En contra: el permiso sale de la matriz de roles y hay que elegirlo en cada empleado; al pasar a un cajero a mesero, la casilla se queda marcada sin que nadie lo decida.
3. **Una tabla `empleado_permiso`** con cualquier permiso.
   - A favor: sirve para todos los permisos sin migrar.
   - En contra: una consulta más en cada petición y una pantalla más compleja, para un solo permiso que hoy se pide así.

## Decisión

Opción 1.

- `EXCEPCIONES_POR_EMPLEADO` (`config/permisos.js`) dice qué permisos admiten excepción y en qué columna. `empleadoTienePermiso(empleado, permiso)` usa la excepción si hay una y, si no, el rol. Lo usan `requierePermiso`, la lista de permisos del login y del perfil, y la firma.
- La excepción del ADMIN se ignora (RN-17).
- El alcance de la sesión se sigue aplicando después: la excepción no abre nada desde la PWA.
- Confirmar pide `asistencia.registrar` a la sesión y `asistencia.aprobar` a **quien firma**, como al abrir el día: así puede firmar en la caja alguien de cocina, que no usa la web.

## Consecuencias

- **Positivas:** el dueño lo cambia solo y vale desde la siguiente petición. La matriz de `permisos.md` sigue siendo la de los roles.
- **Negativas o riesgos:** para saber si alguien puede autorizar ya no alcanza con su rol. Código nuevo que use `tienePermiso(rol, …)` con este permiso no vería la excepción.
- **Qué hay que hacer ahora:** si se piden varios permisos por persona (por ejemplo, abrir caja, RF-22), revisar la opción 3 junto con #87.
