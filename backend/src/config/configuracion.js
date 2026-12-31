'use strict';

// Catálogo de la configuración del local (#230, D2 del plan de #228, ADR-014). Es la única lista de las
// claves que el código conoce: por cada una, su grupo, su tipo, cómo se muestra, sus límites y el
// permiso que la cambia. Los valores no están aquí: viven en la tabla configuracion (los inserta la
// migración, porque en producción no se corre el seed) y se leen con configuracionService.leer.
//
// Una prueba comprueba que el catálogo y la base tienen las mismas claves
// (tests/configuracion/configuracion.test.js), como catalogoPermisos.test.js con los permisos.
//
// Los mínimos y máximos son límites técnicos contra errores de tipeo, no reglas del negocio: las
// reglas (30 min de tolerancia, 10 Bs la entrada) son los valores guardados, y las decide el dueño.
//
// `etiqueta` es la pregunta corta que se lee en la pantalla y en el historial, y `ayuda`, la línea que
// va debajo (#451). El historial guarda la clave, así que cambiar un texto no necesita migración.

const TIPOS = Object.freeze({ ENTERO: 'ENTERO', DINERO: 'DINERO', OPCION: 'OPCION' });

const GRUPOS = Object.freeze({ RESERVAS: 'reservas', COBRO: 'cobro', CIERRE: 'cierre', DRAGOMONEDAS: 'dragomonedas' });

// Un día en minutos: ninguna ventana de reservas tiene sentido más larga
const MAX_MINUTOS = 1440;

const minutos = (etiqueta, ayuda, regla) => ({
    grupo: GRUPOS.RESERVAS,
    tipo: TIPOS.ENTERO,
    etiqueta,
    ayuda,
    regla,
    unidad: 'min',
    minimo: 0,
    maximo: MAX_MINUTOS,
    permiso: 'configuracion.editar'
});

const CATALOGO = Object.freeze({
    // Reservas: las cambian el cajero, el mesero y el admin (RN-16), desde el modal de la pantalla de
    // reservas y desde la pantalla de configuración del admin (D9)
    minutos_tolerancia: minutos(
        '¿Cuánto se espera a quien no llega?',
        'Pasado este tiempo, la reserva vence y la mesa queda libre.',
        'RN-02'
    ),
    ventana_llegada: minutos(
        '¿Cuánto antes se aparta la mesa?',
        'Desde ese momento, al abrirla se pregunta si es el cliente de la reserva.',
        'RN-12'
    ),
    ventana_bloqueo: minutos(
        '¿Cuánto tiene que haber entre dos reservas?',
        'De la misma mesa. También cuenta al mover una orden.',
        'RN-12, RN-15'
    ),

    // Cobro de los juegos (ADR-014): solo el ADMIN, porque es dinero (D3)
    modo_cobro_juegos: {
        grupo: GRUPOS.COBRO,
        tipo: TIPOS.OPCION,
        etiqueta: '¿Cómo se cobran los juegos?',
        ayuda: 'En las órdenes nuevas.',
        regla: 'RN-24',
        opciones: Object.freeze([
            Object.freeze({ valor: 'TAMANO', etiqueta: 'Por tamaño de juego' }),
            Object.freeze({ valor: 'ENTRADA', etiqueta: 'Entrada por persona' })
        ]),
        permiso: 'configuracion.cobro'
    },
    precio_entrada: {
        grupo: GRUPOS.COBRO,
        tipo: TIPOS.DINERO,
        etiqueta: 'Entrada por persona',
        ayuda: 'Solo si se cobra por persona.',
        regla: 'RN-24 (⚠ valor de prueba, P-35)',
        unidad: 'Bs',
        minimo: 0,
        maximo: 9999.99,
        permiso: 'configuracion.cobro'
    },

    // Cierre del día (#346, RF-64). "Entregado" se marca solo en la aplicación del personal: si el local
    // trabaja solo con la comanda impresa, el aviso saldría todos los días con todos los platos, y un aviso
    // que sale siempre se termina ignorando. El administrador lo apaga sin cambiar el código.
    avisar_comida_sin_entregar: {
        grupo: GRUPOS.CIERRE,
        tipo: TIPOS.OPCION,
        etiqueta: 'Avisar si quedó comida sin entregar',
        ayuda: 'Si el local trabaja solo con la comanda impresa, apaga el aviso.',
        regla: 'RF-64 (⚠ valor de prueba, P-60)',
        opciones: Object.freeze([
            Object.freeze({ valor: 'SI', etiqueta: 'Sí, avisar' }),
            Object.freeze({ valor: 'NO', etiqueta: 'No avisar' })
        ]),
        permiso: 'configuracion.cierre'
    },

    // Dragomonedas (#164, #167): solo el administrador, con PUT /puntos/configuracion
    // #382: el canje descuenta monedas × este valor. Los canjes hechos guardan sus Bs: cambiarlo no los toca
    puntos_valor_bs: {
        grupo: GRUPOS.DRAGOMONEDAS,
        tipo: TIPOS.DINERO,
        etiqueta: 'Cuánto vale una Dragomoneda',
        regla: 'RN-20 (⚠ valor de prueba, P-43)',
        unidad: 'Bs',
        // Más de 0: con 0 un canje gastaría monedas sin descontar nada
        minimo: 0.01,
        maximo: 9999.99,
        permiso: 'puntos.ajustar'
    },
    puntos_max_por_numero: {
        grupo: GRUPOS.DRAGOMONEDAS,
        tipo: TIPOS.ENTERO,
        etiqueta: 'Máximo de Dragomonedas por número',
        regla: '⚠ valor de prueba, P-24',
        unidad: 'Dragomonedas',
        minimo: 1,
        maximo: 1000000,
        permiso: 'puntos.ajustar'
    },
    puntos_max_numeros: {
        grupo: GRUPOS.DRAGOMONEDAS,
        tipo: TIPOS.ENTERO,
        etiqueta: 'Máximo de números por cobro',
        regla: '⚠ valor de prueba, P-24',
        unidad: 'números',
        minimo: 1,
        // El diálogo del POS consulta los saldos de todos de una vez, y POST /puntos/saldos acepta 50
        maximo: 50,
        permiso: 'puntos.ajustar'
    },
    puntos_carga_masiva_cajero: {
        grupo: GRUPOS.DRAGOMONEDAS,
        tipo: TIPOS.ENTERO,
        etiqueta: 'El cajero puede dar o quitar Dragomonedas a varios números a la vez',
        regla: 'Plan de puntos, D6',
        minimo: 0,
        maximo: 1,
        permiso: 'puntos.ajustar'
    },
    // #249 (D12 del plan de #244): apagado, una orden en modo entrada no acepta canjes. Desde #382 tampoco da
    // Dragomonedas al cobrarla: es la misma regla en los dos sentidos
    puntos_canje_modo_entrada: {
        grupo: GRUPOS.DRAGOMONEDAS,
        tipo: TIPOS.ENTERO,
        etiqueta: 'Se pueden dar y canjear Dragomonedas en órdenes con entrada por persona',
        regla: '⚠ valor de prueba, P-45',
        minimo: 0,
        maximo: 1,
        permiso: 'puntos.ajustar'
    }
});

const existeClave = (clave) => typeof clave === 'string' && Object.prototype.hasOwnProperty.call(CATALOGO, clave);

const clavesDelGrupo = (grupo) => Object.keys(CATALOGO).filter((clave) => CATALOGO[clave].grupo === grupo);

module.exports = { CATALOGO, TIPOS, GRUPOS, existeClave, clavesDelGrupo };
