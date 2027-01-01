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
import { faltaParaCobrar, textoConfirmar } from '../cobro.js';
import { crearCamposDePago } from '../camposPago.js';
import { ZONAS, nombreDeZona } from '../comanda.js';
import { TOLERANCIA_CENTAVOS, aBs, aCentavos, textoBs } from '../compartido/dinero.js';
import { resumenDeCuenta } from '../cuentaOrden.js';
import { revisarDescuento } from '../descuento.js';
import { generarClave } from '../puntos.js';
import {
    cuentaParaMostrar,
    textoCambios,
    textoDatos,
    textoEntrada,
    textoFaltaImprimir,
    textoImpresas,
    textoQuitarImpreso,
    textosCobrado
} from '../textosCaja.js';
import { textoCantidad, textoDinero, ZONA_HORARIA, textoMesa } from '../utils.js';
import { FORMA_INICIAL, pintarRevision, ponerForma } from '../valorDescuento.js';
import { textoNadaPorCobrar, textosDeDescuentos } from '../ventanaCobro.js';
import { prepararDialogo } from './dialogo.js';

const PESTANIAS = [
    ['COCINA', 'Cocina'],
    ['CAFETERIA', 'Cafetería'],
    ['JUEGOS', 'Juegos']
];

// `datos` son los atributos data-*; lo demás, propiedades del elemento
function crear(etiqueta, { texto, clase, datos, alPulsar, ...propiedades } = {}, ...hijos) {
    const elemento = Object.assign(document.createElement(etiqueta), propiedades);
    if (texto !== undefined) elemento.textContent = texto;
    if (clase) elemento.className = clase;
    if (datos) Object.assign(elemento.dataset, datos);
    if (etiqueta === 'button') elemento.type = 'button';
    if (alPulsar) elemento.addEventListener('click', alPulsar);
    elemento.append(...hijos);
    return elemento;
}

const icono = (nombre) => crear('i', { clase: `fa-solid ${nombre}`, ariaHidden: 'true' });
// Solo para el papel de la comanda, que no cambia (#521): la pantalla usa textoMesa
const nombreEnPapel = (mesa) => mesa?.nombre || `Mesa ${mesa?.numero}`;

// Solo para el papel de la comanda: la pantalla usa textoDatos (#453)
const horaDe = (fecha) =>
    new Date(fecha).toLocaleString('es-BO', { timeZone: ZONA_HORARIA, dateStyle: 'short', timeStyle: 'short' });
const bs = (valor) => textoBs(aCentavos(valor));

export function abrirModo({ alCambiar, alCerrar }) {
    if (document.querySelector('.sin-internet')) return;
    let mesaId = null;
    let pestania = 'COCINA';
    let ultimaComanda = null;
    let foto = null;
    let ordenes = [];
    let sinSubir = 0;
    let dialogoAbierto = null; // { mesaId, pintar(orden), cerrar() } del cobro o del descuento

    const titulo = crear('h2', { texto: 'Trabajando sin internet' });
    const resumen = crear('p', { clase: 'sin-internet-resumen' });
    const conInternet = crear('p', {
        texto: 'Dragomonedas, anular un cobro y abrir o cerrar el día se hacen con internet.'
    });
    const aviso = crear('p', { clase: 'sin-internet-aviso', role: 'alert' });
    const hecho = crear('div', { clase: 'sin-internet-hecho', role: 'status' });
    const volver = crear('button', { texto: 'Volver a la caja', clase: 'btn-secondary', alPulsar: cerrar });
    const mesas = crear('section', { clase: 'sin-internet-mesas' });
    const orden = crear('section', { clase: 'sin-internet-orden' });
    // Los campos no se vuelven a crear al redibujar: lo que se está escribiendo no se pierde
    const cantidad = crear('input', { type: 'number', min: '1', max: '50', value: '1' });
    const comentario = crear('input', { type: 'text', maxLength: 255, placeholder: 'Ej.: sin cebolla' });
    const buscar = crear('input', {
        type: 'search',
        placeholder: 'Buscar…',
        ariaLabel: 'Buscar en esta lista',
        oninput: () => dibujarCatalogo()
    });
    const pestanias = crear('div', { clase: 'sin-internet-pestanias' });
    const catalogo = crear('div', { clase: 'sin-internet-catalogo' });
    const agregar = crear(
        'section',
        { clase: 'sin-internet-agregar' },
        crear('h3', { texto: 'Agregar' }),
        pestanias,
        crear(
            'div',
            { clase: 'sin-internet-datos' },
            crear('label', { clase: 'campo' }, crear('span', { texto: 'Cantidad' }), cantidad),
            crear('label', { clase: 'campo' }, crear('span', { texto: 'Nota' }), comentario),
            crear('div', { clase: 'campo' }, buscar)
        ),
        catalogo
    );
    const pantalla = crear(
        'div',
        { clase: 'sin-internet' },
        crear('header', {}, crear('div', {}, titulo, resumen, conInternet), volver),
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
        alCerrar();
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

    // Lo que quedó hecho, hasta la acción siguiente. El vuelto va grande: es lo que se le dice al cliente.
    function mostrarHecho({ vuelto, cobrado, dragomonedas }) {
        hecho.replaceChildren(
            ...[vuelto && crear('strong', { texto: vuelto }), cobrado, dragomonedas]
                .filter(Boolean)
                .map((parte) => (typeof parte === 'string' ? crear('p', { texto: parte }) : parte))
        );
    }

    const alAviso = (error) => {
        aviso.textContent = error?.message || 'No se pudo guardar en este navegador.';
    };

    // Arma las operaciones con lo que hay guardado en ese momento y las agrega a la cola
    async function hacer(accion, alFallar = alAviso) {
        aviso.textContent = '';
        hecho.replaceChildren();
        try {
            await agregarOperaciones(({ registro, cola, mapa }) => {
                const vista = proyectar(registro.foto, cola, mapa);
                const ahora = new Date(Date.now() + (registro.desfaseMs ?? 0)).toISOString();
                const sesion = getToken();
                // Sin día o sin sesión el servidor rechazaría la subida, y la cola quedaría trabada
                if (!registro.foto.jornada) throw new Error('El día no está abierto.');
                if (!sesion) throw new Error('La sesión se cerró: inicia sesión cuando vuelva internet.');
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
        resumen.textContent = [textoDatos(foto.hora_servidor), textoCambios(sinSubir)].filter(Boolean).join(' · ');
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
                    return crear('button', {
                        texto: `${textoMesa(mesa)} · ${ocupada ? 'Ocupada' : 'Libre'}`,
                        clase: `opcion ${ocupada ? 'ocupada' : ''}`,
                        ariaPressed: String(mesa.id === mesaId),
                        alPulsar: () => {
                            mesaId = mesa.id;
                            aviso.textContent = '';
                            hecho.replaceChildren();
                            dibujar();
                        }
                    });
                });
            if (botones.length)
                mesas.append(crear('h3', { texto: piso.nombre }), crear('div', { clase: 'rejilla' }, ...botones));
        }
    }

    function dibujarOrden() {
        orden.replaceChildren();
        agregar.hidden = mesaId === null;
        if (mesaId === null) {
            orden.append(crear('p', { texto: 'Elige una mesa.' }));
            return;
        }
        const actual = ordenDeMesa(ordenes, mesaId);
        orden.append(crear('h3', { texto: textoMesa(foto.mesas.find((m) => m.id === mesaId)) }));
        const modo = actual?.modo_juegos ?? foto.configuracion.modo_cobro_juegos;
        if (modo === 'ENTRADA') {
            const personas = actual?.personas ?? 0;
            const cambiar = (n) => hacer((f, o) => fijarPersonas(f, o, { mesaId, personas: n }, generarClave));
            const paso = (texto, ariaLabel, n, disabled = false) =>
                crear('button', { texto, ariaLabel, disabled, clase: 'btn-secondary', alPulsar: () => cambiar(n) });
            orden.append(
                crear(
                    'div',
                    { clase: 'fila' },
                    crear('span', { texto: textoEntrada(personas) }),
                    paso('−', 'Una persona menos', personas - 1, personas === 0),
                    paso('+', 'Una persona más', personas + 1)
                )
            );
        }
        if (!actual) {
            orden.append(
                crear(
                    'div',
                    { clase: 'sin-internet-vacia' },
                    crear('strong', { texto: 'Sin orden abierta' }),
                    crear('p', { texto: 'Toca un producto para empezar.' })
                )
            );
            return;
        }
        if (actual.lineas.length > 0) orden.append(crear('ul', {}, ...actual.lineas.map(filaDeLinea)));

        const conItems = itemsDe(actual).length > 0;
        const cuenta = conItems ? cuentaDe(actual) : null;
        if (cuenta) orden.append(dibujarCuenta(cuenta));
        orden.append(dibujarAcciones(actual));
        if (cuenta) {
            const texto = cuenta.seCierraSinPago ? 'Cerrar cuenta' : `Cobrar ${textoBs(cuenta.falta)}`;
            const boton = crear('button', { texto, clase: 'btn-primary', alPulsar: () => abrirCobro(actual) });
            orden.append(crear('div', { clase: 'sin-internet-cobrar' }, boton));
        }
    }

    function filaDeLinea(linea) {
        const textos = crear('div', { clase: 'linea-textos' });
        textos.append(crear('strong', { texto: textoCantidad(linea.cantidad, linea.nombre) }));
        if (linea.comentario) textos.append(crear('span', { clase: 'linea-nota', texto: linea.comentario }));
        const impresas = textoImpresas(linea);
        if (impresas) textos.append(crear('small', { texto: impresas }));
        return crear(
            'li',
            { clase: 'fila' },
            crear(
                'button',
                {
                    clase: 'boton-plano linea-quitar',
                    ariaLabel: `Quitar 1 ${linea.nombre}`,
                    alPulsar: () => {
                        // Lo que ya se empezó no se pregunta: `quitar` dice por qué no se puede
                        if (linea.impresa > 0 && linea.quitables > 0) preguntarQuitar(linea);
                        else void hacer((f, o) => quitar(o, { mesaId, linea: linea.ref }));
                    }
                },
                icono('fa-circle-minus')
            ),
            textos,
            crear('strong', { clase: 'linea-precio', texto: textoBs(aCentavos(linea.precio) * linea.cantidad) })
        );
    }

    // La comanda ya salió: alguien puede haberlo empezado sin que el sistema lo sepa
    function preguntarQuitar(linea) {
        const { titulo: pregunta, texto } = textoQuitarImpreso(linea.nombre, nombreDeZona(linea.zona));
        const { cerrar: cerrarVentana, mostrarError } = abrirVentana({
            titulo: pregunta,
            cuerpo: [crear('p', { texto })],
            confirmar: crear('button', { texto: 'Quitar', clase: 'btn-primary' }),
            enfocarVolver: true,
            async alEnviar() {
                if (await hacer((f, o) => quitar(o, { mesaId, linea: linea.ref }), mostrarError)) cerrarVentana();
            }
        });
    }

    function dibujarAcciones(actual) {
        const acciones = crear('div', { clase: 'sin-internet-acciones' });
        const accion = (texto, alPulsar) =>
            acciones.append(crear('button', { texto, clase: 'btn-secondary', alPulsar }));
        if (itemsDe(actual).length > 0) accion('Descuento', () => abrirDescuento(actual));
        for (const { zona, titulo: nombre } of ZONAS) {
            const faltan = actual.lineas.filter((l) => l.zona === zona).reduce((s, l) => s + pendienteDeImprimir(l), 0);
            if (faltan) accion(`Imprimir ${nombre.toLowerCase()} (${faltan})`, () => imprimir(zona, nombre));
        }
        if (ultimaComanda?.mesaId === mesaId) accion('Repetir la última comanda', () => sacarPapel());
        if (actual.lineas.length === 0 && actual.personas === 0) {
            accion('Liberar mesa', () => hacer((f, o) => liberarMesa(o, { mesaId })));
        }
        return acciones;
    }

    // La misma resta de la caja (#433). El total sale del mismo cálculo del servidor (cuentaDe): es lo que va a
    // quedar al subir la cola
    function dibujarCuenta(cuenta) {
        const { subtotal, descuentos, total, pagado } = resumenDeCuenta(cuentaParaMostrar(cuenta));
        const lista = crear('ul', { clase: 'sin-internet-cuenta' });
        const renglon = (clase, texto, valor, ...extras) =>
            lista.append(crear('li', { clase }, crear('span', { texto }), ...extras, crear('span', { texto: valor })));
        if (subtotal) renglon('', 'Subtotal', subtotal);
        descuentos.forEach(({ id, texto, monto, motivo }, i) => {
            const boton = crear('button', {
                texto: 'Quitar',
                clase: 'boton-plano',
                ariaLabel: `Quitar el descuento: ${motivo}`,
                alPulsar: () => hacer((f, o) => quitarDescuento(o, { mesaId, descuento: id }))
            });
            renglon('descontado', texto, monto, ...(cuenta.descuentos[i].esCanje ? [] : [boton]));
        });
        renglon('total', 'Total', total);
        if (pagado) lista.append(crear('li', { texto: pagado }));
        return lista;
    }

    // Una ventana (.ventana, #429) con su formulario. `alEnviar` no se repite mientras el anterior sigue en curso: un
    // doble clic no registra dos veces. Con `partes`, el formulario se arma ahí; si no, es un cuerpo y un pie.
    function abrirVentana({
        titulo: nombre,
        clase = '',
        cuerpo,
        partes,
        confirmar,
        error = crear('p', { clase: 'descuento-error', role: 'alert', hidden: true }),
        motivo = null,
        enfocarVolver = false,
        alEnviar,
        pintar = () => {}
    }) {
        confirmar.type = 'submit';
        const volverAtras = crear('button', {
            texto: 'Volver',
            clase: 'btn-secondary',
            datos: { cerrar: '' },
            autofocus: enfocarVolver
        });
        const pie = () =>
            crear(
                'footer',
                { clase: 'ventana-pie' },
                error,
                ...(motivo ? [motivo] : []),
                crear('div', { clase: 'ventana-botones' }, volverAtras, confirmar)
            );
        const formulario = crear(
            'form',
            { noValidate: true },
            ...(partes ?? [crear('div', { clase: 'ventana-cuerpo' }, ...cuerpo), pie()])
        );
        // El foco empieza en la × (o en Volver): un Enter sostenido al abrir no cobra ni quita nada
        const equis = crear('button', {
            texto: '×',
            clase: 'ventana-cerrar boton-plano',
            datos: { cerrar: '' },
            ariaLabel: 'Cerrar',
            autofocus: !enfocarVolver
        });
        const dialogo = crear(
            'dialog',
            { clase: `ventana ${clase}`, ariaLabel: nombre },
            crear('header', { clase: 'ventana-cabecera' }, crear('h2', { texto: nombre }), equis),
            formulario
        );
        let enCurso = false;
        prepararDialogo(dialogo, { puedeCerrar: () => !enCurso });
        const mostrarError = (e) => {
            error.textContent = e?.message ?? '';
            error.hidden = !e;
        };
        formulario.addEventListener('submit', async (evento) => {
            evento.preventDefault();
            if (enCurso || confirmar.disabled) return;
            enCurso = true;
            confirmar.setAttribute('aria-busy', 'true');
            mostrarError(null);
            try {
                await alEnviar();
            } finally {
                enCurso = false;
                confirmar.removeAttribute('aria-busy');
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
        return { cerrar: abierto.cerrar, mostrarError, formulario };
    }

    const nombreDeLaMesa = () => textoMesa(foto.mesas.find((m) => m.id === mesaId));
    const radio = (name, value, texto, checked = false) =>
        crear('label', { clase: 'opcion' }, crear('input', { type: 'radio', name, value, checked }), texto);

    // La misma ventana de la caja (#436, css/componentes/cobro.css), sin cobrar por producto ni ver los cobros hechos
    function abrirCobro(inicial) {
        const mesaDelCobro = mesaId;
        let cuenta = cuentaDe(inicial);
        let pago = null;

        const entradaDeDinero = (propiedades = {}) =>
            crear('input', {
                type: 'text',
                inputMode: 'decimal',
                autocomplete: 'off',
                placeholder: '0.00',
                ...propiedades
            });
        const conBs = (campo) =>
            crear('span', { clase: 'cobro-monto' }, crear('span', { texto: 'Bs', ariaHidden: 'true' }), campo);
        const monto = entradaDeDinero({ ariaLabel: 'Monto de esta persona' });
        const qr = entradaDeDinero();
        const efectivo = entradaDeDinero();

        const falta = crear('strong', { clase: 'cobro-falta' });
        const pagado = crear('strong', { clase: 'cobro-pagado' });
        const descuentos = crear('ul', { clase: 'cobro-ayuda' });
        const maximo = crear('small', { clase: 'cobro-ayuda' });
        const panelMonto = crear('div', { clase: 'cobro-detalle' }, conBs(monto), maximo);
        const todo = radio('que-paga', 'todo', 'Todo lo que falta', true);
        const unMonto = radio('que-paga', 'monto', 'Un monto');
        const opciones = crear(
            'fieldset',
            { clase: 'cobro-opciones' },
            crear('legend', { texto: '¿Qué paga esta persona?' }),
            crear('div', { clase: 'cobro-opcion' }, todo),
            crear('div', { clase: 'cobro-opcion' }, unMonto, panelMonto)
        );
        const sinImprimir = inicial.lineas.reduce((s, l) => s + (l.zona ? pendienteDeImprimir(l) : 0), 0);
        const que = crear(
            'div',
            { clase: 'cobro-que' },
            opciones,
            descuentos,
            ...(sinImprimir > 0
                ? [crear('p', { clase: 'sin-internet-por-imprimir', texto: textoFaltaImprimir(sinImprimir) })]
                : [])
        );

        const total = crear('strong');
        const registrar = crear('strong');
        const vuelto = crear('output');
        const nadaDetalle = crear('span');
        const nada = crear(
            'p',
            { clase: 'cobro-nada' },
            crear('strong', { texto: 'No falta nada por cobrar' }),
            nadaDetalle
        );
        const campoDePago = (nombreIcono, texto, campo, ...extras) =>
            crear(
                'label',
                { clase: 'cobro-campo' },
                crear('span', {}, icono(nombreIcono), ` ${texto}`),
                conBs(campo),
                ...extras
            );
        const panelPago = crear(
            'div',
            { clase: 'cobro-pago' },
            campoDePago('fa-money-bill-1-wave', 'Efectivo recibido', efectivo),
            campoDePago('fa-qrcode', 'QR', qr),
            // ⚠ P-49 y P-52: valores de prueba, pendientes de definir con el dueño
            crear('small', {
                clase: 'cobro-ayuda',
                texto: 'Toca Efectivo y escribe lo que te dio. El resto pasa a QR: confirma la transferencia en un celular con datos antes de registrarla.'
            }),
            crear(
                'div',
                { clase: 'cobro-vuelto' },
                crear('p', { clase: 'cobro-registrar' }, crear('span', { texto: 'Efectivo a registrar' }), registrar),
                crear('p', { clase: 'cobro-grande' }, crear('span', { texto: 'Vuelto' }), vuelto)
            )
        );
        const como = crear(
            'div',
            { clase: 'cobro-como' },
            crear(
                'div',
                {},
                crear('p', { clase: 'cobro-grande' }, crear('span', { texto: 'A cobrar' }), total),
                crear(
                    'p',
                    { clase: 'cobro-cuenta' },
                    crear('span', {}, 'Falta ', falta),
                    crear('span', {}, 'Pagado ', pagado)
                )
            ),
            nada,
            panelPago
        );

        const error = crear('p', { clase: 'cobro-mensaje', role: 'alert', hidden: true });
        const motivo = crear('p', { clase: 'motivo-apagado', hidden: true });
        const cancelar = crear('button', { texto: 'Cancelar', clase: 'btn-secondary', datos: { cerrar: '' } });
        const confirmar = crear('button', { clase: 'btn-primary' });

        const pintarMonto = (elemento, centavos) => {
            elemento.textContent = textoBs(centavos);
            elemento.classList.toggle('cobro-cero', centavos === 0);
        };
        function pintar() {
            const vista = cuentaParaMostrar(cuenta);
            falta.textContent = textoDinero(Math.max(0, vista.falta));
            pagado.textContent = textoDinero(vista.pagado);
            descuentos.replaceChildren(...textosDeDescuentos(vista).map((texto) => crear('li', { texto })));
            descuentos.hidden = cuenta.descuentos.length === 0;
            maximo.textContent = `Como máximo ${textoBs(cuenta.falta)}, que es lo que falta.`;

            const cierraSinPago = cuenta.seCierraSinPago;
            opciones.hidden = panelPago.hidden = cierraSinPago;
            nada.hidden = !cierraSinPago;
            if (cierraSinPago) {
                pago = null;
                pintarMonto(total, 0);
                nadaDetalle.textContent = textoNadaPorCobrar(vista);
                motivo.hidden = true;
                confirmar.textContent = 'Cerrar cuenta';
                confirmar.disabled = false;
                return;
            }

            const esMonto = unMonto.firstChild.checked;
            panelMonto.hidden = !esMonto;
            // La misma cuenta del cobro con internet: "todo" acepta la tolerancia; un monto se paga entero
            const pedido = esMonto ? aCentavos(monto.value.replace(',', '.')) || 0 : cuenta.falta;
            const aCobrar = pedido > cuenta.falta ? 0 : Math.max(0, pedido);
            pago = campos.calcular({
                aCobrar: aBs(aCobrar),
                tolerancia: esMonto ? 0 : aBs(TOLERANCIA_CENTAVOS)
            });
            pintarMonto(total, aCobrar);
            registrar.textContent = textoBs(pago.efectivo);
            pintarMonto(vuelto, pago.vuelto);
            const queFalta = faltaParaCobrar({
                modo: esMonto ? 'monto' : 'todo',
                falta: vista.falta,
                monto: monto.value,
                aCobrar: aBs(aCobrar),
                pago
            });
            motivo.textContent = queFalta?.texto ?? '';
            motivo.hidden = !queFalta;
            motivo.classList.toggle('cobro-motivo-error', Boolean(queFalta?.error));
            confirmar.textContent = queFalta ? 'Cobrar' : textoConfirmar(pago);
            confirmar.disabled = Boolean(queFalta);
        }
        // Escribir borra el mensaje del intento anterior
        const alEscribir = () => {
            mostrarError(null);
            pintar();
        };
        const campos = crearCamposDePago({ efectivo, qr, alCambiar: alEscribir });
        for (const control of [opciones, monto]) control.addEventListener('input', alEscribir);
        pintar();

        const { cerrar: cerrarVentana, mostrarError } = abrirVentana({
            titulo: `Cobrar · ${nombreDeLaMesa()}`,
            clase: 'ventana-cobro',
            partes: [
                crear(
                    'div',
                    { clase: 'cobro' },
                    que,
                    como,
                    crear(
                        'div',
                        { clase: 'cobro-pie' },
                        error,
                        motivo,
                        crear('div', { clase: 'ventana-botones' }, cancelar, confirmar)
                    )
                )
            ],
            error,
            confirmar,
            pintar(actual) {
                cuenta = cuentaDe(actual);
                pintar();
            },
            async alEnviar() {
                const { pagos, vuelto: cambio } = pago ?? { pagos: [], vuelto: 0 };
                const vista = cuenta.falta;
                const bien = await hacer(
                    (f, o) => cobrar(o, { mesaId: mesaDelCobro, pagos, falta: vista }, generarClave),
                    mostrarError
                );
                if (!bien) return void recargar();
                cerrarVentana();
                const sigue = ordenDeMesa(ordenes, mesaDelCobro);
                mostrarHecho(
                    textosCobrado({
                        cobrado: pagos.reduce((suma, p) => suma + aCentavos(p.monto), 0),
                        vuelto: cambio,
                        falta: sigue ? cuentaDe(sigue).falta : null
                    })
                );
            }
        });
    }

    // Las tres preguntas de la caja (#437), sin Dragomonedas: se canjean con internet
    function abrirDescuento(inicial) {
        const mesaDelDescuento = mesaId;
        // Un ítem con unidades ya pagadas no lleva un descuento propio (#36)
        const items = itemsDe(inicial).filter((item) => !(item.pagadas > 0));
        const pregunta = (texto, ...radios) =>
            crear(
                'div',
                { clase: 'campo', role: 'radiogroup', ariaLabel: texto },
                crear('span', { texto }),
                crear('div', { clase: 'segmento' }, ...radios)
            );
        const deUnItem = radio('alcance', 'item', 'Un producto o juego');
        deUnItem.firstChild.disabled = items.length === 0;
        const cual = crear(
            'select',
            { name: 'linea' },
            new Option('Elige uno', ''),
            ...items.map((item, i) => new Option(textoCantidad(item.cantidad, item.nombre), String(i)))
        );
        const filaCual = crear('label', { clase: 'campo', hidden: true }, crear('span', { texto: '¿A cuál?' }), cual);
        const valor = crear('input', { type: 'text', name: 'valor', autocomplete: 'off' });
        const motivoApagado = crear('p', { clase: 'motivo-apagado' });
        const confirmar = crear('button', { clase: 'btn-primary' });
        let porConfirmar = false;

        const {
            cerrar: cerrarVentana,
            mostrarError,
            formulario
        } = abrirVentana({
            titulo: `Descuento · ${nombreDeLaMesa()}`,
            clase: 'ventana-descuento',
            cuerpo: [
                pregunta('¿A qué se aplica?', radio('alcance', 'cuenta', 'Toda la cuenta', true), deUnItem),
                filaCual,
                pregunta('¿Cómo se descuenta?', radio('tipo', 'P', 'Porcentaje'), radio('tipo', 'M', 'Monto en Bs')),
                crear(
                    'label',
                    { clase: 'campo' },
                    crear('span', { datos: { etiqueta: '' } }),
                    crear('span', { clase: 'campo-unidad' }, valor, crear('span', { datos: { unidad: '' } }))
                ),
                crear(
                    'label',
                    { clase: 'campo' },
                    crear('span', { texto: 'Motivo (obligatorio)' }),
                    crear('input', {
                        type: 'text',
                        name: 'motivo',
                        maxLength: 255,
                        autocomplete: 'off',
                        placeholder: 'Ej.: cumpleaños, comida entregada por error'
                    })
                )
            ],
            motivo: motivoApagado,
            confirmar,
            async alEnviar() {
                const { tipo, motivo, faltaItem, item } = leer();
                if (faltaItem) return;
                const pedido = { tipo, valor: valor.value, motivo, item: item?.ref ?? null };
                const bien = await hacer(
                    (f, o) =>
                        descontar(o, { ...pedido, mesaId: mesaDelDescuento, confirmar: porConfirmar }, generarClave),
                    (fallo) => {
                        porConfirmar = fallo?.porConfirmar === true;
                        confirmar.textContent = porConfirmar ? 'Aplicar igual' : revisarDescuento(leer()).boton;
                        mostrarError(fallo);
                    }
                );
                if (bien) cerrarVentana();
            }
        });

        const el = formulario.elements;
        function leer() {
            const item = el.alcance.value === 'item' ? items[Number(cual.value || -1)] : null;
            return {
                tipo: el.tipo.value,
                valor: valor.value,
                motivo: el.motivo.value,
                item,
                faltaItem: item === undefined
            };
        }
        // Cambiar cualquier dato vuelve a pedir el aviso del total (#39)
        const actualizar = () => {
            porConfirmar = false;
            mostrarError(null);
            pintarRevision(revisarDescuento(leer()), confirmar, motivoApagado);
        };
        formulario.addEventListener('input', ({ target }) => {
            if (target.name === 'alcance') filaCual.hidden = target.value !== 'item';
            if (target.name === 'tipo') ponerForma(formulario, target.value);
            actualizar();
        });
        el.tipo.value = FORMA_INICIAL;
        ponerForma(formulario, FORMA_INICIAL);
        actualizar();
        valor.focus();
    }

    function dibujarCatalogo() {
        pestanias.replaceChildren(
            ...PESTANIAS.map(([clave, nombre]) =>
                crear('button', {
                    texto: nombre,
                    clase: 'opcion',
                    ariaPressed: String(clave === pestania),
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
                const boton = crear('button', {
                    clase: 'sin-internet-producto',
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
                boton.append(
                    crear('span', { texto: item.nombre }),
                    crear('small', { texto: precio == null ? 'Sin precio' : bs(precio) })
                );
                return boton;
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
            comanda = { mesaId, nombre, mesa: nombreEnPapel(mesa), lineas, hora: new Date() };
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
