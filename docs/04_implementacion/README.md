# 04 · Implementación

Cómo levantar, desarrollar y desplegar el sistema. El código está en la raíz del repositorio (`backend/`, `frontend/`); aquí solo van las guías.

Qué va aquí:

- **[Guía de instalación](instalacion.md):** requisitos, variables de entorno, migraciones, datos iniciales y cómo arrancar (instalación nativa, probada en Linux y en Windows).
- **[Datos reales para arrancar](datos-iniciales.md):** qué cargar en un servidor sin el seed, en qué orden y desde dónde.
- **[Dependencias](dependencias.md):** cómo revisar y actualizar las dependencias de npm, qué hace el job *Dependencias* del CI y qué vulnerabilidades quedan sin arreglar.
- **[Despliegue en la nube](despliegue-nube.md):** servidor accesible desde internet (ADR-010): HTTPS con Nginx y Let's Encrypt, firewall en dos capas, límites de ritmo, respaldos y restauración de PostgreSQL, actualización tras un merge, y cómo servir el sistema, la landing y la PWA de puntos. Incluye la lista «antes de abrir al público».
- **[Guía de papel sin internet](guia-papel-sin-internet.md):** qué hace la caja sin internet, qué se anota en papel y cómo se carga después (ADR-016).
- **Guía de desarrollo:** estructura del código, scripts disponibles y cómo agregar un módulo nuevo.
- **Despliegue:** cómo se instala en la PC del local, respaldos y restauración.

Las convenciones de ramas, commits y PRs están en [`CONTRIBUTING.md`](../../CONTRIBUTING.md).
