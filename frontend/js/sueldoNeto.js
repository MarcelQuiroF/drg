// El porcentaje se aplica al pago diario y lo pone el servidor, también el de faltas y permisos (0 si el
// administrador lo quitó, #331). ⚠ Valor de prueba (#62): solo se preseleccionan atrasos y faltas confirmados.
export function lineasDescuento(asistencias) {
    return asistencias
        .filter((a) => a.descuento_porcentual > 0 || !a.aprobado)
        .map((a) => ({
            ...a,
            porcentaje: a.descuento_porcentual,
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
