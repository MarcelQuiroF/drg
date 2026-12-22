// Pantallas del modo sin internet (#312, ADR-016): mesas → orden → agregar → comanda. Trabaja solo con
// la foto y la cola del navegador; las reglas están en colaCaja.js. Todo texto entra con textContent.
import { agregarOperaciones, leerCaja } from '../almacenCaja.js';
import { getToken } from '../api.js';
import {
    agregarProducto,
    fijarPersonas,
    imprimirZona,
    liberarMesa,
    mesaOcupada,
    ordenDeMesa,
    pendienteDeImprimir,
    prestarJuego,
    proyectar,
    quitar
} from '../colaCaja.js';
import { ZONAS } from '../comanda.js';
import { generarClave } from '../puntos.js';
import { ZONA_HORARIA } from '../utils.js';

const PESTANIAS = [
    ['COCINA', 'Cocina'],
    ['CAFETERIA', 'Cafetería'],
    ['JUEGOS', 'Juegos']
];

function crear(etiqueta, { texto, clase, alPulsar, ...propiedades } = {}, ...hijos) {
    const elemento = Object.assign(document.createElement(etiqueta), propiedades);
    if (texto !== undefined) elemento.textContent = texto;
    if (clase) elemento.className = clase;
    if (etiqueta === 'button') elemento.type = 'button';
    if (alPulsar) elemento.addEventListener('click', alPulsar);
    elemento.append(...hijos);
    return elemento;
}

const horaDe = (fecha) =>
    new Date(fecha).toLocaleString('es-BO', { timeZone: ZONA_HORARIA, dateStyle: 'short', timeStyle: 'short' });
const bs = (valor) => `Bs ${Number(valor).toFixed(2)}`;

export function abrirModo({ alCambiar }) {
    if (document.querySelector('.sin-internet')) return;
    let mesaId = null;
    let pestania = 'COCINA';
    let ultimaComanda = null;
    let foto = null;
    let ordenes = [];
    let sinSubir = 0;

    const titulo = crear('h2', { texto: 'Trabajando sin internet' });
    const resumen = crear('p');
    const aviso = crear('p', { clase: 'sin-internet-aviso', role: 'alert' });
    const volver = crear('button', { texto: 'Volver a la caja', alPulsar: cerrar });
    const mesas = crear('section', { clase: 'sin-internet-mesas' });
    const orden = crear('section', { clase: 'sin-internet-orden' });
    // Los campos no se vuelven a crear al redibujar: lo que se está escribiendo no se pierde
    const cantidad = crear('input', { type: 'number', min: '1', max: '50', value: '1' });
    const comentario = crear('input', { type: 'text', maxLength: 255, placeholder: 'Sin cebolla…' });
    const buscar = crear('input', { type: 'search', placeholder: 'Buscar…', oninput: () => dibujarCatalogo() });
    const pestanias = crear('div', { clase: 'sin-internet-pestanias' });
    const catalogo = crear('div', { clase: 'sin-internet-catalogo' });
    const agregar = crear(
        'section',
        { clase: 'sin-internet-agregar' },
        crear('h3', { texto: 'Agregar' }),
        pestanias,
        crear('label', { texto: 'Cantidad ' }, cantidad),
        crear('label', { texto: 'Comentario ' }, comentario),
        buscar,
        catalogo
    );
    const pantalla = crear(
        'div',
        { clase: 'sin-internet' },
        crear('header', {}, titulo, resumen, volver),
        aviso,
        crear('main', {}, mesas, orden, agregar)
    );
    const papel = crear('div', { id: 'papel-sin-internet' });
    document.body.append(pantalla, papel);
    window.addEventListener('caja-cambio', recargar);

    function cerrar() {
        window.removeEventListener('caja-cambio', recargar);
        pantalla.remove();
        papel.remove();
        // La pantalla normal puede haber quedado vieja
        if (sinSubir === 0) window.location.reload();
    }

    async function recargar() {
        try {
            const datos = await leerCaja();
            foto = datos.registro.foto;
            sinSubir = datos.cola.length;
            ordenes = proyectar(foto, datos.cola, datos.mapa);
            dibujar();
        } catch {
            aviso.textContent = 'No se pudo leer lo guardado en este navegador.';
        }
    }

    // Arma las operaciones con lo que hay guardado en ese momento y las agrega a la cola
    async function hacer(accion) {
        aviso.textContent = '';
        try {
            await agregarOperaciones(({ registro, cola, mapa }) => {
                const vista = proyectar(registro.foto, cola, mapa);
                const ahora = new Date(Date.now() + (registro.desfaseMs ?? 0)).toISOString();
                const sesion = getToken();
                // Sin día o sin sesión el servidor rechazaría la subida, y la cola quedaría trabada
                if (!registro.foto.jornada) throw new Error('El día no está abierto.');
                if (!sesion) throw new Error('La sesión se cerró: inicie sesión cuando vuelva internet.');
                return accion(registro.foto, vista).map((op) => ({
                    ...op,
                    clave: generarClave(),
                    ocurrio_en: ahora,
                    jornada_id: registro.foto.jornada.id,
                    foto_en: registro.foto.hora_servidor,
                    sesion
                }));
            });
        } catch (error) {
            aviso.textContent = error?.message || 'No se pudo guardar en este navegador.';
            return false;
        }
        await recargar();
        alCambiar();
        return true;
    }

    function dibujar() {
        resumen.textContent = `Foto del ${horaDe(foto.hora_servidor)} · ${sinSubir} operación(es) sin subir. Cobrar y descontar todavía no se puede sin internet.`;
        dibujarMesas();
        dibujarOrden();
        dibujarCatalogo();
    }

    function dibujarMesas() {
        mesas.replaceChildren();
        for (const piso of [...foto.pisos].sort((a, b) => a.numero - b.numero)) {
            const botones = foto.mesas
                .filter((m) => m.piso_id === piso.id)
                .sort((a, b) => a.numero - b.numero)
                .map((mesa) => {
                    const ocupada = mesaOcupada(mesa, foto, ordenes);
                    const boton = crear('button', {
                        texto: `${mesa.nombre || `Mesa ${mesa.numero}`} · ${ocupada ? 'En uso' : 'Libre'}`,
                        clase: `${ocupada ? 'ocupada' : ''} ${mesa.id === mesaId ? 'elegida' : ''}`,
                        alPulsar: () => {
                            mesaId = mesa.id;
                            aviso.textContent = '';
                            dibujar();
                        }
                    });
                    return boton;
                });
            if (botones.length)
                mesas.append(crear('h3', { texto: piso.nombre }), crear('div', { clase: 'rejilla' }, ...botones));
        }
    }

    function dibujarOrden() {
        orden.replaceChildren();
        agregar.hidden = mesaId === null;
        if (mesaId === null) {
            orden.append(crear('p', { texto: 'Elija una mesa.' }));
            return;
        }
        const actual = ordenDeMesa(ordenes, mesaId);
        const mesa = foto.mesas.find((m) => m.id === mesaId);
        orden.append(crear('h3', { texto: mesa?.nombre || `Mesa ${mesa?.numero}` }));
        const modo = actual?.modo_juegos ?? foto.configuracion.modo_cobro_juegos;
        if (modo === 'ENTRADA') {
            const personas = actual?.personas ?? 0;
            const cambiar = (n) => hacer((f, o) => fijarPersonas(f, o, { mesaId, personas: n }, generarClave));
            orden.append(
                crear(
                    'div',
                    { clase: 'fila' },
                    crear('span', { texto: `Entrada: ${personas} persona(s)` }),
                    crear('button', { texto: '−', disabled: personas === 0, alPulsar: () => cambiar(personas - 1) }),
                    crear('button', { texto: '+', alPulsar: () => cambiar(personas + 1) })
                )
            );
        }
        if (!actual) {
            orden.append(crear('p', { texto: 'Mesa libre: la orden se abre al agregar lo primero.' }));
            return;
        }
        const lista = crear('ul');
        for (const linea of actual.lineas) {
            const detalle = [`${linea.cantidad} × ${linea.nombre}`, bs(linea.precio)];
            if (linea.comentario) detalle.push(`“${linea.comentario}”`);
            if (linea.zona) detalle.push(`impresas ${Math.min(linea.impresa, linea.cantidad)}/${linea.cantidad}`);
            lista.append(
                crear(
                    'li',
                    { clase: 'fila' },
                    crear('span', { texto: detalle.join(' · ') }),
                    crear('button', {
                        texto: 'Quitar 1',
                        alPulsar: () => {
                            if (
                                linea.impresa > 0 &&
                                !window.confirm('Ya se imprimió. ¿Confirmó con cocina o cafetería que no lo empezaron?')
                            )
                                return;
                            void hacer((f, o) => quitar(o, { mesaId, linea: linea.ref }));
                        }
                    })
                )
            );
        }
        orden.append(lista);
        if (actual.total !== null)
            orden.append(crear('p', { texto: `Total al momento de la foto: ${bs(actual.total)}` }));
        for (const { zona, titulo: nombre } of ZONAS) {
            const faltan = actual.lineas.filter((l) => l.zona === zona).reduce((s, l) => s + pendienteDeImprimir(l), 0);
            if (faltan)
                orden.append(
                    crear('button', { texto: `Imprimir ${nombre} (${faltan})`, alPulsar: () => imprimir(zona, nombre) })
                );
        }
        if (ultimaComanda?.mesaId === mesaId) {
            orden.append(crear('button', { texto: 'Repetir la última comanda', alPulsar: () => sacarPapel() }));
        }
        if (actual.lineas.length === 0 && actual.personas === 0) {
            orden.append(
                crear('button', { texto: 'Liberar mesa', alPulsar: () => hacer((f, o) => liberarMesa(o, { mesaId })) })
            );
        }
    }

    function dibujarCatalogo() {
        pestanias.replaceChildren(
            ...PESTANIAS.map(([clave, nombre]) =>
                crear('button', {
                    texto: nombre,
                    clase: clave === pestania ? 'elegida' : '',
                    alPulsar: () => {
                        pestania = clave;
                        dibujarCatalogo();
                    }
                })
            )
        );
        const filtro = buscar.value.trim().toLowerCase();
        const sonJuegos = pestania === 'JUEGOS';
        const items = (
            sonJuegos
                ? foto.juegos
                : foto.productos.filter((p) => p.zona?.toUpperCase() === pestania && p.estado !== false)
        ).filter((item) => item.nombre.toLowerCase().includes(filtro));
        catalogo.replaceChildren(
            ...items.map((item) => {
                const precio = sonJuegos ? item.tamano?.precio : item.precio;
                return crear('button', {
                    texto: `${item.nombre} · ${precio == null ? 'sin precio' : bs(precio)}`,
                    alPulsar: async () => {
                        const pedido = { mesaId, cantidad: cantidad.value, comentario: comentario.value };
                        const bien = await hacer((f, o) =>
                            sonJuegos
                                ? prestarJuego(f, o, { ...pedido, juegoId: item.id }, generarClave)
                                : agregarProducto(f, o, { ...pedido, productoId: item.id }, generarClave)
                        );
                        if (bien) {
                            cantidad.value = '1';
                            comentario.value = '';
                        }
                    }
                });
            })
        );
    }

    // La impresión queda en la cola ANTES de abrir el diálogo, como en línea (RF-15)
    async function imprimir(zona, nombre) {
        let comanda = null;
        const bien = await hacer((f, o) => {
            const ops = imprimirZona(o, { mesaId, zona });
            const actual = ordenDeMesa(o, mesaId);
            const lineas = actual.lineas
                .filter((l) => l.zona === zona && pendienteDeImprimir(l) > 0)
                .map((l) => ({ ...l, cantidad: pendienteDeImprimir(l) }));
            const mesa = f.mesas.find((m) => m.id === mesaId);
            comanda = { mesaId, nombre, mesa: mesa?.nombre || `Mesa ${mesa?.numero}`, lineas, hora: new Date() };
            return ops;
        });
        if (!bien) return;
        ultimaComanda = comanda;
        dibujarOrden();
        sacarPapel();
    }

    function sacarPapel() {
        const { nombre, mesa, lineas, hora } = ultimaComanda;
        papel.replaceChildren(
            crear('h3', { texto: nombre }),
            crear('p', { texto: `${mesa} · ${horaDe(hora)} · sin internet` }),
            crear(
                'ul',
                {},
                ...lineas.map((l) =>
                    crear('li', {
                        texto: `${l.cantidad} x ${l.nombre}${l.comentario ? ` (${l.comentario})` : ''}`
                    })
                )
            )
        );
        document.body.classList.add('imprime-sin-internet');
        window.print();
        document.body.classList.remove('imprime-sin-internet');
    }

    void recargar();
}
