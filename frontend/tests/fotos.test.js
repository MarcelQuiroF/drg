import test from 'node:test';
import assert from 'node:assert/strict';
import { dimensionesFoto, firmaAdmitida, crearSubida } from '../js/fotos.js';

test('reduce el lado mayor a 800 sin ampliar ni redondear a cero', () => {
    assert.deepEqual(dimensionesFoto(3000, 4000), [600, 800]);
    assert.deepEqual(dimensionesFoto(4000, 3000), [800, 600]);
    assert.deepEqual(dimensionesFoto(40, 20), [40, 20]);
    assert.deepEqual(dimensionesFoto(2000, 1), [800, 1]);
});

test('comprueba el original antes de convertirlo, incluso si el navegador puede mostrar un GIF', () => {
    for (const firma of ['ffd8ff', '89504e470d0a1a0a', '524946460000000057454250'])
        assert.ok(firmaAdmitida(Buffer.from(firma, 'hex')));
    for (const firma of ['GIF89a', 'RIFF1234WAVE', '<svg>', '']) assert.equal(firmaAdmitida(Buffer.from(firma)), false);
});

test('reintenta si falla la subida y reutiliza la ruta si falla el guardado', async () => {
    let intentos = 0;
    const obtener = crearSubida(async (archivo) => {
        intentos++;
        if (intentos === 1) throw new Error('Sin conexión');
        return '/fotos/' + archivo.name;
    });
    const foto = { name: 'a.webp' };
    await assert.rejects(obtener(foto), /conexión/);
    assert.equal(await obtener(foto), '/fotos/a.webp');
    assert.equal(await obtener(foto), '/fotos/a.webp');
    assert.equal(await obtener({ name: 'b.webp' }), '/fotos/b.webp');
    assert.equal(intentos, 3);
});
