export const ZONAS = { COCINA: 'Cocina', CAFETERIA: 'Cafetería' };
export const ESTADOS = {
    pendiente: 'Pendiente',
    preparando: 'En preparación',
    listo: 'Listo',
    entregado: 'Entregado'
};

export function pantallas(permisos, rol) {
    if (!permisos.includes('comandas.ver') || !permisos.includes('comandas.preparar')) return [];
    // El perfil no expone la zona por separado: cocina y cafetería la llevan en el rol, y quien prepara sin ser de una
    // zona (el administrador) ve las dos. El servidor aplica la asignación en cada petición.
    return Object.hasOwn(ZONAS, rol) ? [rol] : Object.keys(ZONAS);
}

export const nombreMesa = (mesa) => mesa?.nombre || (mesa?.numero != null ? `Mesa ${mesa.numero}` : 'Sin mesa');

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

// ---- Pantallas de cocina y cafetería (#406) -------------------------------------------------

// Una pestaña por estado: qué unidades de cada línea le tocan. Lo entregado ya no se muestra.
const ESTADO_DE_PESTANA = { hacer: 'pendiente', haciendo: 'preparando', listos: 'listo' };

// ⚠ Valores de prueba, pendientes de definir con el dueño: desde cuántos minutos de espera la etiqueta pasa a naranja
// y a rojo. Se cuentan desde el pedido, porque el sistema no guarda cuándo cambió de estado cada plato.
export const MINUTOS_COLOR = { aviso: 5, atraso: 10 };

export function nivelEspera(minutos) {
    if (minutos >= MINUTOS_COLOR.atraso) return 'atraso';
    return minutos >= MINUTOS_COLOR.aviso ? 'aviso' : 'normal';
}

export const textoMinutos = (minutos) =>
    minutos < 60 ? `${minutos} min` : `${Math.floor(minutos / 60)} h ${String(minutos % 60).padStart(2, '0')} min`;

/**
 * Las comandas de una pestaña, lo más antiguo arriba. En "Haciendo" también van las líneas que ya salieron, para ver
 * cuánto falta de esa comanda. `id` es el de su primera línea: identifica la tarjeta aunque la mesa tenga varias.
 */
export function comandasDe(lineas, pestana) {
    const estado = ESTADO_DE_PESTANA[pestana];
    const enPestana = (linea) => linea[estado] > 0;
    return agruparComandas(lineas)
        .filter((tarjeta) => tarjeta.lineas.some(enPestana))
        .map((tarjeta) => ({
            ...tarjeta,
            id: tarjeta.lineas[0].id,
            lineas: tarjeta.lineas.filter((linea) => enPestana(linea) || (pestana === 'haciendo' && linea.listo > 0))
        }));
}

/**
 * Lo que falta hacer (por hacer y haciendo), sumado por producto entre todas las mesas. Las unidades con comentario
 * se cuentan igual, pero salen aparte en el detalle: "sin cebolla" no se puede perder dentro de una suma.
 */
export function totalesPorProducto(lineas) {
    const totales = new Map();
    for (const { tarjeta, linea } of agruparComandas(lineas).flatMap((tarjeta) =>
        tarjeta.lineas.map((linea) => ({ tarjeta, linea }))
    )) {
        const cantidad = linea.pendiente + linea.preparando;
        if (!cantidad) continue;
        const { id, nombre } = linea.producto;
        if (!totales.has(id)) totales.set(id, { id, nombre, cantidad: 0, mesas: new Map() });
        const total = totales.get(id);
        total.cantidad += cantidad;
        const mesa = nombreMesa(tarjeta.mesa);
        const comentario = linea.comentario || '';
        const clave = JSON.stringify([mesa, comentario]);
        const parte = total.mesas.get(clave) ?? { mesa, comentario, cantidad: 0 };
        parte.cantidad += cantidad;
        total.mesas.set(clave, parte);
    }
    // Con la misma cantidad queda primero lo que se pidió antes: sort conserva el orden de llegada
    return [...totales.values()]
        .map((total) => ({ ...total, mesas: [...total.mesas.values()] }))
        .sort((a, b) => b.cantidad - a.cantidad);
}

// Los pasos que ofrece la pantalla. Son un subconjunto de los que acepta el servidor (config/estadosComanda.js).
export const PASOS = {
    empezar: {
        desde: 'PENDIENTE',
        hacia: 'PREPARANDO',
        hecho: ['pasó a Haciendo', 'pasaron a Haciendo'],
        textos: {
            fallo: 'No se empezó',
            adelantadas: 'Otra persona ya empezó',
            resto: 'Lo demás pasó a Haciendo.'
        }
    },
    listo: {
        desde: 'PREPARANDO',
        hacia: 'LISTO',
        hecho: ['marcado listo', 'marcados listos'],
        textos: {
            fallo: 'No se marcó listo',
            adelantadas: 'Otra persona ya marcó listo',
            resto: 'Lo demás quedó listo.'
        }
    },
    volver: {
        desde: 'LISTO',
        hacia: 'PREPARANDO',
        hecho: ['volvió a Haciendo', 'volvieron a Haciendo'],
        textos: {
            fallo: 'No volvió a Haciendo',
            adelantadas: 'Otra persona ya lo devolvió',
            resto: 'Lo demás volvió a Haciendo.'
        }
    },
    // Lo llevó a la mesa quien lo preparó (#423). El mesero también lo puede marcar, desde "Por entregar"
    entregar: {
        desde: 'LISTO',
        hacia: 'ENTREGADO',
        hecho: ['entregado', 'entregados'],
        textos: {
            fallo: 'No se entregó',
            adelantadas: 'Otra persona ya entregó',
            resto: 'Lo demás quedó entregado.'
        }
    }
};

// La petición de un paso: entregar y su deshacer van por otra ruta y con otro permiso que preparar
export function peticionDe({ desde, hacia }, { id, cantidad }) {
    const ruta = `/comandas/${Number(id)}`;
    if (hacia === 'ENTREGADO') return { ruta: `${ruta}/entregar`, datos: { cantidad } };
    if (desde === 'ENTREGADO') return { ruta: `${ruta}/entregar`, datos: { cantidad, deshacer: true } };
    return { ruta: `${ruta}/preparar`, datos: { desde, hacia, cantidad } };
}

// El mismo camino al revés, para "Deshacer" lo que se acaba de tocar
export const pasoInverso = ({ desde, hacia }) => ({
    desde: hacia,
    hacia: desde,
    textos: {
        fallo: 'No se pudo deshacer',
        adelantadas: 'Otra persona ya deshizo',
        resto: 'Lo demás quedó como antes.'
    }
});

const ORDEN_DE_ESTADOS = Object.keys(ESTADOS);
const clavesDe = ({ desde, hacia }) => [desde.toLowerCase(), hacia.toLowerCase()];
const soloContadores = (linea) => Object.fromEntries(ORDEN_DE_ESTADOS.map((clave) => [clave, linea[clave]]));

// Qué se le pide mover al servidor: todas las unidades que se ven en el estado de origen. `antes` son los contadores
// de la pantalla en ese momento, para saber después si otra persona se adelantó.
export function lineasParaMover(lineas, paso) {
    const [desde] = clavesDe(paso);
    return lineas
        .filter((linea) => linea[desde] > 0)
        .map((linea) => ({
            id: linea.id,
            nombre: linea.producto.nombre,
            cantidad: linea[desde],
            antes: soloContadores(linea)
        }));
}

/**
 * Tras un 409 COMANDA_CAMBIO: ¿lo que se pidió ya lo hizo otra persona? `ahora` son los contadores del servidor.
 * Hacia adelante se suman las unidades que ya pasaron del estado de origen, porque después de marcarse listas pueden
 * haberse entregado. Hacia atrás, si algo se entregó mientras tanto, no se puede decir que "ya volvió"; y una entrega ya
 * está deshecha si esas unidades dejaron de figurar entregadas, aunque después hayan vuelto a prepararse.
 */
export function yaSeMovio(paso, { cantidad, antes }, ahora) {
    const [desde, hacia] = clavesDe(paso);
    if (desde === 'entregado') return ahora.entregado <= antes.entregado - cantidad;
    const origen = ORDEN_DE_ESTADOS.indexOf(desde);
    if (ORDEN_DE_ESTADOS.indexOf(hacia) < origen) {
        return ahora.entregado === antes.entregado && ahora[hacia] >= antes[hacia] + cantidad;
    }
    const pasadas = (contadores) =>
        ORDEN_DE_ESTADOS.slice(origen + 1).reduce((suma, clave) => suma + contadores[clave], 0);
    return pasadas(ahora) >= pasadas(antes) + cantidad;
}

/** Mueve las líneas de una comanda y separa lo que salió, lo que ya había hecho otra persona y lo que falló. */
export function moverComanda(lineas, paso, moverUna, seguir) {
    return moverLineas(lineas, moverUna, {
        seguir,
        seAdelantaron: (linea, ahora) => yaSeMovio(paso, linea, ahora),
        motivo: (linea, error) =>
            paso.desde === 'LISTO' && paso.hacia === 'PREPARANDO' && error.comanda?.entregado > linea.antes.entregado
                ? 'ya se entregó'
                : motivoDeFallo(error)
    });
}

export function textoHecho(titulo, { hecho: [uno, varios] }, hechas) {
    const unidades = hechas.reduce((suma, { cantidad }) => suma + cantidad, 0);
    return `${titulo}: ${unidades} ${unidades === 1 ? `producto ${uno}` : `productos ${varios}`}`;
}

// ---- Mover varias líneas, en cocina y al entregar (#405, #406) --------------------------------

// Con estos errores no tiene sentido seguir con las demás líneas: todas fallarían igual.
const cortaLaSerie = ({ sinConexion, estado, codigo }) =>
    Boolean(sinConexion) || estado === 401 || codigo === 'DIA_CERRADO';

function motivoDeFallo({ estado, codigo }) {
    if (codigo === 'COMANDA_CAMBIO') return 'cambió mientras tanto';
    if (estado === 404) return 'ya no está en la orden';
    return 'el sistema no pudo guardarlo';
}

/**
 * Marca varias líneas, una petición por línea: el servidor confirma cada una por separado, así que si una falla las
 * demás quedan marcadas. Van en fila y no a la vez porque el servidor bloquea la orden en cada una: a la vez solo
 * esperarían turno ocupando conexiones, y al cortarse la señal no se sabría de ninguna.
 *
 * Cada petición lleva la cantidad que se veía en pantalla. Si otra persona se adelantó, el servidor no mueve nada y
 * responde 409 COMANDA_CAMBIO con los contadores de ahora: `seAdelantaron` dice si con eso ya está hecho lo pedido.
 *
 * @param {{ id: number, nombre: string, cantidad: number }[]} lineas
 * @param {(linea: object) => Promise<{ comanda: object }>} moverUna
 * @param {{ seAdelantaron?: (linea: object, ahora: object) => boolean, motivo?: (linea: object, error: Error) => string,
 *     seguir?: () => boolean }} opciones  seguir: false si se cerró la sesión a mitad
 * @returns {Promise<{ hechas: object[], adelantadas: object[], fallidas: object[], sinConfirmar: object[],
 *     contadores: Map<number, object>, corte: Error|null }>}
 */
export async function moverLineas(
    lineas,
    moverUna,
    { seAdelantaron = () => false, motivo = (_linea, error) => motivoDeFallo(error), seguir = () => true } = {}
) {
    const resultado = {
        hechas: [],
        adelantadas: [],
        fallidas: [],
        sinConfirmar: [],
        contadores: new Map(),
        corte: null
    };
    for (const [indice, linea] of lineas.entries()) {
        if (!seguir()) break;
        try {
            const { comanda } = await moverUna(linea);
            resultado.contadores.set(linea.id, comanda);
            resultado.hechas.push(linea);
        } catch (error) {
            if (cortaLaSerie(error)) {
                resultado.corte = error;
                resultado.sinConfirmar.push(...lineas.slice(indice));
                break;
            }
            // Un 5xx puede llegar después de guardar (por ejemplo, si el proxy cortó la espera): no se afirma que falló
            if (error.estado >= 500) {
                resultado.sinConfirmar.push(linea);
                continue;
            }
            if (error.comanda) resultado.contadores.set(linea.id, error.comanda);
            if (error.comanda && seAdelantaron(linea, error.comanda)) resultado.adelantadas.push(linea);
            else resultado.fallidas.push({ ...linea, motivo: motivo(linea, error) });
        }
    }
    return resultado;
}

const nombres = (lineas) => lineas.map(({ nombre }) => nombre).join(', ');

// Qué decir cuando algo no salió como se pidió. '' si salió todo: alcanza con ver que la tarjeta se va.
export function textoResultado(titulo, { hechas, adelantadas, fallidas, sinConfirmar }, textos) {
    const partes = [];
    if (fallidas.length) {
        const detalle = fallidas.map(({ nombre, motivo }) => `${nombre} (${motivo})`).join(', ');
        partes.push(`${textos.fallo}: ${detalle}.`);
    }
    if (sinConfirmar.length) partes.push(`Sin confirmar: ${nombres(sinConfirmar)}. Revisa la lista antes de repetir.`);
    if (adelantadas.length) partes.push(`${textos.adelantadas}: ${nombres(adelantadas)}.`);
    if (partes.length && hechas.length) partes.push(textos.resto);
    return partes.length ? `${titulo}. ${partes.join(' ')}` : '';
}

// Lo que respondió el servidor de cada línea pasa a la pantalla sin esperar la próxima consulta
export const conContadores = (lineas, contadores) =>
    lineas.map((linea) => {
        const nuevos = contadores.get(linea.id);
        return nuevos ? { ...linea, cantidad: nuevos.cantidad, ...soloContadores(nuevos) } : linea;
    });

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
