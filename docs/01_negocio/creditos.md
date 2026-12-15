# Créditos y autoría

## Origen del proyecto

DRG – Mesa Dragón **empezó como un proyecto universitario en equipo** en la Universidad Católica Boliviana "San Pablo", Unidad Académica Regional Tarija (carrera de Ingeniería de Sistemas), entre 2025 y 2026. Se desarrolló para un negocio real, Mesa Dragón Café Lúdico, a lo largo de varias materias:

| Periodo | Materia | Trabajo principal |
|---------|---------|-------------------|
| 2.º semestre 2025 | SIS-225 Sistemas de Información | Entrevistas con el dueño, requerimientos y casos de uso |
| 2.º semestre 2025 | Tecnologías Web 1 | Primera versión del backend (API REST) |
| 1.er semestre 2026 | SIS-226 Sistemas de Soporte a las Decisiones | Data Warehouse y tableros en Power BI (fuera del alcance de la entrega) |
| 1.er semestre 2026 | Tecnologías Web 2 | Sistema web completo y video de presentación |

Desde noviembre de 2026, **Marcelo Quiroga continúa el proyecto en solitario** para corregirlo, completarlo y entregarlo al negocio.

## Equipo original

| Integrante | Aporte |
|------------|--------|
| **Marcelo Gabriel Quiroga Fernandez** | **Backend** completo (API REST, base de datos y lógica de negocio), **Data Warehouse / Power BI** y documentación |
| **Alex Ricardo Quispe Estrada** | **Frontend**: la mayor parte del diseño y de la interfaz. Por falta de tiempo, al final del proyecto se agregaron pantallas improvisadas sobre su diseño; por eso el estilo actual no es uniforme |
| **Mateo Nair Caba Mercado** | **App Android** para meseros, compatible con la API (su código fuente se perdió) y documentación |
| **Rolando Antonio Cuellar Cassab** | Se sumó en la etapa de Data Warehouse / Power BI; apoyo en las presentaciones de avance |

**La landing pública** (la página con el catálogo de juegos y el menú del café) es obra de Alex Ricardo Quispe Estrada, hecha en su propio repositorio (`MesaDragonLP`). Desde diciembre de 2026 entra a este repositorio, en la carpeta `landing/`, **conservando sus commits** (ADR-013), y Alex sigue figurando como su autor. Marcelo tiene su permiso y el del dueño para integrarla.

Los requerimientos, los casos de uso y los documentos de las materias los armaron en conjunto Alex, Mateo y Marcelo.

## Continuación en solitario (desde noviembre de 2026)

A cargo de **Marcelo Quiroga**:

- Análisis técnico completo del sistema y corrección de errores.
- Pruebas automáticas, integración continua y documentación del repositorio.
- Migración gradual a TypeScript.
- Funcionalidades pendientes validadas con el negocio.
- Nueva app móvil para meseros, hecha desde cero (no se usa la app Android original como base).
- Despliegue en el local y entrega al dueño.

El historial de este trabajo se puede seguir en las issues, los pull requests y los milestones del repositorio.

## Cómo describir el proyecto (CV, entrevistas, constancia)

Se describe con precisión qué hizo cada quien: es lo justo con el equipo, y en una entrevista una descripción exacta resiste cualquier pregunta.

**Hoy (mientras el trabajo en solitario está en curso):**

> Desarrollé el backend (API REST con Node.js, Express, Sequelize y PostgreSQL) de un sistema de gestión para un café con juegos de mesa de Tarija, en un proyecto universitario de un equipo de cuatro personas (UCB, 2025–2026). Actualmente lo continúo en solitario para corregirlo, completarlo y entregarlo al negocio.

**Al terminar la entrega** (ajustar con lo que realmente se haya hecho):

> Desarrollé el backend de un sistema de gestión para un café con juegos de mesa de Tarija (proyecto universitario en equipo, UCB, 2025–2026). Después lo continué en solitario: validé el alcance con el dueño, corregí errores críticos de cobro y seguridad, agregué pruebas automáticas e integración continua, migré el código a TypeScript y lo puse en producción en el local.

**Para la constancia del negocio:** describir solo el trabajo de la continuación y de la entrega, que es el que el dueño puede certificar (fechas, qué se instaló y qué se capacitó). Se redacta en la Etapa 7 (`docs/06_proyecto/`).
