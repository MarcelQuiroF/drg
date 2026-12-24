'use strict';

// #382 (RF-72, RN-19): cuánto vale una Dragomoneda al canjearla y un tope por número más bajo.
//
// - `puntos_valor_bs` = 20.00 (⚠ valor de prueba, P-43). Se inserta aquí porque en producción el seed no se corre.
//   Si la clave ya existe, se queda con su valor.
// - `puntos_max_por_numero` pasa de 100 a 5 (⚠ valor de prueba, P-24): con 20 Bs por moneda, 100 a un número eran
//   2000 Bs de una vez. Solo si nadie lo tocó: si el administrador ya lo cambió desde el panel (hay un cambio anotado
//   en configuracion_cambio), se queda con el suyo y la migración lo avisa en la consola.
//
// No toca los canjes hechos: cada uno guarda sus Bs (descuento.monto) y sus monedas (movimiento_puntos).
//
// down: borra `puntos_valor_bs` con su historial de cambios, y el tope vuelve a 100 con la misma condición.

const VALOR = {
    clave: 'puntos_valor_bs',
    tipo: 'DINERO',
    valor: '20.00',
    descripcion: 'Cuántos Bs vale una Dragomoneda al canjearla (valor de prueba, P-43)'
};

async function cambiarTope(consulta, de, a) {
    await consulta(
        `UPDATE configuracion SET valor = :a, "updatedAt" = now()
         WHERE clave = 'puntos_max_por_numero' AND valor = :de
           AND NOT EXISTS (SELECT 1 FROM configuracion_cambio WHERE clave = 'puntos_max_por_numero')`,
        { de, a }
    );
    const [[fila]] = await consulta("SELECT valor FROM configuracion WHERE clave = 'puntos_max_por_numero'");
    if (fila && fila.valor !== a) {
        console.log(
            `El tope de Dragomonedas por número se queda en ${fila.valor}: ya lo cambiaron desde el panel. ` +
                `El valor de prueba es ${a}; el administrador lo cambia en Dragomonedas, Configuración.`
        );
    }
}

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const consulta = (sql, replacements) => queryInterface.sequelize.query(sql, { replacements, transaction });
            await consulta(
                `INSERT INTO configuracion (clave, tipo, valor, descripcion, "createdAt", "updatedAt")
                 VALUES (:clave, :tipo, :valor, :descripcion, now(), now())
                 ON CONFLICT (clave) DO NOTHING`,
                VALOR
            );
            await cambiarTope(consulta, '100', '5');
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const consulta = (sql, replacements) => queryInterface.sequelize.query(sql, { replacements, transaction });
            await consulta('DELETE FROM configuracion_cambio WHERE clave = :clave', { clave: VALOR.clave });
            await consulta('DELETE FROM configuracion WHERE clave = :clave', { clave: VALOR.clave });
            await cambiarTope(consulta, '5', '100');
        });
    }
};
