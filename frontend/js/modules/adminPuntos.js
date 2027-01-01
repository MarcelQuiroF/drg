import { authFetch } from '../api.js';
import { AYUDA_CELULAR, leerCelular } from '../../puntos/telefono.js';
import { generarClave } from '../puntos.js';
import { prepararDialogo } from './dialogo.js';
import { textoFechaHora } from '../utils.js';

const POR_PAGINA = 20;
// Lo que se espera desde la última tecla antes de buscar (#450)
const ESPERA_BUSQUEDA_MS = 300;
const TIPOS = {
    ASIGNACION: 'Asignación',
    AJUSTE: 'Ajuste',
    CARGA_MASIVA: 'Carga masiva',
    REVERSION: 'Reversión',
    CANJE: 'Canje'
};
export const etiquetaMovimiento = ({ tipo, orden_id: ordenId }) =>
    ordenId ? `${TIPOS[tipo]} · Orden #${ordenId}` : TIPOS[tipo];
const conSigno = (puntos) => (puntos > 0 ? `+${puntos}` : String(puntos));
const cobro = (id) => (id === null ? '—' : `#${id}`);

export const puedeRevertir = ({ tipo, revertido }) => tipo !== 'REVERSION' && tipo !== 'CANJE' && !revertido;

const monedas = (n) => `${n} ${n === 1 ? 'Dragomoneda' : 'Dragomonedas'}`;

// El signo se elige aparte (1 suma, -1 quita): la cantidad que se escribe nunca es negativa (#450)
export function armarCorreccion(clave, movimientoId, { telefono, puntos, motivo }, signo) {
    const razon = motivo.trim();
    if (!razon) throw new Error('Ingresa el motivo.');
    if (movimientoId !== null) return { clave, motivo: razon };
    const numero = leerCelular(telefono);
    if (numero === null) throw new Error(`Ingresa ${AYUDA_CELULAR}.`);
    if (signo !== 1 && signo !== -1) throw new Error('Elige si vas a sumar o quitar.');
    const cantidad = Number(puntos);
    if (!Number.isSafeInteger(cantidad) || cantidad <= 0) throw new Error('Ingresa un entero mayor que 0.');
    return { clave, telefono: numero, puntos: signo * cantidad, motivo: razon };
}

// Lo que dice el botón del ajuste: lo que va a pasar al pulsarlo
export function textoAjuste(signo, puntos) {
    const cantidad = Number(puntos);
    const accion = signo === 1 ? 'Sumar' : signo === -1 ? 'Quitar' : null;
    if (!accion) return 'Ajustar saldo';
    return Number.isSafeInteger(cantidad) && cantidad > 0 ? `${accion} ${monedas(cantidad)}` : `${accion} Dragomonedas`;
}

// Qué falta para poder confirmar; '' si no falta nada
export function faltaEnCorreccion(movimientoId, { telefono = '', puntos = '', motivo = '' }, signo) {
    const faltan = [];
    if (movimientoId === null) {
        if (!telefono.trim()) faltan.push('el celular');
        if (!signo) faltan.push('si sumas o quitas');
        if (!(Number(puntos) > 0)) faltan.push('cuántas Dragomonedas');
    }
    if (!motivo.trim()) faltan.push('el motivo');
    if (faltan.length === 0) return '';
    const ultimo = faltan.pop();
    return `Falta: ${faltan.length ? `${faltan.join(', ')} y ${ultimo}` : ultimo}.`;
}

export function textoReversion(telefono, puntos) {
    const cantidad = Math.abs(puntos);
    const verbo = puntos > 0 ? 'quita' : 'devuelve';
    const plural = cantidad === 1 ? '' : 'n';
    return `Se le ${verbo}${plural} ${monedas(cantidad)} a ${telefono || 'este cliente'}. Queda guardado como otro movimiento.`;
}

// La paginación solo se ve si hay más de una página
export function textoPagina({ pagina, total }, nombre) {
    const paginas = Math.ceil(total / POR_PAGINA);
    return paginas > 1 ? `Página ${pagina} de ${paginas} · ${total} ${nombre}` : '';
}

function boton(texto, accion, clase = 'btn-limpiar') {
    const elemento = document.createElement('button');
    elemento.type = 'button';
    elemento.className = clase;
    elemento.textContent = texto;
    elemento.addEventListener('click', accion);
    return elemento;
}

// La cantidad con su signo, primero y en negrita
function cantidad(puntos) {
    const elemento = document.createElement('b');
    elemento.textContent = conSigno(puntos);
    return elemento;
}

// `clases` va por columna: la misma que lleva su encabezado
function pintarFilas(cuerpo, filas, clases, vacio) {
    cuerpo.replaceChildren();
    if (filas.length === 0) {
        const celda = cuerpo.insertRow().insertCell();
        celda.colSpan = clases.length;
        celda.textContent = vacio;
        return;
    }
    for (const valores of filas) {
        const fila = cuerpo.insertRow();
        valores.forEach((valor, columna) => {
            const celda = fila.insertCell();
            if (clases[columna]) celda.className = clases[columna];
            if (valor instanceof Node) celda.append(valor);
            else celda.textContent = valor ?? '—';
        });
    }
}

function pintarPaginacion(contenedor, datos, nombre, cargar) {
    const texto = textoPagina(datos, nombre);
    if (!texto) {
        contenedor.replaceChildren();
        return;
    }
    const anterior = boton('Anterior', () => cargar(datos.pagina - 1));
    const siguiente = boton('Siguiente', () => cargar(datos.pagina + 1));
    anterior.disabled = datos.pagina <= 1;
    siguiente.disabled = datos.pagina * POR_PAGINA >= datos.total;
    contenedor.replaceChildren(anterior, texto, siguiente);
}

async function solicitar(ruta, opciones) {
    const res = await authFetch(ruta, opciones);
    const datos = await res.json().catch(() => null);
    if (!res.ok || !datos) throw new Error(datos?.message || 'No se pudieron cargar los datos.');
    return datos;
}

function iniciarConfiguracion(formulario, estado, recargar) {
    const campos = formulario.querySelector('fieldset');
    const {
        carga_masiva_cajero: interruptor,
        // #382 (⚠ P-43): cuántos Bs vale una Dragomoneda al canjearla
        valor_bs: valorBs,
        max_por_numero: porNumero,
        max_numeros: porCobro,
        // #249 (D12, ⚠ P-45): si se dan y se canjean Dragomonedas en una orden con entrada por persona
        canje_modo_entrada: canjeEnEntrada
    } = formulario.elements;
    const ruta = '/puntos/configuracion';

    function mostrar(datos) {
        interruptor.checked = datos.carga_masiva_cajero;
        valorBs.value = datos.valor_bs;
        porNumero.value = datos.max_por_numero;
        porCobro.value = datos.max_numeros;
        canjeEnEntrada.checked = datos.canje_modo_entrada;
    }

    async function cargar() {
        recargar.hidden = true;
        estado.textContent = 'Cargando las reglas…';
        try {
            mostrar(await solicitar(ruta));
            campos.disabled = false;
            estado.textContent = '';
        } catch (error) {
            estado.textContent = error.message;
            recargar.hidden = false;
        }
    }

    recargar.addEventListener('click', cargar);
    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        campos.disabled = true;
        estado.textContent = 'Guardando las reglas…';
        try {
            mostrar(
                await solicitar(ruta, {
                    method: 'PUT',
                    body: JSON.stringify({
                        carga_masiva_cajero: interruptor.checked,
                        valor_bs: valorBs.value,
                        max_por_numero: porNumero.valueAsNumber,
                        max_numeros: porCobro.valueAsNumber,
                        canje_modo_entrada: canjeEnEntrada.checked
                    })
                })
            );
            estado.textContent = 'Reglas guardadas.';
        } catch (error) {
            estado.textContent = error.message;
        } finally {
            campos.disabled = false;
        }
    });
    void cargar();
}

export async function initAdminPuntos() {
    const raiz = document.getElementById('admin-puntos');
    const $ = (nombre) => raiz.querySelector(`#puntos-${nombre}`);
    iniciarConfiguracion($('configuracion'), $('estado-configuracion'), $('recargar-configuracion'));
    const dialogo = $('dialogo');
    const formulario = $('correccion');
    const ajuste = $('datos-ajuste');
    const motivo = formulario.elements.motivo;
    const cantidadEscrita = formulario.elements.puntos;
    const confirmar = $('confirmar');
    const cancelacion = $('cancelar');
    const falta = $('falta');
    const errorCorreccion = $('error-correccion');
    const historial = $('historial');
    let clienteId = null;
    let telefonoSeleccionado = '';
    let busqueda = '';
    let esperaBusqueda;
    let filtros = new URLSearchParams();
    let correccion;
    let enviando = false;
    const solicitudes = {};

    function avisar(mensaje = '') {
        $('aviso').textContent = mensaje;
        $('aviso').hidden = !mensaje;
    }

    async function cargar(tabla, ruta, pagina, nombre, pintar, recargar) {
        const solicitud = (solicitudes[tabla] ?? 0) + 1;
        solicitudes[tabla] = solicitud;
        const filas = $(`filas-${tabla}`);
        const navegacion = $(`paginas-${tabla}`);
        filas.replaceChildren();
        navegacion.replaceChildren('Cargando…');
        try {
            const datos = await solicitar(ruta);
            if (solicitudes[tabla] !== solicitud) return;
            if (pagina > 1 && (pagina - 1) * POR_PAGINA >= datos.total) {
                return recargar(Math.max(1, Math.ceil(datos.total / POR_PAGINA)));
            }
            pintar(filas, datos);
            pintarPaginacion(navegacion, datos, nombre, recargar);
        } catch (error) {
            if (solicitudes[tabla] === solicitud) {
                navegacion.replaceChildren(
                    error.message,
                    boton('Reintentar', () => recargar(pagina))
                );
            }
        }
    }

    function verMovimientos(cliente) {
        clienteId = cliente.id;
        telefonoSeleccionado = cliente.telefono ?? '';
        $('cliente').textContent = `Movimientos de ${cliente.nombre || 'Sin nombre'}`;
        $('cliente-saldo').textContent = '';
        historial.hidden = false;
        $('cliente').focus({ preventScroll: true });
        $('cliente').scrollIntoView({ block: 'start' });
        cargarHistorial();
    }

    function cargarClientes(pagina = 1) {
        const parametros = new URLSearchParams({ busqueda, pagina });
        return cargar(
            'clientes',
            `/puntos/clientes?${parametros}`,
            pagina,
            'clientes',
            (filas, { clientes }) => {
                pintarFilas(
                    filas,
                    clientes.map((cliente) => {
                        const ver = boton('Ver movimientos', () => verMovimientos(cliente), 'btn-fila');
                        ver.setAttribute(
                            'aria-label',
                            `Ver movimientos: ${cliente.nombre || cliente.telefono || 'Sin nombre'}`
                        );
                        return [
                            cliente.nombre || 'Sin nombre',
                            cliente.telefono ?? 'Sin número',
                            cliente.puntos,
                            textoFechaHora(cliente.ultima_actividad),
                            ver
                        ];
                    }),
                    ['clave', '', 'monto clave', '', 'monto'],
                    busqueda ? 'Nadie coincide con la búsqueda.' : 'Todavía no hay clientes con Dragomonedas.'
                );
                // El nombre puede salir cortado: entero al pasar el puntero
                clientes.forEach((cliente, i) => (filas.rows[i].cells[0].title = cliente.nombre || 'Sin nombre'));
            },
            cargarClientes
        );
    }

    function cargarHistorial(pagina = 1) {
        if (clienteId === null) return;
        return cargar(
            'historial',
            `/puntos/clientes/${clienteId}/movimientos?pagina=${pagina}`,
            pagina,
            'movimientos',
            (filas, { cliente, movimientos }) => {
                telefonoSeleccionado = cliente.telefono ?? '';
                $('cliente').textContent = `Movimientos de ${cliente.nombre || 'Sin nombre'}`;
                $('cliente-saldo').textContent =
                    `${cliente.telefono ?? 'Sin número'} · tiene ${monedas(cliente.puntos)}`;
                pintarFilas(
                    filas,
                    movimientos.map((m) => [
                        textoFechaHora(m.fecha),
                        etiquetaMovimiento(m),
                        m.empleado,
                        cobro(m.cobro_id),
                        m.motivo,
                        cantidad(m.puntos),
                        m.saldo_resultante,
                        puedeRevertir(m)
                            ? boton('Revertir', () => abrirCorreccion(m), 'btn-fila')
                            : m.revertido
                              ? 'Revertido'
                              : m.tipo === 'CANJE'
                                ? 'Se revierte al quitar el descuento'
                                : `Revierte #${m.revierte_a}`
                    ]),
                    ['', '', '', '', '', 'monto', 'monto', 'monto'],
                    'Este cliente no tiene movimientos.'
                );
            },
            cargarHistorial
        );
    }

    function cargarControl(pagina = 1) {
        const parametros = new URLSearchParams(filtros);
        parametros.set('pagina', pagina);
        return cargar(
            'control',
            `/puntos/operaciones?${parametros}`,
            pagina,
            'movimientos',
            (filas, { operaciones, empleados }) => {
                const selector = $('empleado');
                const empleado = selector.value;
                selector.replaceChildren(new Option('Todos', ''), ...empleados.map((e) => new Option(e.nombre, e.id)));
                selector.value = empleados.some((e) => String(e.id) === empleado) ? empleado : '';
                pintarFilas(
                    filas,
                    operaciones.map((o) => {
                        const lineas = document.createElement('ul');
                        for (const linea of o.lineas) {
                            const item = document.createElement('li');
                            item.append(cantidad(linea.puntos), ` · ${linea.telefono ?? 'Sin número'}`);
                            lineas.append(item);
                        }
                        return [
                            textoFechaHora(o.fecha),
                            etiquetaMovimiento(o),
                            o.empleado,
                            cobro(o.cobro_id),
                            o.motivo,
                            lineas
                        ];
                    }),
                    ['', '', '', '', '', ''],
                    'No hay movimientos con estos filtros.'
                );
            },
            cargarControl
        );
    }

    function mostrar(seccion) {
        for (const nombre of ['clientes', 'control']) {
            $(nombre).hidden = nombre !== seccion;
            $(`ver-${nombre}`).setAttribute('aria-pressed', nombre === seccion);
        }
        // El buscador y el ajuste son de la pestaña Clientes; están en la cabecera, fuera de la vista
        document.getElementById('puntos-acciones-clientes').hidden = seccion !== 'clientes';
        if (seccion === 'control') cargarControl();
    }

    const signoElegido = () => Number(formulario.elements.signo.value) || 0;

    // El botón dice lo que va a pasar y queda apagado mientras falte algo. Con un resultado sin confirmar
    // solo se puede reintentar lo mismo.
    function pintarBoton() {
        const pendiente = Boolean(correccion.cuerpo);
        const campos = {
            telefono: formulario.elements.telefono.value,
            puntos: cantidadEscrita.value,
            motivo: motivo.value
        };
        const faltante = pendiente ? '' : faltaEnCorreccion(correccion.movimientoId, campos, signoElegido());
        confirmar.textContent = pendiente
            ? 'Reintentar'
            : correccion.movimientoId === null
              ? textoAjuste(signoElegido(), cantidadEscrita.value)
              : 'Revertir';
        confirmar.disabled = !enviando && Boolean(faltante);
        falta.textContent = faltante;
    }

    function abrirCorreccion(movimiento = null) {
        correccion = { clave: generarClave(), movimientoId: movimiento?.id ?? null, cuerpo: null };
        formulario.reset();
        $('dialogo-titulo').textContent = movimiento ? 'Revertir este movimiento' : 'Ajustar un saldo';
        $('dialogo-detalle').hidden = !movimiento;
        $('dialogo-detalle').textContent = movimiento ? textoReversion(telefonoSeleccionado, movimiento.puntos) : '';
        ajuste.hidden = Boolean(movimiento);
        ajuste.disabled = ajuste.hidden;
        motivo.readOnly = false;
        // Con un cliente abierto, el ajuste empieza con su número
        formulario.elements.telefono.value = telefonoSeleccionado;
        errorCorreccion.hidden = true;
        avisar();
        pintarBoton();
        dialogo.showModal();
    }

    formulario.addEventListener('input', () => {
        // Solo cifras: el signo se elige con «Sumar» o «Quitar»
        cantidadEscrita.value = cantidadEscrita.value.replace(/\D/g, '');
        pintarBoton();
    });

    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        if (enviando) return;
        errorCorreccion.hidden = true;
        try {
            correccion.cuerpo ??= JSON.stringify(
                armarCorreccion(
                    correccion.clave,
                    correccion.movimientoId,
                    Object.fromEntries(new FormData(formulario)),
                    signoElegido()
                )
            );
            enviando = true;
            confirmar.disabled = true;
            confirmar.setAttribute('aria-busy', 'true');
            cancelacion.disabled = true;
            ajuste.disabled = true;
            motivo.readOnly = true;
            const ruta =
                correccion.movimientoId === null
                    ? '/puntos/ajustes'
                    : `/puntos/movimientos/${correccion.movimientoId}/reversion`;
            const res = await authFetch(ruta, { method: 'POST', body: correccion.cuerpo });
            if (!res.ok) {
                const datos = await res.json().catch(() => ({}));
                if (res.status >= 400 && res.status < 500) correccion.cuerpo = null;
                throw new Error(datos.message || 'No se pudo confirmar la corrección.');
            }
            correccion.cuerpo = null;
            dialogo.close();
            avisar(correccion.movimientoId === null ? 'Ajuste registrado.' : 'Reversión registrada.');
            cargarClientes();
            cargarHistorial();
        } catch (error) {
            errorCorreccion.textContent = correccion.cuerpo
                ? 'No sabemos si se guardó. Reintenta: no se va a aplicar dos veces.'
                : error.message;
            errorCorreccion.hidden = false;
        } finally {
            enviando = false;
            confirmar.removeAttribute('aria-busy');
            cancelacion.disabled = false;
            ajuste.disabled = ajuste.hidden || correccion.cuerpo !== null;
            motivo.readOnly = correccion.cuerpo !== null;
            pintarBoton();
        }
    });

    // Cancelar, la × y Escape cierran, salvo mientras la corrección está viajando
    prepararDialogo(dialogo, { cerrarFuera: false, puedeCerrar: () => !enviando });
    // Si se cierra sin saber si el servidor guardó, al abrir otra corrección habría una clave nueva y
    // se podría aplicar dos veces: se recargan los saldos y se avisa antes de repetirla.
    dialogo.addEventListener('close', () => {
        if (!correccion.cuerpo) return;
        correccion.cuerpo = null;
        avisar('No sabemos si se guardó. Revisa el saldo y los movimientos antes de repetirlo.');
        cargarClientes();
        cargarHistorial();
    });
    $('ver-clientes').addEventListener('click', () => mostrar('clientes'));
    $('ver-control').addEventListener('click', () => mostrar('control'));
    document.getElementById('puntos-ajustar').addEventListener('click', () => abrirCorreccion());
    const buscador = document.getElementById('puntos-busqueda');
    buscador.addEventListener('input', () => {
        clearTimeout(esperaBusqueda);
        esperaBusqueda = setTimeout(() => {
            if (!buscador.isConnected || buscador.value.trim() === busqueda) return;
            busqueda = buscador.value.trim();
            cargarClientes();
        }, ESPERA_BUSQUEDA_MS);
    });
    // Con una sola fecha se ve ese día (como en Descuentos)
    $('filtros').addEventListener('submit', (evento) => {
        evento.preventDefault();
        filtros = new URLSearchParams(new FormData(evento.currentTarget));
        const desde = filtros.get('desde');
        const hasta = filtros.get('hasta');
        if (desde || hasta) {
            filtros.set('desde', desde || hasta);
            filtros.set('hasta', hasta || desde);
        }
        cargarControl();
    });
    $('limpiar').addEventListener('click', () => {
        $('filtros').reset();
        filtros = new URLSearchParams();
        cargarControl();
    });
    await cargarClientes();
}
