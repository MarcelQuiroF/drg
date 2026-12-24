import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avisoDeInicio, problemasDeRespaldo, resumenDeRespaldo, tamanoLegible } from '../js/modules/adminRespaldos.js';

const alDia = {
    configurado: true,
    ultimo: {
        archivo: 'drg-20261224-041500.dump',
        fecha: '2026-12-24T01:15:00.000Z',
        origen: 'CIERRE',
        tamano: 2_621_440,
        copia_externa: { estado: 'SUBIDA' }
    },
    atrasado: false,
    guardados: 3,
    copia_externa_configurada: true,
    ultima_copia_externa: '2026-12-24T01:15:00.000Z',
    ultimo_error: null
};

test('con todo al día muestra la fecha de Bolivia y el tamaño, sin avisos (#75)', () => {
    assert.deepEqual(resumenDeRespaldo(alDia), [
        'Último respaldo: 2026-12-23 21:15 (2.5 MB, al cerrar el día).',
        'Última copia fuera del servidor: 2026-12-23 21:15.',
        'Respaldos guardados: 3.'
    ]);
    assert.deepEqual(problemasDeRespaldo(alDia), []);
    assert.equal(avisoDeInicio(alDia), null);
});

test('avisa si el último es viejo o el siguiente falló, con el detalle solo en Configuración', () => {
    assert.match(avisoDeInicio({ ...alDia, atrasado: true }), /más de un día/);
    const ultimo_error = { fecha: '2026-12-24T08:15:00.000Z', origen: 'DIARIO', mensaje: 'disco lleno' };
    const conError = { ...alDia, ultimo_error };
    assert.deepEqual(problemasDeRespaldo(conError), ['El intento del 2026-12-24 04:15 falló: disco lleno']);
    assert.equal(avisoDeInicio(conError), 'Respaldos: el último intento falló. El detalle está en Configuración.');
    assert.match(avisoDeInicio({ ...alDia, ultimo: null, atrasado: true }), /todavía no hay/);
});

test('un fallo de la copia de afuera se avisa aunque el respaldo esté', () => {
    const conFallo = { ...alDia, ultimo: { ...alDia.ultimo, copia_externa: { estado: 'FALLO', error: 'sin red' } } };
    assert.match(problemasDeRespaldo(conFallo)[0], /copia fuera del servidor: sin red/);
    assert.match(avisoDeInicio(conFallo), /copia fuera del servidor\. El detalle/);
});

test('lo que falta configurar se dice en Configuración y no en el inicio', () => {
    const sinCopia = { ...alDia, copia_externa_configurada: false };
    assert.equal(problemasDeRespaldo(sinCopia).length, 1);
    assert.equal(avisoDeInicio(sinCopia), null);
    assert.match(problemasDeRespaldo({ configurado: false })[0], /no están configurados/);
    assert.equal(avisoDeInicio({ configurado: false }), null);
    assert.deepEqual(resumenDeRespaldo({ configurado: false }), []);
});

test('un respaldo hecho antes de #75 no trae el origen', () => {
    const ultimo = { ...alDia.ultimo, origen: null, copia_externa: null };
    assert.equal(resumenDeRespaldo({ ...alDia, ultimo })[0], 'Último respaldo: 2026-12-23 21:15 (2.5 MB).');
    assert.equal(tamanoLegible(143_535), '140 KB');
    assert.equal(tamanoLegible(10), '1 KB');
});
