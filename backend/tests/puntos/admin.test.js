'use strict';

const { randomUUID } = require('node:crypto');
const { Cliente, OperacionPuntos, MovimientoPuntos, Empleado, sequelize } = require('../../src/models');
const { comoRol, olvidarSesiones } = require('../soporte/api');
const { reiniciarDatos } = require('../soporte/baseDePruebas');

let admin;
const rutas = ['/puntos/clientes', '/puntos/clientes/1/movimientos', '/puntos/operaciones'];

beforeAll(async () => {
    admin = await comoRol('ADMIN');
});

// El seed vuelve a crear a los empleados, con otro identificador de sesión (#191)
async function reiniciar() {
    await reiniciarDatos(sequelize);
    olvidarSesiones();
    admin = await comoRol('ADMIN');
}

function ajustar(telefono, puntos, clave = randomUUID()) {
    return admin.post('/puntos/ajustes').send({ clave, telefono, puntos, motivo: 'Corrección de prueba' });
}

test.each(['CAJERO', 'MESERO'])('%s recibe 403 en las tres consultas', async (rol) => {
    const api = await comoRol(rol);
    for (const ruta of rutas) expect((await api.get(ruta)).status).toBe(403);
});

test('lista clientes con actividad, incluso en cero, y busca literalmente por nombre o número', async () => {
    const primera = await ajustar('70017501', 5);
    expect(primera.status).toBe(201);
    await Cliente.update({ nombre: 'Prueba Luna' }, { where: { telefono: '70017501' } });
    expect((await ajustar('70017501', -5)).status).toBe(201);
    expect((await ajustar('70017502', 3)).status).toBe(201);
    expect((await ajustar('70017503', 2)).status).toBe(201);
    await Cliente.destroy({ where: { telefono: '70017503' } });
    await Cliente.create({ telefono: '70017504', nombre: 'Sin actividad' });

    const res = await admin.get('/puntos/clientes?busqueda=7001750');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
        pagina: 1,
        total: 2,
        clientes: [
            { telefono: '70017502', nombre: null, puntos: 3, ultima_actividad: expect.any(String) },
            { telefono: '70017501', nombre: 'Prueba Luna', puntos: 0, ultima_actividad: expect.any(String) }
        ]
    });
    const porNombre = await admin.get('/puntos/clientes?busqueda=LUNA');
    expect(porNombre.body.clientes).toEqual([res.body.clientes[1]]);
    expect((await admin.get('/puntos/clientes?busqueda=%25')).body.total).toBe(0);
});

test('historial muestra autor, motivo, reversión y saldo después de un reintento', async () => {
    await reiniciar();
    const telefono = '70017501';
    const clave = randomUUID();
    const ajuste = await ajustar(telefono, 10, clave);
    expect(ajuste.status).toBe(201);
    const { cliente_id: clienteId, movimiento_id: movimientoId } = ajuste.body.lineas[0];
    expect((await ajustar(telefono, 10, clave)).status).toBe(200);
    expect((await ajustar(telefono, -11)).status).toBe(409);
    const ruta = `/puntos/clientes/${clienteId}/movimientos`;
    expect((await admin.get(ruta)).body).toMatchObject({ total: 1, cliente: { puntos: 10 } });

    const reversa = await admin.post(`/puntos/movimientos/${movimientoId}/reversion`).send({
        clave: randomUUID(),
        motivo: 'Deshacer ajuste'
    });
    expect(reversa.status).toBe(201);
    const res = await admin.get(ruta);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
        cliente: { id: clienteId, telefono, nombre: null, puntos: 0 },
        pagina: 1,
        total: 2,
        movimientos: [
            {
                tipo: 'REVERSION',
                puntos: -10,
                saldo_resultante: 0,
                motivo: 'Deshacer ajuste',
                revierte_a: movimientoId
            },
            {
                id: movimientoId,
                tipo: 'AJUSTE',
                fecha: expect.any(String),
                empleado: expect.any(String),
                puntos: 10,
                saldo_resultante: 10,
                cobro_id: null,
                motivo: 'Corrección de prueba',
                revierte_a: null,
                revertido: true
            }
        ]
    });
});

test('control combina filtros por día boliviano, empleado y tipo y devuelve todas las líneas', async () => {
    await reiniciar();
    const empleado = await Empleado.findOne({ where: { rol: 'ADMIN' } });
    const carga = await admin.post('/puntos/carga-masiva').send({
        clave: randomUUID(),
        motivo: 'Torneo de prueba',
        lineas: [
            { telefono: '70017501', puntos: 7 },
            { telefono: '70017502', puntos: 4 }
        ]
    });
    expect(carga.status).toBe(201);
    await OperacionPuntos.update(
        { createdAt: new Date('2026-12-11T03:59:59.999Z') },
        { where: { id: carga.body.operacion.id }, silent: true }
    );
    const ajuste = await ajustar('70017501', 1);
    expect(ajuste.status).toBe(201);
    await OperacionPuntos.update(
        { createdAt: new Date('2026-12-11T04:00:00.000Z') },
        { where: { id: ajuste.body.operacion.id }, silent: true }
    );

    const filtro = '/puntos/operaciones?desde=2026-12-10&hasta=2026-12-10';
    const res = await admin.get(`${filtro}&empleado_id=${empleado.id}&tipo=CARGA_MASIVA`);
    expect(res.status).toBe(200);
    expect(res.body.empleados).toEqual([{ id: empleado.id, nombre: empleado.nombre }]);
    expect(res.body).toMatchObject({
        pagina: 1,
        total: 1,
        operaciones: [
            {
                id: carga.body.operacion.id,
                tipo: 'CARGA_MASIVA',
                empleado: empleado.nombre,
                cobro_id: null,
                motivo: 'Torneo de prueba',
                lineas: [
                    { telefono: '70017501', puntos: 7 },
                    { telefono: '70017502', puntos: 4 }
                ]
            }
        ]
    });
    expect((await admin.get(filtro)).body.total).toBe(1);
    expect((await admin.get(`${filtro}&tipo=AJUSTE`)).body.total).toBe(0);
    expect((await admin.get(`${filtro}&empleado_id=2147483647`)).body.total).toBe(0);
});

test('las tres consultas paginan de a 20, ordenan del más reciente y conservan el total', async () => {
    await reiniciar();
    const telefono = '70017501';
    const fecha = new Date('2026-12-10T12:00:00Z');
    const clientes = await Cliente.bulkCreate(
        Array.from({ length: 21 }, (_, i) => ({
            telefono: String(Number(telefono) + i),
            puntos: i === 0 ? 21 : 1
        }))
    );
    const operaciones = await OperacionPuntos.bulkCreate(
        clientes.map(() => ({
            clave: randomUUID(),
            huella: 'a'.repeat(64),
            tipo: 'AJUSTE',
            motivo: 'Prueba',
            createdAt: fecha
        }))
    );
    await MovimientoPuntos.bulkCreate(
        operaciones.flatMap((o, i) => {
            const base = { operacion_id: o.id, puntos: 1, createdAt: fecha };
            const principal = { ...base, cliente_id: clientes[0].id, saldo_resultante: i + 1 };
            return i === 0 ? [principal] : [principal, { ...base, cliente_id: clientes[i].id, saldo_resultante: 1 }];
        })
    );

    const consultas = [
        ['/puntos/clientes', 'clientes', clientes[0].id],
        [`/puntos/clientes/${clientes[0].id}/movimientos`, 'movimientos'],
        ['/puntos/operaciones', 'operaciones', operaciones[0].id]
    ];
    for (const [ruta, campo, ultimoId] of consultas) {
        const primera = await admin.get(ruta);
        const segunda = await admin.get(`${ruta}?pagina=2`);
        const tercera = await admin.get(`${ruta}?pagina=3`);
        expect([primera.status, segunda.status, tercera.status]).toEqual([200, 200, 200]);
        expect(primera.body).toMatchObject({ pagina: 1, total: 21 });
        expect(primera.body[campo]).toHaveLength(20);
        expect(segunda.body).toMatchObject({ pagina: 2, total: 21 });
        expect(segunda.body[campo]).toHaveLength(1);
        const ids = [...primera.body[campo], ...segunda.body[campo]].map((fila) => fila.id);
        expect(ids).toEqual([...new Set(ids)].sort((a, b) => b - a));
        if (ultimoId) expect(ids.at(-1)).toBe(ultimoId);
        expect(tercera.body).toMatchObject({ pagina: 3, total: 21, [campo]: [] });
    }
});

test.each([
    '/puntos/clientes?pagina=0',
    '/puntos/clientes?busqueda=a&busqueda=b',
    '/puntos/clientes/1/movimientos?pagina=1.5',
    '/puntos/clientes/abc/movimientos',
    '/puntos/clientes/2147483648/movimientos',
    '/puntos/operaciones?pagina=1e2',
    '/puntos/operaciones?desde=2026-12-10',
    '/puntos/operaciones?desde=2026-02-30&hasta=2026-03-02',
    '/puntos/operaciones?desde=2026-12-11&hasta=2026-12-10',
    '/puntos/operaciones?empleado_id=-1',
    '/puntos/operaciones?tipo=OTRO'
])('rechaza un parámetro inválido en %s', async (ruta) => {
    expect((await admin.get(ruta)).status).toBe(400);
});

test('un cliente inexistente responde 404 con el mensaje del recurso', async () => {
    const res = await admin.get('/puntos/clientes/2147483647/movimientos');
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('El cliente no existe.');
});
