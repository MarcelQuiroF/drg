'use strict';

// Fechas y horas del negocio (America/La_Paz, #27). config/env.js fija process.env.TZ con la
// misma zona al arrancar, así que los métodos "locales" de Date (getDate, setHours, …) ya
// trabajan en la hora de Bolivia aunque el servidor o el CI estén en UTC.
//
// No usar toISOString() para sacar "el día": da la fecha en UTC, y en Bolivia desde las 20:00
// eso ya es mañana.
const AppError = require('./AppError');
const { ZONA_HORARIA } = require('../config/env');

const dosDigitos = (n) => String(n).padStart(2, '0');

// 'YYYY-MM-DD' del día local de esa fecha (por defecto, hoy)
function fechaLocal(fecha = new Date()) {
    const d = new Date(fecha);
    return `${d.getFullYear()}-${dosDigitos(d.getMonth() + 1)}-${dosDigitos(d.getDate())}`;
}

// ¿Es un día que existe, como 'YYYY-MM-DD'? Con el formato no alcanza: '2026-13-45' da una fecha inválida (500 en
// la base) y JavaScript lee '2026-02-30' como el 2 de marzo (#567).
function esDia(dia) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dia))) return false;
    const fecha = new Date(`${dia}T00:00:00Z`);
    return !Number.isNaN(fecha.getTime()) && fecha.toISOString().startsWith(String(dia));
}

function validarDia(dia) {
    if (!esDia(dia)) {
        throw new AppError(400, `Fecha inválida: "${dia}". Usa el formato AAAA-MM-DD.`);
    }
}

// Primer y último instante de un día local ('YYYY-MM-DD'). Sin "Z" al final, JavaScript lee la
// fecha en la zona del proceso (la del negocio).
function inicioDelDia(dia) {
    validarDia(dia);
    return new Date(`${dia}T00:00:00.000`);
}

function finDelDia(dia) {
    validarDia(dia);
    return new Date(`${dia}T23:59:59.999`);
}

// Cantidad de días de un rango de días locales, contando los dos extremos: del 09 al 15 son 7.
// Se cuenta por fechas y no por milisegundos (con fin a las 23:59:59.999, Math.ceil daba un día
// de más, #31). Bolivia no tiene horario de verano: todos los días duran 24 h.
function diasDelRango(inicio, fin) {
    validarDia(inicio);
    validarDia(fin);
    const UN_DIA = 24 * 60 * 60 * 1000;
    return Math.round((Date.parse(`${fin}T00:00:00Z`) - Date.parse(`${inicio}T00:00:00Z`)) / UN_DIA) + 1;
}

// 'HH:MM:SS' de la hora local de esa fecha: para las columnas TIME (hora_inicio de un préstamo) cuando
// la hora viene de afuera, como la de una operación hecha sin internet (#288)
function horaLocalDe(fecha) {
    const d = new Date(fecha);
    return `${dosDigitos(d.getHours())}:${dosDigitos(d.getMinutes())}:${dosDigitos(d.getSeconds())}`;
}

module.exports = { ZONA_HORARIA, fechaLocal, horaLocalDe, esDia, inicioDelDia, finDelDia, diasDelRango };
