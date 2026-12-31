import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pedirIngreso, SIN_CONEXION } from '../js/ingreso.js';

const credenciales = { ci: '1234567', contrasenia: 'una-clave' };
const responde = (respuesta) => async () => respuesta;

test('con la contraseña mal se muestra el mensaje del servidor, sin agregar pistas', async () => {
    const respuesta = Response.json({ message: 'Credenciales inválidas' }, { status: 401 });
    assert.deepEqual(await pedirIngreso('/login', credenciales, responde(respuesta)), {
        mensaje: 'Credenciales inválidas'
    });
});

test('sin conexión lo dice sin nombrar el servidor', async () => {
    const sinRed = async () => {
        throw new TypeError('Failed to fetch');
    };
    assert.deepEqual(await pedirIngreso('/login', credenciales, sinRed), { mensaje: SIN_CONEXION });
    assert.equal(SIN_CONEXION, 'No se pudo conectar. Revisa la conexión y vuelve a intentarlo.');
});

test('una respuesta de error que no es JSON no se confunde con falta de conexión', async () => {
    for (const status of [429, 502]) {
        const respuesta = new Response('<html>error</html>', { status });
        assert.deepEqual(await pedirIngreso('/login', credenciales, responde(respuesta)), {
            mensaje: 'Error al iniciar sesión'
        });
    }
});

test('con las credenciales bien devuelve el token y el rol', async () => {
    let enviado;
    const pedir = async (url, opciones) => {
        enviado = { url, cuerpo: JSON.parse(opciones.body) };
        return Response.json({ token: 'abc', empleado: { rol: 'CAJERO' } });
    };
    assert.deepEqual(await pedirIngreso('/login', credenciales, pedir), { token: 'abc', rol: 'CAJERO' });
    assert.deepEqual(enviado, { url: '/login', cuerpo: credenciales });
});
