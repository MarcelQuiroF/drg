// Lógica de la pantalla del mesero sin DOM (RF-65): agrupar mesas, avisos de "Listo", líneas de la
// orden y validación del descuento. El dinero lo calcula siempre el servidor; aquí solo se muestra.
export const ESTADO_MESA = { 0: 'libre', 1: 'ocupada', 3: 'reservada' };
export const TEXTO_MESA = { libre: 'Libre', ocupada: 'Ocupada', reservada: 'Reservada' };
export const ZONAS_PRODUCTO = { COCINA: 'Cocina', CAFETERIA: 'Cafetería' };

export function esMesero(permisos) {
    return ['ordenes.ver', 'ordenes.tomar', 'comandas.ver', 'comandas.entregar'].every((permiso) =>
        permisos.includes(permiso)
    );
}

export function esperaMesero(diaCerrado, fallosDeRed) {
    if (fallosDeRed > 0) return Math.min(30_000, 5000 * 2 ** (fallosDeRed - 1));
    return diaCerrado ? 15_000 : 6000;
}

export function contarPorMesa(comandas) {
    const cuentas = new Map();
    for (const { mesa, pendiente, preparando, listo } of comandas) {
        if (mesa?.id == null) continue;
        const actual = cuentas.get(mesa.id) ?? { pendiente: 0, preparando: 0, listo: 0 };
        actual.pendiente += pendiente;
        actual.preparando += preparando;
        actual.listo += listo;
        cuentas.set(mesa.id, actual);
    }
    return cuentas;
}

export function agruparMesas(pisos, mesas, ordenes, comandas) {
    const ordenPorMesa = new Map(ordenes.map((orden) => [orden.mesa_id, orden]));
    const cuentas = contarPorMesa(comandas);
    const vacias = { pendiente: 0, preparando: 0, listo: 0 };
    const armar = (mesa) => {
        const orden = ordenPorMesa.get(mesa.id);
        const estado = orden ? 'ocupada' : (ESTADO_MESA[mesa.estado] ?? 'libre');
        return { mesa, estado, ordenId: orden?.id ?? null, ...(cuentas.get(mesa.id) ?? vacias) };
    };
    const activas = mesas.filter((mesa) => mesa.activo !== false);
    const porNumero = (a, b) => a.mesa.numero - b.mesa.numero || a.mesa.id - b.mesa.id;
    const grupos = pisos
        .filter((piso) => piso.activo !== false)
        .sort((a, b) => a.numero - b.numero || a.id - b.id)
        .map((piso) => ({
            piso,
            mesas: activas
                .filter((mesa) => mesa.piso_id === piso.id)
                .map(armar)
                .sort(porNumero)
        }));
    const conPiso = new Set(pisos.map((piso) => piso.id));
    const sueltas = activas
        .filter((mesa) => !conPiso.has(mesa.piso_id))
        .map(armar)
        .sort(porNumero);
    if (sueltas.length) grupos.push({ piso: { id: null, nombre: 'Sin piso' }, mesas: sueltas });
    return grupos.filter(({ mesas: lista }) => lista.length);
}

export const nombreMesa = (mesa) => mesa?.nombre || (mesa?.numero != null ? `Mesa ${mesa.numero}` : 'Sin mesa');

export const listosPorComanda = (comandas) => new Map(comandas.map(({ id, listo }) => [id, listo]));

// Avisos de la consulta nueva contra la anterior: una línea con más unidades listas que antes.
// Sin consulta anterior no hay nada que comparar (la primera carga no avisa).
export function avisosListos(anteriores, comandas) {
    if (!anteriores) return [];
    const nuevos = [];
    for (const comanda of comandas) {
        const antes = anteriores.get(comanda.id) ?? 0;
        if (comanda.listo > antes) {
            nuevos.push({
                mesa: nombreMesa(comanda.mesa),
                producto: comanda.producto.nombre,
                cantidad: comanda.listo - antes
            });
        }
    }
    return nuevos;
}

export const textoAvisoListos = (avisos) =>
    avisos
        .map(
            ({ mesa, producto, cantidad }) =>
                `${mesa}: ${cantidad} × ${producto} ${cantidad === 1 ? 'listo' : 'listos'}`
        )
        .join(' · ');

export function lineasDeOrden(items) {
    return items.map((item) => ({
        id: item.id,
        nombre: item.Producto?.nombre ?? 'Producto',
        comentario: item.comentario || '',
        cantidad: item.cantidad,
        pendiente: item.cantidad_recibido,
        preparando: item.cantidad_preparando,
        listo: item.cantidad_terminado,
        entregado: item.cantidad_enviado,
        // Unidades que cocina ya empezó (preparando, listas o entregadas): ya no se pueden quitar.
        empezadas: item.cantidad_preparando + item.cantidad_terminado + item.cantidad_enviado
    }));
}

export const MAX_CANTIDAD_LINEA = 50;

// RF-65, #211: se puede cambiar o quitar lo que sigue Pendiente. El servidor decide de verdad
// (409 ITEM_EN_PREPARACION, ITEM_PAGADO, ORDEN_CON_DESCUENTOS); aquí solo se ocultan los botones
// que seguro fallarían. Con 1 unidad "−" no aparece: se usa "Quitar".
export function edicionDeLinea(linea) {
    return {
        puedeBajar: linea.cantidad > 1 && linea.cantidad - 1 >= linea.empezadas,
        puedeSubir: linea.cantidad < MAX_CANTIDAD_LINEA,
        puedeQuitar: linea.empezadas === 0
    };
}

export function accionesDeEntrega(linea, deshacer, ahora = Date.now()) {
    const acciones = [];
    if (linea.listo > 0) acciones.push({ texto: 'Entregar', cantidad: linea.listo, deshacer: false });
    if (deshacer?.vence > ahora && linea.entregado >= deshacer.cantidad) {
        acciones.push({ texto: 'Deshacer', cantidad: deshacer.cantidad, deshacer: true });
    }
    return acciones;
}

export const bs = (valor) => `${Number(valor ?? 0).toFixed(2)} Bs`;

export function datosDeDescuento({ tipo, valor, motivo }) {
    const numero = Number(String(valor).replace(',', '.'));
    const comentario = String(motivo).trim();
    if (!Number.isFinite(numero) || numero <= 0) return { error: 'Escribe un valor mayor que 0.' };
    if (tipo === 'porcentaje' && numero > 100) return { error: 'El porcentaje no puede pasar de 100.' };
    if (!comentario) return { error: 'El motivo es obligatorio.' };
    if (comentario.length > 255) return { error: 'El motivo puede tener hasta 255 caracteres.' };
    return { cuerpo: { [tipo === 'porcentaje' ? 'porcentaje' : 'monto']: numero, comentario } };
}
