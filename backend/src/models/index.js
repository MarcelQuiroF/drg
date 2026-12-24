'use strict';

const fs = require('fs');
const path = require('path');
const Sequelize = require('sequelize');
const process = require('process');

const basename = path.basename(__filename);
const env = process.env.NODE_ENV || 'development';

// config.js carga backend/.env y usa DATABASE_URL: la misma conexión
// para las migraciones, el seed y la aplicación.
const configPath = path.join(__dirname, '..', 'config', 'config.js');
const config = require(configPath)[env];

if (!config || !config.url) {
    const variable = env === 'test' ? 'DATABASE_URL_TEST' : 'DATABASE_URL';
    throw new Error(`Falta ${variable}: no hay a qué base conectarse (entorno "${env}").`);
}

const db = {};
const sequelize = new Sequelize(config.url, config);

fs.readdirSync(__dirname)
    .filter((file) => {
        return (
            file.indexOf('.') !== 0 && file !== basename && file.slice(-3) === '.js' && file.indexOf('.test.js') === -1
        );
    })
    .forEach((file) => {
        const model = require(path.join(__dirname, file))(sequelize, Sequelize.DataTypes);
        db[model.name] = model;
    });

Object.keys(db).forEach((modelName) => {
    if (db[modelName].associate) {
        db[modelName].associate(db);
    }
});

db.Categoria.belongsToMany(db.Juego, {
    through: db.JuegoCategoria,
    foreignKey: 'categoria_id',
    otherKey: 'juego_id'
});

db.Juego.belongsToMany(db.Categoria, {
    through: db.JuegoCategoria,
    foreignKey: 'juego_id',
    otherKey: 'categoria_id'
});

// Tamaño de cada juego (#37): de ahí sale el precio del préstamo
db.TamanoJuego.hasMany(db.Juego, { foreignKey: 'tamano_id' });
db.Juego.belongsTo(db.TamanoJuego, { as: 'tamano', foreignKey: 'tamano_id' });

db.Categoria.belongsToMany(db.Producto, {
    through: db.ProductoCategoria,
    foreignKey: 'categoria_id',
    otherKey: 'producto_id'
});

db.Producto.belongsToMany(db.Categoria, {
    through: db.ProductoCategoria,
    foreignKey: 'producto_id',
    otherKey: 'categoria_id'
});

db.Piso.hasMany(db.Mesa, { foreignKey: 'piso_id' });
db.Mesa.belongsTo(db.Piso, { foreignKey: 'piso_id' });

db.Mesa.hasMany(db.Orden, { foreignKey: 'mesa_id' });
db.Orden.belongsTo(db.Mesa, { foreignKey: 'mesa_id' });
// Quién abrió la orden (#46, RF-13)
db.Orden.belongsTo(db.Empleado, { as: 'abridor', foreignKey: 'abierta_por' });

db.Orden.hasMany(db.ContenedorProducto, { foreignKey: 'orden_id' });
db.ContenedorProducto.belongsTo(db.Orden, { foreignKey: 'orden_id' });

db.Orden.hasMany(db.ContenedorJuego, { foreignKey: 'orden_id' });
db.ContenedorJuego.belongsTo(db.Orden, { foreignKey: 'orden_id' });

// Pedido por lote de la PWA (#202): orden 1─n pedido 1─n líneas (contenedor_producto.pedido_id)
db.Orden.hasMany(db.Pedido, { foreignKey: 'orden_id' });
db.Pedido.belongsTo(db.Orden, { foreignKey: 'orden_id' });
db.Pedido.hasMany(db.ContenedorProducto, { as: 'lineas', foreignKey: 'pedido_id' });
db.ContenedorProducto.belongsTo(db.Pedido, { foreignKey: 'pedido_id' });
db.Pedido.belongsTo(db.Empleado, { as: 'enviadoPor', foreignKey: 'empleado_id' });

db.Producto.hasMany(db.ContenedorProducto, { foreignKey: 'producto_id' });
db.ContenedorProducto.belongsTo(db.Producto, { foreignKey: 'producto_id' });

db.Juego.hasMany(db.ContenedorJuego, { foreignKey: 'juego_id' });
db.ContenedorJuego.belongsTo(db.Juego, { foreignKey: 'juego_id' });

db.Cliente.hasMany(db.Reserva, { foreignKey: 'cliente_id' });
db.Reserva.belongsTo(db.Cliente, { foreignKey: 'cliente_id' });

db.Mesa.hasMany(db.Reserva, { foreignKey: 'mesa_id' });
db.Reserva.belongsTo(db.Mesa, { foreignKey: 'mesa_id' });

// La reserva de la que vino la orden (#250); se lee al pedir una orden con GET /ordenes/:id
db.Orden.belongsTo(db.Reserva, { foreignKey: 'reserva_id' });

db.Orden.belongsToMany(db.Descuento, {
    through: db.OrdenDescuento,
    foreignKey: 'orden_id',
    otherKey: 'descuento_id'
});

db.Descuento.belongsToMany(db.Orden, {
    through: db.OrdenDescuento,
    foreignKey: 'descuento_id',
    otherKey: 'orden_id'
});

// Quién aplicó cada descuento (#39, control del administrador)
db.Descuento.belongsTo(db.Empleado, { as: 'aplicador', foreignKey: 'empleado_id' });

db.Empleado.hasMany(db.Horario, { foreignKey: 'empleado_id' });
db.Horario.belongsTo(db.Empleado, { foreignKey: 'empleado_id' });

db.Empleado.hasMany(db.Asistencia, { foreignKey: 'empleado_id' });
db.Asistencia.belongsTo(db.Empleado, { foreignKey: 'empleado_id' });

db.Horario.hasMany(db.Asistencia, { foreignKey: 'horario_id' });
db.Asistencia.belongsTo(db.Horario, { foreignKey: 'horario_id' });

db.DescuentoAtraso.hasMany(db.Asistencia, { foreignKey: 'descuento_id' });
db.Asistencia.belongsTo(db.DescuentoAtraso, { foreignKey: 'descuento_id' });

// Quién abrió y quién cerró cada jornada (#34)
db.Jornada.belongsTo(db.Empleado, { as: 'abridor', foreignKey: 'abierta_por' });
db.Jornada.belongsTo(db.Empleado, { as: 'cerrador', foreignKey: 'cerrada_por' });

// Reaperturas de cada jornada (#35): quién reabrió y quién había cerrado el cierre que se deshizo
db.Jornada.hasMany(db.JornadaReapertura, { as: 'reaperturas', foreignKey: 'jornada_id' });
db.JornadaReapertura.belongsTo(db.Jornada, { foreignKey: 'jornada_id' });
db.JornadaReapertura.belongsTo(db.Empleado, { as: 'reabridor', foreignKey: 'reabierta_por' });
db.JornadaReapertura.belongsTo(db.Empleado, { as: 'cerradorAnterior', foreignKey: 'cierre_anterior_por' });

db.Orden.hasMany(db.ContenedorTransaccion, { foreignKey: 'orden_id' });
db.ContenedorTransaccion.belongsTo(db.Orden, { foreignKey: 'orden_id' });

// Cobro por persona (#36): orden 1─n cobro 1─n pagos (contenedor_transaccion) y 1─n unidades cubiertas
db.Orden.hasMany(db.Cobro, { foreignKey: 'orden_id' });
db.Cobro.belongsTo(db.Orden, { foreignKey: 'orden_id' });
db.Cobro.hasMany(db.ContenedorTransaccion, { as: 'pagos', foreignKey: 'cobro_id' });
db.ContenedorTransaccion.belongsTo(db.Cobro, { foreignKey: 'cobro_id' });
db.Cobro.hasMany(db.CobroItem, { as: 'items', foreignKey: 'cobro_id' });
db.CobroItem.belongsTo(db.Cobro, { foreignKey: 'cobro_id' });
db.CobroItem.belongsTo(db.ContenedorProducto, { foreignKey: 'contenedor_producto_id' });
db.CobroItem.belongsTo(db.ContenedorJuego, { foreignKey: 'contenedor_juego_id' });
db.Cobro.belongsTo(db.Empleado, { as: 'registrador', foreignKey: 'registrado_por' });
db.Cobro.belongsTo(db.Empleado, { as: 'anulador', foreignKey: 'anulado_por' });

db.OperacionPuntos.hasMany(db.MovimientoPuntos, { as: 'movimientos', foreignKey: 'operacion_id' });
db.MovimientoPuntos.belongsTo(db.OperacionPuntos, { as: 'operacion', foreignKey: 'operacion_id' });
db.MovimientoPuntos.belongsTo(db.Cliente, { foreignKey: 'cliente_id' });
db.Cliente.hasMany(db.MovimientoPuntos, { as: 'movimientos', foreignKey: 'cliente_id' });
db.OperacionPuntos.belongsTo(db.Cobro, { foreignKey: 'cobro_id' });
db.OperacionPuntos.belongsTo(db.Empleado, { as: 'registrador', foreignKey: 'registrado_por' });
db.OperacionPuntos.belongsTo(db.Descuento, { foreignKey: 'descuento_id' });
db.Descuento.belongsTo(db.ContenedorProducto, { foreignKey: 'contenedor_producto_id' });
db.Descuento.belongsTo(db.ContenedorJuego, { foreignKey: 'contenedor_juego_id' });
db.Descuento.hasOne(db.OperacionPuntos, { as: 'canje', foreignKey: 'descuento_id', scope: { tipo: 'CANJE' } });

// Celulares que reciben el aviso de "Listo" (#386)
db.SuscripcionAviso.belongsTo(db.Empleado, { foreignKey: 'empleado_id' });

// Modo sin internet (#288, ADR-016): cada subida de la cola y sus operaciones
db.LoteSinConexion.hasMany(db.OperacionSinConexion, { as: 'operaciones', foreignKey: 'lote_id' });
db.OperacionSinConexion.belongsTo(db.LoteSinConexion, { as: 'lote', foreignKey: 'lote_id' });
// La revisión (#298): de qué día es el lote, quién tenía la sesión, quién lo subió y quién resolvió
db.LoteSinConexion.belongsTo(db.Jornada, { foreignKey: 'jornada_id' });
db.LoteSinConexion.belongsTo(db.Empleado, { as: 'sesion', foreignKey: 'sesion_empleado_id' });
db.LoteSinConexion.belongsTo(db.Empleado, { as: 'subidor', foreignKey: 'subido_por' });
db.OperacionSinConexion.belongsTo(db.Empleado, { as: 'resolvedor', foreignKey: 'resuelta_por' });
// El reintento (#302): quién lo hizo y qué orden o mesa eligió
db.OperacionSinConexion.belongsTo(db.Empleado, { as: 'reintentador', foreignKey: 'reintentada_por' });
db.OperacionSinConexion.belongsTo(db.Orden, { as: 'ordenDestino', foreignKey: 'destino_orden_id' });
db.OperacionSinConexion.belongsTo(db.Mesa, { as: 'mesaDestino', foreignKey: 'destino_mesa_id' });

db.Cliente.hasMany(db.ContenedorTransaccion, { foreignKey: 'cliente_id' });
db.ContenedorTransaccion.belongsTo(db.Cliente, { foreignKey: 'cliente_id' });

db.Registro.belongsToMany(db.Orden, {
    through: db.RegistroOrden,
    foreignKey: 'registro_id',
    otherKey: 'orden_id'
});
db.Orden.belongsToMany(db.Registro, {
    through: db.RegistroOrden,
    foreignKey: 'orden_id',
    otherKey: 'registro_id'
});

db.Registro.belongsToMany(db.Reserva, {
    through: db.RegistroReserva,
    foreignKey: 'registro_id',
    otherKey: 'reserva_id'
});
db.Reserva.belongsToMany(db.Registro, {
    through: db.RegistroReserva,
    foreignKey: 'reserva_id',
    otherKey: 'registro_id'
});

db.Registro.belongsToMany(db.Asistencia, {
    through: db.RegistroAsistencia,
    foreignKey: 'registro_id',
    otherKey: 'atraso_id'
});
db.Asistencia.belongsToMany(db.Registro, {
    through: db.RegistroAsistencia,
    foreignKey: 'atraso_id',
    otherKey: 'registro_id'
});

db.sequelize = sequelize;

module.exports = db;
