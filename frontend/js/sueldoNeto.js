// Los descuentos los pone el servidor: un porcentaje del pago del día o un monto fijo en Bs (#335), y 0 si el
// administrador lo quitó (#331). Aquí solo se muestran y se restan del sueldo que se escribe.

// '10 %', 'Bs 12.50' o '' si no hay descuento
export function textoDescuento(porcentaje, monto) {
    if (Number(porcentaje) > 0) return Number(porcentaje) + ' %';
    return Number(monto) > 0 ? 'Bs ' + Number(monto).toFixed(2) : '';
}

// El descuento como se lee en una lista: '100 % del día', 'Bs 12.50' o '' si no hay
export function textoDescuentoDelDia(porcentaje, monto) {
    const texto = textoDescuento(porcentaje, monto);
    return texto.endsWith('%') ? texto + ' del día' : texto;
}

// ⚠ Valor de prueba (#62): se preseleccionan solo los descuentos de registros confirmados.
export function lineasDescuento(asistencias) {
    return asistencias
        .filter((a) => a.descuento_porcentual > 0 || a.descuento_monto > 0 || !a.aprobado)
        .map((a) => ({
            ...a,
            porcentaje: a.descuento_porcentual,
            monto: a.descuento_monto ?? 0,
            aceptado: a.aprobado
        }));
}

export function calcularSueldoNeto(sueldo, dias, lineas) {
    if (dias <= 0 || !Number.isFinite(sueldo) || sueldo < 0) return null;
    const aceptadas = lineas.filter((linea) => linea.aceptado);
    const porcentaje = aceptadas.reduce((suma, linea) => suma + linea.porcentaje, 0);
    const montos = aceptadas.reduce((suma, linea) => suma + Math.round((linea.monto ?? 0) * 100), 0);
    // Trabajar en centavos y redondear solo al final. Los montos fijos pueden pasar del sueldo: nunca es negativo.
    const centavos = Math.round(sueldo * 100);
    return Math.max(0, Math.round((centavos * (100 * dias - porcentaje)) / (100 * dias)) - montos) / 100;
}
