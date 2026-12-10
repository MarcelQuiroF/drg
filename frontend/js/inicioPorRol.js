// A qué pantalla va cada rol después del login (#200). Sin DOM, para probarlo con node --test.
//
// COCINA y CAFETERIA no tienen nada que hacer en la web: sus permisos son ver y preparar comandas,
// y eso se hace en la PWA del personal (/pedidos/), que inicia su propia sesión. Por eso la web no
// guarda su token: así no queda abierta una sesión que no usan.

export const ROLES_SOLO_PEDIDOS = Object.freeze(['COCINA', 'CAFETERIA']);

export const PAGINA_PEDIDOS = '/pedidos/';

export function usaLaWeb(rol) {
    return !ROLES_SOLO_PEDIDOS.includes(rol);
}

export function paginaDeInicio(rol) {
    if (!usaLaWeb(rol)) return PAGINA_PEDIDOS;
    return rol === 'ADMIN' ? '/html/indexAdmin.html' : '/html/index.html';
}
