'use strict';

// Permisos por acción (RBAC, ADR-008). Este archivo es la ÚNICA fuente del mapa rol → permisos
// en el backend, y tiene que coincidir con el catálogo de docs/03_diseno/permisos.md (una prueba
// lo comprueba: tests/auth/catalogoPermisos.test.js). Un permiso nuevo se agrega primero en el
// documento y después aquí.
//
// Las rutas piden un permiso con requierePermiso('ordenes.cobrar') (middlewares/permisoMiddleware.js),
// nunca un rol: cambiar lo que puede hacer un rol es cambiar este mapa, sin tocar las rutas.

// Catálogo: permiso → qué permite
const CATALOGO = Object.freeze({
    'catalogo.ver': 'Ver productos y juegos',
    'productos.disponibilidad': 'Marcar y desmarcar productos agotados',
    'catalogo.gestionar':
        'Crear, editar y borrar productos, juegos y categorías, y crear, editar y desactivar tamaños de juego',
    'espacio.ver': 'Ver pisos y mesas',
    'sin_conexion.usar': 'Usar el modo sin internet',
    'sin_conexion.resolver': 'Resolver conflictos del modo sin internet',
    'espacio.gestionar': 'Crear, editar y borrar pisos y mesas',
    'ordenes.ver': 'Ver órdenes, sus ítems y sus descuentos',
    'ordenes.tomar':
        'Abrir órdenes, agregar, cambiar y quitar productos y juegos, cargar las personas con entrada y cambiar cómo cobra los juegos la orden, editar notas',
    'ordenes.eliminar': 'Borrar una orden',
    'ordenes.descontar': 'Aplicar y quitar descuentos',
    'descuentos.controlar': 'Ver la lista de todos los descuentos aplicados (control del administrador)',
    'ordenes.cobrar': 'Cobrar una orden y registrar pagos',
    'pagos.anular': 'Anular un pago ya registrado',
    'comandas.ver': 'Ver las comandas',
    'comandas.preparar': 'Mover las comandas entre Pendiente, En preparación y Listo, con su deshacer',
    'comandas.entregar': 'Pasar las comandas de Listo a Entregado, con su deshacer',
    'clientes.gestionar': 'Ver, crear y editar clientes',
    'clientes.eliminar': 'Borrar clientes',
    'reservas.gestionar': 'Ver, crear, editar y cancelar reservas',
    'asistencia.registrar': 'Ver la asistencia del día y registrar llegadas',
    'asistencia.aprobar': 'Confirmar o anular asistencias (con firma)',
    'asistencia.quitar_descuento': 'Quitar y restaurar el descuento de un atraso, una falta o un permiso',
    'empleados.gestionar': 'Crear y editar empleados y horarios',
    'reportes.ver':
        'Ver el dashboard, el reporte mensual de asistencias, los cierres de caja anteriores y las órdenes de cada día con quién las abrió y cobró',
    'configuracion.editar': 'Cambiar los tiempos de reserva y otros valores',
    // #230 (ADR-014): no está en ningún rol, solo el ADMIN
    'configuracion.cobro':
        'Cambiar cómo se cobran los juegos y el precio de la entrada, y ver el historial de la configuración',
    // #335: solo el ADMIN, porque cambia lo que se le paga a cada empleado
    'configuracion.asistencias': 'Cambiar cuánto descuentan los atrasos, las faltas y los permisos',
    // #346: solo el ADMIN, para que no lo apague quien cierra el día
    'configuracion.cierre': 'Cambiar qué se avisa al cerrar el día',
    // #75 (RF-54): solo el ADMIN
    'respaldos.gestionar': 'Ver cuándo fue el último respaldo de la base y hacer uno a mano',
    'importacion.usar': 'Importar desde Excel y descargar las plantillas',
    'dia.ver': 'Saber si el día está abierto, sin montos ni quién lo abrió',
    'dia.abrir_cerrar': 'Ver el estado del día, abrirlo y cerrarlo (con CI y contraseña)',
    'dia.reabrir': 'Reabrir el último día cerrado (con CI, contraseña y un motivo)',
    'puntos.asignar': 'Asignar Dragomonedas después de un cobro y ver el saldo de un número',
    'puntos.carga_masiva':
        'Usar la carga masiva de Dragomonedas, para sumar o restar (el cajero, solo si el administrador la habilitó)',
    'puntos.ver': 'Ver los saldos y el historial de Dragomonedas de los clientes, y el control de operaciones',
    'puntos.ajustar': 'Ajustar y revertir Dragomonedas y cambiar su configuración',
    // #249 (D7 del plan de #244): aparte de puntos.asignar, para que el dueño pueda separar quién da y
    // quién descuenta monedas (#87)
    'puntos.canjear': 'Canjear Dragomonedas de un cliente como descuento y quitar ese descuento'
});

const ROL_ADMIN = 'ADMIN';

// Permisos que el mesero y el cajero comparten (RN-16: cualquiera de los dos abre el sistema
// y atiende la caja si el otro se atrasa). ⚠ ordenes.eliminar está pendiente de P-21.
const OPERACION = [
    'catalogo.ver',
    'espacio.ver',
    'sin_conexion.usar',
    'ordenes.ver',
    'ordenes.tomar',
    'ordenes.eliminar',
    'ordenes.descontar',
    'ordenes.cobrar',
    // #200: comandas.gestionar se dividió en tres. El mesero y el cajero ven y entregan (de cualquier
    // zona), pero no preparan: si el mesero pudiera marcar "Listo", el estado dejaría de decir lo que dijo la cocina
    // (separación de funciones). ⚠ Si el cajero también prepara bebidas, se define con el dueño (P-30)
    'comandas.ver',
    'comandas.entregar',
    'clientes.gestionar',
    'reservas.gestionar',
    'asistencia.registrar',
    'configuracion.editar',
    'dia.ver',
    'dia.abrir_cerrar',
    // #164: el mesero también asigna, porque también cobra (D5 del plan de puntos)
    'puntos.asignar',
    // #249 (D7): los dos canjean, porque los dos cobran (RN-16). No entra al alcance `pedidos`: desde la
    // PWA del mesero no se canjea, porque se cobra en la caja (P-31)
    'puntos.canjear'
];

// Cocina y cafetería (#200, plan de la PWA del personal §5). También entregan, porque ellos mismos llevan
// los productos a la mesa (RF-64, #423, ADR-020)
const PREPARACION = ['dia.ver', 'comandas.ver', 'comandas.preparar', 'comandas.entregar'];

// El ADMIN no figura: tiene siempre TODOS los permisos del catálogo, también los que se agreguen
// después, y no se le puede quitar ninguno (RN-17). Un rol que no está aquí no tiene ninguno.
// dia.reabrir no está en ningún rol: solo el ADMIN reabre un día (RF-56, ⚠ valor de prueba, P-09).
const PERMISOS_POR_ROL = Object.freeze({
    // ⚠ Las diferencias con el mesero se confirman con el dueño el 10/12 (P-22)
    // ⚠ puntos.carga_masiva: el cajero la usa solo si el administrador la habilitó (se revisa en el
    // servicio, #167); el mesero no la tiene (valor de prueba)
    CAJERO: Object.freeze([...OPERACION, 'pagos.anular', 'asistencia.aprobar', 'puntos.carga_masiva']),
    MESERO: Object.freeze([...OPERACION]),
    // #200: cocina y cafetería solo saben si el día está abierto y ven, preparan y entregan las comandas.
    // No ven órdenes, cobros ni mesas (mínimo privilegio). Que cada una mueva solo lo de su zona lo impone
    // el servicio de comandas, no este mapa.
    COCINA: Object.freeze([...PREPARACION]),
    CAFETERIA: Object.freeze([...PREPARACION])
});

// Alcances de sesión (#200, D1 del plan de la PWA del personal). Un alcance es una LISTA BLANCA de
// permisos que recorta los del rol: una sesión con alcance solo puede usar los permisos que están en
// su rol Y en su alcance, también el ADMIN. La sesión de la web no tiene alcance (null) y usa todos
// los permisos de su rol, como siempre.
//
// `pedidos` es la sesión de la PWA del personal (frontend/pedidos/): tomar pedidos, descuentos y
// comandas. Quedan fuera cobrar, anular cobros, abrir, cerrar y reabrir el día, las Dragomonedas, la
// asistencia, las reservas, los clientes, la configuración y todo lo del administrador. El mesero
// sigue cobrando en la caja (RN-16): lo que se bloquea es cobrar DESDE EL CELULAR.
const ALCANCES = Object.freeze({
    pedidos: Object.freeze([
        'dia.ver',
        'catalogo.ver',
        'espacio.ver',
        'ordenes.ver',
        'ordenes.tomar',
        'ordenes.descontar',
        // Para "Liberar mesa", con las reglas de #44
        'ordenes.eliminar',
        'comandas.ver',
        'comandas.preparar',
        'comandas.entregar'
    ])
});

const existePermiso = (permiso) => Object.prototype.hasOwnProperty.call(CATALOGO, permiso);
const existeAlcance = (alcance) => Object.prototype.hasOwnProperty.call(ALCANCES, alcance);

// `alcance` null o undefined = sesión de la web, sin recorte. Un alcance que no existe no deja
// pasar ningún permiso: si algún día llega un token con un alcance que este servidor no conoce, es
// mejor negar todo que dar los permisos completos del rol.
function permiteElAlcance(alcance, permiso) {
    if (alcance == null) return true;
    return existeAlcance(alcance) && ALCANCES[alcance].includes(permiso);
}

function permisosDe(rol, alcance = null) {
    const delRol = rol === ROL_ADMIN ? Object.keys(CATALOGO) : [...(PERMISOS_POR_ROL[rol] || [])];
    return delRol.filter((permiso) => permiteElAlcance(alcance, permiso));
}

// Solo el rol: si el permiso está en el mapa (o es el ADMIN). La firma con CI y contraseña para abrir
// el día usa esta, porque quien firma no trae una sesión con alcance.
function tienePermiso(rol, permiso) {
    if (!existePermiso(permiso)) return false;
    if (rol === ROL_ADMIN) return true;
    return (PERMISOS_POR_ROL[rol] || []).includes(permiso);
}

// Permisos que el administrador puede dar o quitar a UN empleado, por encima de su rol (ADR-017), y la
// columna de `empleado` que guarda la excepción. NULL en la columna = lo que diga el rol.
const EXCEPCIONES_POR_EMPLEADO = Object.freeze({ 'asistencia.aprobar': 'autoriza_asistencias' });

// Para un empleado concreto (su sesión o su firma) se usa esta y no tienePermiso, que solo mira el rol.
// Al ADMIN no se le puede quitar ninguno (RN-17): su excepción se ignora.
function empleadoTienePermiso(empleado, permiso) {
    const excepcion = empleado.rol === ROL_ADMIN ? null : empleado[EXCEPCIONES_POR_EMPLEADO[permiso]];
    return typeof excepcion === 'boolean' ? excepcion : tienePermiso(empleado.rol, permiso);
}

function permisosDelEmpleado(empleado, alcance = null) {
    return Object.keys(CATALOGO).filter(
        (permiso) => empleadoTienePermiso(empleado, permiso) && permiteElAlcance(alcance, permiso)
    );
}

// Si el mapa nombra un permiso que no está en el catálogo, es un error de escritura: mejor que
// el servidor no arranque a que ese permiso no sirva nunca.
for (const [rol, permisos] of Object.entries(PERMISOS_POR_ROL)) {
    for (const permiso of permisos) {
        if (!existePermiso(permiso)) throw new Error(`Permiso desconocido "${permiso}" en el mapa del rol ${rol}.`);
    }
}
for (const [alcance, permisos] of Object.entries(ALCANCES)) {
    for (const permiso of permisos) {
        if (!existePermiso(permiso)) throw new Error(`Permiso desconocido "${permiso}" en el alcance ${alcance}.`);
    }
}

module.exports = {
    CATALOGO,
    PERMISOS_POR_ROL,
    ALCANCES,
    ROL_ADMIN,
    existePermiso,
    existeAlcance,
    permiteElAlcance,
    permisosDe,
    tienePermiso,
    empleadoTienePermiso,
    permisosDelEmpleado
};
