// ⚠ Valores de prueba (#62). El porcentaje se aplica al pago diario. Faltas y permisos
// equivalen a un día. Solo se preseleccionan atrasos y faltas confirmados.
export function lineasDescuento(asistencias) {
    return asistencias
        .filter((a) => a.estado !== 'PRESENTE' || a.descuento_porcentual > 0 || !a.aprobado)
        .map((a) => ({
            ...a,
            porcentaje: a.estado === 'PRESENTE' ? a.descuento_porcentual : 100,
            aceptado: a.aprobado && a.estado !== 'PERMISO'
        }));
}

export function calcularSueldoNeto(sueldo, dias, lineas) {
    if (dias <= 0 || !Number.isFinite(sueldo) || sueldo < 0) return null;
    const porcentaje = lineas.reduce((suma, linea) => suma + (linea.aceptado ? linea.porcentaje : 0), 0);
    // Trabajar en centavos y redondear solo al final.
    const centavos = Math.round(sueldo * 100);
    return Math.round((centavos * (100 * dias - porcentaje)) / (100 * dias)) / 100;
}
