'use strict';

// Cookie de dispositivo (RNF-13, #303): "desde este navegador ya entró alguien del personal". Todo el local sale
// a internet por la misma IP, así que contar los fallos por IP hace que uno frene a todos. Con la cookie, los
// fallos de cada dispositivo conocido se cuentan aparte (limiteDeCredenciales.js).
//
// NO es una sesión: no dice quién es ni da permisos, y robarla solo sirve para tener un contador propio, con
// los mismos topes. Es un JWT firmado, así que no se puede inventar, y no hace falta guardar nada en la base.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const NOMBRE = 'drg_dispositivo';
const ALGORITMO = 'HS256';
// ⚠ Valor de prueba, pendiente de definir con el dueño. Se renueva en cada inicio de sesión: solo se olvida el
// dispositivo que nadie usó en ese tiempo.
const DIAS_QUE_SE_RECUERDA = 30;
const DURACION_EN_SEGUNDOS = DIAS_QUE_SE_RECUERDA * 24 * 60 * 60;

// Clave propia, derivada de JWT_SECRET: una cookie nunca sirve como token de sesión ni al revés, y no hay otro
// secreto que configurar.
const CLAVE = crypto.createHmac('sha256', process.env.JWT_SECRET).update('drg:dispositivo').digest();

function valoresDeLaCookie(cabecera) {
    return String(cabecera ?? '')
        .split(';')
        .map((parte) => parte.trim())
        .filter((parte) => parte.startsWith(`${NOMBRE}=`))
        .map((parte) => parte.slice(NOMBRE.length + 1));
}

/** El id del dispositivo, o null si no hay cookie o es falsa, alterada o vencida. */
function dispositivoDe(req) {
    for (const valor of valoresDeLaCookie(req.headers.cookie)) {
        try {
            const { dispositivo } = jwt.verify(valor, CLAVE, { algorithms: [ALGORITMO] });
            if (typeof dispositivo === 'string' && dispositivo) return dispositivo;
        } catch {
            // Se trata como un dispositivo desconocido: tiene los límites por IP
        }
    }
    return null;
}

/** De dónde viene una petición, para limitar y registrar los intentos: `{ ip, dispositivo }`. */
const origenDe = (req) => ({ ip: req.ip, dispositivo: dispositivoDe(req) });

/** Después de un inicio de sesión correcto. El que ya era conocido conserva su id y sus contadores. */
function recordarDispositivo(req, res) {
    const dispositivo = dispositivoDe(req) ?? crypto.randomUUID();
    const valor = jwt.sign({ dispositivo }, CLAVE, { algorithm: ALGORITMO, expiresIn: DURACION_EN_SEGUNDOS });
    res.cookie(NOMBRE, valor, {
        httpOnly: true, // JavaScript no la lee
        sameSite: 'strict', // otro sitio no puede hacer que se mande
        secure: req.secure, // solo por HTTPS en el servidor; en desarrollo se usa HTTP
        path: '/api/v1',
        maxAge: DURACION_EN_SEGUNDOS * 1000
    });
}

module.exports = { NOMBRE, DIAS_QUE_SE_RECUERDA, dispositivoDe, origenDe, recordarDispositivo };
