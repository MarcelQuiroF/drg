'use strict';

// Guarda del seed (#188). El seed crea al ADMIN, a un cajero y a un mesero con una contraseña que
// está escrita en el repo público. Si corriera en un servidor real, cualquiera entraría como
// administrador. Por eso solo corre cuando alguien lo pide de forma explícita.
//
// Se exige una variable que hay que escribir a propósito (PERMITIR_SEED=1), en lugar de confiar
// solo en NODE_ENV=production: la guía de despliegue deja a propósito NODE_ENV sin definir (el
// servidor usa el mismo camino que el CI), así que ese chequeo solo no protegería nada.
// NODE_ENV=production lo niega siempre, aunque PERMITIR_SEED esté puesto.

// Devuelve el motivo por el que el seed NO debe correr, o null si puede correr.
// `entorno` es process.env; se recibe como argumento para poder probarlo.
function motivoParaNoCorrerSeed(entorno = process.env) {
    if (entorno.NODE_ENV === 'production') {
        return 'NODE_ENV=production: el seed tiene contraseñas públicas y no se corre en producción.';
    }
    if (entorno.PERMITIR_SEED !== '1') {
        return 'falta PERMITIR_SEED=1: el seed solo corre cuando se pide de forma explícita (desarrollo y pruebas).';
    }
    return null;
}

const AYUDA =
    'Para crear el primer administrador de un servidor real usa: npm run admin:crear\n' +
    'Para desarrollo local, agrega PERMITIR_SEED=1 a backend/.env.';

// Lanza un error con mensaje claro si el seed no puede correr.
function exigirPermisoParaSeed(entorno = process.env) {
    const motivo = motivoParaNoCorrerSeed(entorno);
    if (motivo) throw new Error(`El seed se niega a correr: ${motivo}\n${AYUDA}`);
}

module.exports = { motivoParaNoCorrerSeed, exigirPermisoParaSeed, AYUDA };
