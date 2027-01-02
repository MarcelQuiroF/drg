import { authFetch } from '../api.js';
import { AYUDA_CELULAR, leerCelular } from '../../puntos/telefono.js';
import { generarClave } from '../puntos.js';

export function leerLista(texto) {
    return texto
        .split(/\r?\n/)
        .map((linea) => linea.trim())
        .filter(Boolean)
        .map((linea) => {
            // Un número extranjero no tiene un largo fijo: en "+54 9 11 2345 6789 +5" los puntos solo se reconocen por
            // su signo. Sin signo ni coma no se sabe dónde termina el número y se toma la línea entera: la revisión
            // lo muestra antes de aplicar, y la ayuda de la pantalla pide la coma.
            const celular = leerCelular(linea);
            const conSigno = celular?.startsWith('+') && /\s[+-]\d+$/.test(linea);
            if (celular !== null && !conSigno) return { telefono: linea, puntos: '' };
            const separada = linea.match(/^(.+?)[,;\t]\s*(.*)$/) || linea.match(/^(.+?)\s+([+-]?\d+)$/);
            return separada
                ? { telefono: separada[1].trim(), puntos: separada[2].trim() }
                : { telefono: linea, puntos: '' };
        });
}

export function armarLote(clave, { filas, lista, comunes, motivo }) {
    const entradas = [...filas.filter(({ telefono, puntos }) => telefono.trim() || puntos !== ''), ...leerLista(lista)];
    if (entradas.length < 1 || entradas.length > 50) throw new Error('Ingresa de 1 a 50 números.');
    const razon = motivo.trim();
    if (!razon || razon.length > 200) throw new Error('Ingresa un motivo de hasta 200 caracteres.');

    const vistos = new Set();
    const lineas = entradas.map((entrada, indice) => {
        const telefono = leerCelular(entrada.telefono);
        if (telefono === null) throw new Error(`Fila ${indice + 1}: ingresa ${AYUDA_CELULAR}.`);
        if (vistos.has(telefono)) throw new Error(`El número ${telefono} está repetido.`);
        vistos.add(telefono);
        const puntos = Number(comunes === '' ? entrada.puntos : comunes);
        if (!Number.isSafeInteger(puntos) || puntos === 0 || Math.abs(puntos) > 1000000) {
            throw new Error(`Ingresa un entero distinto de 0, de hasta 1 000 000 en valor absoluto, para ${telefono}.`);
        }
        return { telefono, puntos };
    });
    return { clave, motivo: razon, lineas };
}

export function calcularSaldos(lineas, saldos) {
    const saldoPorNumero = new Map(saldos.map(({ telefono, puntos }) => [telefono, puntos]));
    return lineas.map(({ telefono, puntos }) => {
        const actual = saldoPorNumero.get(telefono);
        if (!Number.isSafeInteger(actual)) throw new Error('No se recibieron todos los saldos.');
        return { telefono, actual, saldo: actual + puntos };
    });
}

// #551: el servidor rechaza el lote entero si un número queda en negativo. Se dice al revisar, con cada número
export function textoSinSaldo(saldos) {
    return saldos
        .filter(({ saldo }) => saldo < 0)
        .map(
            ({ telefono, actual, saldo }) =>
                `El número ${telefono} tiene ${actual}: no alcanza para restar ${actual - saldo}.`
        )
        .join(' ');
}

const numeros = (n) => `${n} ${n === 1 ? 'número' : 'números'}`;
export const textoAplicar = (cantidad) => (cantidad ? `Aplicar a ${numeros(cantidad)}` : 'Aplicar');
export const textoListo = (cantidad) => `Listo: ${numeros(cantidad)} ${cantidad === 1 ? 'cambiado' : 'cambiados'}`;

const SIN_CONFIRMAR = 'No sabemos si se guardó. Reintenta: no se va a aplicar dos veces.';

export const esRechazoDefinitivo = (estado) => estado >= 400 && estado < 500;

// El fragmento se reemplaza al navegar. La solicitud y su cuerpo se comparten entre las vistas.
let pendiente;

async function enviarLote(lote) {
    try {
        const res = await authFetch('/puntos/carga-masiva', {
            method: 'POST',
            body: lote.cuerpo,
            avisarSinPermiso: false
        });
        const datos = await res.json().catch(() => null);
        if (esRechazoDefinitivo(res.status)) {
            return { definitivo: true, error: datos?.message || 'La carga masiva fue rechazada.' };
        }
        if (res.ok && Array.isArray(datos?.lineas)) {
            return { definitivo: true, resultado: datos.lineas };
        }
    } catch {
        // La conexión pudo cortarse después de que el servidor guardara el lote.
    }
    return { error: SIN_CONFIRMAR };
}

async function consultarSaldos(lineas) {
    const res = await authFetch('/puntos/saldos', {
        method: 'POST',
        body: JSON.stringify({ telefonos: lineas.map(({ telefono }) => telefono) })
    });
    const datos = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(datos?.saldos)) {
        throw new Error(datos?.message || 'No se pudo consultar cuántas Dragomonedas tiene cada número.');
    }
    return calcularSaldos(lineas, datos.saldos);
}

export function initCargaMasivaPuntos() {
    const raiz = document.getElementById('carga-masiva-puntos');
    const $ = (nombre) => raiz.querySelector(`#carga-${nombre}`);
    const formulario = $('formulario');
    const { lista, comunes, motivo } = formulario.elements;
    const filas = $('filas');
    const estado = $('estado');
    const error = $('error');
    const resumen = $('resumen');
    const aplicar = $('aplicar');
    let revisado;
    let revision = 0;

    function actualizarBotones() {
        $('campos').disabled = $('revisar').disabled = Boolean(pendiente);
        aplicar.textContent = pendiente ? 'Reintentar' : textoAplicar(revisado?.lineas.length);
        aplicar.disabled = pendiente ? Boolean(pendiente.envio) : !revisado;
        $('descartar').hidden = !pendiente;
        $('descartar').disabled = Boolean(pendiente?.envio);
    }

    function invalidarRevision() {
        revision += 1;
        revisado = null;
        estado.textContent = error.textContent = '';
        resumen.hidden = true;
        actualizarBotones();
    }

    function agregarFila({ telefono = '', puntos = '' } = {}) {
        const fila = $('plantilla').content.firstElementChild.cloneNode(true);
        const numero = fila.querySelector('[name="telefono"]');
        numero.value = telefono;
        fila.querySelector('[name="puntos"]').value = puntos;
        fila.querySelector('button').addEventListener('click', () => {
            fila.remove();
            invalidarRevision();
            $('agregar').focus();
        });
        filas.append(fila);
        return numero;
    }

    function leerFormulario() {
        return {
            filas: Array.from(filas.children, (fila) => ({
                telefono: fila.querySelector('[name="telefono"]').value,
                puntos: fila.querySelector('[name="puntos"]').value
            })),
            lista: lista.value,
            comunes: comunes.value,
            motivo: motivo.value
        };
    }

    function mostrarSaldos(titulo, saldos, mostrarActual, mostrarNuevo, nuevo = 'Va a tener') {
        $('titulo-resumen').textContent = titulo;
        $('nuevo').textContent = nuevo;
        $('actual').hidden = !mostrarActual;
        $('nuevo').hidden = !mostrarNuevo;
        const cuerpo = $('saldos');
        cuerpo.replaceChildren();
        for (const { telefono, actual, saldo } of saldos) {
            const fila = cuerpo.insertRow();
            fila.insertCell().textContent = telefono;
            if (mostrarActual) fila.insertCell().textContent = actual;
            if (mostrarNuevo) fila.insertCell().textContent = saldo;
        }
        resumen.hidden = false;
    }

    async function observarEnvio(envio) {
        const respuesta = await envio;
        if (!raiz.isConnected) return;
        if (respuesta.definitivo) pendiente = null;
        actualizarBotones();
        estado.textContent = '';
        error.textContent = respuesta.error || '';
        if (respuesta.resultado) {
            formulario.reset();
            filas.replaceChildren();
            agregarFila();
            mostrarSaldos(textoListo(respuesta.resultado.length), respuesta.resultado, false, true, 'Tiene');
        }
    }

    async function revisar(lote, descartado = false) {
        const solicitud = revision;
        try {
            const saldos = await consultarSaldos(lote.lineas);
            if (solicitud !== revision || !raiz.isConnected) return;
            const sinSaldo = descartado ? '' : textoSinSaldo(saldos);
            if (!descartado) {
                revisado = sinSaldo ? null : lote;
                estado.textContent = '';
                error.textContent = sinSaldo && `${sinSaldo} Corrige esas líneas y revisa otra vez.`;
            }
            mostrarSaldos(
                descartado || sinSaldo ? 'Lo que tiene cada número' : 'Revisa antes de aplicar',
                saldos,
                true,
                !descartado && !sinSaldo
            );
            actualizarBotones();
        } catch (fallo) {
            if (solicitud !== revision || !raiz.isConnected) return;
            if (!descartado) estado.textContent = '';
            error.textContent = fallo.message;
        }
    }

    $('agregar').addEventListener('click', () => {
        invalidarRevision();
        agregarFila().focus();
    });
    formulario.addEventListener('input', invalidarRevision);
    formulario.addEventListener('submit', (evento) => {
        evento.preventDefault();
        if (pendiente) return;
        invalidarRevision();
        try {
            const lote = armarLote(generarClave(), leerFormulario());
            estado.textContent = 'Consultando cuántas tiene cada número…';
            void revisar(lote);
        } catch (fallo) {
            error.textContent = fallo.message;
        }
    });
    aplicar.addEventListener('click', () => {
        if (aplicar.disabled) return;
        pendiente ??= { cuerpo: JSON.stringify(revisado), formulario: leerFormulario() };
        const lote = pendiente;
        revisado = null;
        error.textContent = '';
        estado.textContent = 'Aplicando…';
        lote.envio = enviarLote(lote).then((respuesta) => {
            if (!respuesta.definitivo) lote.envio = null;
            return respuesta;
        });
        actualizarBotones();
        void observarEnvio(lote.envio);
    });
    $('descartar').addEventListener('click', () => {
        if (!pendiente || pendiente.envio) return;
        const lote = JSON.parse(pendiente.cuerpo);
        pendiente = null;
        invalidarRevision();
        estado.textContent = 'No sabemos si se guardó. Revisa cuántas tiene cada número antes de repetirlo.';
        void revisar(lote, true);
    });

    if (pendiente) {
        const borrador = pendiente.formulario;
        lista.value = borrador.lista;
        comunes.value = borrador.comunes;
        motivo.value = borrador.motivo;
        borrador.filas.forEach(agregarFila);
        if (pendiente.envio) {
            estado.textContent = 'Aplicando…';
            void observarEnvio(pendiente.envio);
        } else {
            error.textContent = SIN_CONFIRMAR;
        }
    } else {
        agregarFila();
    }
    actualizarBotones();
}
