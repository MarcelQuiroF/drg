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

let MESA_ID_ORIGEN = null;
let ORDEN_ID = null;
let LINEAS = [];
// Por zona: lo elegido (id de línea → unidades) y la clave de la impresión en curso
const seleccion = {};
const claves = {};
const clavesDesmarcar = new Map();

export const cargarImpresionPage = (ordenId, mesaId) => {
    MESA_ID_ORIGEN = mesaId;
    ORDEN_ID = ordenId;
    cargarHTML('../html/imprimir-comanda.html', () => initImpresion());
};

// Solo para el papel de la comanda: la pantalla usa textoFechaHora (#428)
const formatoHora = (fecha) =>
    new Date(fecha).toLocaleString('es-BO', { timeZone: ZONA_HORARIA, dateStyle: 'short', timeStyle: 'short' });

const initImpresion = async () => {
    document.getElementById('btn-volver-productos')?.addEventListener('click', () => {
        cargarProductosPage(MESA_ID_ORIGEN);
    });
    for (const { zona, id } of ZONAS) {
        const boton = document.getElementById(`btn-print-${id}`);
        boton?.addEventListener('click', () => trabajando(boton, () => imprimir([zona])));
    }
    const todo = document.getElementById('btn-print-todo');
    todo?.addEventListener('click', () => trabajando(todo, () => imprimir(ZONAS.map((z) => z.zona))));

    try {
        const resOrden = await authFetch(`/ordenes/${ORDEN_ID}`);
        if (resOrden.ok) {
            const orden = await resOrden.json();
            // La pantalla dice "Mesa 1" (#521); el papel no cambia y sigue con el nombre
            document.querySelector('.lbl-mesa-pantalla').textContent = textoMesa(orden.Mesa, '???');
            document.querySelectorAll('.lbl-mesa').forEach((el) => (el.textContent = orden.Mesa?.nombre ?? '???'));
            document.querySelectorAll('.lbl-orden').forEach((el) => (el.textContent = `#${orden.id}`));
        }
    } catch (error) {
        console.error(error);
    }
    await recargar();
};

// Vuelve a pedir lo impreso y lo pendiente. Lo elegido vuelve a ser "todo lo que falta".
const recargar = async () => {
    try {
        const res = await authFetch(`/ordenes/${ORDEN_ID}/impresiones`);
        if (!res.ok) {
            mostrarNotificacion('Error', 'No se pudo cargar lo impreso de la orden.');
            return;
        }
        const datos = await res.json();
        LINEAS = datos.lineas;
        for (const { zona } of ZONAS) {
            seleccion[zona] = Object.fromEntries(lineasDeZona(LINEAS, zona).map((l) => [l.id, l.pendiente]));
            claves[zona] = null;
        }
        clavesDesmarcar.clear(); // lo impreso cambió: un desmarcado nuevo es otro pedido
        dibujar(datos.impresiones);
    } catch (error) {
        console.error(error);
        mostrarNotificacion('Sin conexión', 'No se pudo cargar lo impreso de la orden.');
    }
};

const dibujar = (impresiones) => {
    document.querySelectorAll('.fecha-hora').forEach((el) => (el.textContent = formatoHora(new Date())));
    for (const { zona, id } of ZONAS) {
        dibujarSeleccion(zona, id);
        dibujarTicket(zona, id, lineasElegidas(zona));
        apagarSiNoFalta(`btn-print-${id}`, lineasDeZona(LINEAS, zona));
    }
    apagarSiNoFalta('btn-print-todo', LINEAS);
    const ayuda = document.getElementById('ayuda-impresion');
    if (ayuda) ayuda.textContent = textoAyuda(LINEAS);
    dibujarHistorial(impresiones);
};

const apagarSiNoFalta = (idBoton, lineas) => {
    const boton = document.getElementById(idBoton);
    if (boton) boton.disabled = pendienteDe(lineas) === 0;
};

const lineasElegidas = (zona) =>
    lineasDeZona(LINEAS, zona)
        .map((l) => ({ ...l, cantidad: Number(seleccion[zona][l.id]) || 0 }))
        .filter((l) => l.cantidad > 0);

const nombreConComentario = (l) => (l.comentario ? `${l.nombre} (${l.comentario})` : l.nombre);

function dibujarSeleccion(zona, id) {
    const lista = document.getElementById(`seleccion-${id}`);
    if (!lista) return;
    lista.replaceChildren();
    const lineas = lineasDeZona(LINEAS, zona);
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
            seleccion[zona][linea.id] += suma;
            claves[zona] = null; // otra selección es otra impresión
            pintar();
            dibujarTicket(zona, id, lineasElegidas(zona));
        });
        return b;
    };
    const menos = boton('fa-minus', 'menos', -1);
    const mas = boton('fa-plus', 'más', 1);
    const pintar = () => {
        const paso = pasoDeLinea(linea, seleccion[zona][linea.id]);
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

// Manda un POST con su clave. Devuelve el cuerpo si salió bien, o null (ya avisó a la persona).
async function enviar(ruta, cuerpo) {
    let res;
    try {
        res = await authFetch(ruta, { method: 'POST', body: JSON.stringify(cuerpo) });
    } catch (error) {
        console.error(error);
        // La clave se guarda: el reintento no duplica aunque el servidor sí la haya recibido
        mostrarNotificacion('Sin conexión', 'No se pudo registrar. Vuelve a intentar: no se va a duplicar.');
        return null;
    }
    const datos = await res.json().catch(() => ({}));
    if (res.ok) return datos;
    mostrarNotificacion('No se imprimió', mensajeDeError(datos));
    if (res.status === 400 || res.status === 409) await recargar();
    return null;
}

// Registra en el historial lo elegido de cada zona y, si todo salió bien, abre el diálogo de impresión
async function imprimir(zonas) {
    const cuerpos = [];
    for (const zona of zonas) {
        const elegidas = lineasElegidas(zona);
        // "Imprimir todo" salta la zona sin nada elegido; una zona sola avisa (RF-15)
        if (zonas.length > 1 && elegidas.length === 0) continue;
        try {
            claves[zona] ??= generarClave();
            cuerpos.push(armarImpresion({ clave: claves[zona], zona, lineas: LINEAS, seleccion: seleccion[zona] }));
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
    for (const cuerpo of cuerpos) {
        const datos = await enviar(`/ordenes/${ORDEN_ID}/impresiones`, cuerpo);
        if (!datos) return;
        impresas.push(datos.impresion);
    }

    // El papel sale con lo que guardó el servidor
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
    await recargar();
}

async function desmarcar(linea) {
    if (!clavesDesmarcar.has(linea.id)) clavesDesmarcar.set(linea.id, generarClave());
    const datos = await enviar(
        `/ordenes/${ORDEN_ID}/impresiones/desmarcar`,
        armarDesmarcado({ clave: clavesDesmarcar.get(linea.id), linea })
    );
    if (!datos) return;
    clavesDesmarcar.delete(linea.id);
    await recargar();
}
