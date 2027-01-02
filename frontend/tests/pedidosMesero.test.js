import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    agregarProducto,
    alternarNota,
    borrarCarritos,
    cambiarCantidad,
    cantidadDe,
    carritoVacio,
    cuerpoDelEnvio,
    descartarDeOtraOrden,
    envioIncierto,
    guardarCarrito,
    largoNotaLibre,
    leerCarrito,
    lineasDelPedido,
    MAX_COMENTARIO,
    MAX_UNIDADES,
    NOTAS_RAPIDAS,
    nuevaClave,
    ponerComentario,
    ponerNotaLibre,
    prepararEnvio,
    quitarProducto,
    separarNotas,
    unidades
} from '../pedidos/carrito.js';
import {
    agruparMesas,
    avisosListos,
    categoriasDeZona,
    datosDeDescuento,
    detalleDeMesa,
    edicionDeLinea,
    entregarLineas,
    esMesero,
    esperaMesero,
    estadoDeLinea,
    filtrarProductos,
    importeDelCarrito,
    lineasDeOrden,
    listosPorComanda,
    porEntregar,
    partesDeReserva,
    precioDeLinea,
    restaDeCuenta,
    textoAvisoListos,
    textoEdicion,
    textoEntrega,
    textoEspera,
    unidadesPorEstado,
    avisoDeProducto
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

test('el mesero y el cajero ven Mesas; cocina y cafetería no, aunque también entreguen (#423)', () => {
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
    guardarCarrito(almacen, 3, 30, carrito);
    guardarCarrito(almacen, 4, 40, agregarProducto(carritoVacio(), cafe));
    almacen.setItem('otra_cosa', '1');

    assert.deepEqual(leerCarrito(almacen, 3, 30), carrito);
    assert.match(leerCarrito(almacen, 3, 30).envio.clave, UUID);

    guardarCarrito(almacen, 4, 40, carritoVacio());
    assert.equal(almacen.getItem('drg_pedidos_carrito_4'), null);

    borrarCarritos(almacen);
    assert.deepEqual(leerCarrito(almacen, 3, 30), carritoVacio());
    assert.equal(almacen.getItem('otra_cosa'), '1');
});

test('un carrito guardado con datos raros se descarta sin romper', () => {
    const almacen = almacenFalso();
    almacen.setItem('drg_pedidos_carrito_1', '{no es json');
    assert.deepEqual(leerCarrito(almacen, 1, 10), carritoVacio());
    assert.equal(descartarDeOtraOrden(almacen, 1, 10), null);
    almacen.setItem(
        'drg_pedidos_carrito_2',
        JSON.stringify({
            ordenId: 20,
            lineas: [{ producto_id: 'x', nombre: 'a', cantidad: 1, comentario: '' }, { cantidad: 99 }],
            envio: { clave: 'no-es-uuid', lineas: [{}] }
        })
    );
    assert.deepEqual(leerCarrito(almacen, 2, 20), carritoVacio());
});

test('un carrito es de su orden: el de otra, o el de una versión que no la guardaba, se descarta (#568)', () => {
    const almacen = almacenFalso();
    const carrito = cambiarCantidad(agregarProducto(carritoVacio(), cafe), 0, 1);
    guardarCarrito(almacen, 3, 30, carrito);
    assert.equal(descartarDeOtraOrden(almacen, 3, 30), null);
    assert.deepEqual(leerCarrito(almacen, 3, 30), carrito);

    assert.deepEqual(leerCarrito(almacen, 3, 31), carritoVacio());
    assert.deepEqual(descartarDeOtraOrden(almacen, 3, 31), { cantidad: 2, enDuda: false });
    assert.equal(almacen.length, 0);
    assert.equal(descartarDeOtraOrden(almacen, 3, 31), null);

    const { carrito: enviado } = prepararEnvio(carrito);
    almacen.setItem('drg_pedidos_carrito_3', JSON.stringify(enviado));
    assert.deepEqual(descartarDeOtraOrden(almacen, 3, 31), { cantidad: 2, enDuda: true });
    assert.equal(almacen.length, 0);
});

test('agrupa las mesas por piso con su estado y lo que cocina tiene listo', () => {
    const pisos = [
        { id: 2, nombre: 'Terraza', numero: 2, activo: true },
        { id: 1, nombre: 'Planta baja', numero: 1, activo: true }
    ];
    const reserva = { hora: '2026-12-24T23:30:00Z', cliente: 'Ana' };
    const mesas = [
        { id: 12, nombre: 'Mesa 12', numero: 12, estado: 0, piso_id: 1, activo: true },
        // Con una orden abierta está ocupada, diga lo que diga `estado`
        { id: 10, nombre: 'Mesa 10', numero: 10, estado: 0, piso_id: 1, activo: true, orden_abierta: { id: 7 } },
        { id: 20, nombre: 'Mesa 20', numero: 20, estado: 3, piso_id: 2, activo: true, Reservas: [reserva] },
        { id: 30, nombre: 'Mesa 30', numero: 30, estado: 0, piso_id: null, activo: true },
        { id: 31, nombre: 'Apagada', numero: 31, estado: 0, piso_id: 1, activo: false }
    ];
    const comandas = [
        { mesa: { id: 10 }, pendiente: 1, preparando: 2, listo: 3 },
        { mesa: { id: 10 }, pendiente: 0, preparando: 0, listo: 1 }
    ];
    const grupos = agruparMesas(pisos, mesas, comandas);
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
    assert.deepEqual([mesa10.pendiente, mesa10.preparando, mesa10.listo], [1, 2, 4]);
    assert.equal(mesa12.estado, 'libre');
    assert.equal(grupos[1].mesas[0].estado, 'reservada');
    assert.equal(grupos[1].mesas[0].reserva, reserva);
});

test('el aviso de "Listo" compara con la consulta anterior', () => {
    const mesa = { id: 4, nombre: 'Mesa 4', numero: 4 };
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
        zona: '',
        comentario: '',
        cantidad: 3,
        pendiente: 1,
        preparando: 1,
        listo: 1,
        entregado: 0,
        empezadas: 2
    });
});

// ---- Por entregar (#405) ----

const comanda = (id, ordenId, minutos, cambios = {}) => ({
    id,
    orden_id: ordenId,
    mesa: { id: ordenId * 10, numero: ordenId, nombre: `Mesa ${ordenId}` },
    producto: { nombre: `Producto ${id}` },
    cantidad: 2,
    pendiente: 0,
    preparando: 0,
    listo: 1,
    entregado: 0,
    pedido_en: new Date(Date.UTC(2026, 11, 24, 20, minutos)).toISOString(),
    orden_pagada: false,
    ...cambios
});

test('las líneas de la orden no cambian de lugar aunque la API las traiga en otro orden', () => {
    const items = [{ id: 9 }, { id: 3 }, { id: 5 }];
    assert.deepEqual(
        lineasDeOrden(items).map(({ id }) => id),
        [3, 5, 9]
    );
    assert.equal(items[0].id, 9);
});

test('"Por entregar" junta lo listo de cada orden y pone lo más viejo arriba', () => {
    const comandas = [
        comanda(1, 7, 30),
        comanda(2, 5, 10, { listo: 0, preparando: 2 }),
        comanda(3, 5, 25),
        comanda(4, 7, 5),
        comanda(5, 6, 20, { orden_pagada: true }),
        comanda(6, 8, 1, { listo: 0, entregado: 2 })
    ];
    const tarjetas = porEntregar(comandas);
    assert.deepEqual(
        tarjetas.map(({ ordenId, lineas }) => [ordenId, lineas.map(({ id }) => id)]),
        [
            [7, [4, 1]],
            [6, [5]],
            [5, [3]]
        ]
    );
    assert.equal(tarjetas[0].desde, comandas[3].pedido_en);
    assert.equal(tarjetas[1].pagada, true);
    // La lista de la consulta no se reordena: la usan las otras pantallas
    assert.equal(comandas[0].id, 1);
});

test('dos órdenes de la misma mesa van en tarjetas aparte, y el piso solo sale si hay más de uno', () => {
    const mesa = { id: 4, nombre: 'Mesa 4', numero: 4 };
    const comandas = [comanda(1, 1, 0, { mesa, orden_pagada: true }), comanda(2, 2, 9, { mesa })];
    const mesas = [{ id: 4, piso_id: 2 }];
    const pisos = [
        { id: 1, nombre: 'Planta baja' },
        { id: 2, nombre: 'Terraza' }
    ];
    assert.deepEqual(
        porEntregar(comandas, mesas, pisos).map(({ ordenId, piso }) => [ordenId, piso]),
        [
            [1, 'Terraza'],
            [2, 'Terraza']
        ]
    );
    assert.equal(porEntregar(comandas, mesas, pisos.slice(1))[0].piso, '');
    assert.equal(porEntregar([comanda(3, 3, 0, { mesa: null })], mesas, pisos)[0].piso, '');
});

test('el tiempo se cuenta desde el pedido, que es lo que guarda el sistema', () => {
    const ahora = Date.UTC(2026, 11, 24, 20, 0);
    const hace = (minutos) => textoEspera(new Date(ahora - minutos * 60_000).toISOString(), ahora);
    assert.equal(hace(0), 'recién pedido');
    assert.equal(hace(7), 'pedido hace 7 min');
    assert.equal(hace(65), 'pedido hace 1 h 05 min');
});

// Como POST /comandas/:id/entregar: mueve las unidades solo si alcanzan; si no, 409 con los contadores de ahora
function servidorFalso(filas) {
    const estado = new Map(filas.map((fila) => [fila.id, { ...fila }]));
    const pedidas = [];
    const entregar = ({ deshacer = false } = {}) =>
        async function entregarUna({ id, cantidad }) {
            pedidas.push(id);
            await null;
            const fila = estado.get(id);
            if (!fila) throw Object.assign(new Error('No existe'), { estado: 404, codigo: 'COMANDA_NO_EXISTE' });
            if (fila.error) throw fila.error;
            const [de, a] = deshacer ? ['entregado', 'listo'] : ['listo', 'entregado'];
            if (fila[de] < cantidad) {
                const error = new Error('La comanda cambió');
                throw Object.assign(error, { estado: 409, codigo: 'COMANDA_CAMBIO', comanda: { ...fila } });
            }
            fila[de] -= cantidad;
            fila[a] += cantidad;
            return { comanda: { ...fila } };
        };
    return { estado, pedidas, entregar };
}

const enPantalla = (id, nombre, cantidad = 1, entregado = 0) => ({ id, nombre, cantidad, entregado });
const trio = [enPantalla(1, 'Café', 2), enPantalla(2, 'Pizza'), enPantalla(3, 'Jugo')];
const filasDelTrio = (cambios = {}) =>
    [1, 2, 3].map((id) => ({ id, listo: id === 1 ? 2 : 1, entregado: 0, ...cambios[id] }));

test('"Entregar mesa" marca todas las líneas listas, de a una, y no molesta con avisos', async () => {
    const servidor = servidorFalso(filasDelTrio());
    const resultado = await entregarLineas(trio, servidor.entregar());
    assert.deepEqual(servidor.pedidas, [1, 2, 3]);
    assert.deepEqual(resultado.hechas, trio);
    assert.deepEqual(resultado.contadores.get(1), { id: 1, listo: 0, entregado: 2 });
    assert.equal(textoEntrega('Mesa 4', resultado), '');
});

test('si una línea falla, las demás quedan entregadas y se dice cuál falló', async () => {
    // Cocina no llegó a tener la pizza: alguien la devolvió a preparación
    const servidor = servidorFalso(filasDelTrio({ 2: { listo: 0, preparando: 1 } }));
    const resultado = await entregarLineas(trio, servidor.entregar());
    assert.deepEqual(servidor.pedidas, [1, 2, 3]);
    assert.deepEqual(
        resultado.hechas.map(({ id }) => id),
        [1, 3]
    );
    assert.equal(servidor.estado.get(1).entregado, 2);
    assert.equal(servidor.estado.get(3).entregado, 1);
    assert.equal(resultado.contadores.get(2).preparando, 1);
    assert.equal(
        textoEntrega('Mesa 4', resultado),
        'Mesa 4. No se entregó: Pizza (cambió mientras tanto). Lo demás quedó entregado.'
    );
});

test('una línea que ya no existe no frena a las demás', async () => {
    const servidor = servidorFalso(filasDelTrio().slice(1));
    const resultado = await entregarLineas(trio, servidor.entregar());
    assert.equal(resultado.hechas.length, 2);
    assert.match(textoEntrega('Mesa 4', resultado), /Café \(ya no está en la orden\)/);
});

test('dos personas entregan la misma mesa a la vez: cada unidad se entrega una sola vez y nadie ve un error falso', async () => {
    const servidor = servidorFalso(filasDelTrio());
    const [una, otra] = await Promise.all([
        entregarLineas(trio, servidor.entregar()),
        entregarLineas([...trio].reverse(), servidor.entregar())
    ]);
    for (const [id, total] of [
        [1, 2],
        [2, 1],
        [3, 1]
    ]) {
        assert.deepEqual([servidor.estado.get(id).listo, servidor.estado.get(id).entregado], [0, total]);
        const quienes = [una, otra].filter(({ hechas }) => hechas.some((linea) => linea.id === id));
        assert.equal(quienes.length, 1, `la línea ${id} la entregó una sola persona`);
    }
    for (const { hechas, adelantadas, fallidas } of [una, otra]) {
        assert.equal(hechas.length + adelantadas.length, 3);
        assert.deepEqual(fallidas, []);
    }
    const tarde = await entregarLineas(trio, servidor.entregar());
    assert.equal(textoEntrega('Mesa 4', tarde), 'Mesa 4. Otra persona ya entregó: Café, Pizza, Jugo.');
});

test('si la otra persona entregó solo una parte, la línea sigue pendiente y se avisa', async () => {
    // Se veían 2 cafés listos; la otra persona llevó 1: falta 1 y no se puede decir que ya está
    const servidor = servidorFalso(filasDelTrio({ 1: { listo: 1, entregado: 1 } }));
    const resultado = await entregarLineas(trio.slice(0, 1), servidor.entregar());
    assert.equal(resultado.fallidas[0].motivo, 'cambió mientras tanto');
    assert.deepEqual(resultado.adelantadas, []);
    assert.equal(servidor.estado.get(1).listo, 1);
});

test('si se corta la señal, para y dice qué líneas quedaron sin confirmar', async () => {
    const corte = Object.assign(new Error('Sin conexión'), { sinConexion: true });
    const servidor = servidorFalso(filasDelTrio({ 2: { error: corte } }));
    const resultado = await entregarLineas(trio, servidor.entregar());
    assert.deepEqual(servidor.pedidas, [1, 2]);
    assert.equal(resultado.corte, corte);
    assert.equal(
        textoEntrega('Mesa 4', resultado),
        'Mesa 4. Sin confirmar: Pizza, Jugo. Revisa la lista antes de repetir. Lo demás quedó entregado.'
    );
});

test('con el día cerrado o la sesión vencida no insiste; con un error suelto del servidor sigue con las demás', async () => {
    for (const error of [{ estado: 409, codigo: 'DIA_CERRADO' }, { estado: 401 }]) {
        const servidor = servidorFalso(filasDelTrio({ 1: { error: Object.assign(new Error('x'), error) } }));
        const resultado = await entregarLineas(trio, servidor.entregar());
        assert.deepEqual(servidor.pedidas, [1]);
        assert.equal(resultado.sinConfirmar.length, 3);
    }
    const servidor = servidorFalso(filasDelTrio({ 1: { error: Object.assign(new Error('x'), { estado: 502 }) } }));
    const resultado = await entregarLineas(trio, servidor.entregar());
    assert.equal(resultado.corte, null);
    // Pudo guardarse antes del error: no se afirma que falló
    assert.match(textoEntrega('Mesa 4', resultado), /Sin confirmar: Café\. .* Lo demás quedó entregado\./);
});

test('deshacer devuelve solo lo que se entregó, y si cerró la sesión a mitad no sigue', async () => {
    const servidor = servidorFalso(filasDelTrio({ 2: { listo: 0 } }));
    const { hechas } = await entregarLineas(trio, servidor.entregar());
    const vuelta = await entregarLineas(hechas, servidor.entregar({ deshacer: true }), { deshacer: true });
    assert.deepEqual([servidor.estado.get(1).listo, servidor.estado.get(3).listo], [2, 1]);
    assert.equal(textoEntrega('Mesa 4', vuelta, true), '');

    // Ya se había deshecho desde otro celular: los contadores no cuentan como "otra persona ya entregó"
    const repetida = await entregarLineas(hechas, servidor.entregar({ deshacer: true }), { deshacer: true });
    assert.equal(repetida.fallidas.length, 2);
    assert.match(textoEntrega('Mesa 4', repetida, true), /^Mesa 4\. No se pudo deshacer: Café/);

    const cortada = servidorFalso(filasDelTrio());
    await entregarLineas(trio, cortada.entregar(), { seguir: () => cortada.pedidas.length < 1 });
    assert.deepEqual(cortada.pedidas, [1]);
});

test('una línea muestra el estado que más importa ahora, y cuántas unidades son si no son todas', () => {
    const linea = (cambios) => ({ cantidad: 3, pendiente: 0, preparando: 0, listo: 0, entregado: 0, ...cambios });
    assert.deepEqual(estadoDeLinea(linea({ listo: 3 })), { clave: 'listo', texto: 'Listo para entregar' });
    assert.equal(estadoDeLinea(linea({ listo: 1, entregado: 2 })).texto, '1 de 3 · Listo para entregar');
    assert.equal(estadoDeLinea(linea({ preparando: 1, pendiente: 2 })).texto, '1 de 3 · En preparación');
    assert.equal(estadoDeLinea(linea({ pendiente: 1, entregado: 2 })).clave, 'pendiente');
    assert.equal(estadoDeLinea(linea({ entregado: 3 })).texto, 'Entregado');
});

// ---- Catálogo y notas (#405) ----

const catalogo = [
    { id: 1, nombre: 'Café Latte', zona: 'CAFETERIA', precio: '18.10', Categoria: [{ id: 2, nombre: 'Calientes' }] },
    { id: 2, nombre: 'Jugo', zona: 'CAFETERIA', precio: '0.20', Categoria: [{ id: 1, nombre: 'Bebidas' }] },
    { id: 3, nombre: 'Pizza', zona: 'COCINA', precio: '55.00', Categoria: [{ id: 3, nombre: 'Comida' }] },
    { id: 4, nombre: 'Tarta de café', zona: 'COCINA', precio: '20.00' }
];
const ids = (lista) => lista.map(({ id }) => id);

test('el catálogo se filtra por zona y categoría; la búsqueda mira todo el menú, sin importar tildes', () => {
    assert.deepEqual(
        categoriasDeZona(catalogo, 'CAFETERIA').map(({ nombre }) => nombre),
        ['Bebidas', 'Calientes']
    );
    assert.deepEqual(ids(filtrarProductos(catalogo, { zona: 'CAFETERIA' })), [1, 2]);
    assert.deepEqual(ids(filtrarProductos(catalogo, { zona: 'CAFETERIA', categoriaId: 2 })), [1]);
    // Un producto sin categoría sale en "Todo"
    assert.deepEqual(ids(filtrarProductos(catalogo, { zona: 'COCINA' })), [3, 4]);
    assert.deepEqual(ids(filtrarProductos(catalogo, { zona: 'COCINA', categoriaId: 3, busqueda: ' CAFE ' })), [1, 4]);
});

test('el importe del carrito suma en centavos y no se inventa si falta un precio', () => {
    let carrito = agregarProducto(carritoVacio(), catalogo[0]);
    carrito = cambiarCantidad(agregarProducto(carrito, catalogo[1]), 0, 2);
    assert.equal(importeDelCarrito(carrito, catalogo), 54.5);
    assert.equal(importeDelCarrito(carrito, catalogo.slice(1)), null);
});

test('"−" del catálogo baja primero la línea sin nota, y luego la última que se anotó', () => {
    let carrito = ponerComentario(agregarProducto(carritoVacio(), cafe), 0, 'Sin hielo');
    carrito = agregarProducto(carrito, cafe);
    assert.equal(cantidadDe(carrito, cafe.id), 2);
    carrito = quitarProducto(carrito, cafe.id);
    assert.deepEqual(
        carrito.lineas.map(({ comentario }) => comentario),
        ['Sin hielo']
    );
    assert.deepEqual(quitarProducto(carrito, cafe.id).lineas, []);
    assert.equal(quitarProducto(carrito, 999), carrito);
});

test('las notas rápidas y la nota escrita comparten el comentario sin pisarse', () => {
    const [cebolla, hielo] = NOTAS_RAPIDAS;
    const nota = (carrito) => carrito.lineas[0].comentario;
    let carrito = ponerNotaLibre(agregarProducto(carritoVacio(), cafe), 0, 'bien caliente');
    carrito = alternarNota(alternarNota(carrito, 0, hielo), 0, cebolla);
    assert.equal(nota(carrito), `${cebolla}, ${hielo}, bien caliente`);
    assert.deepEqual(separarNotas(nota(carrito)), { rapidas: [cebolla, hielo], libre: 'bien caliente' });
    carrito = alternarNota(carrito, 0, cebolla);
    assert.equal(nota(carrito), `${hielo}, bien caliente`);
    assert.equal(nota(ponerNotaLibre(carrito, 0, '')), hielo);
    // Escribir a mano una rápida no la repite
    assert.equal(nota(ponerNotaLibre(carrito, 0, hielo)), hielo);
    assert.equal(alternarNota(carrito, 0, 'inventada'), carrito);
});

test('las notas nunca pasan del límite del servidor ni cortan lo escrito', () => {
    const [cebolla, hielo] = NOTAS_RAPIDAS;
    let carrito = alternarNota(agregarProducto(carritoVacio(), cafe), 0, cebolla);
    const largo = largoNotaLibre(carrito.lineas[0].comentario);
    carrito = ponerNotaLibre(carrito, 0, 'x'.repeat(largo));
    assert.equal(carrito.lineas[0].comentario.length, MAX_COMENTARIO);
    assert.equal(alternarNota(carrito, 0, hielo), carrito);
});

test('con un envío en duda tampoco se cambian las notas ni se quita desde el catálogo', () => {
    const { carrito } = prepararEnvio(agregarProducto(carritoVacio(), cafe), () => 'k');
    assert.equal(alternarNota(carrito, 0, NOTAS_RAPIDAS[0]), carrito);
    assert.equal(ponerNotaLibre(carrito, 0, 'x'), carrito);
    assert.equal(quitarProducto(carrito, cafe.id), carrito);
});

test('el descuento del celular arma el cuerpo que espera la API, con la clave de la ventana (#437)', () => {
    const clave = '5c0a7f3e-2b1d-4e8a-9c6f-0d3b7e1a4f22';
    assert.deepEqual(datosDeDescuento({ tipo: 'M', valor: '11,50', motivo: ' Cumpleaños ', clave }), {
        monto: 11.5,
        comentario: 'Cumpleaños',
        clave
    });
    const porcentaje = datosDeDescuento({ tipo: 'P', valor: '10', motivo: 'Frecuente', clave });
    assert.deepEqual(porcentaje, { porcentaje: 10, comentario: 'Frecuente', clave });
    for (const malo of [
        { tipo: 'M', valor: '', motivo: 'Prueba' },
        { tipo: 'M', valor: '0', motivo: 'Prueba' },
        { tipo: 'M', valor: 'abc', motivo: 'Prueba' },
        { tipo: 'P', valor: '101', motivo: 'Prueba' },
        { tipo: 'P', valor: '12.5', motivo: 'Prueba' },
        { tipo: 'M', valor: '5', motivo: '   ' },
        { tipo: 'M', valor: '5', motivo: 'x'.repeat(256) }
    ]) {
        assert.throws(() => datosDeDescuento(malo), JSON.stringify(malo));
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
    // Todo pendiente: se baja, se sube y se quita. A 0 no se baja: para eso está "Quitar".
    assert.deepEqual(edicionDeLinea(linea(3, 0)), { minimo: 1, maximo: 50, puedeQuitar: true });
    // 3 unidades, 1 en preparación: baja hasta 1 (lo empezado), pero la línea no se quita.
    assert.deepEqual(edicionDeLinea(linea(3, 1)), { minimo: 1, maximo: 50, puedeQuitar: false });
    assert.match(textoEdicion(linea(3, 1)), /empezó 1 de 3/);
    // 2 unidades, las 2 empezadas: no baja ni se quita; sí se puede pedir más.
    assert.deepEqual(edicionDeLinea(linea(2, 2)), { minimo: 2, maximo: 50, puedeQuitar: false });
    assert.match(textoEdicion(linea(2, 2)), /no se puede bajar ni quitar/);
    // Una línea que ya pasaba del tope (se cargó en la caja) no se recorta sola al abrirla.
    assert.equal(edicionDeLinea(linea(60, 0)).maximo, 60);
});

// ---- Precios, juegos y reservas en el celular (#443) ----

// El ejemplo de la issue: 2 Cappuccino, Sandwich, Papas y un Catan, con 10 % de descuento
const linea443 = (id, nombre, precio, cantidad = 1) => ({ id, nombre, precio_unitario: precio, cantidad });
const cuentaDeEjemplo = {
    subtotal: 116,
    total: 104.4,
    lista_descuentos: [{ id: 1, tipo: 'PORCENTAJE', valor: 10, item: null, descontado: 11.6 }],
    productos: [linea443(1, 'Cappuccino', 18, 2), linea443(2, 'Sandwich', 35), linea443(3, 'Papas fritas', 20)],
    juegos: [linea443(1, 'Catan', 25)]
};

test('cada línea dice su precio, juegos incluidos, y suman el subtotal que manda el servidor', () => {
    const { productos, juegos } = cuentaDeEjemplo;
    assert.deepEqual([...productos, ...juegos].map(precioDeLinea), ['Bs 36.00', 'Bs 35.00', 'Bs 20.00', 'Bs 25.00']);
    // En centavos: 3 × 0.10 no puede dar 0.30000000000000004
    assert.equal(precioDeLinea({ precio_unitario: 0.1, cantidad: 3 }), 'Bs 0.30');
    assert.deepEqual(restaDeCuenta(cuentaDeEjemplo), {
        subtotal: 'Bs 116.00',
        descuentos: [{ texto: 'Descuento 10 %', monto: '− Bs 11.60' }],
        total: 'Bs 104.40'
    });
});

test('un descuento de un solo producto dice de cuál es, y sin descuentos no hay subtotal', () => {
    const descuento = { tipo: 'MONTO', valor: 5, item: { tipo: 'producto', id: 1 }, descontado: 5 };
    const [fila] = restaDeCuenta({ ...cuentaDeEjemplo, lista_descuentos: [descuento] }).descuentos;
    assert.equal(fila.texto, 'Descuento · Cappuccino');
    assert.equal(restaDeCuenta({ ...cuentaDeEjemplo, lista_descuentos: [] }).subtotal, null);
});

test('la tarjeta de una mesa libre avisa la reserva de hoy y no la de mañana', () => {
    // Las 16:00 del 30 en Bolivia
    const ahora = new Date('2026-12-30T20:00:00Z');
    const libre = (hora) => ({
        mesa: { Reservas: [{ hora, cliente: 'Andrés' }] },
        estado: 'libre',
        listo: 0,
        reserva: null
    });
    const hoy = detalleDeMesa(libre('2026-12-31T00:07:00Z'), ahora);
    assert.equal(hoy.texto, 'Reserva 20:07');
    assert.equal(hoy.hablado, 'reserva a las 20:07');
    assert.equal(detalleDeMesa(libre('2026-12-31T20:00:00Z'), ahora).texto, '');
});

test('una mesa apartada dice la hora y el nombre; una ocupada, cuánto hay por entregar', () => {
    const reserva = { hora: '2026-12-30T21:32:00Z', cliente: 'Andrés Demo' };
    const apartada = detalleDeMesa({ mesa: {}, estado: 'reservada', listo: 0, reserva });
    assert.deepEqual([apartada.texto, apartada.cliente], ['17:32', 'Andrés Demo']);
    assert.equal(detalleDeMesa({ mesa: {}, estado: 'ocupada', listo: 3 }).texto, '3 por entregar');
    assert.equal(detalleDeMesa({ mesa: {}, estado: 'ocupada', listo: 0 }).texto, '');
});

test('"Por entregar" dice lo que falta de cada orden, junto por producto', () => {
    const plato = (nombre) => ({ producto: { nombre } });
    const [tarjeta] = porEntregar([
        comanda(1, 7, 0),
        comanda(2, 7, 1, { ...plato('Sandwich de Pollo'), listo: 0, preparando: 1 }),
        comanda(3, 7, 2, { ...plato('Sandwich de Pollo'), listo: 0, pendiente: 1 }),
        comanda(4, 7, 3, { ...plato('Nachos'), listo: 0, entregado: 2 }),
        comanda(5, 8, 3, { ...plato('Jugo'), listo: 0, pendiente: 1 })
    ]);
    assert.equal(tarjeta.falta, '2 × Sandwich de Pollo');
    // Entregar solo toca lo listo
    assert.deepEqual(
        tarjeta.lineas.map(({ id }) => id),
        [1]
    );
});

test('los avisos de una línea empezada nombran al área que la prepara', () => {
    const linea = (zona, empezadas) => ({ cantidad: 2, empezadas, zona });
    assert.match(textoEdicion(linea('CAFETERIA', 2)), /^Cafetería ya lo empezó/);
    assert.match(textoEdicion(linea('COCINA', 2)), /^Cocina ya lo empezó/);
    assert.equal(textoEdicion(linea('CAFETERIA', 0)), 'Pendiente: cafetería todavía no empezó.');
    assert.match(textoEdicion(linea('CAFETERIA', 1)), /pero no quitarlo\.$/);
    assert.deepEqual(
        unidadesPorEstado({ listo: 2, preparando: 0, pendiente: 1, entregado: 0 }).map(({ texto }) => texto),
        ['2 listos para entregar', '1 pendiente']
    );
});

test('el aviso de mesa reservada separa quién, la hora de Bolivia y cuántos son', () => {
    const hora = '2026-12-30T21:32:00Z';
    assert.deepEqual(partesDeReserva({ hora, cantidad_personas: 2, cliente: 'Andrés Demo' }), {
        quien: 'Andrés Demo',
        hora: '17:32',
        cuantos: ' (2 personas)'
    });
    assert.deepEqual(partesDeReserva({ hora, cantidad_personas: null, cliente: null }), {
        quien: 'Un cliente sin nombre registrado',
        hora: '17:32',
        cuantos: ''
    });
});

test('un producto agotado, desactivado o borrado se nombra al rechazar el pedido (#556, #563)', () => {
    const lineas = [{ nombre: 'Café' }, { nombre: 'Té' }];
    const agotado = { estado: 409, codigo: 'PRODUCTO_AGOTADO', linea: 1 };
    assert.equal(avisoDeProducto(agotado, lineas), 'Té se agotó. Quítalo del pedido.');
    assert.equal(
        avisoDeProducto({ ...agotado, codigo: 'PRODUCTO_DESACTIVADO' }, lineas),
        'Té ya no se vende. Quítalo del pedido.'
    );
    assert.equal(
        avisoDeProducto({ estado: 404, codigo: 'PRODUCTO_NO_EXISTE', linea: 0 }, lineas),
        'Café ya no está en el catálogo. Quítalo del pedido.'
    );
    assert.equal(avisoDeProducto({ estado: 409, codigo: 'DIA_CERRADO' }, lineas), '');
});
