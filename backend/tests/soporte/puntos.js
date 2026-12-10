'use strict';

// Ayudas de las pruebas de Dragomonedas (#164).
const { sequelize } = require('../../src/models');

// Prueba 10 del plan de puntos: el saldo guardado de cada cliente (cliente.puntos) es la suma de su
// historial (movimiento_puntos), y cada movimiento guarda el saldo que dejó. Se llama después de cada
// prueba (afterEach), así cualquier operación que se salte un paso queda a la vista.
async function comprobarSaldos() {
    const [descuadrados] = await sequelize.query(
        `SELECT c.id, c.telefono, c.puntos, COALESCE(sum(m.puntos), 0)::int AS suma
         FROM cliente c LEFT JOIN movimiento_puntos m ON m.cliente_id = c.id
         GROUP BY c.id HAVING c.puntos <> COALESCE(sum(m.puntos), 0)`
    );
    expect(descuadrados).toEqual([]);
    // El último movimiento de cada cliente dejó el saldo que tiene hoy
    const [ultimos] = await sequelize.query(
        `SELECT c.id, c.puntos, m.saldo_resultante
         FROM cliente c JOIN LATERAL (
             SELECT saldo_resultante FROM movimiento_puntos WHERE cliente_id = c.id ORDER BY id DESC LIMIT 1
         ) m ON true
         WHERE c.puntos <> m.saldo_resultante`
    );
    expect(ultimos).toEqual([]);
}

module.exports = { comprobarSaldos };
