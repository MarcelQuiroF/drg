'use strict';

// #230 (plan de #228, decisiones D2, D4 y D8; ADR-014): la tabla configuracion pasa a ser tipada.
//
// - `tipo`: ENTERO, DINERO u OPCION. Las claves que ya existen quedan como ENTERO.
// - `valor` pasa de entero a texto (USING valor::text), con un CHECK por tipo: así la base no acepta
//   "abc" como precio ni "10.5" como monto, aunque alguna ruta se olvide de validar.
// - Claves nuevas: modo_cobro_juegos = 'TAMANO' y precio_entrada = '10.00' (⚠ valor de prueba, P-35).
//   Al desplegar no cambia cómo se cobra (D8).
// - También inserta las tres claves de reservas con sus valores de RN-02 y RN-12, porque en producción
//   no se corre el seed y desde #230 el código ya no tiene valores de respaldo (antes usaba 20 min de
//   tolerancia si faltaba la clave, contra los 30 de RN-02). Ninguna inserción pisa una clave que ya
//   exista: si el local ya cambió un valor, se queda con el suyo.
// - Tabla configuracion_cambio: el historial de quién cambió qué valor (D4). Solo se agregan filas.

const CLAVES_NUEVAS = [
    {
        clave: 'modo_cobro_juegos',
        tipo: 'OPCION',
        valor: 'TAMANO',
        descripcion: 'Cómo se cobran los juegos en las órdenes nuevas: TAMANO (por préstamo) o ENTRADA (por persona)'
    },
    {
        clave: 'precio_entrada',
        tipo: 'DINERO',
        valor: '10.00',
        descripcion: 'Precio de la entrada por persona en Bs (valor de prueba, P-35)'
    }
];

const CLAVES_DE_RESERVAS = [
    {
        clave: 'minutos_tolerancia',
        tipo: 'ENTERO',
        valor: '30',
        descripcion: 'Minutos de espera antes de liberar una mesa reservada (RN-02)'
    },
    {
        clave: 'ventana_llegada',
        tipo: 'ENTERO',
        valor: '30',
        descripcion: 'Minutos antes de la reserva en que la mesa pasa a reservada (RN-12)'
    },
    {
        clave: 'ventana_bloqueo',
        tipo: 'ENTERO',
        valor: '120',
        descripcion: 'Separación mínima en minutos entre dos reservas de la misma mesa (RN-12, valor de prueba)'
    }
];

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const consulta = (sql, opciones = {}) => queryInterface.sequelize.query(sql, { transaction, ...opciones });

            // Antes de #25 la ruta guardaba cualquier número: un negativo no pasaría el CHECK de ENTERO.
            // Se avisa con la clave en lugar de fallar con un error de la base.
            const [negativas] = await consulta('SELECT clave, valor FROM configuracion WHERE valor < 0 ORDER BY clave');
            if (negativas.length > 0) {
                const lista = negativas.map((c) => `${c.clave} = ${c.valor}`).join(', ');
                throw new Error(
                    `No se puede tipar la configuración: hay valores negativos (${lista}). Corríjalos (los ` +
                        'tiempos son minutos desde 0) y vuelva a correr la migración.'
                );
            }

            await consulta(
                `ALTER TABLE configuracion ADD COLUMN tipo VARCHAR(10) NOT NULL DEFAULT 'ENTERO';
                 ALTER TABLE configuracion ADD CONSTRAINT configuracion_tipo_valido
                     CHECK (tipo IN ('ENTERO', 'DINERO', 'OPCION'));
                 ALTER TABLE configuracion ALTER COLUMN valor TYPE TEXT USING valor::text;
                 ALTER TABLE configuracion ADD CONSTRAINT configuracion_valor_segun_tipo CHECK (
                     (tipo = 'ENTERO' AND valor ~ '^[0-9]{1,9}$')
                     OR (tipo = 'DINERO' AND valor ~ '^[0-9]{1,7}\\.[0-9]{2}$')
                     OR (tipo = 'OPCION' AND valor ~ '^[A-Z_]{1,30}$')
                 );
                 ALTER TABLE configuracion ADD CONSTRAINT configuracion_modo_cobro_juegos CHECK (
                     clave <> 'modo_cobro_juegos' OR (tipo = 'OPCION' AND valor IN ('TAMANO', 'ENTRADA'))
                 );
                 ALTER TABLE configuracion ADD CONSTRAINT configuracion_precio_entrada_es_dinero CHECK (
                     clave <> 'precio_entrada' OR tipo = 'DINERO'
                 );`
            );

            for (const fila of [...CLAVES_DE_RESERVAS, ...CLAVES_NUEVAS]) {
                await consulta(
                    `INSERT INTO configuracion (clave, tipo, valor, descripcion, "createdAt", "updatedAt")
                     VALUES (:clave, :tipo, :valor, :descripcion, now(), now())
                     ON CONFLICT (clave) DO NOTHING`,
                    { replacements: fila }
                );
            }

            // empleado_id NOT NULL: todo cambio sale de una sesión. La clave referencia a configuracion
            // para que el historial no nombre claves que no existen.
            await consulta(
                `CREATE TABLE configuracion_cambio (
                     id SERIAL PRIMARY KEY,
                     clave VARCHAR(255) NOT NULL REFERENCES configuracion (clave),
                     valor_anterior TEXT NOT NULL,
                     valor_nuevo TEXT NOT NULL,
                     empleado_id INTEGER NOT NULL REFERENCES empleado (id),
                     fecha TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
                     CONSTRAINT configuracion_cambio_cambia_algo CHECK (valor_anterior <> valor_nuevo)
                 );
                 CREATE INDEX configuracion_cambio_recientes ON configuracion_cambio (id DESC);`
            );
        });
    },

    // ⚠ Borra el historial de cambios y las dos claves nuevas (modo_cobro_juegos y precio_entrada).
    // Las claves de reservas se quedan: el seed también las carga y no se sabe si las insertó esta
    // migración; como son enteras, vuelven sin problema a la columna entera.
    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const consulta = (sql, opciones = {}) => queryInterface.sequelize.query(sql, { transaction, ...opciones });

            await consulta('DROP TABLE configuracion_cambio');
            await consulta('DELETE FROM configuracion WHERE clave IN (:claves)', {
                replacements: { claves: CLAVES_NUEVAS.map((c) => c.clave) }
            });

            const [otras] = await consulta("SELECT clave FROM configuracion WHERE tipo <> 'ENTERO' ORDER BY clave");
            if (otras.length > 0) {
                throw new Error(
                    `No se puede deshacer la migración: hay claves que no son enteras (${otras
                        .map((c) => c.clave)
                        .join(', ')}) y antes de #230 la columna valor era entera.`
                );
            }

            await consulta(
                `ALTER TABLE configuracion DROP CONSTRAINT configuracion_precio_entrada_es_dinero;
                 ALTER TABLE configuracion DROP CONSTRAINT configuracion_modo_cobro_juegos;
                 ALTER TABLE configuracion DROP CONSTRAINT configuracion_valor_segun_tipo;
                 ALTER TABLE configuracion ALTER COLUMN valor TYPE INTEGER USING valor::integer;
                 ALTER TABLE configuracion DROP CONSTRAINT configuracion_tipo_valido;
                 ALTER TABLE configuracion DROP COLUMN tipo;`
            );
        });
    }
};
