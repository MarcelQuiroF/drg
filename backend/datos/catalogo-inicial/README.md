# Catálogo inicial (#217)

Los juegos y el menú de la landing de Alex, listos para cargar en la base con `npm run catalogo:cargar` (decisión D6 de #213, [ADR-013](../../../docs/03_diseno/adr/013-landing-en-el-repo.md)).

| Archivo | Qué es |
|---------|--------|
| `juegos.json` | 250 juegos: nombre, foto (`/juegos/<archivo>`), jugadores, tiempos, dificultad, edad mínima, géneros y descripción |
| `productos.json` | 29 productos del menú: nombre (con la variante si la tiene), categoría, zona, precio y descripción |
| `LIMPIEZA.md` | Cada corrección hecha a los datos del Excel, en tablas, para revisar con Alex |

## De dónde salen

Los genera `backend/scripts/convertirCatalogoLanding.js` a partir de `landing/public/Juegos.xlsx` y `landing/public/Menu.xlsx`. **No se editan a mano**: una prueba (`tests/catalogo/cargaInicial.test.js`) vuelve a correr la conversión y falla si los JSON no coinciden.

Para regenerarlos (por ejemplo, si Alex corrige el Excel):

```bash
cd backend
node scripts/convertirCatalogoLanding.js
cd .. && npm run format     # deja los JSON con el formato de Prettier
```

Si el Excel trae un género, una categoría del menú o un nombre repetido que el script no conoce, la conversión se detiene y dice qué fila es. Se agrega al mapa del script (`GENEROS`, `CATEGORIAS_MENU` o `NOMBRES_MENU`) y se vuelve a correr. Así ninguna corrección queda sin revisar.

## Cómo se cargan

Ver [la guía de instalación](../../../docs/04_implementacion/instalacion.md) (sección 4) y [la de despliegue](../../../docs/04_implementacion/despliegue-nube.md) (sección 5.1). En resumen: agrega lo que falta por nombre, sin distinguir mayúsculas ni tildes, no pisa lo que ya existe y deja los juegos sin tamaño.

## Valores de prueba

⚠ Pendientes de definir con el dueño:

- **Precios del menú (P-37):** son los de la landing y pasan a ser lo que cobra el POS.
- **Zona de cada categoría (P-38):** Pizzas y Otros van a `COCINA`; Bebidas, Frappes y Cafés, a `CAFETERIA`.
- **Tamaño de cada juego (P-36):** no se carga; lo asigna el admin en el panel.
