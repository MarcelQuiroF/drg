import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    agregarProducto,
    borrarCarritos,
    cambiarCantidad,
    carritoVacio,
    cuerpoDelEnvio,
    envioIncierto,
    guardarCarrito,
    leerCarrito,
    lineasDelPedido,
    MAX_UNIDADES,
    nuevaClave,
    ponerComentario,
    prepararEnvio,
    unidades
} from '../pedidos/carrito.js';
import {
    accionesDeEntrega,
    agruparMesas,
    avisosListos,
    datosDeDescuento,
    edicionDeLinea,
    esMesero,
    esperaMesero,
    lineasDeOrden,
    listosPorComanda,
    textoAvisoListos
} from '../pedidos/meseroLogica.js';
import { pantallas } from '../pedidos/logica.js';
import { permisosDe } from '../../backend/src/config/permisos.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function almacenFalso() {
    const datos = new Map();
    return {
        get length() {
            return datos.size;
        },
        key: (i) => [...datos.keys()][i] ?? null,
        getItem: (clave) => datos.get(clave) ?? null,
        setItem: (clave, valor) => datos.set(clave, String(valor)),
        removeItem: (clave) => datos.delete(clave)
    };
}

const hamburguesa = { id: 5, nombre: 'Hamburguesa' };
const cafe = { id: 8, nombre: 'Café' };

test('el mesero y el cajero ven Mesas; cocina y cafetería no', () => {
    for (const [rol, esperado] of [
        ['MESERO', true],
        ['CAJERO', true],
        ['ADMIN', true],
        ['COCINA', false],
        ['CAFETERIA', false]
    ]) {
        assert.equal(esMesero(permisosDe(rol, 'pedidos')), esperado, rol);
    }
    // El mesero no ve las pantallas de cocina: no prepara (separación de funciones).
    assert.deepEqual(pantallas(permisosDe('MESERO', 'pedidos'), 'MESERO'), []);
});

test('la sesión de pedidos del mesero no tiene ningún permiso de cobro ni de abrir el día', () => {
    const permisos = permisosDe('MESERO', 'pedidos');
    for (const prohibido of ['ordenes.cobrar', 'pagos.anular', 'dia.abrir_cerrar']) {
        assert.ok(!permisos.includes(prohibido), prohibido);
    }
    for (const necesario of ['ordenes.tomar', 'ordenes.descontar', 'comandas.entregar', 'dia.ver']) {
        assert.ok(permisos.includes(necesario), necesario);
    }
});

test('agregar el mismo producto suma una unidad; con comentario es otra línea', () => {
    let carrito = agregarProducto(carritoVacio(), hamburguesa);
    carrito = agregarProducto(carrito, hamburguesa);
    assert.equal(carrito.lineas.length, 1);
    assert.equal(carrito.lineas[0].cantidad, 2);
    carrito = ponerComentario(carrito, 0, 'sin cebolla');
    carrito = agregarProducto(carrito, hamburguesa);
    assert.equal(carrito.lineas.length, 2);
    assert.equal(unidades(carrito), 3);
});

test('bajar a cero quita la línea y las cantidades no pasan de 50', () => {
    let carrito = agregarProducto(carritoVacio(), cafe);
    carrito = cambiarCantidad(carrito, 0, 100);
    assert.equal(carrito.lineas[0].cantidad, MAX_UNIDADES);
    carrito = cambiarCantidad(carrito, 0, -MAX_UNIDADES);
    assert.deepEqual(carrito.lineas, []);
});

test('el comentario se corta a 255 caracteres', () => {
    const carrito = ponerComentario(agregarProducto(carritoVacio(), cafe), 0, 'x'.repeat(300));
    assert.equal(carrito.lineas[0].comentario.length, 255);
});

test('el carrito no pasa de 30 líneas distintas', () => {
    let carrito = carritoVacio();
    for (let id = 1; id <= 31; id++) carrito = agregarProducto(carrito, { id, nombre: `P${id}` });
    assert.equal(carrito.lineas.length, 30);
});

test('lineas iguales con el mismo comentario se juntan como lo hace el servidor, y se avisa si pasan de 50', () => {
    let carrito = ponerComentario(agregarProducto(carritoVacio(), cafe), 0, 'solo');
    carrito = cambiarCantidad(carrito, 0, 29); // 30 unidades
    carrito = agregarProducto(carrito, cafe); // línea sin comentario
    carrito = ponerComentario(carrito, 1, ' solo ');
    carrito = cambiarCantidad(carrito, 1, 29); // 30 más: juntas, 60
    assert.match(lineasDelPedido(carrito).error, /máximo 50/);
    assert.equal(lineasDelPedido(carritoVacio()).error, 'Agrega al menos un producto.');
});

test('la clave se genera una vez, se reusa en el reintento y se borra al confirmar', () => {
    let llamadas = 0;
    const generar = () => `clave-${++llamadas}`;
    let carrito = agregarProducto(carritoVacio(), hamburguesa);

    const primero = prepararEnvio(carrito, generar);
    assert.equal(primero.carrito.envio.clave, 'clave-1');

    // Reintento tras perder la señal: la misma clave, sin generar otra.
    const reintento = prepararEnvio(primero.carrito, generar);
    assert.equal(reintento.carrito.envio.clave, 'clave-1');
    assert.equal(llamadas, 1);

    // Con un envío en duda, el carrito no se puede cambiar: otra clave con otro contenido daría 409.
    assert.equal(agregarProducto(reintento.carrito, cafe), reintento.carrito);
    assert.equal(cambiarCantidad(reintento.carrito, 0, 1), reintento.carrito);
    assert.equal(ponerComentario(reintento.carrito, 0, 'x'), reintento.carrito);

    // Confirmado por el servidor: carrito nuevo y clave nueva en el próximo pedido.
    carrito = agregarProducto(carritoVacio(), hamburguesa);
    assert.equal(prepararEnvio(carrito, generar).carrito.envio.clave, 'clave-2');
});

test('el cuerpo del envío lleva la clave y las líneas sin el nombre ni comentarios vacíos', () => {
    let carrito = agregarProducto(agregarProducto(carritoVacio(), hamburguesa), cafe);
    carrito = ponerComentario(carrito, 0, ' sin cebolla ');
    const { envio } = prepararEnvio(carrito, () => 'k').carrito;
    assert.deepEqual(cuerpoDelEnvio(envio), {
        clave: 'k',
        lineas: [
            { producto_id: 5, cantidad: 1, comentario: 'sin cebolla' },
            { producto_id: 8, cantidad: 1 }
        ]
    });
});

test('solo sin conexión o un error del servidor deja el envío en duda', () => {
    assert.equal(envioIncierto(Object.assign(new Error('x'), { sinConexion: true })), true);
    assert.equal(envioIncierto({ estado: 500 }), true);
    assert.equal(envioIncierto({ estado: 502 }), true);
    for (const estado of [400, 404, 409]) assert.equal(envioIncierto({ estado }), false);
});

test('nuevaClave da un UUID v4 con y sin crypto.randomUUID', () => {
    assert.match(nuevaClave(), UUID);
    const sinRandomUUID = { getRandomValues: (bytes) => bytes.fill(171) };
    assert.match(nuevaClave(sinRandomUUID), UUID);
});

test('el carrito y su clave sobreviven a una recarga y se borran al cerrar sesión', () => {
    const almacen = almacenFalso();
    const { carrito } = prepararEnvio(agregarProducto(carritoVacio(), hamburguesa));
    guardarCarrito(almacen, 3, carrito);
    guardarCarrito(almacen, 4, agregarProducto(carritoVacio(), cafe));
    almacen.setItem('otra_cosa', '1');

    assert.deepEqual(leerCarrito(almacen, 3), carrito);
    assert.match(leerCarrito(almacen, 3).envio.clave, UUID);

    guardarCarrito(almacen, 4, carritoVacio());
    assert.equal(almacen.getItem('drg_pedidos_carrito_4'), null);

    borrarCarritos(almacen);
    assert.deepEqual(leerCarrito(almacen, 3), carritoVacio());
    assert.equal(almacen.getItem('otra_cosa'), '1');
});

test('un carrito guardado con datos raros se descarta sin romper', () => {
    const almacen = almacenFalso();
    almacen.setItem('drg_pedidos_carrito_1', '{no es json');
    assert.deepEqual(leerCarrito(almacen, 1), carritoVacio());
    almacen.setItem(
        'drg_pedidos_carrito_2',
        JSON.stringify({
            lineas: [{ producto_id: 'x', nombre: 'a', cantidad: 1, comentario: '' }, { cantidad: 99 }],
            envio: { clave: 'no-es-uuid', lineas: [{}] }
        })
    );
    assert.deepEqual(leerCarrito(almacen, 2), carritoVacio());
});

test('agrupa las mesas por piso con su estado y lo que cocina tiene listo', () => {
    const pisos = [
        { id: 2, nombre: 'Terraza', numero: 2, activo: true },
        { id: 1, nombre: 'Planta baja', numero: 1, activo: true }
    ];
    const mesas = [
        { id: 12, nombre: 'Mesa 12', numero: 12, estado: 0, piso_id: 1, activo: true },
        { id: 10, nombre: 'Mesa 10', numero: 10, estado: 0, piso_id: 1, activo: true },
        { id: 20, nombre: 'Mesa 20', numero: 20, estado: 3, piso_id: 2, activo: true },
        { id: 30, nombre: 'Mesa 30', numero: 30, estado: 0, piso_id: null, activo: true },
        { id: 31, nombre: 'Apagada', numero: 31, estado: 0, piso_id: 1, activo: false }
    ];
    const ordenes = [{ id: 7, mesa_id: 10 }];
    const comandas = [
        { mesa: { id: 10 }, pendiente: 1, preparando: 2, listo: 3 },
        { mesa: { id: 10 }, pendiente: 0, preparando: 0, listo: 1 }
    ];
    const grupos = agruparMesas(pisos, mesas, ordenes, comandas);
    assert.deepEqual(
        grupos.map(({ piso, mesas: lista }) => [piso.nombre, lista.map(({ mesa }) => mesa.numero)]),
        [
            ['Planta baja', [10, 12]],
            ['Terraza', [20]],
            ['Sin piso', [30]]
        ]
    );
    const [mesa10, mesa12] = grupos[0].mesas;
    assert.equal(mesa10.estado, 'ocupada');
    assert.equal(mesa10.ordenId, 7);
    assert.deepEqual([mesa10.pendiente, mesa10.preparando, mesa10.listo], [1, 2, 4]);
    assert.equal(mesa12.estado, 'libre');
    assert.equal(grupos[1].mesas[0].estado, 'reservada');
});

test('el aviso de "Listo" compara con la consulta anterior', () => {
    const mesa = { id: 4, nombre: 'Mesa 4' };
    const linea = (id, listo) => ({ id, mesa, producto: { nombre: 'Hamburguesa' }, listo });
    // La primera consulta no avisa: no hay con qué comparar.
    assert.deepEqual(avisosListos(undefined, [linea(1, 2)]), []);

    const antes = listosPorComanda([linea(1, 1), linea(2, 0)]);
    const avisos = avisosListos(antes, [linea(1, 3), linea(2, 0), linea(3, 1)]);
    assert.deepEqual(
        avisos.map(({ cantidad }) => cantidad),
        [2, 1]
    );
    assert.equal(textoAvisoListos(avisos), 'Mesa 4: 2 × Hamburguesa listos · Mesa 4: 1 × Hamburguesa listo');

    // Entregar baja los listos: no es un aviso.
    assert.deepEqual(avisosListos(antes, [linea(1, 0)]), []);
});

test('las líneas de la orden usan los nombres de estado de la API', () => {
    const [linea] = lineasDeOrden([
        {
            id: 9,
            cantidad: 3,
            comentario: null,
            cantidad_recibido: 1,
            cantidad_preparando: 1,
            cantidad_terminado: 1,
            cantidad_enviado: 0,
            Producto: { nombre: 'Café' }
        }
    ]);
    assert.deepEqual(linea, {
        id: 9,
        nombre: 'Café',
        comentario: '',
        cantidad: 3,
        pendiente: 1,
        preparando: 1,
        listo: 1,
        entregado: 0,
        empezadas: 2
    });
});

test('Entregar ofrece lo que está listo, y Deshacer solo unos segundos', () => {
    const linea = { listo: 2, entregado: 1 };
    assert.deepEqual(accionesDeEntrega(linea), [{ texto: 'Entregar', cantidad: 2, deshacer: false }]);
    assert.deepEqual(accionesDeEntrega({ listo: 0, entregado: 0 }), []);
    const deshacer = { cantidad: 1, vence: 1000 };
    assert.equal(accionesDeEntrega(linea, deshacer, 999).at(-1).texto, 'Deshacer');
    assert.equal(accionesDeEntrega(linea, deshacer, 1000).length, 1);
    assert.equal(accionesDeEntrega({ listo: 0, entregado: 0 }, deshacer, 0).length, 0);
});

test('el descuento exige valor y motivo, y arma el cuerpo que espera la API', () => {
    assert.deepEqual(datosDeDescuento({ tipo: 'monto', valor: '11,50', motivo: ' Cumpleaños ' }).cuerpo, {
        monto: 11.5,
        comentario: 'Cumpleaños'
    });
    assert.deepEqual(datosDeDescuento({ tipo: 'porcentaje', valor: '10', motivo: 'Frecuente' }).cuerpo, {
        porcentaje: 10,
        comentario: 'Frecuente'
    });
    for (const malo of [
        { tipo: 'monto', valor: '', motivo: 'x' },
        { tipo: 'monto', valor: '0', motivo: 'x' },
        { tipo: 'monto', valor: 'abc', motivo: 'x' },
        { tipo: 'porcentaje', valor: '101', motivo: 'x' },
        { tipo: 'monto', valor: '5', motivo: '   ' },
        { tipo: 'monto', valor: '5', motivo: 'x'.repeat(256) }
    ]) {
        assert.ok(datosDeDescuento(malo).error, JSON.stringify(malo));
    }
});

test('el mesero consulta cada 6 s, cada 15 s con el día cerrado y espera más tras un fallo de red', () => {
    assert.equal(esperaMesero(false, 0), 6000);
    assert.equal(esperaMesero(true, 0), 15_000);
    assert.deepEqual(
        [1, 2, 3, 4, 5].map((fallos) => esperaMesero(false, fallos)),
        [5000, 10_000, 20_000, 30_000, 30_000]
    );
});

test('se puede quitar y cambiar lo que sigue Pendiente; lo empezado por cocina no', () => {
    const linea = (cantidad, empezadas) => ({ cantidad, empezadas });
    // Todo pendiente: se baja, se sube y se quita.
    assert.deepEqual(edicionDeLinea(linea(3, 0)), { puedeBajar: true, puedeSubir: true, puedeQuitar: true });
    // Con 1 unidad no hay "−": se usa "Quitar".
    assert.equal(edicionDeLinea(linea(1, 0)).puedeBajar, false);
    // 3 unidades, 1 en preparación: baja hasta 1 (lo empezado), pero la línea no se quita.
    assert.deepEqual(edicionDeLinea(linea(3, 1)), { puedeBajar: true, puedeSubir: true, puedeQuitar: false });
    // 2 unidades, las 2 empezadas: no baja ni se quita; sí se puede pedir más.
    assert.deepEqual(edicionDeLinea(linea(2, 2)), { puedeBajar: false, puedeSubir: true, puedeQuitar: false });
    // El tope es el mismo que al armar un pedido.
    assert.equal(edicionDeLinea(linea(50, 0)).puedeSubir, false);
});
