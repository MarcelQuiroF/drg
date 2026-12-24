'use strict';

// #200: la sesión de la PWA del personal (alcance `pedidos`) y los roles COCINA y CAFETERIA.
//
// Lo principal es el dinero: desde la PWA no se cobra, no se anula un cobro y no se abre, cierra ni
// reabre el día, aunque el rol pueda hacerlo en la caja (RN-16) y aunque sea el ADMIN. La misma
// persona, con la sesión de la web, sí puede.
const jwt = require('jsonwebtoken');
const {
    anonimo,
    conElToken,
    comoRol,
    comoRolEnPedidos,
    iniciarSesion,
    cobrarEnEfectivo,
    USUARIOS
} = require('../soporte/api');
const { leerMatriz, leerCatalogo, esPublica, soloSesion, permisoQueFalta } = require('../soporte/permisosDoc');
const { producto, mesaLibre } = require('../soporte/datos');
const { permisosDe } = require('../../src/config/permisos');
const { Orden, Jornada } = require('../../src/models');

const MATRIZ = leerMatriz();
const DOC = leerCatalogo();
const ID_INEXISTENTE = '999999';
const rutaConIds = (ruta) => ruta.replace(/:\w+/g, ID_INEXISTENTE);

const esperarFueraDeLaAplicacion = (res, permiso) => {
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ codigo: 'FUERA_DE_LA_APLICACION', message: 'Esto se hace en la caja.', permiso });
};

describe('Login de la PWA (aplicacion: pedidos)', () => {
    test('el token lleva alcance pedidos y los permisos vienen recortados', async () => {
        const res = await anonimo.post('/auth/login').send({ ...USUARIOS.MESERO, aplicacion: 'pedidos' });
        expect(res.status).toBe(200);
        expect(jwt.decode(res.body.token)).toMatchObject({ rol: 'MESERO', alcance: 'pedidos' });
        expect(res.body.alcance).toBe('pedidos');
        expect([...res.body.permisos].sort()).toEqual(permisosDe('MESERO', 'pedidos').sort());
        expect(res.body.permisos).toEqual(expect.arrayContaining(['ordenes.tomar', 'ordenes.descontar']));
        expect(res.body.permisos).not.toContain('ordenes.cobrar');
        expect(res.body.permisos).not.toContain('dia.abrir_cerrar');
    });

    test('sin aplicacion el login de la web no cambia: sin alcance y con todos los permisos del rol', async () => {
        const res = await anonimo.post('/auth/login').send(USUARIOS.MESERO);
        expect(res.status).toBe(200);
        expect(jwt.decode(res.body.token)).not.toHaveProperty('alcance');
        expect(res.body.alcance).toBeNull();
        expect([...res.body.permisos].sort()).toEqual(permisosDe('MESERO').sort());
        expect(res.body.permisos).toContain('ordenes.cobrar');
    });

    test.each([['otra'], ['PEDIDOS'], [''], [123], [['pedidos']], [{ alcance: 'pedidos' }]])(
        'una aplicación que no existe (%p) responde 400 y no entrega token',
        async (aplicacion) => {
            const res = await anonimo.post('/auth/login').send({ ...USUARIOS.MESERO, aplicacion });
            expect(res.status).toBe(400);
            expect(res.body).not.toHaveProperty('token');
        }
    );

    test('el perfil de una sesión pedidos devuelve el alcance y los permisos recortados', async () => {
        const api = await comoRolEnPedidos('ADMIN');
        const res = await api.get('/empleados/perfil');
        expect(res.status).toBe(200);
        expect(res.body.empleado).toMatchObject({ rol: 'ADMIN', alcance: 'pedidos' });
        expect([...res.body.permisos].sort()).toEqual(permisosDe('ADMIN', 'pedidos').sort());
    });

    test('un token con un alcance que el servidor no conoce no sirve (401)', async () => {
        const { id } = jwt.decode(await iniciarSesion('ADMIN'));
        const token = jwt.sign({ id, rol: 'ADMIN', alcance: 'caja' }, process.env.JWT_SECRET, { expiresIn: '1h' });
        const res = await conElToken(token).get('/mesas');
        expect(res.status).toBe(401);
    });
});

// Cada fila de la matriz con la sesión de la PWA: pasa si el permiso está en el rol y en el alcance;
// si está en el rol pero no en el alcance, 403 FUERA_DE_LA_APLICACION; si no está en el rol, el 403
// de siempre. Las rutas públicas y las de solo sesión no piden permiso: el alcance no las cambia.
describe.each(['ADMIN', 'MESERO', 'COCINA'])('Sesión pedidos del %s, ruta por ruta', (rol) => {
    const filas = MATRIZ.filter((f) => !esPublica(f) && !soloSesion(f));

    test.each(filas.map((f) => [`${f.metodo} ${f.ruta}`, f]))('%s', async (_nombre, fila) => {
        const api = await comoRolEnPedidos(rol);
        const res = await api[fila.metodo.toLowerCase()](rutaConIds(fila.ruta)).send({});
        // Con varios permisos (#249), manda el primero que falta, en el orden de la ruta
        const falta = permisoQueFalta(fila, rol, DOC, { pedidos: true });
        if (!falta) {
            expect([401, 403]).not.toContain(res.status);
        } else if (falta.falta === 'ROL') {
            expect(res.status).toBe(403);
            expect(res.body.codigo).toBeUndefined();
            expect(res.body.permiso).toBe(falta.permiso);
        } else {
            esperarFueraDeLaAplicacion(res, falta.permiso);
        }
    });
});

describe('Roles COCINA y CAFETERIA (sesión de la web)', () => {
    test.each(['COCINA', 'CAFETERIA'])('%s ve las comandas y el estado del día, y nada más', async (rol) => {
        const api = await comoRol(rol);
        expect((await api.get('/comandas')).status).toBe(200);
        expect((await api.get('/jornadas/estado')).status).toBe(200);
        for (const ruta of ['/mesas', '/ordenes', '/productos', '/jornadas/actual', '/clientes']) {
            expect((await api.get(ruta)).status).toBe(403);
        }
        expect([...(await api.get('/empleados/perfil')).body.permisos].sort()).toEqual(
            ['comandas.entregar', 'comandas.preparar', 'comandas.ver', 'dia.ver'].sort()
        );
    });
});

describe('GET /jornadas/estado', () => {
    test('solo dice si el día está abierto: sin montos, fechas ni empleados', async () => {
        const api = await comoRol('COCINA');
        const res = await api.get('/jornadas/estado');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ abierto: true });
        expect(res.headers['cache-control']).toBe('no-cache, private');
    });
});

describe('El dinero y el día no se tocan desde la PWA', () => {
    let meseroPwa;
    let mesero;
    let cajeroPwa;
    let cajero;
    let adminPwa;

    beforeAll(async () => {
        meseroPwa = await comoRolEnPedidos('MESERO');
        mesero = await comoRol('MESERO');
        cajeroPwa = await comoRolEnPedidos('CAJERO');
        cajero = await comoRol('CAJERO');
        adminPwa = await comoRolEnPedidos('ADMIN');
    });

    // La PWA sí toma el pedido: abre la mesa y agrega un cappuccino (18 Bs)
    async function ordenDesdeLaPwa() {
        const mesa = await mesaLibre();
        const orden = await meseroPwa.post('/ordenes').send({ mesa_id: mesa.id });
        expect(orden.status).toBe(201);
        const cappuccino = await producto('Cappuccino');
        const item = await meseroPwa
            .post('/ordenes-productos')
            .send({ orden_id: orden.body.orden.id, producto_id: cappuccino.id, cantidad: 1 });
        expect(item.status).toBe(201);
        return orden.body.orden;
    }

    test('el mesero no cobra desde la PWA, y en la caja sí', async () => {
        const orden = await ordenDesdeLaPwa();

        const desdeLaPwa = await meseroPwa
            .post(`/ordenes/${orden.id}/cobros`)
            .send({ pagos: [{ tipo: 'EFECTIVO', monto: 18 }] });
        esperarFueraDeLaAplicacion(desdeLaPwa, 'ordenes.cobrar');
        expect((await Orden.findByPk(orden.id)).finalizado).toBe(false);

        const enLaCaja = await cobrarEnEfectivo(mesero, orden.id);
        expect(enLaCaja.status).toBe(201);
        expect((await Orden.findByPk(orden.id)).finalizado).toBe(true);
    });

    test('el ADMIN tampoco cobra desde la PWA', async () => {
        const orden = await ordenDesdeLaPwa();
        const res = await adminPwa
            .post(`/ordenes/${orden.id}/cobros`)
            .send({ pagos: [{ tipo: 'EFECTIVO', monto: 18 }] });
        esperarFueraDeLaAplicacion(res, 'ordenes.cobrar');
        expect((await cobrarEnEfectivo(cajero, orden.id)).status).toBe(201);
    });

    test('el cajero no anula un cobro desde la PWA, y en la caja sí', async () => {
        const orden = await ordenDesdeLaPwa();
        const cobro = await cobrarEnEfectivo(cajero, orden.id);
        expect(cobro.status).toBe(201);
        const ruta = `/ordenes/${orden.id}/cobros/${cobro.body.cobro.id}`;

        esperarFueraDeLaAplicacion(await cajeroPwa.delete(ruta).send({}), 'pagos.anular');
        expect((await Orden.findByPk(orden.id)).finalizado).toBe(true);

        expect((await cajero.delete(ruta).send({})).status).toBe(200);
        // Se vuelve a cobrar: el cierre del día de la prueba siguiente exige cero órdenes abiertas
        expect((await cobrarEnEfectivo(cajero, orden.id)).status).toBe(201);
    });

    test('el día no se cierra, no se abre ni se reabre desde la PWA, y en la caja sí se cierra', async () => {
        const firma = { ci: USUARIOS.CAJERO.ci, contrasenia: USUARIOS.CAJERO.contrasenia };
        const jornada = await Jornada.findOne({ where: { cerrada_en: null } });

        esperarFueraDeLaAplicacion(await cajeroPwa.post('/jornadas/actual/cerrar').send(firma), 'dia.abrir_cerrar');
        expect((await meseroPwa.get('/jornadas/estado')).body).toEqual({ abierto: true });

        expect(
            (
                await cajero
                    .post('/jornadas/actual/cerrar')
                    .send({ ...firma, monto_contado: 0, cerrar_sin_entregar: true })
            ).status
        ).toBe(200);
        expect((await meseroPwa.get('/jornadas/estado')).body).toEqual({ abierto: false });

        esperarFueraDeLaAplicacion(await cajeroPwa.post('/jornadas').send(firma), 'dia.abrir_cerrar');
        esperarFueraDeLaAplicacion(
            await adminPwa
                .post(`/jornadas/${jornada.id}/reabrir`)
                .send({ ci: USUARIOS.ADMIN.ci, contrasenia: USUARIOS.ADMIN.contrasenia, motivo: 'Prueba' }),
            'dia.abrir_cerrar'
        );
        expect(await Jornada.count({ where: { cerrada_en: null } })).toBe(0);
    });
});
