// Revisión del modo sin internet (#298, ADR-016 decisiones 11, 15 y 16). Lista, agrupado por orden, lo
// que la caja subió y no se pudo aplicar (conflictos) o se aplicó con avisos, y lo marca como resuelto
// con una nota. Resolver no aplica nada: lo que haga falta se corrige antes en la caja de siempre.
//
// Reintentar (#302, decisión 16) sí aplica: vuelve a intentar todo lo que la caja registró en esa orden,
// después de arreglar la causa. Si la mesa estaba ocupada, se puede elegir otra mesa u otra orden abierta.
import { authFetch } from '../api.js';
import { escaparHTML, ZONA_HORARIA } from '../utils.js';

const $ = (id) => document.getElementById(id);

// Los montos de `datos` vienen en centavos (como los validó el servidor)
export const bsDeCentavos = (centavos) => `Bs ${(Number(centavos || 0) / 100).toFixed(2)}`;

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// "2026-12-17" → "17/12/2026"
export const fechaCorta = (fecha) => (fecha ? fecha.split('-').reverse().join('/') : '—');

const fechaHora = (instante) =>
    instante
        ? new Date(instante).toLocaleString('es-BO', {
              timeZone: ZONA_HORARIA,
              day: '2-digit',
              month: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false
          })
        : '—';

// Qué explicación ve el administrador para los conflictos y avisos más comunes. Un código que no esté
// aquí se muestra tal cual, con el mensaje del servidor.
export const EXPLICACIONES = Object.freeze({
    DIA_CERRADO: 'El día se cerró en el servidor durante el corte.',
    DIA_DISTINTO: 'El día de la caja ya no es el día abierto en el servidor.',
    MESA_OCUPADA: 'La mesa se ocupó en el servidor durante el corte.',
    ORDEN_EN_CONFLICTO: 'No se aplicó porque otra operación de esta orden está en conflicto.',
    PAGO_SUPERA: 'La caja cobró más de lo que faltaba en el servidor.',
    ITEM_EN_PREPARACION: 'Se quitó algo que cocina ya había empezado.',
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
    if (!texto) throw new Error('Escriba en la nota qué se hizo.');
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
    if (!tipo) throw new Error('Elija en qué mesa u orden aplicarlo.');
    return { orden: grupo.orden, destino: { [`${tipo}_id`]: Number(id) } };
}

// Qué se le dice al administrador después de reintentar
export function mensajeDeReintento({ estado, orden_id, operaciones, avisos, motivo, mensaje }) {
    if (estado === 'CONFLICTO') return `No se aplicó nada, sigue en conflicto (${motivo}): ${mensaje}`;
    const donde = orden_id ? ` en la orden #${orden_id}` : '';
    const revisar = avisos
        ? ` Queda por revisar: ${plural(avisos, 'operación con avisos', 'operaciones con avisos')}.`
        : '';
    return `Se aplicó lo de la caja${donde} (${plural(operaciones, 'operación', 'operaciones')}).${revisar}`;
}

// Quién reintentó la orden, cuándo y qué eligió (el último reintento), o '' si nadie
export function textoDeReintento(op) {
    if (!op.reintentada_en) return '';
    const { destino } = op;
    let donde = '';
    if (destino) {
        donde = destino.orden_id
            ? ` en la orden #${destino.orden_id} (${mesaDe(destino.mesa)})`
            : ` en otra mesa (${mesaDe(destino.mesa)})`;
    }
    const que = op.estado === 'CONFLICTO' ? 'Se intentó aplicar' : 'Se aplicó al reintentar';
    return `${que}${donde}: ${op.reintentada_por?.nombre ?? '—'}, ${fechaHora(op.reintentada_en)}`;
}

const explicar = (codigo) => EXPLICACIONES[codigo] ?? '';

function estadoComoHTML(op) {
    if (op.estado === 'CONFLICTO') {
        const detalle = op.mensaje || explicar(op.motivo);
        return `<span class="motivo-sin-conexion">${escaparHTML(op.motivo)}</span><br>${escaparHTML(detalle)}`;
    }
    if (op.estado === 'DESCARTADA') return `Descartada (${escaparHTML(op.motivo ?? 'sin motivo')})`;
    // Aplicada al reintentar (#302): conserva el motivo del conflicto que tuvo
    if (op.reintentada_en && op.motivo) return `Aplicada (estuvo en conflicto: ${escaparHTML(op.motivo)})`;
    return 'Aplicada';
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
        ? `<label>Aplicar en
               <select name="destino">
                   <option value="">Elija una mesa u orden</option>
                   ${gruposHTML}
               </select>
           </label>
           <button type="submit" class="btn-add" value="destino">Aplicar en otra mesa u orden</button>
           <p class="ayuda-sin-conexion">En otra orden, lo de la caja se agrega en líneas nuevas: revise antes
               que no se haya pedido dos veces.</p>`
        : '';
    return `<form class="form-reintentar" data-grupo="${Number(indice)}">
        <button type="submit" class="btn-add" value="reintentar">Reintentar</button>
        ${destinoHTML}
    </form>`;
}

function avisosComoHTML(op) {
    const avisos = op.avisos ?? [];
    if (avisos.length === 0) return '—';
    return avisos
        .map(
            (a) =>
                `<span class="aviso-sin-conexion">${escaparHTML(a.codigo)}</span>` +
                (explicar(a.codigo) ? `: ${escaparHTML(explicar(a.codigo))}` : '')
        )
        .join('<br>');
}

function grupoHTML(grupo, { nombres, destinos }, indice) {
    const filasHTML = grupo.operaciones
        .map((op) => {
            const estadoHTML = estadoComoHTML(op);
            const avisosHTML = avisosComoHTML(op);
            return `<tr>
                <td>${escaparHTML(fechaHora(op.ocurrio_en))}</td>
                <td>${escaparHTML(describirOperacion(op, nombres))}</td>
                <td>${estadoHTML}</td>
                <td>${avisosHTML}</td>
                <td>${escaparHTML(op.lote.sesion?.nombre ?? '—')}</td>
            </tr>`;
        })
        .join('');
    const etiquetaHTML = grupo.bloquea_cierre
        ? '<span class="etiqueta-sin-conexion bloquea">No deja cerrar el día</span>'
        : grupo.conflictos > 0
          ? '<span class="etiqueta-sin-conexion">Conflicto</span>'
          : '';
    const dia = grupo.operaciones[0]?.lote.jornada?.fecha;
    const pendientes = idsPendientes(grupo);
    // Las operaciones de una orden se reintentan juntas: una línea por reintento
    const reintentosHTML = [...new Set(grupo.operaciones.map(textoDeReintento).filter(Boolean))]
        .map((texto) => `<p class="resolucion-sin-conexion">${escaparHTML(texto)}</p>`)
        .join('');
    const reintentarHTML = reintentoHTML(grupo, destinos, indice);
    const resueltas = grupo.operaciones.filter((o) => o.resuelta_en);
    const resolucionHTML = resueltas.length
        ? resueltas
              .filter((o, i, lista) => lista.findIndex((x) => x.resuelta_en === o.resuelta_en) === i)
              .map(
                  (o) =>
                      `<p class="resolucion-sin-conexion">Resuelta por ${escaparHTML(o.resuelta_por?.nombre ?? '—')} ` +
                      `el ${escaparHTML(fechaHora(o.resuelta_en))}: "${escaparHTML(o.nota_resolucion)}"</p>`
              )
              .join('')
        : '';
    const accion = grupo.conflictos ? 'Resolver sin aplicar' : 'Marcar como revisada';
    const formHTML = pendientes.length
        ? `<form class="form-resolver" data-grupo="${Number(indice)}">
               <textarea name="nota" aria-label="Qué se hizo" maxlength="255" required
                   placeholder="Qué se hizo (por ejemplo: se cobró en la orden 120 desde la caja)"></textarea>
               <button type="submit" class="btn-add">${escaparHTML(accion)} (${Number(pendientes.length)})</button>
           </form>`
        : '';
    return `<article class="orden-sin-conexion${grupo.bloquea_cierre ? ' bloquea' : ''}">
        <h2>${escaparHTML(tituloDeOrden(grupo))} ${etiquetaHTML}</h2>
        <p class="ayuda-sin-conexion">Día ${escaparHTML(fechaCorta(dia))} · subido desde ${escaparHTML(
            grupo.operaciones[0]?.lote.dispositivo ?? 'la caja'
        )}</p>
        <div class="tabla-sin-conexion-contenedor">
            <table class="tabla-sin-conexion">
                <thead><tr><th>Hora</th><th>Qué registró la caja</th><th>Estado</th><th>Avisos</th><th>Sesión</th></tr></thead>
                <tbody>${filasHTML}</tbody>
            </table>
        </div>
        ${reintentosHTML}
        ${resolucionHTML}
        ${reintentarHTML}
        ${formHTML}
    </article>`;
}

let ultimo = null;

function mostrarHecho(mensaje) {
    $('sin-conexion-hecho').textContent = mensaje;
    $('sin-conexion-hecho').hidden = !mensaje;
}

function mostrarError(mensaje) {
    $('sin-conexion-error').textContent = mensaje;
    $('sin-conexion-error').hidden = !mensaje;
}

function pintar(datos) {
    ultimo = datos;
    const { conflictos, avisos } = datos.pendientes;
    const bloquean = datos.ordenes.filter((g) => g.bloquea_cierre).length;
    $('sin-conexion-resumen').textContent =
        `Pendiente: ${plural(conflictos, 'conflicto', 'conflictos')} y ${plural(avisos, 'aviso', 'avisos')} sin revisar.` +
        (bloquean ? ` ${plural(bloquean, 'orden no deja', 'órdenes no dejan')} cerrar el día.` : '') +
        (datos.hay_mas ? ' La lista muestra solo las primeras.' : '');
    if (datos.ordenes.length === 0) {
        $('sin-conexion-lista').textContent =
            datos.estado === 'resueltas' ? 'Todavía no se resolvió nada.' : 'No hay nada pendiente de revisar.';
        return;
    }
    $('sin-conexion-lista').innerHTML = datos.ordenes.map((g, i) => grupoHTML(g, datos, i)).join('');
}

async function cargar() {
    mostrarError('');
    const estado = $('sin-conexion-estado').value;
    const res = await authFetch(`/sin-conexion/revision?estado=${encodeURIComponent(estado)}`);
    const cuerpo = await res.json().catch(() => ({}));
    if (!res.ok) {
        mostrarError(cuerpo.message || 'No se pudo cargar la revisión.');
        return;
    }
    pintar(cuerpo);
}

async function reintentar(form, conDestino) {
    const grupo = ultimo?.ordenes[Number(form.dataset.grupo)];
    if (!grupo) return;
    let cuerpo;
    try {
        cuerpo = armarReintento(grupo, conDestino ? form.elements.destino.value : null);
    } catch (error) {
        mostrarError(error.message);
        return;
    }
    const botones = form.querySelectorAll('button');
    for (const boton of botones) boton.disabled = true;
    try {
        const res = await authFetch('/sin-conexion/revision/reintentar', {
            method: 'POST',
            body: JSON.stringify(cuerpo)
        });
        const respuesta = await res.json().catch(() => ({}));
        // Cargar primero: la lista nueva borra los mensajes de antes
        if (res.ok || res.status === 409) await cargar();
        if (!res.ok) mostrarError(respuesta.message || 'No se pudo reintentar.');
        else if (respuesta.estado === 'CONFLICTO') mostrarError(mensajeDeReintento(respuesta));
        else mostrarHecho(mensajeDeReintento(respuesta));
    } finally {
        for (const boton of botones) boton.disabled = false;
    }
}

function enviar(e) {
    const form = e.target;
    if (!form.matches('.form-resolver, .form-reintentar')) return;
    e.preventDefault();
    mostrarError('');
    mostrarHecho('');
    if (form.matches('.form-reintentar')) reintentar(form, e.submitter?.value === 'destino');
    else resolver(form);
}

async function resolver(form) {
    const grupo = ultimo?.ordenes[Number(form.dataset.grupo)];
    if (!grupo) return;
    let cuerpo;
    try {
        cuerpo = armarResolucion(grupo, form.elements.nota.value);
    } catch (error) {
        mostrarError(error.message);
        return;
    }
    const boton = form.querySelector('button');
    boton.disabled = true;
    try {
        const res = await authFetch('/sin-conexion/revision/resolver', {
            method: 'POST',
            body: JSON.stringify(cuerpo)
        });
        const respuesta = await res.json().catch(() => ({}));
        if (!res.ok) {
            mostrarError(respuesta.message || 'No se pudo resolver.');
            if (res.status === 409) await cargar();
            return;
        }
        await cargar();
    } finally {
        boton.disabled = false;
    }
}

function recargar() {
    mostrarHecho('');
    return cargar();
}

export function initAdminSinConexion() {
    $('sin-conexion-estado').addEventListener('change', recargar);
    $('sin-conexion-recargar').addEventListener('click', recargar);
    $('sin-conexion-lista').addEventListener('submit', enviar);
    cargar();
}
