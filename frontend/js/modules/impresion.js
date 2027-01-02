import { authFetch } from '../api.js';
import {
    cargarHTML,
    mostrarNotificacion,
    textoCantidad,
    textoFechaHora,
    trabajando,
    ZONA_HORARIA,
    textoMesa
} from '../utils.js';
import { generarClave } from '../puntos.js';
import {
    ZONAS,
    armarDesmarcado,
    armarImpresion,
    lineasDeZona,
    mensajeDeError,
    nombreDeZona,
    pasoDeLinea,
    pendienteDe,
    textoAyuda,
    textoSalidas,
    textoTipo
} from '../comanda.js';
import { cargarProductosPage } from './productos.js';

// Imprimir la comanda por zona con historial (#293, RF-15). Se elige qué unidades imprimir de lo que
// falta; el servidor guarda la impresión ANTES de abrir el diálogo de impresión, con una clave (UUID)
// que se reusa si hay que reintentar (por ejemplo, si se cortó internet y la respuesta no llegó): así
// el historial no queda con la impresión dos veces. Lo impreso no se repite: para reimprimir, se desmarca.

// Lo que la pantalla sabe de una orden. Cada entrada estrena el suyo: lo que responde tarde de otra mesa queda en el
// de antes y no toca el de ahora (#575, como en productos.js)
const nuevaVisita = (ordenId, mesaId) => ({
    ordenId,
    mesaId,
    nombre: 'la mesa',
    lineas: [],
    historial: [],
    // Por zona: lo elegido (id de línea → unidades) y la clave de la impresión en curso
    seleccion: {},
    claves: {},
    clavesDesmarcar: new Map()
});
let VISITA = nuevaVisita(null, null);

// Falso si se pidió otra comanda o si ya se salió de la pantalla
const enPantalla = (visita) => VISITA === visita && Boolean(document.getElementById('historial-impresiones'));

export const cargarImpresionPage = (ordenId, mesaId) => {
    VISITA = nuevaVisita(ordenId, mesaId);
    cargarHTML('../html/imprimir-comanda.html', () => initImpresion());
};

// Solo para el papel de la comanda: la pantalla usa textoFechaHora (#428)
const formatoHora = (fecha) =>
    new Date(fecha).toLocaleString('es-BO', { timeZone: ZONA_HORARIA, dateStyle: 'short', timeStyle: 'short' });

const initImpresion = async () => {
    const visita = VISITA;
    document.getElementById('btn-volver-productos')?.addEventListener('click', () => {
        cargarProductosPage(visita.mesaId);
    });
    for (const { zona, id } of ZONAS) {
        const boton = document.getElementById(`btn-print-${id}`);
        boton?.addEventListener('click', () => trabajando(boton, () => imprimir([zona])));
    }
    const todo = document.getElementById('btn-print-todo');
    todo?.addEventListener('click', () => trabajando(todo, () => imprimir(ZONAS.map((z) => z.zona))));

    try {
        const resOrden = await authFetch(`/ordenes/${visita.ordenId}`);
        if (resOrden.ok) {
            const orden = await resOrden.json();
            if (visita !== VISITA) return;
            visita.nombre = textoMesa(orden.Mesa, 'la mesa');
            // La pantalla dice "Mesa 1" (#521); el papel no cambia y sigue con el nombre
            document.querySelector('.lbl-mesa-pantalla').textContent = textoMesa(orden.Mesa, '???');
            document.querySelectorAll('.lbl-mesa').forEach((el) => (el.textContent = orden.Mesa?.nombre ?? '???'));
            document.querySelectorAll('.lbl-orden').forEach((el) => (el.textContent = `#${orden.id}`));
        }
    } catch (error) {
        console.error(error);
    }
    await recargar(visita);
};

// Vuelve a pedir lo impreso y lo pendiente. Lo elegido vuelve a ser "todo lo que falta".
const recargar = async (visita) => {
    if (visita !== VISITA) return;
    try {
        const res = await authFetch(`/ordenes/${visita.ordenId}/impresiones`);
        if (visita !== VISITA) return;
        if (!res.ok) {
            mostrarNotificacion('Error', 'No se pudo cargar lo impreso de la orden.');
            return;
        }
        const datos = await res.json();
        if (visita !== VISITA) return;
        visita.lineas = datos.lineas;
        visita.historial = datos.impresiones;
        for (const { zona } of ZONAS) {
            visita.seleccion[zona] = Object.fromEntries(
                lineasDeZona(visita.lineas, zona).map((l) => [l.id, l.pendiente])
            );
            visita.claves[zona] = null;
        }
        visita.clavesDesmarcar.clear(); // lo impreso cambió: un desmarcado nuevo es otro pedido
        dibujar();
    } catch (error) {
        console.error(error);
        if (visita !== VISITA) return;
        mostrarNotificacion('Sin conexión', 'No se pudo cargar lo impreso de la orden.');
    }
};

// Anota lo que el servidor acaba de guardar, sin pedirlo de nuevo: con la red cortada no se podría. En esas zonas no
// queda nada elegido, para que el reintento de la que falló no imprima también lo que se había dejado sin elegir.
const anotarImpresas = (visita, impresiones) => {
    for (const impresion of impresiones) {
        for (const { linea, cantidad } of impresion.lineas) {
            const anotada = visita.lineas.find((l) => l.id === linea);
            if (!anotada) continue;
            anotada.cantidad_impresa += cantidad;
            anotada.pendiente = Math.max(0, anotada.pendiente - cantidad);
        }
        const { zona } = impresion;
        visita.seleccion[zona] = Object.fromEntries(lineasDeZona(visita.lineas, zona).map((l) => [l.id, 0]));
        visita.claves[zona] = null;
        visita.historial = [impresion, ...visita.historial];
    }
    visita.clavesDesmarcar.clear();
};

const dibujar = () => {
    const { lineas } = VISITA;
    document.querySelectorAll('.fecha-hora').forEach((el) => (el.textContent = formatoHora(new Date())));
    for (const { zona, id } of ZONAS) {
        dibujarSeleccion(zona, id);
        dibujarTicket(zona, id, lineasElegidas(zona));
        apagarSiNoFalta(`btn-print-${id}`, lineasDeZona(lineas, zona));
    }
    apagarSiNoFalta('btn-print-todo', lineas);
    const ayuda = document.getElementById('ayuda-impresion');
    if (ayuda) ayuda.textContent = textoAyuda(lineas);
    dibujarHistorial(VISITA.historial);
};

const apagarSiNoFalta = (idBoton, lineas) => {
    const boton = document.getElementById(idBoton);
    if (boton) boton.disabled = pendienteDe(lineas) === 0;
};

const lineasElegidas = (zona) =>
    lineasDeZona(VISITA.lineas, zona)
        .map((l) => ({ ...l, cantidad: Number(VISITA.seleccion[zona][l.id]) || 0 }))
        .filter((l) => l.cantidad > 0);

const nombreConComentario = (l) => (l.comentario ? `${l.nombre} (${l.comentario})` : l.nombre);

function dibujarSeleccion(zona, id) {
    const lista = document.getElementById(`seleccion-${id}`);
    if (!lista) return;
    lista.replaceChildren();
    const lineas = lineasDeZona(VISITA.lineas, zona);
    if (lineas.length === 0) {
        const li = document.createElement('li');
        li.textContent = 'Sin productos de esta zona.';
        lista.appendChild(li);
        return;
    }
    for (const linea of lineas) {
        const li = document.createElement('li');

        const producto = document.createElement('div');
        producto.className = 'producto-impresion';
        const nombre = document.createElement('span');
        nombre.textContent = textoCantidad(linea.cantidad, linea.nombre);
        producto.appendChild(nombre);
        // El comentario lo escribe el mesero (texto libre): va como texto, nunca como HTML (#23)
        if (linea.comentario) {
            const nota = document.createElement('small');
            nota.className = 'nota-impresion';
            nota.textContent = linea.comentario;
            producto.appendChild(nota);
        }
        li.appendChild(producto);

        if (linea.cantidad_impresa > 0) {
            const salidas = document.createElement('small');
            salidas.className = 'estado-impresion';
            salidas.textContent = linea.pendiente > 0 ? textoSalidas(linea.cantidad_impresa) : 'Ya impreso';
            producto.appendChild(salidas);
        }
        if (linea.pendiente > 0) li.appendChild(controlDeCantidad(zona, id, linea));
        if (linea.cantidad_impresa > 0) li.appendChild(botonDesmarcar(linea));
        lista.appendChild(li);
    }
}

// − «1 de 1» +. Cambia solo su texto y sus botones: volver a dibujar la lista perdería el foco del teclado.
function controlDeCantidad(zona, id, linea) {
    const grupo = document.createElement('div');
    grupo.className = 'paso-impresion';
    const valor = document.createElement('output');
    const boton = (icono, etiqueta, suma) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('aria-label', `Imprimir uno ${etiqueta} de ${nombreConComentario(linea)}`);
        const i = document.createElement('i');
        i.className = `fa-solid ${icono}`;
        i.setAttribute('aria-hidden', 'true');
        b.appendChild(i);
        b.addEventListener('click', () => {
            VISITA.seleccion[zona][linea.id] += suma;
            VISITA.claves[zona] = null; // otra selección es otra impresión
            pintar();
            dibujarTicket(zona, id, lineasElegidas(zona));
        });
        return b;
    };
    const menos = boton('fa-minus', 'menos', -1);
    const mas = boton('fa-plus', 'más', 1);
    const pintar = () => {
        const paso = pasoDeLinea(linea, VISITA.seleccion[zona][linea.id]);
        const conFoco = document.activeElement;
        valor.textContent = paso.texto;
        menos.disabled = !paso.menos;
        mas.disabled = !paso.mas;
        // En el tope, el botón usado se apaga: el foco pasa al otro
        if (conFoco === menos && menos.disabled) mas.focus();
        if (conFoco === mas && mas.disabled) menos.focus();
    };
    pintar();
    grupo.append(menos, valor, mas);
    return grupo;
}

function botonDesmarcar(linea) {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'btn-desmarcar';
    boton.textContent = 'Desmarcar';
    boton.setAttribute('aria-label', `Desmarcar ${nombreConComentario(linea)}`);
    boton.title = 'Vuelve a dejar pendiente lo impreso de este producto, para reimprimirlo';
    boton.addEventListener('click', () => trabajando(boton, () => desmarcar(linea)));
    return boton;
}

function dibujarTicket(zona, id, lineas) {
    const lista = document.getElementById(`lista-${id}`);
    if (!lista) return;
    lista.replaceChildren();
    if (lineas.length === 0) {
        const li = document.createElement('li');
        const vacio = document.createElement('i');
        vacio.textContent = 'Nada para imprimir';
        li.appendChild(vacio);
        lista.appendChild(li);
        return;
    }
    for (const linea of lineas) {
        const li = document.createElement('li');
        const div = document.createElement('div');
        const cantidad = document.createElement('span');
        cantidad.className = 'ticket-cant';
        cantidad.textContent = `${linea.cantidad} x`;
        const nombre = document.createElement('span');
        nombre.textContent = linea.nombre;
        div.append(cantidad, nombre);
        // El comentario lo escribe el mesero (texto libre): va como texto, nunca como HTML (#23)
        if (linea.comentario) {
            const comentario = document.createElement('small');
            comentario.textContent = `(${linea.comentario})`;
            div.append(document.createElement('br'), comentario);
        }
        li.appendChild(div);
        lista.appendChild(li);
    }
}

function dibujarHistorial(impresiones) {
    const lista = document.getElementById('historial-impresiones');
    if (!lista) return;
    lista.replaceChildren();
    if (impresiones.length === 0) {
        const li = document.createElement('li');
        li.textContent = 'Todavía no se imprimió nada de esta orden.';
        lista.appendChild(li);
        return;
    }
    for (const imp of impresiones) {
        const li = document.createElement('li');
        const detalle = imp.lineas.map((l) => textoCantidad(l.cantidad, l.nombre)).join(', ');
        const zona = ZONAS.find((z) => z.zona === imp.zona)?.titulo ?? imp.zona;
        li.textContent = `${textoFechaHora(imp.ocurrio_en)} · ${textoTipo(imp.tipo)} · ${zona} · ${imp.empleado?.nombre ?? ''}: ${detalle}`;
        lista.appendChild(li);
    }
}

// Manda un POST con su clave. Devuelve lo que guardó el servidor o por qué no salió. `incierto`: no se sabe si lo
// guardó, así que la clave se conserva y el reintento no lo duplica.
async function enviar(ruta, cuerpo) {
    const sinRespuesta = {
        incierto: true,
        titulo: 'Sin conexión',
        motivo: 'No se pudo registrar. Vuelve a intentar: no se va a duplicar.'
    };
    let res;
    try {
        res = await authFetch(ruta, { method: 'POST', body: JSON.stringify(cuerpo) });
    } catch (error) {
        console.error(error);
        return sinRespuesta;
    }
    const datos = await res.json().catch(() => ({}));
    if (res.ok) return datos.impresion ? { impresion: datos.impresion } : sinRespuesta;
    const incierto = res.status !== 400 && res.status !== 409;
    return { incierto, titulo: 'No se imprimió', motivo: mensajeDeError(datos) };
}

// Registra en el historial lo elegido de cada zona y abre el diálogo de impresión con las que se guardaron. Lo que
// queda registrado tiene que salir en papel, aunque la otra zona falle (#575).
async function imprimir(zonas) {
    const visita = VISITA;
    const cuerpos = [];
    for (const zona of zonas) {
        const elegidas = lineasElegidas(zona);
        // "Imprimir todo" salta la zona sin nada elegido; una zona sola avisa (RF-15)
        if (zonas.length > 1 && elegidas.length === 0) continue;
        try {
            visita.claves[zona] ??= generarClave();
            cuerpos.push(
                armarImpresion({
                    clave: visita.claves[zona],
                    zona,
                    lineas: visita.lineas,
                    seleccion: visita.seleccion[zona]
                })
            );
        } catch (error) {
            mostrarNotificacion('Revisa la comanda', error.message);
            return;
        }
    }
    if (cuerpos.length === 0) {
        mostrarNotificacion('Revisa la comanda', 'Elige al menos un producto para imprimir.');
        return;
    }

    const impresas = [];
    const fallas = [];
    for (const cuerpo of cuerpos) {
        // Fuera de la pantalla no hay papel que imprimir: no se registra nada más
        if (!enPantalla(visita)) break;
        const resultado = await enviar(`/ordenes/${visita.ordenId}/impresiones`, cuerpo);
        if (resultado.impresion) impresas.push(resultado.impresion);
        else fallas.push({ ...resultado, zona: cuerpo.zona });
    }

    if (!enPantalla(visita)) {
        mostrarNotificacion(
            `Aviso de ${visita.nombre}`,
            `La comanda de ${visita.nombre} no se imprimió porque se salió de la pantalla. Entra de nuevo a Imprimir: si ` +
                'dice "Ya impreso", toca Desmarcar y vuelve a imprimir.'
        );
        return;
    }

    if (impresas.length > 0) {
        imprimirPapel(impresas);
        anotarImpresas(visita, impresas);
    }
    // Sin saber qué guardó el servidor no se vuelve a pedir la lista: eso borraría la clave del reintento
    if (fallas.some((f) => f.incierto)) dibujar();
    else await recargar(visita);
    if (fallas.length > 0) avisarFallas(impresas, fallas);
}

// El papel sale con lo que guardó el servidor
function imprimirPapel(impresas) {
    for (const { zona, id } of ZONAS) {
        const impresion = impresas.find((i) => i.zona === zona);
        dibujarTicket(zona, id, impresion ? impresion.lineas : []);
    }
    document.body.classList.remove('print-cocina', 'print-cafeteria');
    if (impresas.length === 1) {
        document.body.classList.add(impresas[0].zona === 'COCINA' ? 'print-cocina' : 'print-cafeteria');
    }
    window.print();
    document.body.classList.remove('print-cocina', 'print-cafeteria');
}

function avisarFallas(impresas, fallas) {
    // Una sola zona y no salió nada: el motivo alcanza
    if (impresas.length === 0 && fallas.length === 1) {
        mostrarNotificacion(fallas[0].titulo, fallas[0].motivo);
        return;
    }
    const salieron = impresas.map((i) => `${nombreDeZona(i.zona)} sí salió.`);
    const faltan = fallas.map((f) => `${nombreDeZona(f.zona)} no salió: ${f.motivo}`);
    mostrarNotificacion(impresas.length > 0 ? 'No salió todo' : 'No se imprimió', [...salieron, ...faltan].join(' '));
}

async function desmarcar(linea) {
    const visita = VISITA;
    const claves = visita.clavesDesmarcar;
    if (!claves.has(linea.id)) claves.set(linea.id, generarClave());
    const resultado = await enviar(
        `/ordenes/${visita.ordenId}/impresiones/desmarcar`,
        armarDesmarcado({ clave: claves.get(linea.id), linea })
    );
    if (!resultado.impresion) {
        mostrarNotificacion(resultado.titulo, resultado.motivo);
        if (!resultado.incierto) await recargar(visita);
        return;
    }
    claves.delete(linea.id);
    await recargar(visita);
}
