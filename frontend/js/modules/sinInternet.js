// Pantallas del modo sin internet (#312, #316, ADR-016): mesas → orden → agregar → comanda → cobrar. Trabaja
// solo con la foto y la cola del navegador; las reglas y las cuentas están en colaCaja.js. Todo texto entra
// con textContent.
import { agregarOperaciones, leerCaja } from '../almacenCaja.js';
import { getToken } from '../api.js';
import {
    agregarProducto,
    cobrar,
    cuentaDe,
    descontar,
    fijarPersonas,
    imprimirZona,
    itemsDe,
    liberarMesa,
    mesaOcupada,
    ordenDeMesa,
    pendienteDeImprimir,
    prestarJuego,
    proyectar,
    quitar,
    quitarDescuento
} from '../colaCaja.js';
import { textoConfirmar } from '../cobro.js';
import { crearCamposDePago } from '../camposPago.js';
import { ZONAS } from '../comanda.js';
import { TOLERANCIA_CENTAVOS, aBs, aCentavos, textoBs } from '../compartido/dinero.js';
import { generarClave } from '../puntos.js';
import { textoFechaHora, ZONA_HORARIA } from '../utils.js';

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

// Solo para el papel de la comanda: la pantalla usa textoFechaHora (#428)
const horaDe = (fecha) =>
    new Date(fecha).toLocaleString('es-BO', { timeZone: ZONA_HORARIA, dateStyle: 'short', timeStyle: 'short' });
const bs = (valor) => textoBs(aCentavos(valor));

export function abrirModo({ alCambiar }) {
    if (document.querySelector('.sin-internet')) return;
    let mesaId = null;
    let pestania = 'COCINA';
    let ultimaComanda = null;
    let foto = null;
    let ordenes = [];
    let sinSubir = 0;
    let dialogoAbierto = null; // { mesaId, pintar(orden), cerrar() } del cobro o del descuento

    const titulo = crear('h2', { texto: 'Trabajando sin internet' });
    const resumen = crear('p');
    const aviso = crear('p', { clase: 'sin-internet-aviso', role: 'alert' });
    const hecho = crear('p', { clase: 'sin-internet-hecho', role: 'status' });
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
        hecho,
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

    const alAviso = (error) => {
        aviso.textContent = error?.message || 'No se pudo guardar en este navegador.';
    };

    // Arma las operaciones con lo que hay guardado en ese momento y las agrega a la cola
    async function hacer(accion, alFallar = alAviso) {
        aviso.textContent = '';
        hecho.textContent = '';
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
            alFallar(error);
            return false;
        }
        await recargar();
        alCambiar();
        return true;
    }

    function dibujar() {
        resumen.textContent = `Foto del ${textoFechaHora(foto.hora_servidor)} · ${sinSubir} operación(es) sin subir. Dragomonedas, anular cobros y abrir o cerrar el día se hacen con internet.`;
        dibujarMesas();
        dibujarOrden();
        dibujarCatalogo();
        if (dialogoAbierto) {
            const abierta = ordenDeMesa(ordenes, dialogoAbierto.mesaId);
            if (abierta) dialogoAbierto.pintar(abierta);
            else dialogoAbierto.cerrar();
        }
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
                            hecho.textContent = '';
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
        if (itemsDe(actual).length > 0) dibujarCuenta(actual);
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

    // El total sale del mismo cálculo del servidor (cuentaDe): es lo que va a quedar al subir la cola
    function dibujarCuenta(actual) {
        const cuenta = cuentaDe(actual);
        const lista = crear('ul', { clase: 'sin-internet-cuenta' });
        const renglon = (texto, valor, ...extras) =>
            lista.append(
                crear('li', { clase: 'fila' }, crear('span', { texto }), crear('span', { texto: valor }), ...extras)
            );
        if (cuenta.descuentos.length > 0) renglon('Subtotal', textoBs(cuenta.subtotal));
        for (const d of cuenta.descuentos) {
            const partes = [d.motivo || 'Descuento', d.alcance];
            if (d.porcentaje > 0) partes.unshift(`${d.porcentaje} %`);
            const boton = d.esCanje
                ? []
                : [
                      crear('button', {
                          texto: 'Quitar descuento',
                          alPulsar: () => hacer((f, o) => quitarDescuento(o, { mesaId, descuento: d.ref }))
                      })
                  ];
            renglon(partes.join(' · '), `− ${textoBs(d.descontado)}`, ...boton);
        }
        renglon('Total', textoBs(cuenta.total));
        if (cuenta.pagado > 0) {
            renglon('Pagado', textoBs(cuenta.pagado));
            renglon('Falta', textoBs(cuenta.falta));
        }
        orden.append(
            lista,
            crear('button', { texto: 'Descontar', alPulsar: () => abrirDescuento(actual) }),
            crear('button', {
                texto: cuenta.seCierraSinPago ? 'Cerrar cuenta' : `Cobrar ${textoBs(cuenta.falta)}`,
                clase: 'principal',
                alPulsar: () => abrirCobro(actual)
            })
        );
    }

    // Un <dialog> con su formulario. `alEnviar` no se repite mientras el anterior sigue en curso: un doble
    // clic no registra dos veces.
    function abrirDialogo({ nombre, campos, confirmar, alEnviar, pintar = () => {} }) {
        const error = crear('p', { clase: 'sin-internet-aviso', role: 'alert' });
        const formulario = crear(
            'form',
            { noValidate: true },
            crear('h3', { texto: nombre }),
            ...campos,
            error,
            confirmar,
            crear('button', { texto: 'Volver', alPulsar: () => dialogo.close() })
        );
        const dialogo = crear('dialog', { ariaLabel: nombre }, formulario);
        let enCurso = false;
        formulario.addEventListener('submit', async (evento) => {
            evento.preventDefault();
            if (enCurso || confirmar.disabled) return;
            enCurso = true;
            error.textContent = '';
            try {
                await alEnviar();
            } finally {
                enCurso = false;
            }
        });
        const abierto = { mesaId, pintar, cerrar: () => dialogo.close() };
        dialogo.addEventListener('close', () => {
            if (dialogoAbierto === abierto) dialogoAbierto = null;
            dialogo.remove();
        });
        dialogoAbierto = abierto;
        pantalla.append(dialogo);
        dialogo.showModal();
        return { cerrar: abierto.cerrar, mostrarError: (e) => (error.textContent = e?.message ?? '') };
    }

    const opcion = (texto, value) => crear('option', { texto, value });
    const campo = (texto, control) => crear('label', { texto: `${texto} ` }, control);

    function abrirCobro(inicial) {
        const mesaDelCobro = mesaId;
        let cuenta = cuentaDe(inicial);
        let pago = null;
        const falta = crear('p', { clase: 'sin-internet-falta' });
        const modo = crear('select', {}, opcion('Todo lo que falta', 'todo'), opcion('Un monto', 'monto'));
        const entradaDeDinero = () => crear('input', { type: 'text', inputMode: 'decimal', autocomplete: 'off' });
        const monto = entradaDeDinero();
        const qr = entradaDeDinero();
        const efectivo = entradaDeDinero();
        const filaMonto = campo('Monto a cobrar (Bs)', monto);
        const detalle = crear('p');
        const sinImprimir = inicial.lineas.reduce((s, l) => s + (l.zona ? pendienteDeImprimir(l) : 0), 0);
        const panel = crear(
            'div',
            {},
            campo('Cobrar', modo),
            filaMonto,
            crear('p', { texto: 'Toque el efectivo para escribir lo recibido: el resto pasa a QR.' }),
            campo('Efectivo recibido (Bs)', efectivo),
            campo('Pagado por QR (Bs)', qr),
            // ⚠ P-49 y P-52: valores de prueba, pendientes de definir con el dueño
            crear('p', { texto: 'QR: confirme la transferencia en un celular con datos antes de registrarla.' }),
            detalle
        );
        const confirmar = crear('button', { clase: 'principal' });
        confirmar.type = 'submit';

        function pintar() {
            falta.textContent = `Falta: ${textoBs(Math.max(0, cuenta.falta))}`;
            panel.hidden = cuenta.seCierraSinPago;
            if (cuenta.seCierraSinPago) {
                confirmar.textContent = 'Cerrar cuenta sin pago';
                pago = null;
                confirmar.disabled = false;
                return;
            }
            const esMonto = modo.value === 'monto';
            filaMonto.hidden = !esMonto;
            const aCobrar = esMonto ? aCentavos(monto.value.replace(',', '.')) || 0 : cuenta.falta;
            // La misma cuenta del cobro con internet: "todo" acepta la tolerancia; un monto se paga entero
            const supera = aCobrar > cuenta.falta;
            pago = campos.calcular({
                aCobrar: supera ? 0 : aBs(aCobrar),
                tolerancia: esMonto ? 0 : aBs(TOLERANCIA_CENTAVOS)
            });
            confirmar.textContent = textoConfirmar(pago);
            confirmar.disabled = supera || aCobrar <= 0 || !pago.puedeConfirmar;
            if (supera) detalle.textContent = `El monto supera lo que falta (${textoBs(cuenta.falta)}).`;
            else if (pago.qrSupera)
                detalle.textContent = `El QR supera lo que corresponde: devuelva ${textoBs(pago.devolverQR)} aparte y registre QR ${textoBs(aCobrar)} (RN-14).`;
            else if (pago.pagos.length > 0 && !pago.puedeConfirmar)
                detalle.textContent = `Faltan ${textoBs(pago.faltante)}.`;
            else
                detalle.textContent = `Efectivo a registrar: ${textoBs(pago.efectivo)} · Vuelto: ${textoBs(pago.vuelto)}`;
        }
        const campos = crearCamposDePago({ efectivo, qr, alCambiar: pintar });
        for (const control of [modo, monto]) control.addEventListener('input', pintar);
        pintar();

        const { cerrar: cerrarDialogo, mostrarError } = abrirDialogo({
            nombre: 'Cobrar sin internet',
            campos: [
                falta,
                ...(sinImprimir > 0
                    ? [
                          crear('p', {
                              texto: `Hay ${sinImprimir} ítem(s) sin imprimir. Al quedar cobrada, la orden sale de esta pantalla.`
                          })
                      ]
                    : []),
                panel
            ],
            confirmar,
            pintar(actual) {
                cuenta = cuentaDe(actual);
                pintar();
            },
            async alEnviar() {
                const { pagos, vuelto } = pago ?? { pagos: [], vuelto: 0 };
                const vista = cuenta.falta;
                const bien = await hacer(
                    (f, o) => cobrar(o, { mesaId: mesaDelCobro, pagos, falta: vista }, generarClave),
                    mostrarError
                );
                if (!bien) return void recargar();
                cerrarDialogo();
                if (pagos.length === 0) {
                    hecho.textContent = 'Cuenta cerrada: la mesa quedó libre.';
                    return;
                }
                const cobrado = pagos.reduce((suma, p) => suma + aCentavos(p.monto), 0);
                const sigue = ordenDeMesa(ordenes, mesaDelCobro);
                hecho.textContent = [
                    `Cobrado ${textoBs(cobrado)}.`,
                    vuelto > 0 ? `Vuelto: ${textoBs(vuelto)}.` : '',
                    sigue ? `Falta ${textoBs(cuentaDe(sigue).falta)}.` : 'La mesa quedó libre.',
                    'Si el cliente quiere sus Dragomonedas, anote su número en papel.'
                ]
                    .filter(Boolean)
                    .join(' ');
            }
        });
        // Con un cobro por hacer, el botón no recibe el foco: un Enter sostenido al abrir cobraría solo
        if (cuenta.seCierraSinPago) confirmar.focus();
    }

    function abrirDescuento(inicial) {
        const mesaDelDescuento = mesaId;
        // Un ítem con unidades ya pagadas no lleva un descuento propio (#36)
        const items = itemsDe(inicial).filter((item) => !(item.pagadas > 0));
        const alcance = crear(
            'select',
            {},
            opcion('Toda la cuenta', ''),
            ...items.map((item, i) => opcion(`${item.cantidad} × ${item.nombre}`, String(i)))
        );
        const tipo = crear('select', {}, opcion('Porcentaje (%)', 'P'), opcion('Monto (Bs)', 'M'));
        const valor = crear('input', { type: 'text', inputMode: 'decimal', autocomplete: 'off' });
        const motivo = crear('input', { type: 'text', maxLength: 255 });
        const confirmar = crear('button', { texto: 'Aplicar', clase: 'principal' });
        confirmar.type = 'submit';
        let porConfirmar = false;

        const { cerrar: cerrarDialogo, mostrarError } = abrirDialogo({
            nombre: 'Descuento sin internet',
            campos: [
                campo('Se aplica a', alcance),
                campo('Tipo', tipo),
                campo('Valor', valor),
                campo('Motivo (obligatorio)', motivo)
            ],
            confirmar,
            async alEnviar() {
                const item = alcance.value === '' ? null : items[Number(alcance.value)].ref;
                const pedido = { tipo: tipo.value, valor: valor.value, motivo: motivo.value, item };
                const bien = await hacer(
                    (f, o) =>
                        descontar(o, { ...pedido, mesaId: mesaDelDescuento, confirmar: porConfirmar }, generarClave),
                    (error) => {
                        porConfirmar = error?.porConfirmar === true;
                        confirmar.textContent = porConfirmar ? 'Aplicar igual' : 'Aplicar';
                        mostrarError(error);
                    }
                );
                if (bien) cerrarDialogo();
            }
        });
        // Cambiar cualquier dato vuelve a pedir el aviso del total (#39)
        for (const control of [alcance, tipo, valor, motivo])
            control.addEventListener('input', () => {
                porConfirmar = false;
                confirmar.textContent = 'Aplicar';
                mostrarError(null);
            });
        valor.focus();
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
