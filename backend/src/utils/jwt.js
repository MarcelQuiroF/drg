const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_EXPIRATION = process.env.JWT_EXPIRATION || '8h';

function generateToken(payload) {
    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRATION });
    return token;
}

// Devuelve { payload } si el token es válido, o { payload: null, vencido } si no lo es, para que
// el middleware pueda decir "la sesión venció" en lugar de "token inválido" (#26).
function verifyToken(token) {
    try {
        return { payload: jwt.verify(token, JWT_SECRET), vencido: false };
    } catch (error) {
        return { payload: null, vencido: error.name === 'TokenExpiredError' };
    }
}

// #288 (ADR-016, decisión 9): el lote de la cola sin internet trae la sesión que estaba abierta en la caja
// durante el corte, solo para saber a nombre de quién queda lo hecho. Se verifica la firma (que la emitió
// este servidor y nadie la cambió), aunque haya vencido: el corte puede durar más que la sesión. NUNCA se
// usa para autorizar: quien sube el lote necesita su propia sesión vigente.
function firmanteDeSesion(token) {
    if (typeof token !== 'string' || token.length === 0) return null;
    try {
        return jwt.verify(token, JWT_SECRET, { ignoreExpiration: true });
    } catch {
        return null;
    }
}

module.exports = {
    generateToken,
    verifyToken,
    firmanteDeSesion
};
