'use strict';

// Datos de apoyo para las pruebas: buscan lo que carga el seed por nombre (no por id) y
// crean lo que cada prueba necesita aparte, para que las pruebas de un archivo no se pisen.
const { Producto, Juego, TamanoJuego, Mesa, Piso, sequelize } = require('../../src/models');

const producto = (nombre) => Producto.findOne({ where: { nombre }, rejectOnEmpty: true });
const juego = (nombre) => Juego.findOne({ where: { nombre }, rejectOnEmpty: true });
// Tamaños del seed: "Grande" (25 Bs, Catan) y "Chico" (10 Bs, Exploding Kittens) (#37)
const tamano = (nombre) => TamanoJuego.findOne({ where: { nombre }, rejectOnEmpty: true });

// Un tamaño activo con ese precio (#37): lo reutiliza si ya existe en el archivo, si no lo crea.
async function tamanoConPrecio(precio) {
    const [t] = await TamanoJuego.findOrCreate({
        where: { nombre: `Prueba ${precio} Bs` },
        defaults: { precio, color: '#607D8B' }
    });
    return t;
}

// Un juego nuevo cuyo préstamo cuesta `precio` (el precio sale de su tamaño desde #37).
async function juegoConPrecio(nombre, precio, datos = {}) {
    const t = await tamanoConPrecio(precio);
    return Juego.create({ nombre, tamano_id: t.id, jugadores_min: 2, jugadores_max: 4, tiempo_partida: 30, ...datos });
}

let contadorMesas = 100;

// Una mesa nueva y libre en la planta baja. Cada llamada crea otra.
async function mesaLibre(datos = {}) {
    const piso = await Piso.findOne({ where: { numero: 0 }, rejectOnEmpty: true });
    contadorMesas += 1;
    return Mesa.create({
        nombre: `Mesa de prueba ${contadorMesas}`,
        numero: contadorMesas,
        piso_id: piso.id,
        cantidadMinima: 1,
        cantidadMaxima: 4,
        ...datos
    });
}

// Mueve la fecha de creación (y la de cobro) de los registros de una orden a un momento fijo: sus
// pagos, sus cobros y, si ya está cobrada, orden.cobrada_en (#36).
// Sirve para probar reportes sin depender del día ni de la hora en que corre la prueba.
async function fecharOrden(ordenId, fecha) {
    const opciones = { replacements: { fecha, ordenId } };
    await sequelize.query('UPDATE orden SET "createdAt" = :fecha WHERE id = :ordenId', opciones);
    await sequelize.query('UPDATE contenedor_producto SET "createdAt" = :fecha WHERE orden_id = :ordenId', opciones);
    await sequelize.query('UPDATE contenedor_juego SET "createdAt" = :fecha WHERE orden_id = :ordenId', opciones);
    await sequelize.query('UPDATE contenedor_transaccion SET fecha = :fecha WHERE orden_id = :ordenId', opciones);
    await sequelize.query('UPDATE cobro SET fecha = :fecha WHERE orden_id = :ordenId', opciones);
    await sequelize.query('UPDATE orden SET cobrada_en = :fecha WHERE id = :ordenId AND finalizado', opciones);
}

module.exports = { producto, juego, tamano, tamanoConPrecio, juegoConPrecio, mesaLibre, fecharOrden };
