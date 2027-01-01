// Lo que dice la pantalla de Reservas (#439): cada fila de la lista, las mesas del formulario y los textos de las
// ventanas. Sin DOM, para probarlo con node --test. `ahora` es la hora del servidor: el reloj de la caja puede estar mal.
import { nombreVisible } from './cliente.js';
import { textoCapacidad } from './mesasDelSalon.js';
import { diaRelativo, fechaLocalISO, horaLocal, numeroDeMesa, textoMesa } from './utils.js';

const UN_MINUTO_MS = 60_000;

// Las claves de GET /configuracion que usa la pantalla, en el orden en que las pregunta «Tiempos de reserva»
export const CLAVES_DE_TIEMPOS = ['minutos_tolerancia', 'ventana_llegada', 'ventana_bloqueo'];

/** Los tres tiempos por clave, o null si falta alguno: con un valor supuesto la pantalla podría mentir */
export function leerTiempos(configuraciones) {
    const tiempos = {};
    for (const clave of CLAVES_DE_TIEMPOS) {
        const valor = configuraciones?.find((c) => c.clave === clave)?.valor;
        if (valor === undefined || valor === null || valor === '') return null;
        tiempos[clave] = Number(valor);
    }
    return tiempos;
}

/**
 * Lo que pasa ahora con la reserva (RN-02, RN-12), con los mismos límites que el servidor.
 * @returns {{ tipo: 'apartada'|'espera', texto: string }|null}
 */
export function avisoDeHora({ estado, hora }, tiempos, ahora) {
    if (!tiempos || String(estado).toUpperCase() !== 'PENDIENTE') return null;
    const atraso = new Date(ahora) - new Date(hora);
    const tolerancia = tiempos.minutos_tolerancia * UN_MINUTO_MS;
    if (atraso > 0 && atraso <= tolerancia) {
        const hasta = horaLocal(new Date(new Date(hora).getTime() + tolerancia));
        return { tipo: 'espera', texto: `Se espera hasta las ${hasta}` };
    }
    if (atraso <= 0 && -atraso <= tiempos.ventana_llegada * UN_MINUTO_MS) {
        return { tipo: 'apartada', texto: 'Mesa ya apartada' };
    }
    return null;
}

/** El cliente en una línea principal y, debajo, su celular. Sin nombre se ve el número una sola vez */
export function datosDeCliente(cliente) {
    const nombre = nombreVisible(cliente);
    const telefono = cliente?.telefono ?? '';
    return { nombre, telefono: telefono === nombre ? '' : telefono };
}

/** Lo que queda escrito en el buscador al elegir un cliente */
export function textoDeClienteElegido(cliente) {
    const { nombre, telefono } = datosDeCliente(cliente);
    return telefono ? `${nombre} (${telefono})` : nombre;
}

export const nombreDeMesa = (reserva) => textoMesa(reserva.Mesa);

/** RF-25: se avisa que el grupo no entra, pero se puede guardar (⚠ por confirmar con el dueño) */
export function avisoDeCapacidad(personas, mesa) {
    const maxima = mesa?.cantidadMaxima;
    return maxima != null && Number(personas) > maxima ? `La mesa es para ${maxima}` : '';
}

/** Cada fila de la lista. `diaNuevo` marca dónde empieza otro día, para separarlo del anterior */
export function filasDeReservas(reservas, tiempos, ahora) {
    let diaAnterior = null;
    return reservas.map((reserva) => {
        const dia = fechaLocalISO(reserva.hora);
        const diaNuevo = diaAnterior !== null && dia !== diaAnterior;
        diaAnterior = dia;
        return {
            id: reserva.id,
            diaNuevo,
            cuando: `${diaRelativo(reserva.hora, new Date(ahora))} ${horaLocal(reserva.hora)}`,
            aviso: avisoDeHora(reserva, tiempos, ahora),
            cliente: datosDeCliente(reserva.Cliente),
            mesa: nombreDeMesa(reserva),
            personas: reserva.cantidad_personas ?? null,
            capacidad: avisoDeCapacidad(reserva.cantidad_personas, reserva.Mesa)
        };
    });
}

// Las activas de pisos activos (RN-09), más la que la reserva que se edita ya tiene, aunque esté desactivada
const mesasReservables = (mesas, porId, elegidaId) =>
    mesas.filter((m) => m.id === elegidaId || (m.activo !== false && porId.get(m.piso_id)?.activo !== false));

/**
 * Los pisos del filtro «Piso»: solo los que tienen alguna mesa para ofrecer, de abajo hacia arriba.
 * @returns {{ id: number, texto: string }[]}
 */
export function opcionesDePiso(mesas, pisos, elegidaId = null) {
    const porId = new Map(pisos.map((piso) => [piso.id, piso]));
    const conMesas = new Set(mesasReservables(mesas, porId, elegidaId).map((m) => m.piso_id));
    return pisos
        .filter((piso) => conMesas.has(piso.id))
        .sort((a, b) => a.numero - b.numero)
        .map(({ id, nombre }) => ({ id, texto: nombre }));
}

/**
 * Las mesas que se ofrecen al reservar, todas o las del piso elegido. El piso se nombra solo si se ven todos y no
 * es la planta baja (el piso de número más bajo).
 * @returns {{ id: number, texto: string }[]}
 */
export function opcionesDeMesa(mesas, pisos, elegidaId = null, pisoId = null) {
    const porId = new Map(pisos.map((piso) => [piso.id, piso]));
    const plantaBaja = Math.min(...pisos.map((piso) => piso.numero));
    return mesasReservables(mesas, porId, elegidaId)
        .filter((m) => !pisoId || m.piso_id === pisoId)
        .sort((a, b) => a.numero - b.numero)
        .map((mesa) => {
            const piso = porId.get(mesa.piso_id);
            const nombrePiso = !pisoId && piso && piso.numero !== plantaBaja ? piso.nombre : '';
            return {
                id: mesa.id,
                texto: [numeroDeMesa(mesa), nombrePiso, textoCapacidad(mesa)].filter(Boolean).join(' · ')
            };
        });
}

/**
 * El servidor nombra el tiempo inválido por su clave ("minutos_tolerancia"): en pantalla se lee la pregunta.
 * @param {Record<string, string>} preguntas  la pregunta visible de cada clave
 */
export const errorDeTiempos = (mensaje, preguntas) =>
    Object.entries(preguntas).reduce(
        (texto, [clave, pregunta]) => texto.replaceAll(`"${clave}"`, `«${pregunta}»`),
        mensaje
    );

/** La pregunta antes de cancelar (RF-28) */
export function textoCancelar(reserva, ahora) {
    const { nombre } = datosDeCliente(reserva.Cliente);
    const cuando = `${diaRelativo(reserva.hora, new Date(ahora))} ${horaLocal(reserva.hora)}`;
    return {
        titulo: `Cancelar la reserva de ${nombre}`,
        texto: `${cuando} · ${nombreDeMesa(reserva)}. La mesa queda libre para otra persona.`
    };
}
