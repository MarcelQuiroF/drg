'use strict';

// Ayudas para llamar a la API con Supertest, sin levantar el servidor en un puerto.
const request = require('supertest');
const app = require('../../src/app');

const API = '/api/v1';

// Usuarios que crea el seed (README → Primer ingreso). Son datos ficticios.
const USUARIOS = {
    ADMIN: { ci: '1234567LP', contrasenia: 'drg-desarrollo' },
    CAJERO: { ci: '2345678LP', contrasenia: 'drg-desarrollo' },
    MESERO: { ci: '3456789LP', contrasenia: 'drg-desarrollo' },
    COCINA: { ci: '4567890LP', contrasenia: 'drg-desarrollo' },
    CAFETERIA: { ci: '5678901LP', contrasenia: 'drg-desarrollo' }
};

const tokens = {};

// `aplicacion`: sin ella, la sesión de la web; 'pedidos', la de la PWA del personal (#200)
async function iniciarSesion(rol, aplicacion) {
    const clave = aplicacion ? `${rol}:${aplicacion}` : rol;
    if (!tokens[clave]) {
        const cuerpo = aplicacion ? { ...USUARIOS[rol], aplicacion } : USUARIOS[rol];
        const res = await request(app).post(`${API}/auth/login`).send(cuerpo);
        if (res.status !== 200 || !res.body.token) {
            throw new Error(`No se pudo iniciar sesión como ${clave}: ${res.status} ${JSON.stringify(res.body)}`);
        }
        tokens[clave] = res.body.token;
    }
    return tokens[clave];
}

// Los tokens se guardan por archivo de pruebas. Después de algo que cierra sesiones (salir, cambiar una
// contraseña o desactivar, #191) hay que olvidarlos para que comoRol() vuelva a iniciar sesión.
function olvidarSesiones() {
    for (const clave of Object.keys(tokens)) delete tokens[clave];
}

// Un cliente con un token ya puesto
function conElToken(token) {
    const conToken = (metodo) => (ruta) =>
        request(app)[metodo](`${API}${ruta}`).set('Authorization', `Bearer ${token}`);
    return {
        get: conToken('get'),
        post: conToken('post'),
        put: conToken('put'),
        patch: conToken('patch'),
        delete: conToken('delete')
    };
}

// Devuelve un cliente con el token del rol ya puesto:
//   const api = await comoRol('MESERO');
//   const res = await api.get('/mesas');
async function comoRol(rol) {
    return conElToken(await iniciarSesion(rol));
}

// Lo mismo con la sesión de la PWA del personal (alcance `pedidos`, #200)
async function comoRolEnPedidos(rol) {
    return conElToken(await iniciarSesion(rol, 'pedidos'));
}

// Sin sesión.
const anonimo = {
    get: (ruta) => request(app).get(`${API}${ruta}`),
    post: (ruta) => request(app).post(`${API}${ruta}`),
    put: (ruta) => request(app).put(`${API}${ruta}`),
    patch: (ruta) => request(app).patch(`${API}${ruta}`),
    delete: (ruta) => request(app).delete(`${API}${ruta}`)
};

// Cobra en efectivo todo lo que falta de una orden (#36: POST /ordenes/:id/cobros, con lo que falta
// según GET /ordenes/:id/cuenta). Si no falta nada (total 0), cierra sin pago. Devuelve la respuesta
// del cobro: 201 con un cobro, 200 al cerrar sin pago.
async function cobrarEnEfectivo(api, ordenId) {
    const { body } = await api.get(`/ordenes/${ordenId}/cuenta`);
    const falta = Number(body.falta);
    const pagos = falta > 0 ? [{ tipo: 'EFECTIVO', monto: falta }] : [];
    return api.post(`/ordenes/${ordenId}/cobros`).send({ pagos });
}

module.exports = {
    app,
    API,
    USUARIOS,
    iniciarSesion,
    olvidarSesiones,
    conElToken,
    comoRol,
    comoRolEnPedidos,
    anonimo,
    cobrarEnEfectivo
};
