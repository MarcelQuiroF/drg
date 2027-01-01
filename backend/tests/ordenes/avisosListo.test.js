'use strict';

// Aviso de "Listo" con la app minimizada (#386, RF-65, ADR-019): quién se suscribe, a quién se le envía y qué pasa si
// el servicio de notificaciones falla. No sale nada a internet: se reemplaza notificacionPush.enviar.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const webPush = require('web-push');
const { anonimo, comoRol, comoRolEnPedidos, conElToken } = require('../soporte/api');
const { producto, mesaLibre } = require('../soporte/datos');
const { ContenedorProducto, Empleado, Jornada, Mesa, SuscripcionAviso } = require('../../src/models');
const { CELULARES_POR_EMPLEADO } = require('../../src/services/avisosService');
const { validarEntorno } = require('../../src/config/env');
const notificacionPush = require('../../src/utils/notificacionPush');
const reloj = require('../../src/utils/reloj');
const logger = require('../../src/config/logger');

const CONTRASENIA = 'una-contrasenia';
const { publicKey, privateKey } = webPush.generateVAPIDKeys();
const CLAVES = {
    AVISOS_CLAVE_PUBLICA: publicKey,
    AVISOS_CLAVE_PRIVADA: privateKey,
    AVISOS_CONTACTO: 'https://demo.example'
};

let admin;
let mesero;
let cocina;
let enviar;
let siguiente = 8600000;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    mesero = await comoRol('MESERO');
    cocina = await comoRolEnPedidos('COCINA');
});

beforeEach(async () => {
    Object.assign(process.env, CLAVES);
    enviar = jest.spyOn(notificacionPush, 'enviar').mockResolvedValue({ statusCode: 201 });
    await SuscripcionAviso.destroy({ where: {} });
});

afterEach(() => {
    enviar.mockRestore();
    for (const nombre of Object.keys(CLAVES)) delete process.env[nombre];
});

// Una suscripción como la que arma el navegador, con claves de verdad
function celular(servicio = 'https://fcm.googleapis.com/fcm/send/') {
    const curva = crypto.createECDH('prime256v1');
    return {
        endpoint: `${servicio}${(siguiente += 1)}`,
        expirationTime: null,
        keys: { p256dh: curva.generateKeys('base64url'), auth: crypto.randomBytes(16).toString('base64url') }
    };
}

async function empleadoNuevo(rol = 'MESERO') {
    const ci = `${(siguiente += 1)}LP`;
    const res = await admin.post('/empleados').send({ nombre: `Avisos ${ci}`, ci, contrasenia: CONTRASENIA, rol });
    expect(res.status).toBe(201);
    return Empleado.findByPk(res.body.data.id);
}

async function entrar(empleado) {
    const res = await anonimo
        .post('/auth/login')
        .send({ ci: empleado.ci, contrasenia: CONTRASENIA, aplicacion: 'pedidos' });
    expect(res.status).toBe(200);
    return { ...conElToken(res.body.token), token: res.body.token };
}

const activar = (sesion, datos = celular()) => sesion.post('/avisos/suscripciones').send(datos);

async function conAvisos(rol) {
    const empleado = await empleadoNuevo(rol);
    const sesion = await entrar(empleado);
    const datos = celular();
    await activar(sesion, datos).expect(200);
    return { empleado, sesion, datos };
}

async function pedir(cantidad = 1, datosMesa = {}) {
    const mesa = await mesaLibre(datosMesa);
    const { orden } = (await mesero.post('/ordenes').send({ mesa_id: mesa.id }).expect(201)).body;
    const { id: producto_id } = await producto('Sandwich de Pollo');
    const res = await mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id, cantidad });
    expect(res.status).toBe(201);
    return { mesa, linea: res.body };
}

const mover = (id, desde, hacia, cantidad = 1) =>
    cocina.post(`/comandas/${id}/preparar`).send({ desde, hacia, cantidad });

// El envío no se espera: se da tiempo a que termine la consulta de a quién avisar
const esperarEnvios = () => new Promise((seguir) => setTimeout(seguir, 150));

async function marcarListo(cantidad = 1) {
    enviar.mockClear();
    const { linea, mesa } = await pedir(cantidad);
    await mover(linea.id, 'PENDIENTE', 'LISTO', cantidad).expect(200);
    await esperarEnvios();
    return { linea, mesa };
}

const avisados = () => enviar.mock.calls.map(([{ endpoint }]) => endpoint).sort();

describe('GET /avisos/clave', () => {
    test('da la clave pública, nunca la privada', async () => {
        const res = await (await comoRolEnPedidos('MESERO')).get('/avisos/clave');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ clave: publicKey });
    });

    test('sin claves en el .env responde null: la app no ofrece los avisos', async () => {
        for (const nombre of Object.keys(CLAVES)) delete process.env[nombre];
        const res = await (await comoRolEnPedidos('MESERO')).get('/avisos/clave');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ clave: null });
    });
});

// #423: cocina y cafetería entregan, pero los avisos siguen siendo para quien atiende las mesas
test.each(['COCINA', 'CAFETERIA'])('%s no recibe avisos: 403 al pedir la clave y al suscribirse', async (rol) => {
    const api = await comoRolEnPedidos(rol);
    for (const res of [
        await api.get('/avisos/clave'),
        await api.post('/avisos/suscripciones').send({ endpoint: 'https://fcm.googleapis.com/fcm/send/x' })
    ]) {
        expect(res.status).toBe(403);
        expect(res.body.permiso).toBe('ordenes.tomar');
    }
});

describe('POST /avisos/suscripciones', () => {
    test('guarda el celular con la sesión y su vencimiento, y no devuelve ninguna clave', async () => {
        const empleado = await empleadoNuevo();
        const sesion = await entrar(empleado);
        const datos = celular();
        const res = await activar(sesion, datos);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ message: expect.any(String) });

        const fila = await SuscripcionAviso.findOne({ where: { endpoint: datos.endpoint } });
        expect(fila).toMatchObject({ empleado_id: empleado.id, sesion: empleado.sesion_pedidos, ...datos.keys });
        expect(fila.vence_en).toEqual(new Date(jwt.decode(sesion.token).exp * 1000));
    });

    test('repetirlo no crea otra fila, y si entra otro empleado el celular pasa a ser suyo', async () => {
        const datos = celular();
        const [uno, otro] = [await empleadoNuevo(), await empleadoNuevo()];
        const sesion = await entrar(uno);
        await activar(sesion, datos).expect(200);
        await activar(sesion, datos).expect(200);
        await activar(await entrar(otro), datos).expect(200);

        const filas = await SuscripcionAviso.findAll({ where: { endpoint: datos.endpoint } });
        expect(filas.map((f) => f.empleado_id)).toEqual([otro.id]);
    });

    test.each([
        ['vacía', {}],
        ['sin claves', { endpoint: 'https://fcm.googleapis.com/fcm/send/1' }],
        ['con una clave de otro largo', { ...celular(), keys: { ...celular().keys, auth: 'corta' } }],
        ['con una dirección demasiado larga', celular(`https://fcm.googleapis.com/${'x'.repeat(1024)}`)]
    ])('una suscripción %s responde 400', async (_caso, datos) => {
        const res = await activar(await comoRolEnPedidos('MESERO'), datos);
        expect(res.status).toBe(400);
        expect(res.body.codigo).toBe('SUSCRIPCION_INVALIDA');
    });

    // El servidor le escribe a esa dirección: no puede ser cualquiera (SSRF)
    test.each([
        'http://fcm.googleapis.com/',
        'https://localhost/',
        'https://169.254.169.254/',
        'https://fcm.googleapis.com.example.com/',
        'https://fcm.googleapis.com@example.com/',
        'https://fcm.googleapis.com:8443/',
        'https://push.apple.com.example.com/',
        'no es una dirección'
    ])('no acepta %s', async (servicio) => {
        await activar(await comoRolEnPedidos('MESERO'), celular(servicio)).expect(400);
        expect(await SuscripcionAviso.count()).toBe(0);
    });

    test.each([
        'https://web.push.apple.com/',
        'https://updates.push.services.mozilla.com/wpush/v2/',
        'https://wns2-by3p.notify.windows.com/w/?token='
    ])('acepta %s', async (servicio) => {
        await activar(await comoRolEnPedidos('MESERO'), celular(servicio)).expect(200);
    });

    test('desde la web de la caja responde 403, y sin claves en el servidor, 409', async () => {
        const deLaCaja = await activar(mesero);
        expect([deLaCaja.status, deLaCaja.body.codigo]).toEqual([403, 'SOLO_EN_PEDIDOS']);
        delete process.env.AVISOS_CLAVE_PUBLICA;
        delete process.env.AVISOS_CLAVE_PRIVADA;
        delete process.env.AVISOS_CONTACTO;
        const apagados = await activar(await comoRolEnPedidos('MESERO'));
        expect([apagados.status, apagados.body.codigo]).toEqual([409, 'AVISOS_APAGADOS']);
    });

    test('guarda hasta cinco celulares por empleado, los últimos, y borra los de sesiones vencidas', async () => {
        const vencida = await conAvisos();
        await SuscripcionAviso.update({ vence_en: new Date(Date.now() - 1000) }, { where: {} });
        const sesion = await entrar(await empleadoNuevo());
        const todos = Array.from({ length: CELULARES_POR_EMPLEADO + 1 }, () => celular());
        for (const datos of todos) await activar(sesion, datos).expect(200);

        const guardados = (await SuscripcionAviso.findAll()).map(({ endpoint }) => endpoint).sort();
        expect(guardados).toEqual(todos.slice(1).map(({ endpoint }) => endpoint));
        expect(guardados).not.toContain(vencida.datos.endpoint);
    });
});

describe('A quién se avisa', () => {
    test('a todos los que ven las mesas en la app, de cualquier mesa: mesero, cajero y administrador', async () => {
        const celulares = [await conAvisos('MESERO'), await conAvisos('CAJERO'), await conAvisos('ADMIN')];
        await marcarListo();
        expect(avisados()).toEqual(celulares.map(({ datos }) => datos.endpoint).sort());
    });

    test('el aviso dice la mesa, el plato y cuántos hay listos, y nada más', async () => {
        await conAvisos();
        const { linea, mesa } = await pedir(3);
        await ContenedorProducto.update({ comentario: 'Para Juan Pérez' }, { where: { id: linea.id } });
        await mover(linea.id, 'PENDIENTE', 'LISTO', 1).expect(200);
        await esperarEnvios();
        await mover(linea.id, 'PENDIENTE', 'LISTO', 2).expect(200);
        await esperarEnvios();

        const tag = `listo-${linea.id}`;
        expect(enviar.mock.calls.map(([, contenido]) => contenido)).toEqual([
            { titulo: `Listo · Mesa ${mesa.numero}`, texto: '1 × Sandwich de Pollo', tag },
            // Reemplaza al anterior en el celular: cuenta también lo que decía aquel
            { titulo: `Listo · Mesa ${mesa.numero}`, texto: '3 × Sandwich de Pollo', tag }
        ]);
        expect(enviar.mock.calls[0][2]).toMatchObject({ tema: tag, segundos: 600 });
    });

    test('una mesa sin nombre sale con su número', async () => {
        await conAvisos();
        const { linea, mesa } = await pedir();
        await Mesa.update({ nombre: '' }, { where: { id: mesa.id }, validate: false });
        await mover(linea.id, 'PENDIENTE', 'LISTO').expect(200);
        await esperarEnvios();
        expect(enviar.mock.calls[0][1].titulo).toBe(`Listo · Mesa ${mesa.numero}`);
    });

    test('solo al pasar a Listo: ni al empezar, ni al deshacer, ni al entregar, ni si el cambio no se hizo', async () => {
        await conAvisos();
        const { linea } = await pedir();
        await mover(linea.id, 'PENDIENTE', 'PREPARANDO').expect(200);
        await mover(linea.id, 'PENDIENTE', 'LISTO').expect(409);
        await esperarEnvios();
        expect(enviar).not.toHaveBeenCalled();

        await mover(linea.id, 'PREPARANDO', 'LISTO').expect(200);
        await mover(linea.id, 'LISTO', 'PREPARANDO').expect(200);
        await mover(linea.id, 'PREPARANDO', 'LISTO').expect(200);
        await mesero.post(`/comandas/${linea.id}/entregar`).send({ cantidad: 1 }).expect(200);
        await esperarEnvios();
        expect(enviar).toHaveBeenCalledTimes(2);
    });
});

describe('Cuándo un celular deja de recibir avisos', () => {
    // [caso, qué lo corta]
    test.each([
        ['cerrar sesión', ({ sesion }) => sesion.post('/auth/logout')],
        ['cerrar sesión en otro celular', async ({ empleado }) => (await entrar(empleado)).post('/auth/logout')],
        ['desactivar al empleado', ({ empleado }) => admin.put(`/empleados/${empleado.id}`).send({ activo: false })],
        [
            'cambiar su contraseña',
            ({ empleado }) => admin.put(`/empleados/${empleado.id}`).send({ contrasenia: 'otra-contrasenia' })
        ],
        ['pasarlo a cocina', ({ empleado }) => admin.put(`/empleados/${empleado.id}`).send({ rol: 'COCINA' })]
    ])('%s', async (_caso, cortar) => {
        const quien = await conAvisos();
        const otro = await conAvisos();
        await marcarListo();
        expect(avisados()).toContain(quien.datos.endpoint);

        expect((await cortar(quien)).status).toBe(200);
        await marcarListo();
        expect(avisados()).toEqual([otro.datos.endpoint]);
    });

    test('reactivarlo no le devuelve los avisos: tiene que volver a entrar', async () => {
        const { empleado } = await conAvisos();
        await admin.put(`/empleados/${empleado.id}`).send({ activo: false }).expect(200);
        await admin.put(`/empleados/${empleado.id}`).send({ activo: true }).expect(200);
        await marcarListo();
        expect(enviar).not.toHaveBeenCalled();
    });

    test('salir de la caja no corta los avisos del celular', async () => {
        const { empleado, datos } = await conAvisos();
        const caja = await anonimo.post('/auth/login').send({ ci: empleado.ci, contrasenia: CONTRASENIA });
        await conElToken(caja.body.token).post('/auth/logout').expect(200);
        await marcarListo();
        expect(avisados()).toEqual([datos.endpoint]);
    });

    test('al vencer la sesión', async () => {
        const { sesion, datos } = await conAvisos();
        const { exp } = jwt.decode(sesion.token);
        const { linea } = await pedir(2);
        const ahora = jest.spyOn(reloj, 'ahora');
        try {
            ahora.mockReturnValue(new Date((exp - 1) * 1000));
            await mover(linea.id, 'PENDIENTE', 'LISTO').expect(200);
            await esperarEnvios();
            expect(avisados()).toEqual([datos.endpoint]);

            ahora.mockReturnValue(new Date(exp * 1000));
            await mover(linea.id, 'PENDIENTE', 'LISTO').expect(200);
            await esperarEnvios();
            expect(enviar).toHaveBeenCalledTimes(1);
        } finally {
            ahora.mockRestore();
        }
    });
});

describe('Si el servicio de notificaciones falla', () => {
    test('el cambio de cocina responde sin esperar el envío y queda guardado', async () => {
        await conAvisos();
        let terminar;
        enviar.mockReturnValue(new Promise((seguir) => (terminar = seguir)));
        const { linea } = await pedir();
        const res = await mover(linea.id, 'PENDIENTE', 'LISTO');
        expect(res.status).toBe(200);
        expect(res.body.comanda.listo).toBe(1);
        // Tampoco queda nada bloqueado: la misma orden y el día se pueden usar con el envío todavía en curso
        await mesero.post(`/comandas/${linea.id}/entregar`).send({ cantidad: 1 }).expect(200);
        await Jornada.update({ updatedAt: new Date() }, { where: {} });
        await esperarEnvios();
        expect(enviar).toHaveBeenCalledTimes(1);
        terminar();
    });

    test('un error en un celular no afecta a los demás ni a la suscripción', async () => {
        const [uno, otro] = [await conAvisos(), await conAvisos()];
        const error = jest.spyOn(logger, 'error').mockImplementation(() => {});
        enviar.mockImplementation(async ({ endpoint }) => {
            if (endpoint === uno.datos.endpoint) throw Object.assign(new Error('caído'), { statusCode: 503 });
        });
        await marcarListo();
        expect(avisados()).toEqual([uno.datos.endpoint, otro.datos.endpoint].sort());
        expect(await SuscripcionAviso.count()).toBe(2);
        // El registro no lleva la dirección del celular
        const registrado = JSON.stringify(error.mock.calls);
        expect(registrado).toContain('fcm.googleapis.com (503)');
        expect(registrado).not.toContain(uno.datos.endpoint);
    });

    test.each([404, 410])('con %i el celular ya no existe y se borra', async (statusCode) => {
        await conAvisos();
        enviar.mockRejectedValue(Object.assign(new Error('ya no existe'), { statusCode }));
        await marcarListo();
        expect(await SuscripcionAviso.count()).toBe(0);
    });

    test('un error al buscar a quién avisar no llega a la cocina', async () => {
        const buscar = jest.spyOn(SuscripcionAviso, 'findAll').mockRejectedValue(new Error('sin base'));
        try {
            await marcarListo();
            expect(buscar).toHaveBeenCalled();
        } finally {
            buscar.mockRestore();
        }
    });

    test('sin claves en el .env no busca ni envía nada', async () => {
        await conAvisos();
        for (const nombre of Object.keys(CLAVES)) delete process.env[nombre];
        const buscar = jest.spyOn(SuscripcionAviso, 'findAll');
        try {
            await marcarListo();
            expect(buscar).not.toHaveBeenCalled();
            expect(enviar).not.toHaveBeenCalled();
        } finally {
            buscar.mockRestore();
        }
    });
});

describe('Las claves del .env', () => {
    const otraPareja = webPush.generateVAPIDKeys();

    test.each([
        ['completas', {}, null],
        ['sin contacto', { AVISOS_CONTACTO: '' }, /las tres juntas/],
        ['que no son pareja', { AVISOS_CLAVE_PRIVADA: otraPareja.privateKey }, /no son pareja/],
        ['mal copiadas', { AVISOS_CLAVE_PRIVADA: privateKey.slice(1) }, /no son pareja/],
        ['con un contacto que Apple rechaza', { AVISOS_CONTACTO: 'demo.example' }, /AVISOS_CONTACTO/]
    ])('%s', (_caso, cambios, error) => {
        const { DATABASE_URL, JWT_SECRET } = process.env;
        Object.assign(process.env, { DATABASE_URL: DATABASE_URL || 'postgres://x', JWT_SECRET: 'x'.repeat(32) });
        Object.assign(process.env, cambios);
        try {
            if (error) expect(() => validarEntorno()).toThrow(error);
            else expect(() => validarEntorno()).not.toThrow();
        } finally {
            process.env.JWT_SECRET = JWT_SECRET;
            if (DATABASE_URL === undefined) delete process.env.DATABASE_URL;
        }
    });
});

// La librería de verdad, sin red: el mensaje sale cifrado, firmado y con las cabeceras que piden Google y Apple
test('la petición va cifrada, con urgencia alta y firmada con las claves del servidor', async () => {
    enviar.mockRestore();
    const https = require('https');
    const { endpoint, keys } = celular('https://web.push.apple.com/');
    let opciones;
    let cuerpo = '';
    const peticion = jest.spyOn(https, 'request').mockImplementation((o, responder) => {
        opciones = o;
        return {
            on: () => {},
            write: (datos) => (cuerpo = datos.toString('latin1')),
            end: () => responder({ statusCode: 201, on: (evento, seguir) => evento === 'end' && seguir() })
        };
    });
    try {
        await notificacionPush.enviar(
            { endpoint, ...keys },
            { titulo: 'Listo · Mesa 4' },
            { claves: { publicKey, privateKey, subject: CLAVES.AVISOS_CONTACTO }, segundos: 600, tema: 'listo-1' }
        );
    } finally {
        peticion.mockRestore();
    }
    expect(opciones).toMatchObject({ hostname: 'web.push.apple.com', method: 'POST', timeout: 10000 });
    expect(opciones.headers).toMatchObject({
        TTL: 600,
        Topic: 'listo-1',
        Urgency: 'high',
        'Content-Encoding': 'aes128gcm'
    });
    expect(cuerpo).not.toContain('Mesa');
    const [, token, clave] = /^vapid t=(.+), k=(.+)$/.exec(opciones.headers.Authorization);
    expect(clave).toBe(publicKey);
    expect(jwt.decode(token)).toMatchObject({ aud: 'https://web.push.apple.com', sub: CLAVES.AVISOS_CONTACTO });
});
