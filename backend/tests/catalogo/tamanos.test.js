'use strict';

// Tamaños de juego con precio (#37, RF-57, ADR-007). El precio del préstamo de un juego sale de su
// tamaño y queda guardado en el ítem (precio_unitario, #22): cambiar el precio de un tamaño solo afecta
// a lo que se presta desde ese momento. Casos del plan aprobado (D1 a D4) y criterios de aceptación.
const xlsx = require('xlsx');
const { comoRol, anonimo } = require('../soporte/api');
const { producto, mesaLibre, fecharOrden } = require('../soporte/datos');
const { Juego, TamanoJuego, sequelize } = require('../../src/models');

let admin;
let cajero;
let mesero;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    cajero = await comoRol('CAJERO');
    mesero = await comoRol('MESERO');
});

async function crearTamano(datos) {
    const res = await admin.post('/tamanos-juego').send({ color: '#1E88E5', ...datos });
    expect(res.status).toBe(201);
    return res.body;
}

async function crearJuego(nombre, tamano, datos = {}) {
    const res = await admin
        .post('/juegos')
        .send({ nombre, tamano_id: tamano.id, jugadores_min: 2, jugadores_max: 4, tiempo_partida: 30, ...datos });
    expect(res.status).toBe(201);
    return res.body;
}

async function abrirOrden() {
    const res = await mesero.post('/ordenes').send({ mesa_id: (await mesaLibre()).id });
    expect(res.status).toBe(201);
    return res.body.orden;
}

async function prestar(orden, juego) {
    const res = await mesero.post('/ordenes-juegos').send({ orden_id: orden.id, juego_id: juego.id, cantidad: 1 });
    expect(res.status).toBe(201);
    return res.body;
}

const totalDe = async (orden) => Number((await mesero.get(`/ordenes/${orden.id}`)).body.total);
const preciosDe = async (orden) =>
    (await mesero.get(`/ordenes-juegos?orden_id=${orden.id}`)).body.map((j) => Number(j.precio_unitario)).sort();
const cambiarPrecio = (tamano, precio) => admin.put(`/tamanos-juego/${tamano.id}`).send({ precio });

describe('Asignar tamaño a varios juegos (#515)', () => {
    const asignar = (api, ids, tamano) => api.patch('/juegos/tamano').send({ ids, tamano_id: tamano.id });

    test('incluye desactivados y solo cambia el precio de préstamos nuevos', async () => {
        const anterior = await crearTamano({ nombre: 'Inicial 515', precio: 8 });
        const nuevo = await crearTamano({ nombre: 'Nuevo 515', precio: 12.5 });
        const a = await crearJuego('Lote A', anterior);
        const b = await crearJuego('Lote B', anterior);
        await admin.put(`/juegos/${b.id}`).send({ activado: false }).expect(200);
        const orden = await abrirOrden();
        await prestar(orden, a);
        await asignar(admin, [b.id, String(a.id)], nuevo).expect(200, { actualizados: 2 });
        for (const juego of [a, b]) {
            const { body } = await admin.get(`/juegos/${juego.id}`).expect(200);
            expect(body).toMatchObject({ nombre: juego.nombre, activado: juego.id === a.id, tamano_id: nuevo.id });
            expect(Number(body.precio)).toBe(12.5);
        }
        await prestar(orden, a);
        expect(await preciosDe(orden)).toEqual([12.5, 8]);
    });

    test('rechaza ids inválidos, tamaños no asignables y juegos ausentes sin cambios parciales', async () => {
        const inicial = await crearTamano({ nombre: 'Origen 515', precio: 5 });
        const nuevo = await crearTamano({ nombre: 'Destino 515', precio: 9 });
        const { id } = await crearJuego('Conservado 515', inicial);
        const borrado = await crearJuego('Borrado 515', inicial);
        await Juego.destroy({ where: { id: borrado.id } });
        for (const ids of [
            undefined,
            id,
            [],
            [id, String(id)],
            [id, 0],
            [id, -1],
            [id, 1.5],
            [id, true],
            [id, [2]],
            Array.from({ length: 1001 }, (_, i) => i + 1)
        ]) {
            await asignar(admin, ids, nuevo).expect(400);
        }
        await asignar(admin, [id], { id: 999999 }).expect(400);
        for (const ausente of [999999, borrado.id]) {
            const res = await asignar(admin, [id, ausente], nuevo).expect(404);
            expect(res.body.message).toMatch(/juego/i);
        }
        await admin.put(`/tamanos-juego/${nuevo.id}`).send({ activo: false }).expect(200);
        await asignar(admin, [id], nuevo).expect(409);
        expect((await Juego.findByPk(id)).tamano_id).toBe(inicial.id);
    });

    test('cajero y mesero no pueden asignar tamaños', async () => {
        for (const api of [cajero, mesero]) await asignar(api, [1], { id: 2 }).expect(403);
    });
});

describe('CRUD de tamaños (criterio: el ADMIN crea, edita y desactiva)', () => {
    test('el ADMIN crea, edita, desactiva y reactiva un tamaño', async () => {
        const creado = await crearTamano({ nombre: 'Familiar', precio: 18, color: '#ff9800' });
        expect(creado).toMatchObject({ nombre: 'Familiar', color: '#ff9800', activo: true });
        expect(Number(creado.precio)).toBe(18);

        const editado = await admin
            .put(`/tamanos-juego/${creado.id}`)
            .send({ nombre: 'Familiar XL', precio: 19.5, color: '#E65100' });
        expect(editado.status).toBe(200);
        expect(editado.body).toMatchObject({ nombre: 'Familiar XL', color: '#E65100' });
        expect(Number(editado.body.precio)).toBe(19.5);

        const desactivado = await admin.put(`/tamanos-juego/${creado.id}`).send({ activo: false });
        expect(desactivado.status).toBe(200);
        expect(desactivado.body.activo).toBe(false);
        const activos = (await admin.get('/tamanos-juego?activos=true')).body.map((t) => t.id);
        expect(activos).not.toContain(creado.id);
        expect((await admin.get('/tamanos-juego')).body.map((t) => t.id)).toContain(creado.id);

        const reactivado = await admin.put(`/tamanos-juego/${creado.id}`).send({ activo: true });
        expect(reactivado.body.activo).toBe(true);
        expect((await admin.get('/tamanos-juego?activos=true')).body.map((t) => t.id)).toContain(creado.id);
    });

    test('cajero y mesero ven los tamaños, pero no los crean ni los editan (403)', async () => {
        const t = await crearTamano({ nombre: 'Solo admin', precio: 7 });
        for (const api of [cajero, mesero]) {
            expect((await api.get('/tamanos-juego')).status).toBe(200);
            expect((await api.post('/tamanos-juego').send({ nombre: 'X', precio: 1, color: '#000000' })).status).toBe(
                403
            );
            expect((await api.put(`/tamanos-juego/${t.id}`).send({ precio: 1 })).status).toBe(403);
        }
        expect(Number((await TamanoJuego.findByPk(t.id)).precio)).toBe(7);
        expect((await anonimo.get('/tamanos-juego')).status).toBe(401);
    });

    test('un tamaño que no existe responde 404', async () => {
        expect((await admin.put('/tamanos-juego/999999').send({ precio: 1 })).status).toBe(404);
        expect((await admin.put('/tamanos-juego/abc').send({ precio: 1 })).status).toBe(404);
    });
});

describe('Validaciones de un tamaño', () => {
    test.each([
        ['precio negativo', { nombre: 'Negativo', precio: -1, color: '#000000' }],
        ['precio con 3 decimales', { nombre: 'Tres decimales', precio: 1.234, color: '#000000' }],
        ['precio que no es número', { nombre: 'Texto', precio: 'mucho', color: '#000000' }],
        ['sin precio', { nombre: 'Sin precio', color: '#000000' }],
        ['color sin #', { nombre: 'Sin numeral', precio: 5, color: '1E88E5' }],
        ['color de 3 dígitos', { nombre: 'Corto', precio: 5, color: '#FFF' }],
        ['color con letras que no son hex', { nombre: 'No hex', precio: 5, color: '#GGGGGG' }],
        ['color con CSS', { nombre: 'Inyección', precio: 5, color: 'red;background:url(x)' }],
        ['nombre vacío', { nombre: '', precio: 5, color: '#000000' }],
        ['nombre con solo espacios', { nombre: '   ', precio: 5, color: '#000000' }],
        ['nombre de más de 50 caracteres', { nombre: 'x'.repeat(51), precio: 5, color: '#000000' }]
    ])('%s → 400', async (_caso, datos) => {
        const res = await admin.post('/tamanos-juego').send(datos);
        expect(res.status).toBe(400);
    });

    test('precio 0 se acepta, como dice el ADR-007 (precio ≥ 0; ⚠ si tiene sentido lo confirma el dueño, #52)', async () => {
        const t = await crearTamano({ nombre: 'Gratis', precio: 0 });
        expect(Number(t.precio)).toBe(0);
    });

    test('el nombre se guarda sin espacios sobrantes', async () => {
        const t = await crearTamano({ nombre: '  Mini  ', precio: 4 });
        expect(t.nombre).toBe('Mini');
    });

    test('un nombre repetido, sin distinguir mayúsculas ni espacios, responde 409 TAMANO_DUPLICADO', async () => {
        await crearTamano({ nombre: 'Mediano doble', precio: 15 });
        for (const nombre of ['Mediano doble', 'mediano DOBLE', '  MEDIANO doble ']) {
            const res = await admin.post('/tamanos-juego').send({ nombre, precio: 16, color: '#000000' });
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('TAMANO_DUPLICADO');
        }
        const otro = await crearTamano({ nombre: 'Otro nombre', precio: 16 });
        const renombrar = await admin.put(`/tamanos-juego/${otro.id}`).send({ nombre: 'MEDIANO DOBLE' });
        expect(renombrar.status).toBe(409);
        expect(renombrar.body.codigo).toBe('TAMANO_DUPLICADO');
    });

    test('editar con un dato inválido responde 400 y no cambia nada', async () => {
        const t = await crearTamano({ nombre: 'Sin cambios', precio: 9 });
        expect((await admin.put(`/tamanos-juego/${t.id}`).send({ precio: 12, color: 'azul' })).status).toBe(400);
        const guardado = await TamanoJuego.findByPk(t.id);
        expect(Number(guardado.precio)).toBe(9);
        expect(guardado.color).toBe('#1E88E5');
    });
});

describe('D1 · desactivar un tamaño que todavía tiene juegos', () => {
    test('responde 409 TAMANO_CON_JUEGOS con cuántos son; sin juegos, se desactiva', async () => {
        const viejo = await crearTamano({ nombre: 'Por retirar', precio: 11 });
        const nuevo = await crearTamano({ nombre: 'Reemplazo', precio: 12 });
        await crearJuego('Juego D1 a', viejo);
        await crearJuego('Juego D1 b', viejo, { activado: false }); // inactivo: igual cuenta
        const borrado = await crearJuego('Juego D1 borrado', viejo);
        expect((await admin.delete(`/juegos/${borrado.id}`)).status).toBe(200); // borrado: no cuenta

        const res = await admin.put(`/tamanos-juego/${viejo.id}`).send({ activo: false });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'TAMANO_CON_JUEGOS', juegos: 2 });
        expect((await TamanoJuego.findByPk(viejo.id)).activo).toBe(true);

        // Se pasan sus juegos a otro tamaño y ya se puede desactivar
        await Juego.update({ tamano_id: nuevo.id }, { where: { tamano_id: viejo.id } });
        const ahora = await admin.put(`/tamanos-juego/${viejo.id}`).send({ activo: false });
        expect(ahora.status).toBe(200);
        expect(ahora.body.activo).toBe(false);
    });

    test('cambiar el precio o el nombre de un tamaño con juegos sí se puede', async () => {
        const t = await crearTamano({ nombre: 'Con juegos', precio: 13 });
        await crearJuego('Juego con tamaño', t);
        expect((await admin.put(`/tamanos-juego/${t.id}`).send({ nombre: 'Con juegos 2', precio: 14 })).status).toBe(
            200
        );
    });
});

describe('Juegos con tamaño en lugar de precio', () => {
    test('el juego trae su tamaño y su precio sale del tamaño (solo lectura)', async () => {
        const t = await crearTamano({ nombre: 'Para respuesta', precio: 21, color: '#3949AB' });
        const j = await crearJuego('Juego con etiqueta', t);
        expect(j.tamano).toMatchObject({ id: t.id, nombre: 'Para respuesta', color: '#3949AB' });
        expect(Number(j.precio)).toBe(21);

        const listado = (await admin.get('/juegos')).body.find((x) => x.id === j.id);
        expect(listado.tamano).toMatchObject({ nombre: 'Para respuesta', color: '#3949AB' });
        expect(Number(listado.precio)).toBe(21);

        expect((await cambiarPrecio(t, 23)).status).toBe(200);
        expect(Number((await admin.get(`/juegos/${j.id}`)).body.precio)).toBe(23);
    });

    test('POST /juegos con precio responde 400 y no crea el juego', async () => {
        const t = await crearTamano({ nombre: 'Con precio no', precio: 5 });
        const res = await admin
            .post('/juegos')
            .send({ nombre: 'Juego con precio', precio: 50, tamano_id: t.id, jugadores_min: 2, jugadores_max: 4 });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/tamaño/);
        expect(await Juego.findOne({ where: { nombre: 'Juego con precio' } })).toBeNull();
    });

    test('POST /juegos sin tamano_id o con un tamaño que no existe responde 400', async () => {
        const base = { jugadores_min: 2, jugadores_max: 4, tiempo_partida: 30 };
        expect((await admin.post('/juegos').send({ nombre: 'Sin tamaño', ...base })).status).toBe(400);
        const res = await admin.post('/juegos').send({ nombre: 'Tamaño fantasma', tamano_id: 999999, ...base });
        expect(res.status).toBe(400);
        expect(res.body.codigo).toBe('TAMANO_NO_EXISTE');
        expect((await admin.post('/juegos').send({ nombre: 'Tamaño texto', tamano_id: 'abc', ...base })).status).toBe(
            400
        );
    });

    test('un tamaño desactivado no se asigna a un juego (409), ni al crearlo ni al editarlo', async () => {
        const inactivo = await crearTamano({ nombre: 'Apagado', precio: 6 });
        expect((await admin.put(`/tamanos-juego/${inactivo.id}`).send({ activo: false })).status).toBe(200);
        const crear = await admin
            .post('/juegos')
            .send({ nombre: 'Juego apagado', tamano_id: inactivo.id, jugadores_min: 2, jugadores_max: 4 });
        expect(crear.status).toBe(409);
        expect(crear.body.codigo).toBe('TAMANO_INACTIVO');

        const activo = await crearTamano({ nombre: 'Encendido', precio: 6 });
        const j = await crearJuego('Juego encendido', activo);
        const editar = await admin.put(`/juegos/${j.id}`).send({ tamano_id: inactivo.id });
        expect(editar.status).toBe(409);
        expect((await Juego.findByPk(j.id)).tamano_id).toBe(activo.id);
    });

    test('PUT /juegos con precio responde 400; con otro tamaño, cambia el precio', async () => {
        const chico = await crearTamano({ nombre: 'Cambio chico', precio: 8 });
        const grande = await crearTamano({ nombre: 'Cambio grande', precio: 30 });
        const j = await crearJuego('Juego que cambia', chico);
        expect((await admin.put(`/juegos/${j.id}`).send({ precio: 99 })).status).toBe(400);
        const res = await admin.put(`/juegos/${j.id}`).send({ tamano_id: grande.id });
        expect(res.status).toBe(200);
        expect(res.body.tamano.id).toBe(grande.id);
        expect(Number(res.body.precio)).toBe(30);
    });
});

describe('Precio al prestar un juego (criterios de aceptación)', () => {
    let mediano;
    let dixit;
    let abierta;

    beforeAll(async () => {
        mediano = await crearTamano({ nombre: 'Mediano', precio: 15 });
        dixit = await crearJuego('Dixit mediano', mediano);
    });

    test('un juego "Mediano" a 15 Bs en una orden: la orden suma 15 y guarda ese precio en el ítem', async () => {
        abierta = await abrirOrden();
        const item = await prestar(abierta, dixit);
        expect(Number(item.precio_unitario)).toBe(15);
        expect(await totalDe(abierta)).toBe(15);
    });

    test('al subir el precio a 20, la orden abierta sigue en 15 (total, ítem y cuenta) y una orden nueva usa 20', async () => {
        expect((await cambiarPrecio(mediano, 20)).status).toBe(200);

        // Agregar un producto fuerza el recálculo del total: tiene que seguir usando el precio guardado
        await mesero
            .post('/ordenes-productos')
            .send({ orden_id: abierta.id, producto_id: (await producto('Cappuccino')).id, cantidad: 1 });
        expect(await totalDe(abierta)).toBe(33); // 15 + 18, no 20 + 18
        expect(await preciosDe(abierta)).toEqual([15]);
        const cuenta = (await cajero.get(`/ordenes/${abierta.id}/cuenta`)).body;
        expect(Number(cuenta.total)).toBe(33);

        const nueva = await abrirOrden();
        const item = await prestar(nueva, dixit);
        expect(Number(item.precio_unitario)).toBe(20);
        expect(await totalDe(nueva)).toBe(20);
    });

    test('D4 · prestar el mismo juego otra vez en la orden abierta crea otra línea a 20; la primera sigue en 15', async () => {
        await prestar(abierta, dixit);
        expect(await preciosDe(abierta)).toEqual([15, 20]);
        expect(await totalDe(abierta)).toBe(53); // 15 + 20 + 18
    });

    test('cobrar por ítems esa orden cuadra con precio_unitario y el dashboard reparte lo cobrado', async () => {
        const lineas = (await mesero.get(`/ordenes-juegos?orden_id=${abierta.id}`)).body;
        const linea15 = lineas.find((l) => Number(l.precio_unitario) === 15);
        const linea20 = lineas.find((l) => Number(l.precio_unitario) === 20);

        // Lo que paga cada juego lo calcula el servidor con el precio guardado, no con el del tamaño (20)
        const seleccion = await cajero.get(`/ordenes/${abierta.id}/cuenta?juegos=${linea15.id}:1`);
        expect(seleccion.body.seleccion).toEqual({ a_cobrar: 15 });

        const a = await cajero.post(`/ordenes/${abierta.id}/cobros`).send({
            juegos: [{ id: linea15.id, cantidad: 1 }],
            pagos: [{ tipo: 'EFECTIVO', monto: 15 }]
        });
        expect(a.status).toBe(201);
        const b = await cajero.post(`/ordenes/${abierta.id}/cobros`).send({
            juegos: [{ id: linea20.id, cantidad: 1 }],
            pagos: [{ tipo: 'QR', monto: 20 }]
        });
        expect(b.status).toBe(201);
        const cuenta = (await cajero.get(`/ordenes/${abierta.id}/cuenta`)).body;
        expect(Number(cuenta.falta)).toBe(18); // solo el Cappuccino
        const c = await cajero.post(`/ordenes/${abierta.id}/cobros`).send({ pagos: [{ tipo: 'EFECTIVO', monto: 18 }] });
        expect(c.status).toBe(201);
        expect(c.body.cuenta).toMatchObject({ estado: 'COBRADA', total: 53, pagado: 53, falta: 0 });

        // El precio del tamaño sigue cambiando después: el reporte usa lo cobrado
        expect((await cambiarPrecio(mediano, 40)).status).toBe(200);
        await fecharOrden(abierta.id, '2026-03-11T12:00:00-04:00');
        const dashboard = await admin.get('/reportes/dashboard').query({ inicio: '2026-03-05', fin: '2026-03-11' });
        expect(dashboard.status).toBe(200);
        expect(dashboard.body.distribucion).toEqual({ comida: 18, juegos: 35 });
    });

    test('un juego sin tamaño no se presta gratis: 409 JUEGO_SIN_TAMANO', async () => {
        const j = await crearJuego('Juego que pierde el tamaño', mediano);
        await sequelize.query('UPDATE juego SET tamano_id = NULL WHERE id = :id', { replacements: { id: j.id } });
        const orden = await abrirOrden();
        const res = await mesero.post('/ordenes-juegos').send({ orden_id: orden.id, juego_id: j.id, cantidad: 1 });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('JUEGO_SIN_TAMANO');
        expect(await totalDe(orden)).toBe(0);
    });
});

describe('Importación de juegos por Excel (D2: columna tamano con el nombre)', () => {
    let categoriaId;
    let tamanoImportacion;

    beforeAll(async () => {
        categoriaId = (await admin.post('/categorias').send({ nombre: 'Importados', tipo: 'JUEGO' })).body.id;
        tamanoImportacion = await crearTamano({ nombre: 'Importable', precio: 17 });
    });

    const excel = (filas) => {
        const libro = xlsx.utils.book_new();
        xlsx.utils.book_append_sheet(libro, xlsx.utils.json_to_sheet(filas), 'Juegos');
        return xlsx.write(libro, { type: 'buffer', bookType: 'xlsx' });
    };
    const importar = (filas) => admin.post('/importacion/juegos').attach('archivoExcel', excel(filas), 'juegos.xlsx');
    const fila = (datos) => ({
        nombre: 'Importado',
        tamano: 'Importable',
        jugadores_min: 2,
        jugadores_max: 4,
        tiempo_partida: 30,
        categoria_id: categoriaId,
        ...datos
    });

    test('Excel admite reglas y señala la fila de un enlace inválido', async () => {
        const enlace = 'https://example.org/reglas';
        const nombre = 'Excel reglas';
        expect((await importar([fila({ nombre, enlace })])).status).toBe(200);
        expect((await Juego.findOne({ where: { nombre } })).enlace).toBe(enlace);
        const res = await importar([fila({ enlace: 'javascript:alert(1)' })]);
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/fila 2/i);
    });

    test('una fila con tamano "importable" (sin distinguir mayúsculas) queda en ese tamaño', async () => {
        const res = await importar([fila({ nombre: 'Importado A', tamano: 'importable' })]);
        expect(res.status).toBe(200);
        const j = await Juego.findOne({ where: { nombre: 'Importado A' } });
        expect(j.tamano_id).toBe(tamanoImportacion.id);
    });

    test('un tamaño que no existe responde 400 con la fila y no importa ninguna', async () => {
        const res = await importar([
            fila({ nombre: 'Importado B' }),
            fila({ nombre: 'Importado C', tamano: 'Enorme' })
        ]);
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/"Enorme" de la fila 3/);
        expect(await Juego.count({ where: { nombre: ['Importado B', 'Importado C'] } })).toBe(0);
    });

    test('un tamaño desactivado responde 400 con la fila', async () => {
        const apagado = await crearTamano({ nombre: 'Importable apagado', precio: 3 });
        await admin.put(`/tamanos-juego/${apagado.id}`).send({ activo: false });
        const res = await importar([fila({ nombre: 'Importado D', tamano: 'Importable apagado' })]);
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/fila 2 está desactivado/);
    });

    test('una planilla vieja con la columna precio responde 400 y explica el cambio', async () => {
        const res = await importar([fila({ nombre: 'Importado E', tamano: undefined, precio: 15 })]);
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/columna "precio"/);
        expect(await Juego.count({ where: { nombre: 'Importado E' } })).toBe(0);
    });

    test('la plantilla de juegos trae la columna tamano y ya no precio', async () => {
        const res = await admin
            .get('/importacion/plantillas/juegos')
            .buffer(true)
            .parse((r, fin) => {
                const partes = [];
                r.on('data', (d) => partes.push(d));
                r.on('end', () => fin(null, Buffer.concat(partes)));
            });
        expect(res.status).toBe(200);
        const libro = xlsx.read(res.body, { type: 'buffer' });
        const [encabezados] = xlsx.utils.sheet_to_json(libro.Sheets[libro.SheetNames[0]], { header: 1 });
        expect(encabezados).toContain('tamano');
        expect(encabezados).not.toContain('precio');
    });
});

describe('Reglas en la base (aunque el INSERT no pase por la API)', () => {
    const insertar = (nombre, precio, color) =>
        sequelize.query(
            `INSERT INTO tamano_juego (nombre, precio, color, activo, "createdAt", "updatedAt")
             VALUES (:nombre, :precio, :color, true, now(), now())`,
            { replacements: { nombre, precio, color } }
        );

    test('CHECK del precio, CHECK del color e índice único sin distinguir mayúsculas', async () => {
        await expect(insertar('Directo negativo', -1, '#000000')).rejects.toThrow(/tamano_juego_precio_no_negativo/);
        await expect(insertar('Directo color', 1, 'rojo')).rejects.toThrow(/tamano_juego_color_hex/);
        await insertar('Directo único', 1, '#000000');
        await expect(insertar('DIRECTO ÚNICO', 1, '#000000')).rejects.toMatchObject({
            parent: { constraint: 'tamano_juego_nombre_unico' }
        });
    });
});
