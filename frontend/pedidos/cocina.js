import { escaparHTML } from '../js/utils.js';
import {
    comandasDe,
    conContadores,
    lineasParaMover,
    minutosEspera,
    moverComanda,
    nivelEspera,
    nombreMesa,
    PASOS,
    pasoInverso,
    peticionDe,
    textoHecho,
    textoMinutos,
    textoResultado,
    totalesPorProducto,
    ZONAS
} from './logica.js';
import { atributo, cabeceraHTML, conservarFoco, cuentaHTML, marcarPestanas } from './partes.js';

const VIGENCIA_DESHACER = 5000;
const DURACION_FALLO = 12_000;
// "Totales" se abre desde "Por hacer" y deja marcada esa pestaña, como en el diseño
const PESTANA_DE = { hacer: 'hacer', totales: 'hacer', haciendo: 'haciendo', listos: 'listos', cuenta: 'cuenta' };

// Pantallas de cocina y cafetería (RF-64, #406): una pestaña por estado, con un botón principal por comanda.
// ctx: raiz, pestanas, sesion(), pausar(), reanudar(retardo), redibujar(), avisar(texto, ms),
// manejarError(error, actual), pedirApi(ruta, opciones), hayVersion(), actualizarVersion(), elegirZona(zona), salir()
export function crearCocina(ctx) {
    const { raiz, pestanas } = ctx;

    function iniciar(actual) {
        actual.cocina = {
            pantalla: 'hacer',
            lineas: [],
            ocupado: false,
            // Qué botón muestra que está trabajando
            trabajando: null,
            // Lo último que se movió, mientras se puede deshacer: { titulo, texto, paso, lineas }
            deshacer: null,
            htmlAnterior: null
        };
    }

    function limpiar() {
        raiz.replaceChildren();
        pestanas.hidden = true;
    }

    // Al cerrarse el día o al pasar a las mesas
    function ocultar(actual) {
        if (actual?.cocina) Object.assign(actual.cocina, { lineas: [], deshacer: null, htmlAnterior: null });
        limpiar();
    }

    async function consultar(actual, pedirConsulta, vigente) {
        const { dia_abierto: abierto, comandas } = await pedirConsulta(`/comandas?zona=${actual.zona}`);
        if (vigente() && abierto) {
            actual.cocina.lineas = comandas.filter(({ producto }) => producto.zona === actual.zona);
        }
        return abierto;
    }

    // ---- Dibujo -------------------------------------------------------------------------

    const clave = (accion, id) => `${accion}-${id}`;

    function estadoBotonHTML(actual, accion, id) {
        const { trabajando, ocupado } = actual.cocina;
        if (trabajando === clave(accion, id)) return 'aria-busy="true"';
        return atributo(actual.bloqueada || ocupado, 'disabled');
    }

    const comentarioHTML = ({ comentario }) => (comentario ? `<small>${escaparHTML(comentario)}</small>` : '');

    function tarjetaHTML({ mesa, pagada }, { esperaHTML, clase, cuerpoHTML }) {
        const titulo = pagada ? `${nombreMesa(mesa)} · Pagada` : nombreMesa(mesa);
        return `<article class="${escaparHTML(clase)}">
            <header>
                <h3>${escaparHTML(titulo)}</h3>
                ${esperaHTML}
            </header>
            ${cuerpoHTML}
        </article>`;
    }

    function etiquetaEsperaHTML(hora) {
        const minutos = minutosEspera(hora);
        return `<p class="cocinaEspera" data-nivel="${escaparHTML(nivelEspera(minutos))}">${escaparHTML(textoMinutos(minutos))}</p>`;
    }

    function botonComandaHTML(actual, { id, mesa }, accion, texto, clase) {
        const estadoHTML = estadoBotonHTML(actual, accion, id);
        return `<button type="button" class="${escaparHTML(clase)}" data-accion="${escaparHTML(accion)}" data-id="${Number(id)}"
            aria-label="${escaparHTML(`${texto}: ${nombreMesa(mesa)}`)}" ${estadoHTML}>${escaparHTML(texto)}</button>`;
    }

    const listaHTML = (lineas, estado) => {
        const lineasHTML = lineas
            .map((linea) => {
                const notaHTML = comentarioHTML(linea);
                return `<li>${escaparHTML(linea[estado])} × ${escaparHTML(linea.producto.nombre)}${notaHTML}</li>`;
            })
            .join('');
        return `<ul>${lineasHTML}</ul>`;
    };

    const comandasHTML = (tarjetas, vacio) => {
        const contenidoHTML = tarjetas.join('');
        return contenidoHTML
            ? `<div class="cocinaComandas">${contenidoHTML}</div>`
            : `<p class="meseroVacio">${escaparHTML(vacio)}</p>`;
    };

    function hacerHTML(actual) {
        const tarjetas = comandasDe(actual.cocina.lineas, 'hacer').map((comanda) =>
            tarjetaHTML(comanda, {
                clase: 'cocinaComanda cocinaPorHacer',
                esperaHTML: etiquetaEsperaHTML(comanda.hora),
                cuerpoHTML:
                    listaHTML(comanda.lineas, 'pendiente') +
                    botonComandaHTML(actual, comanda, 'empezar', 'Empezar', 'btn-primary')
            })
        );
        const totalesHTML = '<button type="button" class="cocinaTotales" data-accion="totales">Totales</button>';
        return `${cabeceraHTML('Por hacer', `${ZONAS[actual.zona]} · lo más antiguo arriba`, totalesHTML)}
            ${comandasHTML(tarjetas, 'No hay nada por hacer. Los pedidos nuevos aparecen aquí.')}`;
    }

    // Una línea puede tener unidades listas y otras que no: son dos renglones, y solo se toca lo que falta
    function renglonesHTML(actual, linea) {
        const nombreHTML = escaparHTML(linea.producto.nombre);
        const notaHTML = comentarioHTML(linea);
        const salioHTML = linea.listo
            ? `<li class="cocinaPlato" data-listo><span aria-hidden="true">✓</span>
                <div>${escaparHTML(linea.listo)} × ${nombreHTML} <span class="cocinaSoloLector">listo</span>${notaHTML}</div></li>`
            : '';
        const estadoHTML = estadoBotonHTML(actual, 'plato', linea.id);
        const faltaHTML = linea.preparando
            ? `<li><button type="button" class="cocinaPlato" data-accion="plato" data-id="${Number(linea.id)}" ${estadoHTML}>
                <span aria-hidden="true"></span>
                <div><span class="cocinaSoloLector">Marcar listo:</span> ${escaparHTML(linea.preparando)} × ${nombreHTML}${notaHTML}</div>
            </button></li>`
            : '';
        return salioHTML + faltaHTML;
    }

    function haciendoHTML(actual) {
        const tarjetas = comandasDe(actual.cocina.lineas, 'haciendo').map((comanda) => {
            const platosHTML = comanda.lineas.map((linea) => renglonesHTML(actual, linea)).join('');
            return tarjetaHTML(comanda, {
                clase: 'cocinaComanda',
                esperaHTML: etiquetaEsperaHTML(comanda.hora),
                cuerpoHTML: `<ul>${platosHTML}</ul>${botonComandaHTML(actual, comanda, 'listo', 'Todo listo', 'btn-primary cocinaListo')}`
            });
        });
        return `${cabeceraHTML('Haciendo', 'Toca cada producto cuando salga')}
            ${comandasHTML(tarjetas, 'No hay nada en preparación.')}`;
    }

    function listosHTML(actual) {
        const tarjetas = comandasDe(actual.cocina.lineas, 'listos').map((comanda) => {
            const minutos = minutosEspera(comanda.hora);
            const texto = minutos ? `pedido hace ${textoMinutos(minutos)}` : 'recién pedido';
            return tarjetaHTML(comanda, {
                clase: 'cocinaComanda cocinaLista',
                esperaHTML: `<p>${escaparHTML(texto)}</p>`,
                cuerpoHTML:
                    listaHTML(comanda.lineas, 'listo') +
                    `<div class="cocinaPar">
                        ${botonComandaHTML(actual, comanda, 'volver', 'Volver a Haciendo', 'btn-secondary')}
                        ${botonComandaHTML(actual, comanda, 'entregar', 'Marcar entregado', 'btn-primary cocinaListo')}
                    </div>`
            });
        });
        const pieHTML = tarjetas.length
            ? '<p class="meseroDetalle cocinaPie">Si el mesero lo entrega, también desaparece de aquí.</p>'
            : '';
        return `${cabeceraHTML('Listos', 'Márcalos cuando lleguen a la mesa')}
            ${comandasHTML(tarjetas, 'No hay nada por entregar.')}${pieHTML}`;
    }

    function totalesHTML(actual) {
        const filasHTML = totalesPorProducto(actual.cocina.lineas)
            .map(({ nombre, cantidad: total, mesas }) => {
                // Una línea por mesa y nota, para que se vea de quién es cada una
                const partesHTML = mesas
                    .map(({ mesa, comentario, cantidad }) => {
                        const notaHTML = comentario ? ` · <em>${escaparHTML(comentario)}</em>` : '';
                        return `<span><b>${escaparHTML(cantidad)}</b> para ${escaparHTML(mesa)}${notaHTML}</span>`;
                    })
                    .join('');
                return `<li>
                    <strong>${escaparHTML(total)}×</strong>
                    <div><h3>${escaparHTML(nombre)}</h3><p>${partesHTML}</p></div>
                </li>`;
            })
            .join('');
        const contenidoHTML = filasHTML
            ? `<ul class="cocinaSumas">${filasHTML}</ul>`
            : '<p class="meseroVacio">No hay nada por hacer.</p>';
        const cabecera = cabeceraHTML('Totales', 'Por hacer y haciendo, de todas las mesas', '', {
            accion: 'hacer',
            nombre: 'Volver a Por hacer'
        });
        return `${cabecera}${contenidoHTML}`;
    }

    const PANTALLAS = {
        hacer: hacerHTML,
        haciendo: haciendoHTML,
        listos: listosHTML,
        totales: totalesHTML,
        cuenta: (actual) => cuentaHTML(actual, { hayVersion: ctx.hayVersion(), frenada: actual.cocina.ocupado })
    };

    function deshacerHTML(actual) {
        const { deshacer, ocupado, pantalla } = actual.cocina;
        if (!deshacer || pantalla === 'cuenta') return '';
        return `<div class="meseroDeshacer">
            <p role="status">${escaparHTML(deshacer.texto)}</p>
            <button type="button" data-accion="deshacer" ${atributo(ocupado || actual.bloqueada, 'disabled')}>Deshacer</button>
        </div>`;
    }

    function dibujarPestanas(actual) {
        const { lineas, pantalla } = actual.cocina;
        const conCuenta = (texto, pestana) => {
            const cuantas = comandasDe(lineas, pestana).length;
            return cuantas ? `${texto} · ${cuantas}` : texto;
        };
        pestanas.hidden = false;
        marcarPestanas(
            pestanas,
            {
                hacer: conCuenta('Por hacer', 'hacer'),
                haciendo: conCuenta('Haciendo', 'haciendo'),
                listos: conCuenta('Listos', 'listos'),
                cuenta: 'Cuenta'
            },
            PESTANA_DE[pantalla],
            ctx.hayVersion()
        );
    }

    function dibujar(actual) {
        const c = actual.cocina;
        dibujarPestanas(actual);
        // Hasta la primera respuesta no se dice "no hay nada". Cuenta no espera: ahí está Cerrar sesión
        if (!actual.cargada && c.pantalla !== 'cuenta') return;
        const pantallaHTML = PANTALLAS[c.pantalla](actual);
        const avisoHTML = deshacerHTML(actual);
        const contenidoHTML = pantallaHTML + avisoHTML;
        if (contenidoHTML === c.htmlAnterior) return;
        conservarFoco(raiz, () => {
            raiz.innerHTML = contenidoHTML;
        });
        c.htmlAnterior = contenidoHTML;
    }

    // ---- Acciones -----------------------------------------------------------------------

    function irA(actual, pantalla) {
        const c = actual.cocina;
        if (c.pantalla === pantalla) return;
        Object.assign(c, { pantalla, htmlAnterior: null });
        raiz.replaceChildren();
        globalThis.scrollTo?.(0, 0);
        ctx.redibujar();
    }

    // Empezar, marcar listo (un plato o la comanda entera), entregar, volver y deshacer son la misma operación con otras líneas.
    // `lineas` sale de lo que se ve al tocar: si otra persona se adelantó, el servidor no lo mueve dos veces.
    async function mover(actual, { titulo, lineas, paso, trabajando = null }) {
        const c = actual.cocina;
        if (!lineas.length) return;
        Object.assign(c, { ocupado: true, trabajando, deshacer: null });
        ctx.pausar();
        ctx.redibujar();
        try {
            const resultado = await moverComanda(
                lineas,
                paso,
                (linea) => {
                    const { ruta, datos } = peticionDe(paso, linea);
                    return ctx.pedirApi(ruta, { token: actual.token, datos });
                },
                () => ctx.sesion() === actual
            );
            if (ctx.sesion() !== actual) return;
            c.lineas = conContadores(c.lineas, resultado.contadores);
            if (paso.hecho && resultado.hechas.length) ofrecerDeshacer(actual, titulo, paso, resultado);
            ctx.avisar(textoResultado(titulo, resultado, paso.textos), DURACION_FALLO);
            if (resultado.corte) ctx.manejarError(resultado.corte, actual);
        } finally {
            Object.assign(c, { ocupado: false, trabajando: null });
            if (ctx.sesion() === actual) {
                ctx.redibujar();
                ctx.reanudar(0);
            }
        }
    }

    function ofrecerDeshacer(actual, titulo, paso, { hechas, contadores }) {
        const c = actual.cocina;
        const deshacer = {
            titulo,
            texto: textoHecho(titulo, paso, hechas),
            paso: pasoInverso(paso),
            // Solo lo que movió esta persona, con los contadores que dejó
            lineas: hechas.map((linea) => ({ ...linea, antes: contadores.get(linea.id) }))
        };
        c.deshacer = deshacer;
        setTimeout(() => {
            if (ctx.sesion() !== actual || c.deshacer !== deshacer) return;
            c.deshacer = null;
            ctx.redibujar();
        }, VIGENCIA_DESHACER);
    }

    function moverTarjeta(actual, pestana, accion, id) {
        const comanda = comandasDe(actual.cocina.lineas, pestana).find((tarjeta) => tarjeta.id === id);
        if (!comanda) return;
        const paso = PASOS[accion];
        mover(actual, {
            titulo: nombreMesa(comanda.mesa),
            lineas: lineasParaMover(comanda.lineas, paso),
            paso,
            trabajando: clave(accion, id)
        });
    }

    const ACCIONES = {
        hacer: (actual) => irA(actual, 'hacer'),
        haciendo: (actual) => irA(actual, 'haciendo'),
        listos: (actual) => irA(actual, 'listos'),
        cuenta: (actual) => irA(actual, 'cuenta'),
        totales: (actual) => irA(actual, 'totales'),
        empezar: (actual, { id }) => moverTarjeta(actual, 'hacer', 'empezar', id),
        listo: (actual, { id }) => moverTarjeta(actual, 'haciendo', 'listo', id),
        entregar: (actual, { id }) => moverTarjeta(actual, 'listos', 'entregar', id),
        volver: (actual, { id }) => moverTarjeta(actual, 'listos', 'volver', id),
        plato(actual, { id }) {
            const linea = actual.cocina.lineas.find((item) => item.id === id);
            if (!linea) return;
            mover(actual, {
                titulo: nombreMesa(linea.mesa),
                lineas: lineasParaMover([linea], PASOS.listo),
                paso: PASOS.listo,
                trabajando: clave('plato', id)
            });
        },
        deshacer(actual) {
            const { deshacer } = actual.cocina;
            if (deshacer) mover(actual, deshacer);
        },
        pantalla: (_actual, { boton }) => ctx.elegirZona(boton.dataset.id),
        version: () => ctx.actualizarVersion(),
        salir: () => ctx.salir()
    };

    function alPulsar(evento) {
        const boton = evento.target.closest('button[data-accion]');
        const actual = ctx.sesion();
        if (!boton || boton.disabled || boton.getAttribute('aria-busy') === 'true' || !actual?.cocina) return;
        // Un doble toque no puede empezar dos comandas: al irse la primera, la siguiente queda bajo el dedo
        if (evento.detail > 1) return;
        ACCIONES[boton.dataset.accion]?.(actual, { id: Number(boton.dataset.id), boton });
    }
    for (const contenedor of [raiz, pestanas]) contenedor.addEventListener('click', alPulsar);

    return { iniciar, consultar, dibujar, ocultar, limpiar };
}
