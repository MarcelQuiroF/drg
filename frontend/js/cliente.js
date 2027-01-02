// Cómo se muestra y se busca un cliente (#164), sin DOM para probarlo con node --test
// (frontend/tests/cliente.test.js).
//
// Desde las Dragomonedas, la caja crea clientes solo con su número: `nombre` puede venir null. Antes el
// buscador de reservas hacía c.nombre.toLowerCase() y se rompía con un cliente así. El teléfono llega
// normalizado de la API (solo dígitos, sin el 591), por eso la búsqueda compara también solo los dígitos.
import { normalizar } from './mesasDelSalon.js';

// El nombre, o el número si no tiene nombre
export const nombreVisible = (cliente) => {
    const nombre = typeof cliente?.nombre === 'string' ? cliente.nombre.trim() : '';
    if (nombre) return nombre;
    return cliente?.telefono || 'Sin nombre';
};

// ¿El cliente coincide con lo que se escribió en el buscador? Por nombre (sin importar mayúsculas ni tildes) o
// por número (sin importar espacios ni guiones: "7123 4567" encuentra al 71234567)
export const coincideCliente = (cliente, termino) => {
    const texto = normalizar(termino);
    if (!texto) return false;
    const nombre = typeof cliente?.nombre === 'string' ? normalizar(cliente.nombre) : '';
    if (nombre.includes(texto)) return true;
    const telefono = String(cliente?.telefono ?? '');
    const digitos = texto.replace(/\D/g, '');
    return telefono !== '' && (telefono.includes(texto) || (digitos !== '' && telefono.includes(digitos)));
};
