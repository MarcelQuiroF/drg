// Revisión del modo sin internet (#298, ADR-016 decisiones 11, 15 y 16). Lista, agrupado por orden, lo
// que la caja subió y no se pudo aplicar (conflictos) o se aplicó con avisos, y lo marca como resuelto
// con una nota. Resolver no aplica nada: lo que haga falta se corrige antes en la caja de siempre.

//
// Reintentar (#302, decisión 16) sí aplica: vuelve a intentar todo lo que la caja registró en esa orden,
// después de arreglar la causa. Si la mesa estaba ocupada, se puede elegir otra mesa u otra orden abierta.
import { authFetch } from '../api.js';
import { escaparHTML, horaLocal, textoFecha, trabajando } from '../utils.js';

const $ = (id) => document.getElementById(id);

// Los montos de `datos` vienen en centavos (como los validó el servidor)
export const bsDeCentavos = (centavos) => `Bs ${(Number(centavos || 0) / 100).toFixed(2)}`;

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// En la tabla, el día y la hora sin el año ('30/12 18:20'): el año ya sale en la cabecera de la orden
const diaYHora = (instante) => (instante ? `${textoFecha(instante).slice(0, 5)} ${horaLocal(instante)}` : '—');
// Dentro de una frase: 'el 23/12/2026 a las 14:30'
const cuando = (instante) => (instante ? `el ${textoFecha(instante)} a las ${horaLocal(instante)}` : '');

// Qué explicación ve el administrador para los conflictos y avisos más comunes. Manda el mensaje del
// servidor, que puede traer un monto o una cantidad; esto es el respaldo. Los códigos no se muestran.
export const EXPLICACIONES = Object.freeze({
    DIA_CERRADO: 'El día se cerró en el servidor durante el corte.',
    DIA_DISTINTO: 'El día de la caja ya no es el día abierto en el servidor.',
    MESA_OCUPADA: 'La mesa se ocupó en el servidor durante el corte.',
    ORDEN_EN_CONFLICTO: 'No se aplicó porque otra operación de esta orden está en conflicto.',
    PAGO_SUPERA: 'La caja cobró más de lo que faltaba en el servidor.',
    ITEM_EN_PREPARACION: 'Se quitó algo que ya se estaba preparando.',
    ORDEN_NO_EXISTE: 'La orden no existe en el servidor.',
    ORDEN_BORRADA: 'La orden se borró o se liberó en el servidor.',
    ORDEN_COBRADA: 'La orden ya estaba cobrada en el servidor.',
    QUEDO_SALDO: 'La caja la cerró, pero en el servidor quedó saldo por cobrar.',
    CAMBIO_DURANTE_EL_CORTE:
        'Otro dispositivo cambió esta orden durante el corte: revisar que no se pidiera dos veces.',
    PRECIO_DISTINTO: 'El precio de la caja no coincide con el catálogo.',
    HORA_CORREGIDA: 'La hora de la caja estaba fuera del día y se corrigió.',
    PRODUCTO_NO_DISPONIBLE: 'El producto estaba agotado o desactivado.',
    JUEGO_NO_DISPONIBLE: 'El juego estaba desactivado.',
    IMPRESION_ZONA_INVALIDA: 'No se registró la impresión porque la zona no existe.',
    IMPRESION_JUEGO: 'Se omitió un juego de la comanda.',
    IMPRESION_LINEA_NO_EXISTE: 'Se omitió una línea que no pertenece a la orden.',
    IMPRESION_CLAVE_USADA: 'La clave ya corresponde a otra impresión.',
    IMPRESO_DE_MAS: 'Se imprimieron más unidades de las pendientes.',
    ZONA_DISTINTA: 'La comanda incluye productos de otra zona.',
    MESA_DESACTIVADA: 'La mesa estaba desactivada.',
    // Al reintentar en otra orden (#302)
    ENTRADA_YA_CARGADA: 'La orden elegida ya tiene entradas cargadas.',
    PRECIO_DE_ENTRADA_DISTINTO: 'La orden elegida cobra la entrada a otro precio.',
    DESCUENTO_EN_OTRA_ORDEN: 'Un descuento de toda la cuenta no se puede pasar a otra orden.',
    LIBERAR_OTRA_ORDEN: 'La caja liberó la mesa de su orden, no la de la orden elegida.'
});

const lineaDe = (linea) => {
    if (!linea) return 'una línea';
    if (linea.tipo === 'entrada') return 'la entrada';
    const tipo = linea.tipo === 'juego' ? 'juego' : 'producto';
    return linea.uuid ? `una línea de ${tipo} pedida sin internet` : `la línea de ${tipo} #${linea.id}`;
};

/**
 * Una operación de la caja en palabras: "Pedir: 2 × Café (Bs 10.00)".
 * @param {{ tipo: string, datos: object }} op
 * @param {{ productos?: object, juegos?: object }} nombres  id → nombre
 */
export function describirOperacion({ tipo, datos = {} }, nombres = {}) {
    const producto = (id) => nombres.productos?.[id] ?? `Producto #${id}`;
    const juego = (id) => nombres.juegos?.[id] ?? `Juego #${id}`;
    switch (tipo) {
        case 'ABRIR_ORDEN':
            return datos.modo_juegos === 'ENTRADA'
                ? `Abrir la orden (entrada por persona a ${bsDeCentavos(datos.precio_entrada)})`
                : 'Abrir la orden';
        case 'PEDIR':
            return `Pedir: ${(datos.lineas ?? [])
                .map(
                    (l) =>
                        `${l.cantidad} × ${producto(l.producto_id)} (${bsDeCentavos(l.precio)})` +
                        (l.comentario ? ` "${l.comentario}"` : '')
                )
                .join(', ')}`;
        case 'PRESTAR_JUEGO':
            return `Prestar: ${datos.cantidad ?? 1} × ${juego(datos.juego_id)} (${bsDeCentavos(datos.precio)})`;
        case 'ENTRADA':
            return `Entrada: ${plural(datos.personas, 'persona', 'personas')}`;
        case 'QUITAR':
            return `Quitar ${plural(datos.cantidad, 'unidad', 'unidades')} de ${lineaDe(datos.linea)}`;
        case 'IMPRIMIR':
            return `Imprimir la comanda de ${datos.zona} (${plural((datos.lineas ?? []).length, 'línea', 'líneas')})`;
        case 'DESCONTAR': {
            const valor = datos.monto ? bsDeCentavos(datos.monto) : `${datos.porcentaje} %`;
            const a = datos.item ? lineaDe(datos.item) : 'toda la cuenta';
            return `Descuento de ${valor} a ${a}: "${datos.motivo}"`;
        }
        case 'QUITAR_DESCUENTO':
            return 'Quitar un descuento';
        case 'COBRAR': {
            const pagos = datos.pagos ?? [];
            const total = pagos.reduce((suma, p) => suma + Number(p.centavos || 0), 0);
            const detalle = pagos.map((p) => `${p.tipo} ${bsDeCentavos(p.centavos)}`).join(' + ');
            return `Cobrar ${bsDeCentavos(total)} (${detalle})${datos.cierra ? ' y cerrar la orden' : ''}`;
        }
        case 'CERRAR_SIN_PAGO':
            return 'Cerrar sin pago';
        case 'LIBERAR_MESA':
            return 'Liberar la mesa';
        default:
            return tipo;
    }
}

// Las operaciones de un grupo que todavía se pueden resolver: conflictos y avisos sin revisar
export const idsPendientes = (grupo) =>
    grupo.operaciones
        .filter((o) => !o.resuelta_en && (o.estado === 'CONFLICTO' || (o.avisos ?? []).length > 0))
        .map((o) => o.id);

// `orden` es como la nombró la caja: un id del servidor (texto con dígitos) o el UUID de una orden abierta
// sin internet. Un id sin `orden_id` es una orden que el servidor no tiene (ORDEN_NO_EXISTE).
export function tituloDeOrden(grupo) {
    let orden = 'Orden abierta sin internet';
    if (grupo.orden_id) orden = `Orden #${grupo.orden_id}`;
    else if (/^\d+$/.test(grupo.orden)) orden = `Orden #${grupo.orden} (no está en el servidor)`;
    const mesa = grupo.mesa ? grupo.mesa.nombre : 'mesa sin dato';
    return `${orden} · ${mesa}`;
}

// El cuerpo de POST /sin-conexion/revision/resolver. La nota es obligatoria (400 si falta).
export function armarResolucion(grupo, nota) {
    const texto = String(nota ?? '').trim();
    if (!texto) throw new Error('Escribe en la nota qué se hizo.');
    return { operaciones: idsPendientes(grupo), nota: texto };
}

const mesaDe = (mesa) => (mesa ? mesa.nombre : 'mesa sin dato');

/**
 * Las opciones para aplicar lo de la caja en otro lugar (#302): primero la orden abierta de la mesa que la
 * caja quería, después las otras órdenes abiertas y las mesas libres.
 * @param {{ mesa: object|null }} grupo
 * @param {{ ordenes: object[], mesas: object[] }|null} destinos  de GET /sin-conexion/revision
 * @returns {{ titulo: string, opciones: { valor: string, texto: string }[] }[]}
 */
export function opcionesDeDestino(grupo, destinos) {
    const { ordenes = [], mesas = [] } = destinos ?? {};
    const esDeLaMesa = (o) => grupo.mesa !== null && o.mesa?.id === grupo.mesa.id;
    const deOrden = (o) => ({
        valor: `orden:${o.id}`,
        texto: `Orden #${o.id} · ${mesaDe(o.mesa)} · Bs ${Number(o.total).toFixed(2)}`
    });
    return [
        { titulo: 'La orden abierta de esa mesa', opciones: ordenes.filter(esDeLaMesa).map(deOrden) },
        {
            titulo: 'Una mesa libre',
            opciones: mesas.map((m) => ({ valor: `mesa:${m.id}`, texto: `${m.nombre} · ${m.piso}` }))
        },
        { titulo: 'Otra orden abierta', opciones: ordenes.filter((o) => !esDeLaMesa(o)).map(deOrden) }
    ].filter((g) => g.opciones.length > 0);
}

// El cuerpo de POST /sin-conexion/revision/reintentar. Sin destino, se reintenta donde decía la caja.
export function armarReintento(grupo, valor = null) {
    if (valor === null) return { orden: grupo.orden };
    const [, tipo, id] = /^(orden|mesa):(\d+)$/.exec(valor) ?? [];
    if (!tipo) throw new Error('Elige en qué mesa u orden aplicarlo.');
    return { orden: grupo.orden, destino: { [`${tipo}_id`]: Number(id) } };
}

const EXPLICACION_DE_UN_AVISO = 'Hay algo para revisar en esta operación.';

/**
 * Por qué no se pudo guardar, en una frase. El mensaje de ORDEN_EN_CONFLICTO nombra una posición y un
 * código ("la operación 1 ... (MESA_OCUPADA)"), así que ese se reemplaza por la explicación.
 */
export function porQue(motivo, mensaje) {
    const explicacion = EXPLICACIONES[motivo];
    if (motivo === 'ORDEN_EN_CONFLICTO') return explicacion;
    return mensaje || explicacion || 'No se pudo guardar.';
}

/** La columna «Qué pasó»: una o más frases, sin códigos */
export function quePaso(op) {
    const frases = [];
    if (op.estado === 'CONFLICTO') {
        frases.push(porQue(op.motivo, op.mensaje));
    } else if (op.estado === 'DESCARTADA') {
        const frase = porQue(op.motivo, op.mensaje);
        frases.push(frase.startsWith('No se ') ? frase : `No se aplicó. ${frase}`);
    } else if (op.reintentada_en && op.motivo) {
        // Aplicada al reintentar (#302): conserva el motivo del conflicto que tuvo
        // «Por otra operación de la orden» no agrega nada: el porqué está en la otra fila
        const antes = op.motivo === 'ORDEN_EN_CONFLICTO' ? null : EXPLICACIONES[op.motivo];
        frases.push(antes ? `Se guardó al reintentar. Antes: ${antes}` : 'Se guardó al reintentar.');
    }
    for (const aviso of op.avisos ?? []) frases.push(EXPLICACIONES[aviso.codigo] ?? EXPLICACION_DE_UN_AVISO);
    return frases.length ? frases : ['Se guardó.'];
}

// La frase del servidor va detrás de dos puntos: pierde la mayúscula, salvo una sigla
const enMinuscula = (frase) =>
    /^\p{Lu}\p{Ll}|^\p{Lu} /u.test(frase) ? frase[0].toLowerCase() + frase.slice(1) : frase;

// Qué se le dice al administrador después de reintentar
export function mensajeDeReintento({ estado, orden_id, avisos, motivo, mensaje }) {
    if (estado === 'CONFLICTO') {
        const frase = enMinuscula(porQue(motivo, mensaje));
        return `No se guardó nada: ${frase} Arregla eso y vuelve a intentar.`;
    }
    const listo = orden_id ? `Listo: quedó en la orden #${orden_id}.` : 'Listo: se guardó lo de la caja.';
    return avisos ? `${listo} Todavía hay algo por revisar.` : listo;
}

// Quién reintentó la orden, qué eligió y cuándo (el último reintento), o '' si nadie
export function textoDeReintento(op) {
    if (!op.reintentada_en) return '';
    const { destino } = op;
    let donde = '';
    if (destino?.orden_id) donde = ` en la orden #${destino.orden_id} (${mesaDe(destino.mesa)})`;
    else if (destino) donde = destino.mesa ? ` en la ${destino.mesa.nombre}` : ' en otra mesa';
    const quien = op.reintentada_por?.nombre ?? 'Alguien';
    const que = op.estado === 'CONFLICTO' ? 'lo intentó' : 'la aplicó al reintentar';
    return `${quien} ${que}${donde} ${cuando(op.reintentada_en)}`;
}

// Quién cerró la revisión de una orden, cuándo y con qué nota. La nota va como se escribió.
export function textosDeResolucion(operaciones) {
    const porMomento = new Map();
    for (const op of operaciones.filter((o) => o.resuelta_en)) {
        const previa = porMomento.get(op.resuelta_en);
        // Si alguna se descartó, la orden se resolvió; si solo tenían avisos, se revisó
        if (!previa || op.estado === 'DESCARTADA') porMomento.set(op.resuelta_en, op);
    }
    return [...porMomento.values()].map((op) => {
        const quien = op.resuelta_por?.nombre ?? 'Alguien';
        const que = op.estado === 'DESCARTADA' ? 'la resolvió' : 'la revisó';
        return `${quien} ${que} ${cuando(op.resuelta_en)}: ${op.nota_resolucion}`;
    });
}

/**
 * La línea de arriba: cuántas órdenes hay por revisar y cuántas frenan el cierre del día.
 * @returns {{ cuantas: string, resto: string }|null}  null si no hay nada pendiente que contar
 */
export function textoDelResumen({ estado, ordenes, hay_mas: hayMas }) {
    if (estado === 'resueltas' || ordenes.length === 0) return null;
    const total = ordenes.length;
    const bloquean = ordenes.filter((g) => g.bloquea_cierre).length;
    const cuantas = `${plural(total, 'orden', 'órdenes')} por revisar`;
    let resto = '';
    if (bloquean && total === 1) resto = ' · no deja cerrar el día';
    else if (bloquean) resto = ` · ${bloquean} ${bloquean === 1 ? 'no deja' : 'no dejan'} cerrar el día`;
    if (hayMas) resto += '. Se ven las primeras. Las demás aparecen al resolver estas.';
    return { cuantas, resto };
}

// Reintentar la orden donde decía la caja y, si su mesa estaba ocupada, en otra mesa u orden (#302)
function reintentoHTML(grupo, destinos, indice) {
    if (!grupo.conflictos) return '';
    const gruposHTML = opcionesDeDestino(grupo, destinos)
        .map(({ titulo, opciones }) => {
            const opcionesHTML = opciones
                .map((o) => `<option value="${escaparHTML(o.valor)}">${escaparHTML(o.texto)}</option>`)
                .join('');
            return `<optgroup label="${escaparHTML(titulo)}">${opcionesHTML}</optgroup>`;
        })
        .join('');
    const destinoHTML = grupo.puede_elegir_destino
        ? `<label class="campo"><span>O aplicarla en otra mesa u orden</span>
               <select name="destino">
                   <option value="">Elige una mesa u orden</option>
                   ${gruposHTML}
               </select>
           </label>
           <button type="submit" class="btn-add btn-neutro" value="destino" disabled>Aplicar ahí</button>
           <p class="ayuda-sin-conexion">En otra orden se agrega en líneas nuevas: revisa antes que no se haya
               pedido dos veces.</p>`
        : '';
    return `<form class="form-reintentar" data-grupo="${Number(indice)}">
        <h3>Volver a intentar</h3>
        <p class="ayuda-sin-conexion">Aplica todo lo que la caja registró en esta orden. Primero arregla la causa:
            por ejemplo, reabre el día.</p>
        <button type="submit" class="btn-add" value="reintentar">Reintentar</button>
        ${destinoHTML}
    </form>`;
}

// Resolver sin aplicar (con conflictos) o marcar como revisada (solo avisos): siempre con una nota
function resolucionFormHTML(grupo, indice) {
    if (idsPendientes(grupo).length === 0) return '';
    const textos = grupo.conflictos
        ? {
              titulo: 'Resolver sin aplicar',
              ayuda: 'No carga nada en el sistema. Primero corrige en la caja lo que haga falta (cobrar, quitar, descontar).',
              campo: 'Qué se hizo',
              ejemplo: 'Ej.: se cobró en la orden 120 desde la caja',
              falta: 'Escribe qué se hizo para poder resolverla.',
              boton: 'Resolver sin aplicar',
              clase: 'btn-add btn-neutro'
          }
        : {
              titulo: 'Ya se guardó. Revisa lo que cambió.',
              ayuda: '',
              campo: 'Qué se revisó',
              ejemplo: 'Ej.: se confirmó con la mesa que no se pidió dos veces',
              falta: 'Escribe qué se revisó para poder marcarla.',
              boton: 'Marcar como revisada',
              clase: 'btn-add'
          };
    const ayudaHTML = textos.ayuda ? `<p class="ayuda-sin-conexion">${escaparHTML(textos.ayuda)}</p>` : '';
    const claseHTML = escaparHTML(textos.clase);
    return `<form class="form-resolver" data-grupo="${Number(indice)}">
        <h3>${escaparHTML(textos.titulo)}</h3>
        ${ayudaHTML}
        <label class="campo"><span>${escaparHTML(textos.campo)}</span>
            <textarea name="nota" maxlength="255" placeholder="${escaparHTML(textos.ejemplo)}"></textarea>
        </label>
        <p class="motivo-apagado">${escaparHTML(textos.falta)}</p>
        <button type="submit" class="${claseHTML}" disabled>${escaparHTML(textos.boton)}</button>
    </form>`;
}

export function grupoHTML(grupo, { nombres, destinos }, indice) {
    const filasHTML = grupo.operaciones
        .map((op) => {
            const quePasoHTML = quePaso(op)
                .map((frase) => escaparHTML(frase))
                .join('<br>');
            return `<tr>
                <td data-label="Hora">${escaparHTML(diaYHora(op.ocurrio_en))}</td>
                <td data-label="Qué registró la caja">${escaparHTML(describirOperacion(op, nombres))}</td>
                <td data-label="Qué pasó">${quePasoHTML}</td>
                <td data-label="Quién">${escaparHTML(op.lote.sesion?.nombre ?? '—')}</td>
            </tr>`;
        })
        .join('');
    const etiquetaHTML = grupo.bloquea_cierre ? '<span class="etiqueta-sin-conexion">No deja cerrar el día</span>' : '';
    const primera = grupo.operaciones[0]?.lote;
    const dia = primera?.jornada?.fecha;
    // Las operaciones de una orden se reintentan juntas: una línea por reintento
    const historiaHTML = [
        ...new Set(grupo.operaciones.map(textoDeReintento).filter(Boolean)),
        ...textosDeResolucion(grupo.operaciones)
    ]
        .map((texto) => `<p class="resolucion-sin-conexion">${escaparHTML(texto)}</p>`)
        .join('');
    const reintentarHTML = reintentoHTML(grupo, destinos, indice);
    const resolverHTML = resolucionFormHTML(grupo, indice);
    return `<article class="orden-sin-conexion">
        <h2>${escaparHTML(tituloDeOrden(grupo))} ${etiquetaHTML}</h2>
        <p class="ayuda-sin-conexion">${escaparHTML(dia ? textoFecha(dia) : '—')} · subida desde ${escaparHTML(
            !primera?.dispositivo || primera.dispositivo === 'caja' ? 'la caja' : primera.dispositivo
        )}</p>
        <table class="tabla-sin-conexion tabla-fichas">
            <thead><tr><th>Hora</th><th>Qué registró la caja</th><th>Qué pasó</th><th>Quién</th></tr></thead>
            <tbody>${filasHTML}</tbody>
        </table>
        ${historiaHTML}
        <div class="salidas-sin-conexion">${reintentarHTML}${resolverHTML}</div>
    </article>`;
}

let ultimo = null;
// Lo que está a medio escribir o elegido, por orden: la lista se vuelve a pedir y no se puede perder
const borradores = new Map();
// Si se pide la lista otra vez antes de que llegue la respuesta, la vieja no se pinta
let pedido = 0;

function mostrarHecho(mensaje) {
    $('sin-conexion-hecho').textContent = mensaje;
    $('sin-conexion-hecho').hidden = !mensaje;
}

function mostrarError(mensaje) {
    const error = $('sin-conexion-error');
    error.textContent = mensaje;
    error.hidden = !mensaje;
    if (mensaje) error.scrollIntoView({ block: 'nearest' });
}

// Los botones que esperan un dato están apagados hasta tenerlo
function actualizarBotones(form) {
    if (form.matches('.form-resolver')) {
        const vacia = !form.elements.nota.value.trim();
        form.querySelector('button').disabled = vacia;
        form.querySelector('.motivo-apagado').hidden = !vacia;
        return;
    }
    for (const boton of form.querySelectorAll('button')) {
        boton.disabled = boton.value === 'destino' && !form.elements.destino.value;
    }
}

const ordenDelForm = (form) => ultimo?.ordenes[Number(form.dataset.grupo)];

function anotar(e) {
    const form = e.target.closest('form');
    const orden = form && ordenDelForm(form)?.orden;
    if (!orden) return;
    borradores.set(orden, { ...borradores.get(orden), [e.target.name]: e.target.value });
    actualizarBotones(form);
}

function reponerBorradores() {
    for (const form of $('sin-conexion-lista').querySelectorAll('form')) {
        const borrador = borradores.get(ordenDelForm(form)?.orden);
        for (const nombre of ['nota', 'destino']) {
            const campo = form.elements[nombre];
            if (!campo || !borrador?.[nombre]) continue;
            campo.value = borrador[nombre];
            // La mesa u orden elegida puede no estar más entre las opciones
            if (nombre === 'destino' && campo.value !== borrador[nombre]) campo.value = '';
        }
        actualizarBotones(form);
    }
}

function pintarVacio(estado) {
    $('sin-conexion-lista').innerHTML =
        estado === 'resueltas'
            ? '<p class="vacio-sin-conexion">Todavía no se resolvió ninguna orden.</p>'
            : `<div class="vacio-sin-conexion">
                   <i class="fa-solid fa-circle-check" aria-hidden="true"></i>
                   <h2>No hay nada por revisar</h2>
                   <p>Aquí aparece lo que la caja registró sin internet y no se pudo guardar solo.</p>
               </div>`;
}

function pintar(datos) {
    ultimo = datos;
    const resumen = textoDelResumen(datos);
    const linea = $('sin-conexion-resumen');
    linea.hidden = !resumen;
    linea.replaceChildren();
    if (resumen) {
        const cuantas = document.createElement('strong');
        cuantas.textContent = resumen.cuantas;
        linea.append(cuantas, resumen.resto);
    }
    if (datos.ordenes.length === 0) {
        pintarVacio(datos.estado);
        return;
    }
    $('sin-conexion-lista').innerHTML = datos.ordenes.map((g, i) => grupoHTML(g, datos, i)).join('');
    reponerBorradores();
}

async function cargar() {
    const turno = ++pedido;
    const estado = $('sin-conexion-estado').value;
    let res;
    let cuerpo;
    try {
        res = await authFetch(`/sin-conexion/revision?estado=${encodeURIComponent(estado)}`);
        cuerpo = await res.json().catch(() => ({}));
    } catch {
        if (turno === pedido) mostrarError('No se pudo cargar la revisión. Comprueba la conexión.');
        return;
    }
    if (turno !== pedido) return;
    if (!res.ok) {
        mostrarError(cuerpo.message || 'No se pudo cargar la revisión.');
        return;
    }
    pintar(cuerpo);
}

async function enviarAlServidor(form, ruta, cuerpo) {
    const res = await authFetch(ruta, { method: 'POST', body: JSON.stringify(cuerpo) });
    return { res, respuesta: await res.json().catch(() => ({})) };
}

async function reintentar(form, boton, conDestino) {
    const grupo = ordenDelForm(form);
    if (!grupo) return;
    let cuerpo;
    try {
        cuerpo = armarReintento(grupo, conDestino ? form.elements.destino.value : null);
    } catch (error) {
        mostrarError(error.message);
        return;
    }
    boton.setAttribute('aria-busy', 'true');
    for (const b of form.querySelectorAll('button')) b.disabled = true;
    try {
        const { res, respuesta } = await enviarAlServidor(form, '/sin-conexion/revision/reintentar', cuerpo);
        if (res.ok && respuesta.estado !== 'CONFLICTO') borradores.delete(grupo.orden);
        // Cargar primero y decir después qué pasó, con la lista ya al día
        if (res.ok || res.status === 409) await cargar();
        if (!res.ok) mostrarError(respuesta.message || 'No se pudo reintentar.');
        else if (respuesta.estado === 'CONFLICTO') mostrarError(mensajeDeReintento(respuesta));
        else mostrarHecho(mensajeDeReintento(respuesta));
    } catch {
        mostrarError('No se pudo reintentar. Comprueba la conexión.');
    } finally {
        boton.removeAttribute('aria-busy');
        actualizarBotones(form);
    }
}

async function resolver(form, boton) {
    const grupo = ordenDelForm(form);
    if (!grupo) return;
    let cuerpo;
    try {
        cuerpo = armarResolucion(grupo, form.elements.nota.value);
    } catch (error) {
        mostrarError(error.message);
        return;
    }
    boton.setAttribute('aria-busy', 'true');
    boton.disabled = true;
    try {
        const { res, respuesta } = await enviarAlServidor(form, '/sin-conexion/revision/resolver', cuerpo);
        if (res.ok) borradores.delete(grupo.orden);
        if (res.ok || res.status === 409) await cargar();
        if (!res.ok) mostrarError(respuesta.message || 'No se pudo resolver.');
    } catch {
        mostrarError('No se pudo resolver. Comprueba la conexión.');
    } finally {
        boton.removeAttribute('aria-busy');
        actualizarBotones(form);
    }
}

function enviar(e) {
    const form = e.target;
    if (!form.matches('.form-resolver, .form-reintentar')) return;
    e.preventDefault();
    const boton = e.submitter ?? form.querySelector('button');
    mostrarError('');
    mostrarHecho('');
    if (form.matches('.form-reintentar')) reintentar(form, boton, boton.value === 'destino');
    else resolver(form, boton);
}

function recargar() {
    mostrarError('');
    mostrarHecho('');
    return cargar();
}

// Al volver a la ventana se pide la lista otra vez, salvo mientras se escribe o se elige en ella
function alVolver() {
    const lista = $('sin-conexion-lista');
    if (!lista || document.visibilityState !== 'visible') return;
    if (lista.contains(document.activeElement) && document.activeElement.matches('textarea, select')) return;
    cargar();
}

export function initAdminSinConexion() {
    borradores.clear();
    $('sin-conexion-estado').addEventListener('change', recargar);
    const boton = $('sin-conexion-recargar');
    boton.addEventListener('click', () => trabajando(boton, recargar));
    $('sin-conexion-lista').addEventListener('submit', enviar);
    $('sin-conexion-lista').addEventListener('input', anotar);
    $('sin-conexion-lista').addEventListener('change', anotar);
    // La misma función no se agrega dos veces aunque se entre de nuevo a la pantalla
    window.addEventListener('focus', alVolver);
    document.addEventListener('visibilitychange', alVolver);
    cargar();
}
