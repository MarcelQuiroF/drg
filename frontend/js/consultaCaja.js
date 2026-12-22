// La foto ya trae los importes registrados. Aquí solo se preparan textos para la consulta.
const importe = (valor) => (valor == null ? 'Sin precio' : 'Bs ' + valor);
const comentario = (fila) => (fila.comentario ? ' · ' + fila.comentario : '');

function nombreLinea(linea) {
    if (linea.tipo === 'ENTRADA') return 'Entrada';
    return linea.Producto?.nombre ?? linea.Juego?.nombre ?? 'Artículo sin nombre';
}

function textoDescuento(descuento, orden) {
    let destino = 'Orden completa';
    if (descuento.contenedor_producto_id != null || descuento.contenedor_juego_id != null) {
        const linea =
            descuento.contenedor_producto_id != null
                ? orden.productos.find((p) => p.id === descuento.contenedor_producto_id)
                : orden.juegos.find((j) => j.id === descuento.contenedor_juego_id);
        destino = linea ? nombreLinea(linea) : 'Artículo sin identificar';
    }
    const valor = Number(descuento.porcentaje) > 0 ? descuento.porcentaje + '%' : importe(descuento.monto);
    return 'Descuento · ' + destino + ' · ' + valor + comentario(descuento);
}

export function consultaFoto({ mesas, pisos, ordenes, productos, juegos }) {
    const porId = new Map(mesas.map((mesa) => [mesa.id, mesa]));
    const nombresPisos = new Map(pisos.map((piso) => [piso.id, piso.nombre]));
    const mesaDe = (mesa, numero) => {
        const piso = nombresPisos.get(mesa?.piso_id);
        return ['Mesa ' + (numero ?? mesa?.numero ?? 'sin número'), mesa?.nombre, piso].filter(Boolean).join(' · ');
    };
    const estados = { 0: 'Libre', 1: 'En uso', 3: 'Reservada' };
    const catalogo = (item) => item.nombre + ' · ' + importe(item.precio);
    const grupos = ordenes.map((orden) => ({
        titulo: mesaDe(porId.get(orden.mesa_id), orden.mesa_numero) + ' · Orden #' + orden.id,
        filas: [
            ...[...orden.productos, ...orden.juegos].map(
                (linea) =>
                    linea.cantidad +
                    ' × ' +
                    nombreLinea(linea) +
                    ' · ' +
                    importe(linea.precio_unitario) +
                    ' por unidad' +
                    comentario(linea)
            ),
            ...orden.descuentos.map((d) => textoDescuento(d, orden)),
            'Total al momento de la foto · ' + importe(orden.total),
            'Pagos registrados · ' + importe(orden.pagado)
        ]
    }));
    if (!grupos.length) grupos.push({ titulo: 'Órdenes abiertas', filas: ['No hay órdenes abiertas.'] });
    return [
        ...grupos,
        {
            titulo: 'Mesas',
            filas: mesas.map((mesa) => mesaDe(mesa) + ' · ' + (estados[mesa.estado] ?? 'Estado desconocido'))
        },
        { titulo: 'Catálogo de productos', filas: productos.map(catalogo) },
        { titulo: 'Catálogo de juegos', filas: juegos.map(catalogo) }
    ];
}
