'use strict';

/**
 * Hook `beforeUpdate` de las líneas de una orden (contenedor_producto y contenedor_juego): guarda cuándo
 * cambió por última vez la cantidad (#322). Pedir más de algo que la mesa ya tenía suma a la misma línea
 * (#124), sin fila nueva; con esta hora, la subida de la cola sin internet sabe que otro dispositivo cambió
 * la orden durante el corte (CAMBIO_DURANTE_EL_CORTE).
 *
 * `updatedAt` no sirve para eso: también lo mueven el avance de cocina, el comentario y devolver un juego.
 * Va en el modelo y no en cada servicio para que ningún camino que cambie la cantidad se lo olvide.
 * Ojo: un `Modelo.update(...)` masivo no pasa por este hook (la cantidad siempre se cambia en la instancia).
 */
function anotarCambioDeCantidad(linea) {
    if (linea.changed('cantidad')) linea.cantidad_cambiada_en = new Date();
}

module.exports = { anotarCambioDeCantidad };
