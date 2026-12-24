import { authFetch } from '../api.js';
import { esCelularBoliviano, generarClave, normalizarTelefono } from '../puntos.js';
import { fechaLocalISO, horaLocal } from '../utils.js';

const POR_PAGINA = 20;
const TIPOS = {
    ASIGNACION: 'Asignación',
    AJUSTE: 'Ajuste',
    CARGA_MASIVA: 'Carga masiva',
    REVERSION: 'Reversión',
    CANJE: 'Canje'
};
export const etiquetaMovimiento = ({ tipo, orden_id: ordenId }) =>
    ordenId ? `${TIPOS[tipo]} · Orden #${ordenId}` : TIPOS[tipo];
const fechaHora = (fecha) => `${fechaLocalISO(fecha)} ${horaLocal(fecha)}`;
const conSigno = (puntos) => (puntos > 0 ? `+${puntos}` : String(puntos));
const cobro = (id) => (id === null ? '—' : `#${id}`);

export const puedeRevertir = ({ tipo, revertido }) => tipo !== 'REVERSION' && tipo !== 'CANJE' && !revertido;

export function armarCorreccion(clave, movimientoId, { telefono, puntos, motivo }) {
    const razon = motivo.trim();
    if (!razon) throw new Error('Ingresa el motivo.');
    if (movimientoId !== null) return { clave, motivo: razon };
    const numero = normalizarTelefono(telefono);
    if (!esCelularBoliviano(numero))
        throw new Error('Ingresa un celular boliviano de 8 dígitos que empiece con 6 o 7.');
    const cantidad = Number(puntos);
    if (!Number.isSafeInteger(cantidad) || cantidad === 0) throw new Error('Ingresa un entero distinto de 0.');
    return { clave, telefono: numero, puntos: cantidad, motivo: razon };
}

function boton(texto, accion) {
    const elemento = document.createElement('button');
    elemento.type = 'button';
    elemento.className = 'btn-limpiar';
    elemento.textContent = texto;
    elemento.addEventListener('click', accion);
    return elemento;
}

function pintarFilas(cuerpo, filas, columnas) {
    cuerpo.replaceChildren();
    if (filas.length === 0) {
        const celda = cuerpo.insertRow().insertCell();
        celda.colSpan = columnas;
        celda.textContent = 'No hay resultados.';
        return;
    }
    for (const valores of filas) {
        const fila = cuerpo.insertRow();
        for (const valor of valores) {
            const celda = fila.insertCell();
            if (valor instanceof Node) celda.append(valor);
            else celda.textContent = valor ?? '—';
        }
    }
}

function pintarPaginacion(contenedor, { pagina, total }, cargar) {
    const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
    const anterior = boton('Anterior', () => cargar(pagina - 1));
    const siguiente = boton('Siguiente', () => cargar(pagina + 1));
    anterior.disabled = pagina <= 1;
    siguiente.disabled = pagina >= paginas;
    contenedor.replaceChildren(anterior, `Página ${pagina} de ${paginas} · ${total} resultados`, siguiente);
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
        estado.textContent = 'Cargando configuración…';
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
        estado.textContent = 'Guardando configuración…';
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
            estado.textContent = 'Configuración guardada.';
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
    const confirmar = $('confirmar');
    const cancelacion = $('cancelar');
    const errorCorreccion = $('error-correccion');
    const historial = $('historial');
    let clienteId = null;
    let telefonoSeleccionado = '';
    let busqueda = new URLSearchParams();
    let filtros = new URLSearchParams();
    let correccion;
    let enviando = false;
    const solicitudes = {};

    function avisar(mensaje = '') {
        $('aviso').textContent = mensaje;
        $('aviso').hidden = !mensaje;
    }

    async function cargar(tabla, ruta, pagina, pintar, recargar) {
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
            pintarPaginacion(navegacion, datos, recargar);
        } catch (error) {
            if (solicitudes[tabla] === solicitud) {
                navegacion.replaceChildren(
                    error.message,
                    boton('Reintentar', () => recargar(pagina))
                );
            }
        }
    }

    function cargarClientes(pagina = 1) {
        const parametros = new URLSearchParams(busqueda);
        parametros.set('pagina', pagina);
        return cargar(
            'clientes',
            `/puntos/clientes?${parametros}`,
            pagina,
            (filas, { clientes }) => {
                pintarFilas(
                    filas,
                    clientes.map((cliente) => [
                        boton(cliente.telefono ?? 'Sin número', () => {
                            clienteId = cliente.id;
                            telefonoSeleccionado = cliente.telefono ?? '';
                            $('cliente').textContent = cliente.telefono ?? 'Historial del cliente';
                            historial.hidden = false;
                            cargarHistorial();
                        }),
                        cliente.nombre,
                        cliente.puntos,
                        fechaHora(cliente.ultima_actividad)
                    ]),
                    4
                );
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
            (filas, { cliente, movimientos }) => {
                telefonoSeleccionado = cliente.telefono ?? '';
                $('cliente').textContent = [cliente.telefono, cliente.nombre, `Saldo: ${cliente.puntos}`]
                    .filter(Boolean)
                    .join(' · ');
                pintarFilas(
                    filas,
                    movimientos.map((m) => [
                        fechaHora(m.fecha),
                        etiquetaMovimiento(m),
                        conSigno(m.puntos),
                        m.saldo_resultante,
                        m.empleado,
                        cobro(m.cobro_id),
                        m.motivo,
                        puedeRevertir(m)
                            ? boton('Revertir', () => abrirCorreccion(m))
                            : m.revertido
                              ? 'Revertido'
                              : m.tipo === 'CANJE'
                                ? 'Se revierte al quitar el descuento'
                                : `Revierte #${m.revierte_a}`
                    ]),
                    8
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
                            item.textContent = `${linea.telefono ?? 'Sin número'} · ${conSigno(linea.puntos)}`;
                            lineas.append(item);
                        }
                        return [
                            fechaHora(o.fecha),
                            etiquetaMovimiento(o),
                            o.empleado,
                            cobro(o.cobro_id),
                            o.motivo,
                            lineas
                        ];
                    }),
                    6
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
        if (seccion === 'control') cargarControl();
    }

    function abrirCorreccion(movimiento = null) {
        correccion = { clave: generarClave(), movimientoId: movimiento?.id ?? null, cuerpo: null };
        formulario.reset();
        $('dialogo-titulo').textContent = movimiento ? 'Revertir movimiento' : 'Ajustar saldo';
        $('dialogo-detalle').hidden = !movimiento;
        $('dialogo-detalle').textContent = movimiento
            ? `${telefonoSeleccionado} · ${conSigno(movimiento.puntos)} · ${fechaHora(movimiento.fecha)}`
            : '';
        ajuste.hidden = Boolean(movimiento);
        ajuste.disabled = ajuste.hidden;
        motivo.readOnly = false;
        formulario.elements.telefono.value = telefonoSeleccionado;
        confirmar.textContent = 'Confirmar';
        errorCorreccion.hidden = true;
        avisar();
        dialogo.showModal();
    }

    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        if (enviando) return;
        errorCorreccion.hidden = true;
        try {
            correccion.cuerpo ??= JSON.stringify(
                armarCorreccion(correccion.clave, correccion.movimientoId, Object.fromEntries(new FormData(formulario)))
            );
            enviando = true;
            confirmar.disabled = true;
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
                ? 'No se pudo confirmar el resultado. Reintenta para enviar la misma corrección.'
                : error.message;
            errorCorreccion.hidden = false;
            confirmar.textContent = correccion.cuerpo ? 'Reintentar' : 'Confirmar';
        } finally {
            enviando = false;
            confirmar.disabled = false;
            cancelacion.disabled = false;
            ajuste.disabled = ajuste.hidden || correccion.cuerpo !== null;
            motivo.readOnly = correccion.cuerpo !== null;
        }
    });

    cancelacion.addEventListener('click', () => dialogo.close());
    // Si se cierra sin saber si el servidor guardó, al abrir otra corrección habría una clave nueva y
    // se podría aplicar dos veces: se recargan los saldos y se avisa antes de repetirla.
    dialogo.addEventListener('close', () => {
        if (!correccion.cuerpo) return;
        correccion.cuerpo = null;
        avisar('No se sabe si la corrección se guardó. Revisa el saldo y el historial antes de repetirla.');
        cargarClientes();
        cargarHistorial();
    });
    dialogo.addEventListener('cancel', (evento) => {
        if (enviando) evento.preventDefault();
    });
    $('ver-clientes').addEventListener('click', () => mostrar('clientes'));
    $('ver-control').addEventListener('click', () => mostrar('control'));
    $('ajustar').addEventListener('click', () => abrirCorreccion());
    $('buscar').addEventListener('submit', (evento) => {
        evento.preventDefault();
        busqueda = new URLSearchParams(new FormData(evento.currentTarget));
        cargarClientes();
    });
    $('filtros').addEventListener('submit', (evento) => {
        evento.preventDefault();
        filtros = new URLSearchParams(new FormData(evento.currentTarget));
        cargarControl();
    });
    $('limpiar').addEventListener('click', () => {
        $('filtros').reset();
        filtros = new URLSearchParams();
        cargarControl();
    });
    await cargarClientes();
}
