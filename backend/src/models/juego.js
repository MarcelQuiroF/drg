'use strict';
const { largoMaximo } = require('../utils/largoMaximo');
const { DIFICULTADES_JUEGO, LARGO_DESCRIPCION, normalizarConstante } = require('../config/catalogo');

// Un texto vacío (lo que manda un <select> en "por confirmar" o un campo borrado) se guarda como null
const vacioANulo = (valor) => (typeof valor === 'string' && valor.trim() === '' ? null : valor);

module.exports = (sequelize, DataTypes) => {
    const Juego = sequelize.define(
        'Juego',
        {
            nombre: { type: DataTypes.STRING(100), allowNull: false, validate: { ...largoMaximo(100, 'El nombre') } },
            // El precio del préstamo sale del tamaño (#37, ADR-007): el juego no tiene precio propio. Todavía
            // admite nulos porque el catálogo inicial se carga sin tamaños (P-36); pasa a obligatorio en #158.
            tamano_id: { type: DataTypes.INTEGER, allowNull: true },
            jugadores_min: {
                type: DataTypes.INTEGER,
                validate: { min: 1 }
            },
            jugadores_max: {
                type: DataTypes.INTEGER,
                validate: { min: 1 }
            },
            imagen: {
                type: DataTypes.STRING,
                allowNull: true
            },
            // NOT NULL en la base: sin el campo, crear un juego daba 500, también desde el panel,
            // que no lo mandaba (C2, #28). Es la duración de una partida, en minutos.
            tiempo_partida: {
                type: DataTypes.INTEGER,
                allowNull: false,
                validate: {
                    notNull: { msg: 'El tiempo de partida (en minutos) es obligatorio.' },
                    isInt: { msg: 'El tiempo de partida tiene que ser un número entero de minutos.' },
                    min: { args: [1], msg: 'El tiempo de partida tiene que ser de al menos 1 minuto.' }
                }
            },
            activado: { type: DataTypes.BOOLEAN, defaultValue: true },
            enlace: {
                type: DataTypes.STRING,
                allowNull: true
            },
            // Campos de la landing (#216, RF-37). Todos opcionales; la base tiene los mismos CHECK.
            descripcion: {
                type: DataTypes.TEXT,
                allowNull: true,
                set(valor) {
                    this.setDataValue('descripcion', vacioANulo(valor));
                },
                validate: { ...largoMaximo(LARGO_DESCRIPCION, 'La descripción') }
            },
            // Lista cerrada; null = "por confirmar". Se guarda normalizada: 'Medio-difícil' → 'MEDIO_DIFICIL'
            dificultad: {
                type: DataTypes.STRING(20),
                allowNull: true,
                set(valor) {
                    this.setDataValue('dificultad', normalizarConstante(vacioANulo(valor)));
                },
                validate: {
                    isIn: {
                        args: [DIFICULTADES_JUEGO],
                        msg: `La dificultad tiene que ser ${DIFICULTADES_JUEGO.join(', ')} o vacía (por confirmar).`
                    }
                }
            },
            edad_minima: {
                type: DataTypes.SMALLINT,
                allowNull: true,
                set(valor) {
                    this.setDataValue('edad_minima', vacioANulo(valor));
                },
                validate: {
                    isInt: { msg: 'La edad mínima tiene que ser un número entero de años.' },
                    min: { args: [0], msg: 'La edad mínima va de 0 a 99 años.' },
                    max: { args: [99], msg: 'La edad mínima va de 0 a 99 años.' }
                }
            },
            // Duración mínima de una partida, en minutos; tiempo_partida es la máxima
            tiempo_partida_min: {
                type: DataTypes.INTEGER,
                allowNull: true,
                set(valor) {
                    this.setDataValue('tiempo_partida_min', vacioANulo(valor));
                },
                validate: {
                    isInt: { msg: 'El tiempo mínimo de partida tiene que ser un número entero de minutos.' },
                    min: { args: [1], msg: 'El tiempo mínimo de partida tiene que ser de al menos 1 minuto.' }
                }
            }
        },
        {
            tableName: 'juego',
            paranoid: true,
            validate: {
                // Del modelo y no del campo: también corre cuando solo cambia el mínimo (#584). Solo si
                // cambia uno de los dos, para que un dato viejo mal cargado no impida anular el juego.
                jugadoresMinNoSuperaAlMax() {
                    if (!this.changed('jugadores_min') && !this.changed('jugadores_max')) return;
                    const { jugadores_min: minimo, jugadores_max: maximo } = this;
                    if (minimo == null || maximo == null) return;
                    if (Number(maximo) < Number(minimo)) {
                        throw new Error('Jugadores max no puede ser menor que min');
                    }
                },
                // Validación del modelo y no del campo: corre también cuando solo cambia tiempo_partida
                // (bajar el máximo por debajo del mínimo daría 500 por el CHECK juego_tiempo_min_valido)
                tiempoMinimoNoSuperaAlMaximo() {
                    const minimo = this.tiempo_partida_min;
                    const maximo = this.tiempo_partida;
                    if (minimo == null || maximo == null) return;
                    if (Number(minimo) > Number(maximo)) {
                        throw new Error(
                            'El tiempo mínimo de partida no puede ser mayor que el tiempo de partida (el máximo).'
                        );
                    }
                }
            }
        }
    );

    // Las respuestas siguen trayendo `precio` (el POS y el catálogo lo leen), pero de solo lectura:
    // es el precio de su tamaño, y solo se agrega cuando la consulta trajo el tamaño.
    Juego.prototype.toJSON = function () {
        const datos = this.get({ plain: true });
        if (datos.tamano !== undefined) datos.precio = datos.tamano ? datos.tamano.precio : null;
        return datos;
    };

    return Juego;
};
