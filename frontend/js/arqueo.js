// Arqueo de la caja en la pantalla del día (#65, RF-23): qué se manda al cerrar y qué se muestra después.
// Sin DOM, para probarlo con node --test. Las cuentas las hace el servidor; aquí solo se muestran.

import { horaLocal, textoDinero as bs, textoMesa } from './utils.js';

// 'Faltan Bs 5.00', 'Sobran Bs 5.00' o 'Sin diferencia'
export function textoDiferencia(diferencia) {
    if (diferencia === null || diferencia === undefined) return 'No se puede calcular';
    if (diferencia === 0) return 'Sin diferencia';
    return `${diferencia < 0 ? 'Faltan' : 'Sobran'} ${bs(Math.abs(diferencia))}`;
}

// Las filas [nombre, valor] del día cerrado. Los cierres de antes de #65 no tienen `caja`.
export function filasDelCierre({ resumen, monto_inicial: montoInicial }) {
    const filas = [
        ['Órdenes cobradas', resumen.ordenes],
        ['Total cobrado', bs(resumen.ingresos)],
        [`Descuentos (${resumen.descuentos?.cantidad ?? 0})`, bs(resumen.descuentos?.monto)]
    ];
    // #36: lo que se aceptó por la tolerancia de 0.50 Bs (RN-07); los resúmenes anteriores no lo tienen
    if (resumen.redondeo > 0) filas.push(['Redondeo', bs(resumen.redondeo)]);

    const { caja } = resumen;
    if (caja) filas.push(['Monto inicial', caja.esperado === null ? 'No se anotó' : bs(montoInicial)]);
    filas.push(['Cobrado en efectivo', bs(resumen.efectivo)]);
    if (caja) {
        if (caja.esperado !== null) filas.push(['Debería haber en caja', bs(caja.esperado)]);
        filas.push(['Contado', bs(caja.contado)], ['Diferencia', textoDiferencia(caja.diferencia)]);
        if (caja.nota) filas.push(['Nota del arqueo', caja.nota]);
    }
    filas.push(['Dinero entrante a la cuenta (QR)', bs(resumen.qr)]);
    return filas;
}

// En un día reabierto se cuenta todo otra vez: recuerda lo contado en el último cierre que se deshizo, por si
// ese dinero ya se guardó aparte. '' si no hubo, o si ese cierre es de antes de #65.
export function textoConteoAnterior(reaperturas = []) {
    const contado = reaperturas.at(-1)?.resumen_anterior?.caja?.contado;
    if (contado === null || contado === undefined) return '';
    return `En el cierre anterior se contaron ${bs(contado)}. Cuenta todo el dinero del día, también el que ya se guardó aparte.`;
}

// Una fila del aviso de llegadas sin confirmar (#331): 'Ana Pérez · 17:05' o 'Ana Pérez · Tiene permiso'
export function textoSinConfirmar({ empleado, estado, fecha_hora_llegada: llegada }) {
    return `${empleado.nombre} · ${estado === 'PERMISO' ? 'Tiene permiso' : horaLocal(llegada)}`;
}

// El título y la salida del aviso de comida sin entregar (#346), que cuenta unidades y no líneas
export function textosSinEntregar(comida) {
    const unidades = comida.reduce((suma, { cantidad }) => suma + cantidad, 0);
    return unidades === 1
        ? ['Quedó 1 producto sin entregar', 'Márcalo en la app del personal o cierra así.']
        : [`Quedaron ${unidades} productos sin entregar`, 'Márcalos en la app del personal o cierra así.'];
}

// Una fila del aviso de comida sin entregar (#346): '2 × Nachos · Mesa 1 (Ventana) · orden 51'
export function textoSinEntregar({ cantidad, producto, mesa, orden_id }) {
    return `${cantidad} × ${producto.nombre} · ${textoMesa(mesa)} · orden ${orden_id}`;
}

/**
 * Qué avisos del servidor aceptó quien cierra. Se guardan aquí y no se deducen de qué botón se ve: con varios
 * avisos seguidos, al mostrar el segundo se escondía el botón del primero, el dato se perdía y el primer
 * aviso volvía a salir sin fin.
 */
export function crearAvisos() {
    let sinConfirmar = false;
    let sinEntregar = false;
    let diferencia = false;
    return {
        aceptarSinConfirmar() {
            sinConfirmar = true;
        },
        aceptarSinEntregar() {
            sinEntregar = true;
        },
        aceptarDiferencia() {
            diferencia = true;
        },
        // Se acepta la diferencia de ESE conteo: con otro monto, el servidor vuelve a comparar
        olvidarDiferencia() {
            diferencia = false;
        },
        olvidar() {
            sinConfirmar = false;
            sinEntregar = false;
            diferencia = false;
        },
        // Lo que se agrega al cuerpo de POST /jornadas/actual/cerrar
        cuerpo(nota = '') {
            return {
                ...(sinConfirmar && { cerrar_sin_confirmar: true }),
                ...(sinEntregar && { cerrar_sin_entregar: true }),
                ...(diferencia && { aceptar_diferencia: true, nota_arqueo: nota.trim() })
            };
        }
    };
}
