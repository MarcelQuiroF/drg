export const ZONAS = { COCINA: 'Cocina', CAFETERIA: 'Cafetería' };
export const ESTADOS = {
    pendiente: 'Pendiente',
    preparando: 'En preparación',
    listo: 'Listo',
    entregado: 'Entregado'
};

export function pantallas(permisos, rol) {
    if (!permisos.includes('comandas.ver') || !permisos.includes('comandas.preparar')) return [];
    // El perfil no expone la zona por separado. El servidor aplica la asignación en cada petición.
    if (permisos.includes('comandas.entregar')) return Object.keys(ZONAS);
    return Object.hasOwn(ZONAS, rol) ? [rol] : [];
}

export function agruparComandas(comandas) {
    const tarjetas = new Map();
    for (const linea of [...comandas].sort((a, b) => new Date(a.pedido_en) - new Date(b.pedido_en) || a.id - b.id)) {
        const hora = new Date(linea.pedido_en);
        const clave = JSON.stringify([linea.mesa?.id, linea.orden_id, hora.getTime()]);
        if (!tarjetas.has(clave)) {
            tarjetas.set(clave, { mesa: linea.mesa, hora, pagada: linea.orden_pagada, lineas: [] });
        }
        tarjetas.get(clave).lineas.push(linea);
    }
    return [...tarjetas.values()];
}

export function minutosEspera(hora, ahora = Date.now()) {
    return Math.max(0, Math.floor((ahora - new Date(hora)) / 60_000));
}

export function accionesDe(linea, deshacer, ahora = Date.now()) {
    const acciones = [];
    if (linea.pendiente > 0) {
        acciones.push({ texto: 'Empezar', desde: 'PENDIENTE', hacia: 'PREPARANDO', cantidad: linea.pendiente });
    }
    if (linea.preparando > 0) {
        acciones.push({ texto: 'Listo', desde: 'PREPARANDO', hacia: 'LISTO', cantidad: linea.preparando });
    }
    if (linea.pendiente > 0) {
        acciones.push({ texto: 'Listo', desde: 'PENDIENTE', hacia: 'LISTO', cantidad: linea.pendiente });
    }
    if (deshacer?.vence > ahora && linea[deshacer.desde.toLowerCase()] >= deshacer.cantidad) {
        const { desde, hacia, cantidad } = deshacer;
        acciones.push({ texto: 'Deshacer', desde, hacia, cantidad });
    }
    return acciones;
}

export function pasoDeshacer({ hacia, cantidad }, vence) {
    return { desde: hacia, hacia: hacia === 'LISTO' ? 'PREPARANDO' : 'PENDIENTE', cantidad, vence };
}

export function esperaConsulta(diaCerrado, fallosDeRed) {
    if (fallosDeRed > 0) return Math.min(30_000, 5000 * 2 ** (fallosDeRed - 1));
    return diaCerrado ? 15_000 : 4000;
}

export function crearAviso(mostrar) {
    let vencimiento;
    return (mensaje, duracion) => {
        clearTimeout(vencimiento);
        mostrar(mensaje);
        if (duracion) vencimiento = setTimeout(() => mostrar(''), duracion);
    };
}
