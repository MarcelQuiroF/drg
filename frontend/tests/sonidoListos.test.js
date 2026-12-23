import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crearSonidoListos } from '../pedidos/sonidoListos.js';

function simularAudio() {
    const tonos = [];
    const contextos = [];
    class Contexto {
        state = 'suspended';
        currentTime = 5;
        constructor() {
            contextos.push(this);
        }
        async resume() {
            this.state = 'running';
        }
        createGain() {
            return { connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } };
        }
        createOscillator() {
            return {
                frequency: {},
                connect() {},
                start: (inicio) => tonos.push({ inicio }),
                stop: (fin) => (tonos.at(-1).fin = fin)
            };
        }
    }
    return { sonido: crearSonidoListos(Contexto), tonos, contextos };
}

test('antes del gesto no crea audio ni deja avisos pendientes; cada aviso emite un tono corto', async () => {
    const { sonido, tonos, contextos } = simularAudio();
    await sonido.reanudar();
    sonido.sonar();
    assert.equal(contextos.length, 0);
    await sonido.habilitar();
    await sonido.habilitar();
    assert.equal(contextos.length, 1);
    assert.deepEqual(tonos, []);
    sonido.sonar();
    assert.equal(tonos.length, 1);
    const { inicio, fin } = tonos[0];
    assert.equal(inicio, 5);
    assert.ok(fin > inicio && fin - inicio < 1);
});

test('al volver recupera el audio suspendido o interrumpido sin repetir avisos', async () => {
    const { sonido, tonos, contextos } = simularAudio();
    await sonido.habilitar();
    for (const estado of ['suspended', 'interrupted']) {
        contextos[0].state = estado;
        sonido.sonar();
        await sonido.reanudar();
        assert.equal(contextos[0].state, 'running');
        sonido.sonar();
    }
    assert.equal(tonos.length, 2);
});

test('si se rechaza la reanudación, otro gesto puede habilitar el sonido', async () => {
    const { sonido, tonos, contextos } = simularAudio();
    await sonido.habilitar();
    const [contexto] = contextos;
    contexto.state = 'suspended';
    const original = contexto.resume;
    contexto.resume = async () => {
        throw new Error('Bloqueado');
    };
    await sonido.reanudar();
    sonido.sonar();
    assert.equal(tonos.length, 0);
    contexto.resume = original;
    await sonido.habilitar();
    sonido.sonar();
    assert.equal(tonos.length, 1);
});

test('la falta de Web Audio o un fallo al generar el tono no propagan errores', async () => {
    const sinAudio = crearSonidoListos(null);
    await sinAudio.habilitar();
    sinAudio.sonar();
    const { sonido, contextos } = simularAudio();
    await sonido.habilitar();
    contextos[0].createOscillator = () => {
        throw new Error('Audio no disponible');
    };
    sonido.sonar();
});
