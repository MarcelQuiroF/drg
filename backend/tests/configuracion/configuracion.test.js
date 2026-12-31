'use strict';

// Configuración tipada con historial (#230, D2, D3, D4 y D8 del plan de #228, ADR-014): el catálogo
// y la base tienen las mismas claves, leer() convierte cada tipo y falla a la vista si falta una clave,
// la base rechaza valores con la forma equivocada (CHECK), las rutas validan y piden su permiso, y cada
// cambio queda en configuracion_cambio con el valor anterior correcto, también con dos cambios a la vez.
const { comoRol } = require('../soporte/api');
const { sequelize } = require('../../src/models');
const configuracionService = require('../../src/services/configuracionService');
const { CATALOGO, GRUPOS, clavesDelGrupo } = require('../../src/config/configuracion');

let admin;
let cajero;
let mesero;

const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const valorGuardado = async (clave) =>
    (await filas('SELECT valor FROM configuracion WHERE clave = :clave', { clave }))[0]?.valor;
const cambiosDe = (clave) =>
    filas(
        `SELECT c.valor_anterior, c.valor_nuevo, e.ci
         FROM configuracion_cambio c JOIN empleado e ON e.id = c.empleado_id
         WHERE c.clave = :clave ORDER BY c.id`,
        { clave }
    );
const idDe = async (ci) => (await filas('SELECT id FROM empleado WHERE ci = :ci', { ci }))[0].id;
const ADMIN_CI = '1234567LP';
const MESERO_CI = '3456789LP';

// Vuelve una clave a su valor y borra el historial, para que cada prueba empiece igual
async function restaurar() {
    await sequelize.query(
        `TRUNCATE configuracion_cambio RESTART IDENTITY;
         UPDATE configuracion SET valor = 'SI' WHERE clave = 'avisar_comida_sin_entregar';
         UPDATE configuracion SET valor = 'TAMANO' WHERE clave = 'modo_cobro_juegos';
         UPDATE configuracion SET valor = '10.00' WHERE clave = 'precio_entrada';
         UPDATE configuracion SET valor = '30' WHERE clave IN ('minutos_tolerancia', 'ventana_llegada');
         UPDATE configuracion SET valor = '120' WHERE clave = 'ventana_bloqueo';`
    );
}

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    cajero = await comoRol('CAJERO');
    mesero = await comoRol('MESERO');
});

beforeEach(restaurar);

describe('Catálogo y base', () => {
    test('el catálogo (config/configuracion.js) y la base tienen las mismas claves, con el mismo tipo', async () => {
        const enLaBase = await filas('SELECT clave, tipo FROM configuracion ORDER BY clave');
        expect(enLaBase.map((f) => f.clave)).toEqual(Object.keys(CATALOGO).sort());
        for (const { clave, tipo } of enLaBase) expect(tipo).toBe(CATALOGO[clave].tipo);
    });

    test('cada clave del catálogo pide un permiso que existe, y su grupo es uno de los del catálogo', () => {
        const { existePermiso } = require('../../src/config/permisos');
        for (const definicion of Object.values(CATALOGO)) {
            expect(existePermiso(definicion.permiso)).toBe(true);
            expect(Object.values(GRUPOS)).toContain(definicion.grupo);
        }
    });

    test('D8: al desplegar, cobro por tamaño y entrada en 10.00; RN-02: tolerancia de 30 min', async () => {
        expect(await valorGuardado('modo_cobro_juegos')).toBe('TAMANO');
        expect(await valorGuardado('precio_entrada')).toBe('10.00');
        expect(await valorGuardado('minutos_tolerancia')).toBe('30');
    });

    test.each([
        ['un precio con letras', 'precio_entrada', 'abc'],
        ['un precio con un decimal', 'precio_entrada', '10.5'],
        ['un precio negativo', 'precio_entrada', '-1.00'],
        ['un modo desconocido', 'modo_cobro_juegos', 'GRATIS'],
        ['un entero con decimales', 'minutos_tolerancia', '1.5'],
        ['un entero negativo', 'minutos_tolerancia', '-5'],
        ['un entero vacío', 'ventana_bloqueo', '']
    ])('la base rechaza %s aunque se escriba directo (CHECK)', async (_caso, clave, valor) => {
        await expect(
            sequelize.query('UPDATE configuracion SET valor = :valor WHERE clave = :clave', {
                replacements: { clave, valor }
            })
        ).rejects.toMatchObject({ parent: { code: '23514' } });
    });

    test('la base no deja cambiar el tipo del precio ni del modo', async () => {
        await expect(
            sequelize.query("UPDATE configuracion SET tipo = 'ENTERO', valor = '10' WHERE clave = 'precio_entrada'")
        ).rejects.toMatchObject({ parent: { code: '23514', constraint: 'configuracion_precio_entrada_es_dinero' } });
        await expect(
            sequelize.query("UPDATE configuracion SET tipo = 'ENTERO', valor = '1' WHERE clave = 'modo_cobro_juegos'")
        ).rejects.toMatchObject({ parent: { code: '23514', constraint: 'configuracion_modo_cobro_juegos' } });
    });
});

describe('leer', () => {
    test('lee varias claves de una vez y convierte cada tipo: número, centavos y texto', async () => {
        await sequelize.query("UPDATE configuracion SET valor = '12.50' WHERE clave = 'precio_entrada'");
        const valores = await configuracionService.leer(['ventana_bloqueo', 'precio_entrada', 'modo_cobro_juegos']);
        expect(valores).toEqual({ ventana_bloqueo: 120, precio_entrada: 1250, modo_cobro_juegos: 'TAMANO' });
    });

    test('las Dragomonedas siguen recibiendo números (la comparación === 1 sigue valiendo)', async () => {
        const valores = await configuracionService.leer(['puntos_carga_masiva_cajero', 'puntos_max_numeros']);
        expect(valores).toEqual({ puntos_carga_masiva_cajero: 0, puntos_max_numeros: 10 });
    });

    test('sin valor de respaldo: si falta una clave, falla con un mensaje que dice qué hacer', async () => {
        const t = await sequelize.transaction();
        try {
            await sequelize.query("DELETE FROM configuracion WHERE clave = 'minutos_tolerancia'", { transaction: t });
            await expect(configuracionService.leer(['minutos_tolerancia'], { transaction: t })).rejects.toThrow(
                /Falta la clave de configuración "minutos_tolerancia".*db:preparar/
            );
        } finally {
            await t.rollback();
        }
        expect(await valorGuardado('minutos_tolerancia')).toBe('30');
    });

    test('una clave que no está en el catálogo es un error del código', async () => {
        await expect(configuracionService.leer(['clave_inventada'])).rejects.toThrow(/no está en el catálogo/);
    });
});

describe('GET /configuracion (solo sesión)', () => {
    test('devuelve cada clave con su tipo, su valor y lo que dice el catálogo; los enteros siguen como número', async () => {
        const res = await mesero.get('/configuracion');
        expect(res.status).toBe(200);
        const porClave = Object.fromEntries(res.body.map((c) => [c.clave, c]));
        expect(Object.keys(porClave).sort()).toEqual(Object.keys(CATALOGO).sort());
        // El modal de reservas lee clave y valor: el valor sigue siendo un número
        expect(porClave.minutos_tolerancia).toMatchObject({
            tipo: 'ENTERO',
            valor: 30,
            grupo: 'reservas',
            unidad: 'min',
            minimo: 0,
            maximo: 1440,
            permiso: 'configuracion.editar'
        });
        expect(porClave.precio_entrada).toMatchObject({
            tipo: 'DINERO',
            valor: '10.00',
            unidad: 'Bs',
            maximo: 9999.99
        });
        expect(porClave.modo_cobro_juegos).toMatchObject({ tipo: 'OPCION', valor: 'TAMANO' });
        expect(porClave.modo_cobro_juegos.opciones.map((o) => o.valor)).toEqual(['TAMANO', 'ENTRADA']);
        expect(typeof porClave.minutos_tolerancia.etiqueta).toBe('string');
        // #451: cada ajuste de la pantalla trae su pregunta y la línea de ayuda; las Dragomonedas, solo el nombre
        for (const fila of Object.values(porClave)) {
            if (fila.grupo === 'dragomonedas') expect(fila.ayuda).toBeNull();
            else expect(fila.ayuda).toEqual(CATALOGO[fila.clave].ayuda);
        }
        expect(porClave.minutos_tolerancia.ayuda).toMatch(/reserva vence/);
    });
});

describe('PUT /configuracion (configuracion.editar: tiempos de reserva)', () => {
    test('el mesero cambia un tiempo y queda en el historial con su nombre', async () => {
        const res = await mesero.put('/configuracion').send({
            configuraciones: [
                { clave: 'minutos_tolerancia', valor: '45' },
                { clave: 'ventana_llegada', valor: 30 }
            ]
        });
        expect(res.status).toBe(200);
        expect(res.body.message).toMatch(/actualizada/);
        expect(await valorGuardado('minutos_tolerancia')).toBe('45');
        expect(await cambiosDe('minutos_tolerancia')).toEqual([
            { valor_anterior: '30', valor_nuevo: '45', ci: MESERO_CI }
        ]);
        // ventana_llegada no cambió: no deja fila en el historial
        expect(await cambiosDe('ventana_llegada')).toEqual([]);
    });

    test('una clave del cobro responde 400, aunque la mande el admin, y no se guarda', async () => {
        for (const api of [mesero, admin]) {
            const res = await api
                .put('/configuracion')
                .send({ configuraciones: [{ clave: 'precio_entrada', valor: 1 }] });
            expect(res.status).toBe(400);
            expect(res.body.message).toMatch(/PUT \/configuracion\/cobro/);
        }
        expect(await valorGuardado('precio_entrada')).toBe('10.00');
    });

    test('más de 1440 minutos (un día) responde 400: es un límite técnico contra errores de tipeo', async () => {
        const res = await cajero
            .put('/configuracion')
            .send({ configuraciones: [{ clave: 'ventana_bloqueo', valor: 1441 }] });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/entero de 0 a 1440/);
    });

    test('la misma clave dos veces responde 400 y no guarda nada', async () => {
        const res = await cajero.put('/configuracion').send({
            configuraciones: [
                { clave: 'ventana_bloqueo', valor: 90 },
                { clave: 'ventana_bloqueo', valor: 60 }
            ]
        });
        expect(res.status).toBe(400);
        expect(await valorGuardado('ventana_bloqueo')).toBe('120');
    });

    test('si un valor es inválido no se guarda ninguno (todo o nada)', async () => {
        const res = await cajero.put('/configuracion').send({
            configuraciones: [
                { clave: 'ventana_llegada', valor: 15 },
                { clave: 'ventana_bloqueo', valor: 'mucho' }
            ]
        });
        expect(res.status).toBe(400);
        expect(await valorGuardado('ventana_llegada')).toBe('30');
        expect(await cambiosDe('ventana_llegada')).toEqual([]);
    });
});

describe('PUT /configuracion/cobro (configuracion.cobro: solo ADMIN)', () => {
    test('el admin cambia el modo y el precio; responde los valores que quedaron y anota el historial', async () => {
        const res = await admin.put('/configuracion/cobro').send({ modo_cobro_juegos: 'ENTRADA', precio_entrada: 12 });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ modo_cobro_juegos: 'ENTRADA', precio_entrada: '12.00' });
        expect(await valorGuardado('modo_cobro_juegos')).toBe('ENTRADA');
        expect(await valorGuardado('precio_entrada')).toBe('12.00');
        expect(await cambiosDe('modo_cobro_juegos')).toEqual([
            { valor_anterior: 'TAMANO', valor_nuevo: 'ENTRADA', ci: ADMIN_CI }
        ]);
        expect(await cambiosDe('precio_entrada')).toEqual([
            { valor_anterior: '10.00', valor_nuevo: '12.00', ci: ADMIN_CI }
        ]);
    });

    test.each([
        ['7.5', '7.50'],
        [7.5, '7.50'],
        ['0', '0.00'],
        [9999.99, '9999.99'],
        [' 15.25 ', '15.25']
    ])('el precio %p se guarda como %p', async (precio, guardado) => {
        const res = await admin.put('/configuracion/cobro').send({ precio_entrada: precio });
        expect(res.status).toBe(200);
        expect(await valorGuardado('precio_entrada')).toBe(guardado);
    });

    test.each([
        ['tres decimales', { precio_entrada: 12.345 }],
        ['negativo', { precio_entrada: -1 }],
        ['más de 9999.99', { precio_entrada: 10000 }],
        ['texto', { precio_entrada: 'diez' }],
        ['vacío', { precio_entrada: '' }],
        ['null', { precio_entrada: null }],
        ['un booleano', { precio_entrada: true }],
        ['un modo desconocido', { modo_cobro_juegos: 'GRATIS' }],
        ['el modo en minúsculas', { modo_cobro_juegos: 'entrada' }],
        ['una clave de otro grupo', { minutos_tolerancia: 10 }],
        ['una clave que no existe', { precio_vip: 20 }],
        ['un cuerpo vacío', {}],
        ['una lista', [{ precio_entrada: 12 }]]
    ])('%s responde 400 y no cambia nada', async (_caso, cuerpo) => {
        const res = await admin.put('/configuracion/cobro').send(cuerpo);
        expect(res.status).toBe(400);
        expect(await valorGuardado('precio_entrada')).toBe('10.00');
        expect(await valorGuardado('modo_cobro_juegos')).toBe('TAMANO');
        expect(await filas('SELECT 1 FROM configuracion_cambio')).toHaveLength(0);
    });

    test('un modo válido con un precio inválido no guarda el modo (todo o nada)', async () => {
        const res = await admin.put('/configuracion/cobro').send({ modo_cobro_juegos: 'ENTRADA', precio_entrada: -5 });
        expect(res.status).toBe(400);
        expect(await valorGuardado('modo_cobro_juegos')).toBe('TAMANO');
    });

    test('el cajero y el mesero reciben 403 y no cambia nada', async () => {
        for (const api of [cajero, mesero]) {
            const res = await api.put('/configuracion/cobro').send({ precio_entrada: 1 });
            expect(res.status).toBe(403);
            expect(res.body.permiso).toBe('configuracion.cobro');
        }
        expect(await valorGuardado('precio_entrada')).toBe('10.00');
    });

    test('guardar el mismo valor no deja fila en el historial', async () => {
        const res = await admin.put('/configuracion/cobro').send({ modo_cobro_juegos: 'TAMANO', precio_entrada: '10' });
        expect(res.status).toBe(200);
        expect(await filas('SELECT 1 FROM configuracion_cambio')).toHaveLength(0);
    });
});

describe('PUT /configuracion/cierre (configuracion.cierre: solo ADMIN, #346)', () => {
    const CLAVE = 'avisar_comida_sin_entregar';

    test('el admin apaga el aviso de comida sin entregar y queda en el historial', async () => {
        expect(await valorGuardado(CLAVE)).toBe('SI');
        const res = await admin.put('/configuracion/cierre').send({ [CLAVE]: 'NO' });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ [CLAVE]: 'NO' });
        expect(await cambiosDe(CLAVE)).toEqual([{ valor_anterior: 'SI', valor_nuevo: 'NO', ci: ADMIN_CI }]);
    });

    test.each([
        ['otro texto', { [CLAVE]: 'QUIZAS' }],
        ['un booleano', { [CLAVE]: false }],
        ['una clave de otro grupo', { precio_entrada: 1 }],
        ['un cuerpo vacío', {}]
    ])('%s responde 400 y no cambia nada', async (_caso, cuerpo) => {
        expect((await admin.put('/configuracion/cierre').send(cuerpo)).status).toBe(400);
        expect(await valorGuardado(CLAVE)).toBe('SI');
        expect(await valorGuardado('precio_entrada')).toBe('10.00');
    });

    test('el cajero y el mesero reciben 403, y tampoco lo cambian con los tiempos de reserva', async () => {
        for (const api of [cajero, mesero]) {
            const res = await api.put('/configuracion/cierre').send({ [CLAVE]: 'NO' });
            expect(res.status).toBe(403);
            expect(res.body.permiso).toBe('configuracion.cierre');
            const reservas = await api.put('/configuracion').send({ configuraciones: [{ clave: CLAVE, valor: 'NO' }] });
            expect(reservas.status).toBe(400);
            expect(reservas.body.message).toMatch(/PUT \/configuracion\/cierre/);
        }
        expect(await valorGuardado(CLAVE)).toBe('SI');
    });
});

describe('PUT /puntos/configuracion también deja historial', () => {
    test('el tope que cambia el admin queda con el valor anterior', async () => {
        const res = await admin.put('/puntos/configuracion').send({ max_numeros: 5, carga_masiva_cajero: true });
        expect(res.status).toBe(200);
        expect(await cambiosDe('puntos_max_numeros')).toEqual([
            { valor_anterior: '10', valor_nuevo: '5', ci: ADMIN_CI }
        ]);
        expect(await cambiosDe('puntos_carga_masiva_cajero')).toEqual([
            { valor_anterior: '0', valor_nuevo: '1', ci: ADMIN_CI }
        ]);
        await admin.put('/puntos/configuracion').send({ max_numeros: 10, carga_masiva_cajero: false });
    });
});

describe('GET /configuracion/cambios (configuracion.cobro)', () => {
    test('el historial, el más reciente primero, con el nombre de quien cambió', async () => {
        await mesero.put('/configuracion').send({ configuraciones: [{ clave: 'ventana_bloqueo', valor: 90 }] });
        await admin.put('/configuracion/cobro').send({ precio_entrada: 11 });

        const res = await admin.get('/configuracion/cambios');
        expect(res.status).toBe(200);
        expect(res.body).toHaveLength(2);
        expect(res.body[0]).toMatchObject({
            clave: 'precio_entrada',
            etiqueta: CATALOGO.precio_entrada.etiqueta,
            valor_anterior: '10.00',
            valor_nuevo: '11.00',
            empleado: { id: await idDe(ADMIN_CI) }
        });
        expect(typeof res.body[0].empleado.nombre).toBe('string');
        expect(new Date(res.body[0].fecha).toString()).not.toBe('Invalid Date');
        expect(res.body[1]).toMatchObject({ clave: 'ventana_bloqueo', valor_anterior: '120', valor_nuevo: '90' });
        expect(res.body[1].empleado.id).toBe(await idDe(MESERO_CI));
    });

    test('?limite= corta la lista; un límite inválido responde 400', async () => {
        for (const precio of [11, 12, 13]) await admin.put('/configuracion/cobro').send({ precio_entrada: precio });
        const res = await admin.get('/configuracion/cambios?limite=2');
        expect(res.body.map((c) => c.valor_nuevo)).toEqual(['13.00', '12.00']);
        for (const limite of ['0', '201', 'muchos', '1.5']) {
            expect((await admin.get(`/configuracion/cambios?limite=${limite}`)).status).toBe(400);
        }
    });

    test('el cajero y el mesero reciben 403', async () => {
        for (const api of [cajero, mesero]) {
            const res = await api.get('/configuracion/cambios');
            expect(res.status).toBe(403);
            expect(res.body.permiso).toBe('configuracion.cobro');
        }
    });
});

describe('Concurrencia: dos cambios de la misma clave a la vez', () => {
    test('el segundo espera al primero y anota como "antes" el valor que dejó el primero', async () => {
        const adminId = await idDe(ADMIN_CI);
        const primero = await sequelize.transaction();
        let segundo;
        try {
            await configuracionService.escribir([{ clave: 'precio_entrada', valor: 12 }], adminId, {
                transaction: primero
            });
            // El primero todavía no confirma: el segundo tiene que quedar esperando el bloqueo
            let termino = false;
            segundo = configuracionService
                .escribir([{ clave: 'precio_entrada', valor: 15 }], adminId)
                .finally(() => (termino = true));
            await new Promise((resolver) => setTimeout(resolver, 300));
            expect(termino).toBe(false);
            await primero.commit();
        } catch (error) {
            await primero.rollback();
            throw error;
        }
        await segundo;

        expect(await valorGuardado('precio_entrada')).toBe('15.00');
        expect((await cambiosDe('precio_entrada')).map((c) => [c.valor_anterior, c.valor_nuevo])).toEqual([
            ['10.00', '12.00'],
            ['12.00', '15.00']
        ]);
    });

    test('por la API: varios cambios simultáneos dejan un historial encadenado, sin un "antes" repetido', async () => {
        const precios = [11, 12, 13, 14, 15];
        const respuestas = await Promise.all(
            precios.map((precio) => admin.put('/configuracion/cobro').send({ precio_entrada: precio }))
        );
        expect(respuestas.map((r) => r.status)).toEqual(precios.map(() => 200));

        const historial = await cambiosDe('precio_entrada');
        expect(historial).toHaveLength(precios.length);
        // Cada fila empieza donde terminó la anterior, y la última es el valor guardado
        expect(historial[0].valor_anterior).toBe('10.00');
        for (let i = 1; i < historial.length; i++) {
            expect(historial[i].valor_anterior).toBe(historial[i - 1].valor_nuevo);
        }
        expect(historial.at(-1).valor_nuevo).toBe(await valorGuardado('precio_entrada'));
    });
});

test('las claves del grupo cobro son exactamente el modo y el precio', () => {
    expect(clavesDelGrupo(GRUPOS.COBRO).sort()).toEqual(['modo_cobro_juegos', 'precio_entrada']);
});
