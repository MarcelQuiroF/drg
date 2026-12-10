'use strict';

// Limitador de intentos en memoria (#170, I-8 del plan de puntos). Lo usa la consulta pública del saldo
// y lo reusa el login y las firmas con CI y contraseña (S-1, #174).
//
// - Ventana fija: cada clave tiene `maximo` intentos por `ventanaMs`. El primero abre la ventana; al
//   vencer, el contador vuelve a 0. Es simple y predecible; el borde (el doble de intentos justo entre
//   dos ventanas) no importa para un límite de abuso.
// - Vive en memoria: DRG corre como UN solo proceso, así que alcanza y no hace falta una dependencia
//   ni una tabla. Si algún día corre en varios procesos, hay que moverlo a la base o a Redis.
// - Las claves se guardan como HMAC-SHA256 con un secreto que nace con el proceso y no sale de él:
//   en memoria nunca queda una IP ni un número de celular en claro (un volcado de memoria o un
//   log del objeto no los revelan), y el secreto cambia en cada reinicio.
// - La memoria está acotada: las ventanas vencidas se barren cada cierto tiempo y, si aun así se
//   llega a `maxClaves` (alguien rota IP a propósito), se descartan las más viejas.

const crypto = require('crypto');

const BARRIDO_CADA_MS = 60 * 1000;
const MAX_CLAVES = 50000;

/**
 * @param {{ maximo: number, ventanaMs: number, maxClaves?: number, ahora?: () => number }} opciones
 */
function crearLimitador({ maximo, ventanaMs, maxClaves = MAX_CLAVES, ahora = Date.now }) {
    if (!Number.isInteger(maximo) || maximo < 1 || !Number.isInteger(ventanaMs) || ventanaMs < 1) {
        throw new Error('crearLimitador: "maximo" y "ventanaMs" tienen que ser enteros positivos.');
    }
    const secreto = crypto.randomBytes(32);
    // clave HMAC → { desde: cuándo abrió la ventana, cuenta }. Un Map conserva el orden de inserción,
    // así que la primera clave es la de la ventana más vieja.
    const ventanas = new Map();
    let ultimoBarrido = ahora();

    const hmac = (partes) => crypto.createHmac('sha256', secreto).update(partes.join('\u0000')).digest('base64url');

    function barrer(t) {
        for (const [clave, ventana] of ventanas) {
            if (t - ventana.desde >= ventanaMs) ventanas.delete(clave);
        }
        // Todavía demasiadas (ataque con muchas IP): se sacan las más viejas hasta el 90 % del tope, para
        // no barrer en cada consulta mientras dure el ataque
        if (ventanas.size >= maxClaves) {
            const objetivo = Math.floor(maxClaves * 0.9);
            for (const clave of ventanas.keys()) {
                if (ventanas.size <= objetivo) break;
                ventanas.delete(clave);
            }
        }
        ultimoBarrido = t;
    }

    /**
     * Cuenta un intento. `partes` identifica al que intenta (por ejemplo [ip] o [ip, telefono]).
     * @returns {{ permitido: boolean, reintentarEnSegundos: number }}
     */
    function registrar(...partes) {
        const t = ahora();
        if (t - ultimoBarrido >= BARRIDO_CADA_MS || ventanas.size >= maxClaves) barrer(t);

        const clave = hmac(partes);
        let ventana = ventanas.get(clave);
        if (!ventana || t - ventana.desde >= ventanaMs) {
            ventana = { desde: t, cuenta: 0 };
            // Se borra y se vuelve a insertar para que quede al final del orden
            ventanas.delete(clave);
            ventanas.set(clave, ventana);
        }
        ventana.cuenta += 1;
        return {
            permitido: ventana.cuenta <= maximo,
            reintentarEnSegundos: Math.max(1, Math.ceil((ventana.desde + ventanaMs - t) / 1000))
        };
    }

    /**
     * Mira sin contar: dice si la clave ya llegó al máximo. Sirve para los límites que cuentan solo los
     * fallos (login, S-1): se consulta antes de comprobar la contraseña y se llama a `registrar` solo si falló.
     * @returns {{ permitido: boolean, reintentarEnSegundos: number }}
     */
    function consultar(...partes) {
        const t = ahora();
        const ventana = ventanas.get(hmac(partes));
        if (!ventana || t - ventana.desde >= ventanaMs || ventana.cuenta < maximo) {
            return { permitido: true, reintentarEnSegundos: 0 };
        }
        return {
            permitido: false,
            reintentarEnSegundos: Math.max(1, Math.ceil((ventana.desde + ventanaMs - t) / 1000))
        };
    }

    /** Borra el contador de una clave (por ejemplo, tras un inicio de sesión correcto). */
    function olvidar(...partes) {
        ventanas.delete(hmac(partes));
    }

    return { registrar, consultar, olvidar, reiniciar: () => ventanas.clear(), tamano: () => ventanas.size };
}

module.exports = { crearLimitador };
