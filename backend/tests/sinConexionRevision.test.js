'use strict';

// Revisión de conflictos del modo sin internet y candado del cierre del día (#298, ADR-016 decisiones
// 11, 15 y 16).
const { randomUUID } = require('crypto');
const { anonimo, comoRol, iniciarSesion, USUARIOS } = require('./soporte/api');
const { mesaLibre } = require('./soporte/datos');
const { repetirCarrera } = require('./soporte/carreras');
const { sequelize, Producto, Jornada, Orden, Empleado, OperacionSinConexion } = require('../src/models');

const LOTES = '/sin-conexion/lotes';
const REVISION = '/sin-conexion/revision';
const RESOLVER = '/sin-conexion/revision/resolver';
const FOTO = '/sin-conexion/foto';
const MINUTO = 60 * 1000;

let caja; // el cajero: sube los lotes y cierra el día
let admin;
let tokenMesero; // la sesión que estaba abierta en la caja durante el corte
let jornada;
let cafe; // 10 Bs

const hace = (minutos) => new Date(Date.now() - minutos * MINUTO).toISOString();

beforeAll(async () => {
    caja = await comoRol('CAJERO');
    admin = await comoRol('ADMIN');
    tokenMesero = await iniciarSesion('MESERO');
    jornada = await Jornada.findOne({ where: { cerrada_en: null } });
    await jornada.update({ abierta_en: new Date(Date.now() - 180 * MINUTO) });
    cafe = await Producto.create({ nombre: 'Café revisión', precio: 10, zona: 'CAFETERIA' });
});

function lote(operaciones, extra = {}) {
    return {
        clave: randomUUID(),
        jornada_id: jornada.id,
        foto_en: hace(120),
        sesion: tokenMesero,
        dispositivo: 'Caja de prueba',
        operaciones,
        ...extra
    };
}

const op = (tipo, orden, datos = {}, ocurrio_en = hace(60)) => ({
    clave: randomUUID(),
    tipo,
    orden,
    ocurrio_en,
    datos
});
const pedirCafe = (orden) =>
    op('PEDIR', orden, {
        pedido: randomUUID(),
        lineas: [{ uuid: randomUUID(), producto_id: cafe.id, cantidad: 1, precio: 10 }]
    });
const cobrar = (orden, monto) => op('COBRAR', orden, { cobro: randomUUID(), pagos: [{ tipo: 'EFECTIVO', monto }] });

const subir = (cuerpo) => caja.post(LOTES).send(cuerpo).expect(200);
const cerrarDia = () =>
    caja.post('/jornadas/actual/cerrar').send({ ...USUARIOS.CAJERO, monto_contado: 0, cerrar_sin_entregar: true });
// Las pruebas que cierran el día lo dejan abierto otra vez para las siguientes
const reabrirDirecto = () =>
    Jornada.update({ cerrada_en: null, cerrada_por: null, resumen: null }, { where: { id: jornada.id } });

// Una orden que no existe en el servidor: conflicto ORDEN_NO_EXISTE sin dejar órdenes abiertas
const ordenInexistente = () => 900_000 + Math.floor(Math.random() * 90_000);

async function conflictoSinOrden() {
    const { body } = await subir(lote([pedirCafe(ordenInexistente())]));
    expect(body.operaciones[0]).toMatchObject({ estado: 'CONFLICTO', motivo: 'ORDEN_NO_EXISTE' });
    return OperacionSinConexion.findOne({ where: { clave: body.operaciones[0].clave } });
}

// Resuelve todo lo pendiente, para que cada prueba empiece sin conflictos que bloqueen el cierre
async function resolverTodo() {
    const pendientes = await OperacionSinConexion.findAll({ where: { estado: 'CONFLICTO' } });
    if (pendientes.length > 0) {
        await admin
            .post(RESOLVER)
            .send({ operaciones: pendientes.map((o) => o.id), nota: 'Limpieza de la prueba' })
            .expect(200);
    }
}

describe('quién puede revisar', () => {
    test('sin sesión 401; cajero, mesero, cocina y cafetería 403', async () => {
        await anonimo.get(REVISION).expect(401);
        await anonimo
            .post(RESOLVER)
            .send({ operaciones: [1], nota: 'x' })
            .expect(401);
        for (const rol of ['CAJERO', 'MESERO', 'COCINA', 'CAFETERIA']) {
            const api = await comoRol(rol);
            await api.get(REVISION).expect(403);
            await api
                .post(RESOLVER)
                .send({ operaciones: [1], nota: 'x' })
                .expect(403);
        }
    });

    test('un estado de lista desconocido es 400', async () => {
        await admin.get(`${REVISION}?estado=todas`).expect(400);
    });
});

describe('la revisión', () => {
    afterEach(resolverTodo);

    test('lista los conflictos agrupados por orden, con lo que registró la caja y los nombres', async () => {
        const mesa = await mesaLibre();
        const enLinea = await caja.post('/ordenes').send({ mesa_id: mesa.id }).expect(201);
        const orden = randomUUID();
        const { body } = await subir(
            lote([op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO' }), pedirCafe(orden)])
        );
        expect(body.operaciones.map((o) => o.motivo)).toEqual(['MESA_OCUPADA', 'ORDEN_EN_CONFLICTO']);

        const { body: revision } = await admin.get(REVISION).expect(200);
        expect(revision.estado).toBe('pendientes');
        expect(revision.jornada_abierta.id).toBe(jornada.id);
        const grupo = revision.ordenes.find((g) => g.orden === orden);
        expect(grupo).toMatchObject({
            orden_id: null,
            mesa: { id: mesa.id, nombre: mesa.nombre },
            conflictos: 2,
            bloquea_cierre: true
        });
        expect(grupo.operaciones.map((o) => [o.tipo, o.estado, o.motivo])).toEqual([
            ['ABRIR_ORDEN', 'CONFLICTO', 'MESA_OCUPADA'],
            ['PEDIR', 'CONFLICTO', 'ORDEN_EN_CONFLICTO']
        ]);
        const mesero = await Empleado.findOne({ where: { rol: 'MESERO' } });
        expect(grupo.operaciones[1].lote).toMatchObject({
            dispositivo: 'Caja de prueba',
            jornada: { id: jornada.id },
            sesion: { id: mesero.id, nombre: mesero.nombre }
        });
        expect(grupo.operaciones[1].datos.lineas[0]).toMatchObject({ producto_id: cafe.id, precio: 1000 });
        expect(revision.nombres.productos[cafe.id]).toBe('Café revisión');
        expect(revision.pendientes.conflictos).toBeGreaterThanOrEqual(2);

        // Se deja la mesa libre para las demás pruebas
        await caja.delete(`/ordenes/${enLinea.body.orden.id}`).expect(200);
    });

    test('la foto de la caja dice qué órdenes siguen en conflicto, y deja de decirlo al resolverlas (#552)', async () => {
        const fila = await conflictoSinOrden();
        const enFoto = async () => (await caja.get(FOTO).expect(200)).body.ordenes_en_conflicto;
        expect(await enFoto()).toEqual([fila.orden_ref]);
        await admin
            .post(RESOLVER)
            .send({ operaciones: [fila.id], nota: 'Cobrado en la caja' })
            .expect(200);
        expect(await enFoto()).toEqual([]);
    });

    test('resolver con una nota: el conflicto pasa a DESCARTADA con quién y cuándo; nada se borra', async () => {
        const conflicto = await conflictoSinOrden();
        await admin
            .post(RESOLVER)
            .send({ operaciones: [conflicto.id] })
            .expect(400);
        await admin
            .post(RESOLVER)
            .send({ operaciones: [conflicto.id], nota: '   ' })
            .expect(400);
        await admin
            .post(RESOLVER)
            .send({ operaciones: [conflicto.id], nota: 'x'.repeat(256) })
            .expect(400);
        await admin.post(RESOLVER).send({ operaciones: [], nota: 'Nota' }).expect(400);
        await admin
            .post(RESOLVER)
            .send({ operaciones: ['1'], nota: 'Nota' })
            .expect(400);
        const noExiste = await admin
            .post(RESOLVER)
            .send({ operaciones: [conflicto.id, 99_999_999], nota: 'Nota' })
            .expect(404);
        expect(noExiste.body).toMatchObject({ codigo: 'NO_EXISTE', operaciones: [99_999_999] });

        const { body } = await admin
            .post(RESOLVER)
            .send({ operaciones: [conflicto.id], nota: '  Se anotó a mano en la caja.  ' })
            .expect(200);
        expect(body).toEqual({ resueltas: 1 });

        const adminFila = await Empleado.findOne({ where: { rol: 'ADMIN' } });
        await conflicto.reload();
        expect(conflicto).toMatchObject({
            estado: 'DESCARTADA',
            motivo: 'ORDEN_NO_EXISTE',
            resuelta_por: adminFila.id,
            nota_resolucion: 'Se anotó a mano en la caja.'
        });
        expect(conflicto.resuelta_en).toBeInstanceOf(Date);

        const pendientes = (await admin.get(REVISION).expect(200)).body;
        expect(pendientes.ordenes.flatMap((g) => g.operaciones).map((o) => o.id)).not.toContain(conflicto.id);
        const resueltas = (await admin.get(`${REVISION}?estado=resueltas`).expect(200)).body;
        const resuelta = resueltas.ordenes.flatMap((g) => g.operaciones).find((o) => o.id === conflicto.id);
        expect(resuelta).toMatchObject({
            estado: 'DESCARTADA',
            resuelta_por: { id: adminFila.id, nombre: adminFila.nombre },
            nota_resolucion: 'Se anotó a mano en la caja.'
        });

        // Otra vez: 409 y la nota no cambia
        const otraVez = await admin
            .post(RESOLVER)
            .send({ operaciones: [conflicto.id], nota: 'Otra nota' })
            .expect(409);
        expect(otraVez.body).toMatchObject({ codigo: 'YA_RESUELTA', operaciones: [conflicto.id] });
        expect((await conflicto.reload()).nota_resolucion).toBe('Se anotó a mano en la caja.');
    });

    test('todo o nada: si una no se puede resolver, no se resuelve ninguna', async () => {
        const conflicto = await conflictoSinOrden();
        const sinAvisos = await subir(
            lote([op('ABRIR_ORDEN', randomUUID(), { mesa_id: (await mesaLibre()).id, modo_juegos: 'TAMANO' })])
        );
        const aplicada = await OperacionSinConexion.findOne({ where: { clave: sinAvisos.body.operaciones[0].clave } });
        expect(aplicada.avisos).toEqual([]);
        const res = await admin
            .post(RESOLVER)
            .send({ operaciones: [conflicto.id, aplicada.id], nota: 'Nota' })
            .expect(409);
        expect(res.body).toMatchObject({ codigo: 'SIN_NADA_QUE_REVISAR', operaciones: [aplicada.id] });
        expect((await conflicto.reload()).estado).toBe('CONFLICTO');

        // La orden abierta sin internet ocupó su mesa: se libera para las demás pruebas
        await caja.delete(`/ordenes/${aplicada.orden_id}`).expect(200);
    });

    test('los avisos sin revisar se listan y se marcan como revisados sin cambiar su estado', async () => {
        const mesa = await mesaLibre();
        const orden = randomUUID();
        // Hace 10 horas: antes de la apertura del día, se corrige al borde con HORA_CORREGIDA
        const { body } = await subir(
            lote([
                op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO' }, hace(600)),
                op('LIBERAR_MESA', orden)
            ])
        );
        expect(body.operaciones[0].avisos.map((a) => a.codigo)).toEqual(['HORA_CORREGIDA']);
        const conAviso = await OperacionSinConexion.findOne({ where: { clave: body.operaciones[0].clave } });

        const { body: revision } = await admin.get(REVISION).expect(200);
        const grupo = revision.ordenes.find((g) => g.orden === orden);
        expect(grupo).toMatchObject({ conflictos: 0, bloquea_cierre: false });
        expect(grupo.operaciones.map((o) => o.id)).toEqual([conAviso.id]);
        expect(revision.pendientes.avisos).toBeGreaterThanOrEqual(1);

        await admin
            .post(RESOLVER)
            .send({ operaciones: [conAviso.id], nota: 'El reloj de la caja estaba atrasado.' })
            .expect(200);
        await conAviso.reload();
        expect(conAviso.estado).toBe('APLICADA');
        expect(conAviso.nota_resolucion).toBe('El reloj de la caja estaba atrasado.');
        const despues = (await admin.get(REVISION).expect(200)).body;
        expect(despues.ordenes.find((g) => g.orden === orden)).toBeUndefined();
    });

    test('resueltos los conflictos de una orden, lo que llega después para ella se aplica', async () => {
        const mesa = await mesaLibre();
        const {
            body: { orden }
        } = await caja.post('/ordenes').send({ mesa_id: mesa.id }).expect(201);
        await caja
            .post('/ordenes-productos')
            .send({ orden_id: orden.id, producto_id: cafe.id, cantidad: 1 })
            .expect(201);

        // La caja cobró 20 por algo que en el servidor vale 10: PAGO_SUPERA
        const primero = await subir(lote([cobrar(orden.id, 20)]));
        expect(primero.body.operaciones[0]).toMatchObject({ estado: 'CONFLICTO', motivo: 'PAGO_SUPERA' });
        const segundo = await subir(lote([cobrar(orden.id, 10)]));
        expect(segundo.body.operaciones[0]).toMatchObject({ estado: 'CONFLICTO', motivo: 'ORDEN_EN_CONFLICTO' });

        const ids = (await OperacionSinConexion.findAll({ where: { orden_ref: String(orden.id) } })).map((o) => o.id);
        await admin
            .post(RESOLVER)
            .send({ operaciones: ids, nota: 'Se devolvieron 10 Bs: se cobra de nuevo lo que corresponde.' })
            .expect(200);

        const tercero = await subir(
            lote([{ ...cobrar(orden.id, 10), datos: { ...cobrar(orden.id, 10).datos, cierra: true } }])
        );
        expect(tercero.body.operaciones[0]).toMatchObject({ estado: 'APLICADA' });
        expect((await Orden.findByPk(orden.id)).finalizado).toBe(true);
    });

    test('dos administradores resuelven lo mismo a la vez: uno resuelve y el otro recibe 409', async () => {
        const otroAdmin = await comoRol('ADMIN');
        const conflictos = [];
        for (let i = 0; i < 6; i++) conflictos.push(await conflictoSinOrden());
        const estados = await repetirCarrera(6, (ronda) => [
            admin.post(RESOLVER).send({ operaciones: [conflictos[ronda - 1].id], nota: `Primera ${ronda}` }),
            otroAdmin.post(RESOLVER).send({ operaciones: [conflictos[ronda - 1].id], nota: `Segunda ${ronda}` })
        ]);
        expect(estados).toEqual(Array.from({ length: 6 }, () => [200, 409]));
        for (const c of conflictos) {
            await c.reload();
            expect(c.estado).toBe('DESCARTADA');
            expect(c.nota_resolucion).toMatch(/^(Primera|Segunda) \d$/);
        }
    });
});

describe('candado del cierre (decisión 15)', () => {
    afterEach(async () => {
        await resolverTodo();
        await reabrirDirecto();
    });

    test('con un conflicto sin resolver del día no se cierra (409); resuelto, sí', async () => {
        const conflicto = await conflictoSinOrden();
        const res = await cerrarDia().expect(409);
        expect(res.body).toMatchObject({
            codigo: 'CONFLICTOS_SIN_RESOLVER',
            conflictos: 1,
            ordenesEnConflicto: [{ orden: conflicto.orden_ref, orden_id: null }]
        });
        expect((await jornada.reload()).cerrada_en).toBeNull();

        await admin
            .post(RESOLVER)
            .send({ operaciones: [conflicto.id], nota: 'Se anotó a mano.' })
            .expect(200);
        await cerrarDia().expect(200);
    });

    test('los avisos no bloquean el cierre', async () => {
        const mesa = await mesaLibre();
        const orden = randomUUID();
        await subir(
            lote([
                op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO' }, hace(600)),
                op('LIBERAR_MESA', orden)
            ])
        );
        await cerrarDia().expect(200);
    });

    test('un conflicto de un lote de otro día (DIA_DISTINTO) se revisa pero no bloquea este día', async () => {
        const mesero = await Empleado.findOne({ where: { rol: 'MESERO' } });
        const vieja = await Jornada.create({
            fecha: '2026-01-03',
            abierta_por: mesero.id,
            abierta_en: new Date('2026-01-03T12:00:00Z'),
            cerrada_por: mesero.id,
            cerrada_en: new Date('2026-01-03T23:00:00Z')
        });
        const { body } = await subir(lote([pedirCafe(ordenInexistente())], { jornada_id: vieja.id }));
        expect(body.operaciones[0]).toMatchObject({ estado: 'CONFLICTO', motivo: 'DIA_DISTINTO' });
        const { body: revision } = await admin.get(REVISION).expect(200);
        const grupo = revision.ordenes.find((g) => g.orden === body.operaciones[0].orden);
        expect(grupo).toMatchObject({ conflictos: 1, bloquea_cierre: false });
        await cerrarDia().expect(200);
    });

    test('el día se cierra entre que se evalúa una orden y se guarda su conflicto: se vuelve a evaluar', async () => {
        // Se fuerza el hueco: justo antes de la transacción que guarda el conflicto, se cierra el día por
        // la ruta de siempre. Sin el bloqueo, el conflicto ORDEN_NO_EXISTE quedaría guardado en un día ya
        // cerrado (el cierre no lo vio). Con el bloqueo, la orden se vuelve a evaluar y queda DIA_CERRADO.
        const original = sequelize.transaction.bind(sequelize);
        let llamadas = 0;
        let cierre;
        const espia = jest.spyOn(sequelize, 'transaction').mockImplementation(async (...args) => {
            llamadas += 1;
            if (llamadas === 2) cierre = await cerrarDia();
            return original(...args);
        });
        let body;
        try {
            ({ body } = await subir(lote([pedirCafe(ordenInexistente())])));
        } finally {
            espia.mockRestore();
        }
        expect(cierre.status).toBe(200);
        expect(body.operaciones[0]).toMatchObject({ estado: 'CONFLICTO', motivo: 'DIA_CERRADO' });
    });

    test('carrera real: subir un conflicto y cerrar a la vez nunca deja un conflicto del día abierto fuera del cierre', async () => {
        const rondas = 6;
        for (let ronda = 1; ronda <= rondas; ronda++) {
            const [subida, cierre] = await Promise.all([
                caja.post(LOTES).send(lote([pedirCafe(ordenInexistente())])),
                cerrarDia()
            ]);
            expect(subida.status).toBe(200);
            const guardada = await OperacionSinConexion.findOne({ where: { clave: subida.body.operaciones[0].clave } });
            if (cierre.status === 200) {
                // El cierre ganó: el conflicto llegó después y dice DIA_CERRADO
                expect(guardada.motivo).toBe('DIA_CERRADO');
            } else {
                // La subida ganó: el cierre vio el conflicto
                expect(cierre.status).toBe(409);
                expect(cierre.body.codigo).toBe('CONFLICTOS_SIN_RESOLVER');
                expect(guardada.motivo).toBe('ORDEN_NO_EXISTE');
            }
            await resolverTodo();
            await reabrirDirecto();
        }
    });
});
