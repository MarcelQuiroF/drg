// Pedido de inicio de sesión (RF-52), sin DOM para probarlo con node --test. Devuelve la sesión o el
// mensaje que se muestra sobre el formulario.

export const SIN_CONEXION = 'No se pudo conectar. Revisa la conexión y vuelve a intentarlo.';
const ERROR_GENERICO = 'Error al iniciar sesión';

export async function pedirIngreso(url, credenciales, pedir = fetch) {
    let respuesta;
    try {
        respuesta = await pedir(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(credenciales)
        });
    } catch {
        return { mensaje: SIN_CONEXION };
    }

    // Un proxy puede responder con HTML (502, 429): hubo conexión, así que no se culpa a la red
    const datos = await respuesta.json().catch(() => null);
    if (!respuesta.ok || !datos?.empleado) return { mensaje: datos?.message || ERROR_GENERICO };

    return { token: datos.token, rol: datos.empleado.rol };
}
