'use strict';

// Protecciones de la ruta pública /publico/puntos (#170; plan de puntos §7). Es la única ruta de DRG
// sin sesión que lee datos de clientes, así que se cuida aparte. Orden en la ruta:
//   cabeceras → límite por IP → exige JSON → lee el cuerpo (128 bytes) → límite por IP y número → consulta
// El límite por IP va ANTES de leer el cuerpo: así quien manda basura también gasta su cuota.
const express = require('express');
const { crearLimitador } = require('../utils/limiteDeIntentos');
const { leerTelefonoPublico } = require('../services/puntosPublicoService');
const { errorConEstado } = require('../utils/orderUtils');

// ⚠ Valores técnicos de prueba (plan §7), no reglas del negocio
const VENTANA_MS = 60 * 1000;
const MAX_POR_IP = 30;
const MAX_POR_IP_Y_NUMERO = 6;
const MAX_BYTES_CUERPO = 128;

const limitePorIp = crearLimitador({ maximo: MAX_POR_IP, ventanaMs: VENTANA_MS });
const limitePorIpYNumero = crearLimitador({ maximo: MAX_POR_IP_Y_NUMERO, ventanaMs: VENTANA_MS });

// Lo que el navegador no debe guardar ni regalar: el saldo no se cachea y la URL de la PWA no viaja
// en el Referer a otros sitios
function cabeceras(req, res, next) {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    next();
}

function demasiadasConsultas(res, reintentarEnSegundos) {
    res.set('Retry-After', String(reintentarEnSegundos));
    const error = errorConEstado(429, 'Demasiadas consultas. Intenta de nuevo en un minuto.');
    error.datos = { codigo: 'DEMASIADAS_CONSULTAS' };
    return error;
}

// req.ip es la IP real solo si app.js tiene `trust proxy` limitado al Nginx local; si no, valdría
// la IP de Nginx para todos o, peor, la que el cliente escriba en X-Forwarded-For.
function limitarPorIp(req, res, next) {
    const { permitido, reintentarEnSegundos } = limitePorIp.registrar(req.ip);
    next(permitido ? undefined : demasiadasConsultas(res, reintentarEnSegundos));
}

function exigirJson(req, res, next) {
    if (!req.is('application/json')) {
        return next(errorConEstado(415, 'La consulta tiene que enviarse como JSON (Content-Type: application/json).'));
    }
    next();
}

const leerCuerpo = express.json({ limit: MAX_BYTES_CUERPO, strict: true });

// Valida el número (400) y cuenta la consulta de esa IP a ese número. Deja el número normalizado en
// req.telefono para el controlador.
function limitarPorNumero(req, res, next) {
    try {
        req.telefono = leerTelefonoPublico(req.body?.telefono);
    } catch (error) {
        return next(error);
    }
    const { permitido, reintentarEnSegundos } = limitePorIpYNumero.registrar(req.ip, req.telefono);
    next(permitido ? undefined : demasiadasConsultas(res, reintentarEnSegundos));
}

// Solo para las pruebas: cada una empieza sin consultas previas
function reiniciarLimites() {
    limitePorIp.reiniciar();
    limitePorIpYNumero.reiniciar();
}

module.exports = {
    cabeceras,
    limitarPorIp,
    exigirJson,
    leerCuerpo,
    limitarPorNumero,
    reiniciarLimites,
    LIMITES: { MAX_POR_IP, MAX_POR_IP_Y_NUMERO, MAX_BYTES_CUERPO, VENTANA_MS }
};
