import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { crearAvisos, TEXTOS } from '../pedidos/avisos.js';
import { esMesero } from '../pedidos/meseroLogica.js';
import avisosDelServidor from '../../backend/src/config/avisos.js';

const CLAVE = Buffer.from('clave del servidor').toString('base64url');
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)';

// Un navegador con notificaciones. `pasos` anota en qué orden se usa.
function simular({
    permiso = 'default',
    respuesta = 'granted',
    clave = CLAVE,
    sabe = true,
    usada = null,
    apagados = false,
    ...otros
} = {}) {
    const pasos = [];
    const enviadas = [];
    let fallo = null;
    const crear = (claveUsada) => ({
        options: { applicationServerKey: new Uint8Array(Buffer.from(claveUsada, 'base64url')).buffer },
        toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/1', keys: { p256dh: 'p', auth: 'a' } }),
        unsubscribe: async () => {
            pasos.push('borrar');
            suscripcion = null;
        }
    });
    let suscripcion = usada && crear(usada);
    const enBandeja = [{ close: () => pasos.push('cerrar') }];
    const registro = {
        active: {
            postMessage: (mensaje, [puerto]) => {
                assert.equal(mensaje, 'AVISOS');
                if (sabe) puerto.postMessage('AVISOS');
                else puerto.close();
            }
        },
        getNotifications: async () => enBandeja,
        pushManager: {
            getSubscription: async () => suscripcion,
            subscribe: async (opciones) => {
                assert.deepEqual(opciones, { userVisibleOnly: true, applicationServerKey: clave });
                pasos.push('suscribir');
                return (suscripcion = crear(clave));
            }
        }
    };
    const entorno = {
        isSecureContext: true,
        PushManager: class {},
        Notification: {
            permission: permiso,
            requestPermission: () => {
                pasos.push('permiso');
                return Promise.resolve(respuesta);
            }
        },
        navigator: {
            userAgent: 'Android',
            maxTouchPoints: 5,
            serviceWorker: { ready: Promise.resolve(registro), getRegistration: async () => registro }
        },
        ...otros
    };
    const dibujados = [];
    const guardado = new Map(apagados ? [['drg_pedidos_avisos_apagados', '1']] : []);
    const avisos = crearAvisos({
        entorno,
        almacen: {
            getItem: (nombre) => guardado.get(nombre) ?? null,
            setItem: (nombre, valor) => guardado.set(nombre, valor),
            removeItem: (nombre) => guardado.delete(nombre)
        },
        alCambiar: () => dibujados.push(avisos.estado()),
        pedir: async (ruta, datos) => {
            if (fallo) throw fallo;
            if (ruta === '/avisos/clave') return { clave };
            assert.equal(ruta, '/avisos/suscripciones');
            pasos.push('guardar');
            enviadas.push(datos);
            return {};
        }
    });
    return { avisos, pasos, enviadas, dibujados, guardado, fallar: (error) => (fallo = error) };
}

test('sin el permiso, ofrece el botón y no pregunta nada hasta el toque', async () => {
    const { avisos, pasos, enviadas, dibujados } = simular();
    await avisos.preparar();
    assert.equal(avisos.estado(), 'ofrecer');
    assert.deepEqual(pasos, []);

    const activando = avisos.activar();
    // iPhone solo acepta pedir el permiso dentro del toque: antes de cualquier espera
    assert.deepEqual(pasos, ['permiso']);
    assert.equal(await activando, 'Avisos activados en este celular.');
    assert.deepEqual(pasos, ['permiso', 'suscribir', 'guardar']);
    assert.deepEqual(enviadas, [{ endpoint: 'https://fcm.googleapis.com/1', keys: { p256dh: 'p', auth: 'a' } }]);
    assert.deepEqual(dibujados, ['ofrecer', 'activo']);
    assert.match(TEXTOS.activo, /^Activados/);
});

test('con el permiso ya dado, cada inicio de sesión registra el celular solo', async () => {
    const { avisos, pasos } = simular({ permiso: 'granted', usada: CLAVE });
    await avisos.preparar();
    assert.equal(avisos.estado(), 'activo');
    assert.deepEqual(pasos, ['guardar']);
});

test('si el servidor cambió de claves, reemplaza la suscripción', async () => {
    const { avisos, pasos } = simular({ permiso: 'granted', usada: Buffer.from('otra').toString('base64url') });
    await avisos.preparar();
    assert.deepEqual(pasos, ['borrar', 'suscribir', 'guardar']);
});

test('con el permiso negado explica cómo activarlo, sin botón', async () => {
    const negado = simular({ permiso: 'denied' });
    await negado.avisos.preparar();
    assert.equal(negado.avisos.estado(), 'bloqueado');

    const niega = simular({ respuesta: 'denied' });
    await niega.avisos.preparar();
    assert.equal(await niega.avisos.activar(), '');
    assert.equal(niega.avisos.estado(), 'bloqueado');

    const cierra = simular({ respuesta: 'default' });
    await cierra.avisos.preparar();
    assert.equal(await cierra.avisos.activar(), '');
    assert.equal(cierra.avisos.estado(), 'ofrecer');
    assert.deepEqual(cierra.pasos, ['permiso']);
});

test('en un iPhone sin instalar pide agregar la app a inicio', async () => {
    const sinPush = { PushManager: undefined, Notification: undefined };
    const con = async (navigator, otros = {}) => {
        const { avisos } = simular({ ...sinPush, navigator: { serviceWorker: {}, ...navigator }, ...otros });
        await avisos.preparar();
        return avisos.estado();
    };
    assert.equal(await con({ userAgent: IPHONE }), 'instalar');
    assert.equal(await con({ userAgent: 'Macintosh', maxTouchPoints: 5 }), 'instalar');
    // Instalada y sin soporte: un iOS anterior al 16.4. Pedirle que la instale no serviría
    assert.equal(await con({ userAgent: IPHONE, standalone: true }), null);
    assert.equal(await con({ userAgent: 'Macintosh', maxTouchPoints: 0 }), null);
    assert.equal(await con({ userAgent: 'Android', maxTouchPoints: 5 }), null);
    assert.equal(await con({ userAgent: IPHONE }, { clave: null }), null);
});

test('no muestra nada sin claves en el servidor, sin HTTPS, sin red o con el service worker anterior', async () => {
    for (const caso of [
        { clave: null },
        { isSecureContext: false },
        { navigator: { userAgent: 'Android' } },
        { sabe: false }
    ]) {
        const { avisos, pasos, dibujados } = simular({ permiso: 'granted', ...caso });
        await avisos.preparar();
        assert.equal(avisos.estado(), null);
        assert.deepEqual([pasos, dibujados], [[], []]);
    }
    const sinRed = simular({ permiso: 'granted' });
    sinRed.fallar(new Error('Sin conexión'));
    await sinRed.avisos.preparar();
    assert.equal(sinRed.avisos.estado(), null);
});

test('si falla al activar lo dice y deja el botón', async () => {
    const { avisos, fallar } = simular();
    await avisos.preparar();
    fallar(new Error('Sin conexión'));
    assert.match(await avisos.activar(), /No se pudieron activar/);
    assert.equal(avisos.estado(), 'ofrecer');
});

test('al cerrar sesión se da de baja, y el que entra enseguida espera a que termine', async () => {
    const { avisos, pasos } = simular({ permiso: 'granted', usada: CLAVE });
    avisos.olvidar();
    assert.equal(avisos.estado(), null);
    await avisos.preparar();
    assert.deepEqual(pasos, ['cerrar', 'borrar', 'suscribir', 'guardar']);
    assert.equal(avisos.estado(), 'activo');
});

test('apagar los avisos los corta de verdad y siguen apagados al volver a entrar', async () => {
    const { avisos, pasos, guardado } = simular({ permiso: 'granted', usada: CLAVE });
    await avisos.preparar();
    assert.equal(await avisos.desactivar(), 'Avisos apagados en este celular.');
    assert.equal(avisos.estado(), 'apagado');
    assert.deepEqual(pasos, ['guardar', 'cerrar', 'borrar']);

    // Otro inicio de sesión en el mismo celular: no se vuelve a suscribir solo
    avisos.olvidar();
    await avisos.preparar();
    assert.equal(avisos.estado(), 'apagado');
    assert.ok(!pasos.includes('suscribir'));

    await avisos.activar();
    assert.equal(avisos.estado(), 'activo');
    assert.equal(guardado.size, 0);

    const luego = simular({ permiso: 'granted', apagados: true });
    await luego.avisos.preparar();
    assert.equal(luego.avisos.estado(), 'apagado');
    assert.deepEqual(luego.pasos, []);
});

test('avisa a los mismos que ven el aviso con la app abierta', () => {
    const { PERMISOS_PARA_RECIBIR } = avisosDelServidor;
    assert.ok(esMesero(PERMISOS_PARA_RECIBIR));
    for (const permiso of PERMISOS_PARA_RECIBIR) {
        assert.ok(!esMesero(PERMISOS_PARA_RECIBIR.filter((otro) => otro !== permiso)), permiso);
    }
});

// El service worker, con lo que manda el servidor
async function trabajador(ventanas = []) {
    const codigo = await readFile(new URL('../pedidos/sw.js', import.meta.url), 'utf8');
    const eventos = new Map();
    const mostradas = [];
    const abiertas = [];
    runInNewContext(codigo, {
        URL,
        self: {
            registration: {
                scope: 'https://mesa.example/pedidos/',
                showNotification: async (titulo, opciones) => mostradas.push({ titulo, ...opciones })
            },
            clients: { matchAll: async () => ventanas, openWindow: async (url) => abiertas.push(url) },
            addEventListener: (tipo, manejar) => eventos.set(tipo, manejar)
        }
    });
    const ejecutar = (tipo, evento) => new Promise((waitUntil) => eventos.get(tipo)({ waitUntil, ...evento }));
    return { eventos, mostradas, abiertas, ejecutar };
}

const datos = { titulo: 'Listo · Mesa 4', texto: '2 × Hamburguesa', tag: 'listo-7' };
const ventana = (url, visibilityState) => ({ url, visibilityState, focus: async () => 'al frente' });

test('con la app minimizada la notificación suena, vibra y vuelve a avisar si se repite', async () => {
    const { mostradas, ejecutar } = await trabajador([
        ventana('https://mesa.example/pedidos/', 'hidden'),
        ventana('https://mesa.example/html/index.html', 'visible')
    ]);
    await await ejecutar('push', { data: { json: () => datos } });
    const [{ titulo, body, tag, silent, renotify, vibrate }] = mostradas;
    assert.deepEqual([titulo, body, tag], ['Listo · Mesa 4', '2 × Hamburguesa', 'listo-7']);
    assert.deepEqual([silent, renotify, vibrate.length], [false, true, 3]);
});

test('con la app a la vista también se muestra (iPhone lo exige), pero en silencio', async () => {
    const { mostradas, ejecutar } = await trabajador([ventana('https://mesa.example/pedidos/', 'visible')]);
    await await ejecutar('push', { data: { json: () => datos } });
    assert.equal(mostradas.length, 1);
    assert.equal(mostradas[0].silent, true);
    // El navegador rechaza una notificación en silencio que además vibre
    assert.equal('vibrate' in mostradas[0], false);
});

test('un aviso ilegible o vacío se muestra igual', async () => {
    const { mostradas, ejecutar } = await trabajador();
    await await ejecutar('push', { data: null });
    await await ejecutar('push', { data: { json: () => null } });
    assert.deepEqual(
        mostradas.map(({ body }) => body),
        ['Hay un pedido listo.', 'Hay un pedido listo.']
    );
});

test('tocar la notificación trae la app al frente, o la abre', async () => {
    let cerradas = 0;
    const notification = { close: () => cerradas++ };
    const con = await trabajador([ventana('https://mesa.example/pedidos/', 'hidden')]);
    assert.equal(await await con.ejecutar('notificationclick', { notification }), 'al frente');
    assert.deepEqual(con.abiertas, []);
    const sin = await trabajador([ventana('https://mesa.example/html/index.html', 'visible')]);
    await await sin.ejecutar('notificationclick', { notification });
    assert.deepEqual(sin.abiertas, ['https://mesa.example/pedidos/']);
    assert.equal(cerradas, 2);
});

test('el service worker responde que sabe mostrar avisos', async () => {
    const { eventos } = await trabajador();
    const respuestas = [];
    eventos.get('message')({ data: 'AVISOS', ports: [{ postMessage: (r) => respuestas.push(r) }] });
    assert.deepEqual(respuestas, ['AVISOS']);
});
