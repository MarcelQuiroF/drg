const express = require('express');
const path = require('path');
const logger = require('./config/logger');
const { crearCors } = require('./config/cors');
const { cabecerasDeSeguridad } = require('./config/seguridad');

const { notFoundHandler, errorHandler } = require('./middlewares/errorHandler');

const authRoute = require('./routes/authRoute');
const empleadoRoute = require('./routes/empleadoRoute');
const categoriaRoute = require('./routes/categoriaRoute');
const productoRoute = require('./routes/productoRoute');
const fotoRoute = require('./routes/fotoRoute');
const { carpetaFotos } = require('./services/almacenFotos');
const juegoRoute = require('./routes/juegoRoute');
const tamanoJuegoRoute = require('./routes/tamanoJuegoRoute');
const pisoRoute = require('./routes/pisoRoute');
const mesaRoute = require('./routes/mesaRoute');
const ordenRoute = require('./routes/ordenRoute');
const contenedorProductoRoute = require('./routes/contenedorProductoRoute');
const contenedorJuegoRoute = require('./routes/contenedorJuegoRoute');
const clienteRoute = require('./routes/clienteRoute');
const reservaRoute = require('./routes/reservaRoute');
const comandaRoute = require('./routes/comandaRoute');
const jornadaRoute = require('./routes/jornadaRoute');
const asistenciaRoute = require('./routes/asistenciaRoute');
const reportesRoute = require('./routes/reportesRoute');
const descuentoRoute = require('./routes/descuentoRoute');
const configuracionRoutes = require('./routes/configuracionRoutes');
const importacionRoute = require('./routes/importacionRoute');
const puntosRoute = require('./routes/puntosRoute');
const publicoRoute = require('./routes/publicoRoute');
const saludRoute = require('./routes/saludRoute');
const sinConexionRoute = require('./routes/sinConexionRoute');
const respaldoRoute = require('./routes/respaldoRoute');
const avisosRoute = require('./routes/avisosRoute');

const app = express();

const API_PREFIX = '/api/v1';

// Detrás de Nginx, req.ip tiene que ser la del cliente y no la de Nginx (si no, todos los clientes
// comparten el límite de la consulta pública, #170). Solo se confía en un proxy que llega por la misma
// máquina (loopback): una IP de afuera no puede cambiar su IP con X-Forwarded-For.
app.set('trust proxy', 'loopback');

// Cabeceras de seguridad en todas las respuestas, incluida la ruta pública y los errores (#179)
app.use(cabecerasDeSeguridad);
app.use(crearCors());

app.use(`${API_PREFIX}/salud`, saludRoute);

// La consulta pública (#170) va antes del express.json() global porque lee su propio cuerpo, de
// 128 bytes como máximo.
app.use(`${API_PREFIX}/publico`, publicoRoute);

// Autenticar antes de procesar cualquier cuerpo, incluso si llega con un tipo equivocado.
app.use(`${API_PREFIX}/fotos`, fotoRoute);
app.use('/fotos', express.static(carpetaFotos(), { maxAge: '1y', immutable: true }));

// Lo mismo con lo hecho sin internet: cada ruta lee su cuerpo después de mirar la sesión y el permiso, y
// la de los lotes acepta hasta 1 MB (#576).
app.use(`${API_PREFIX}/sin-conexion`, sinConexionRoute);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const pathFrontend = path.join(__dirname, '..', '..', 'frontend');
const { recursosCaja } = require('./config/archivosCaja');
const listaCaja = 'self.recursosCaja = ' + JSON.stringify(recursosCaja(pathFrontend)) + ';';
app.get('/html/archivos-caja.js', (_req, res) => {
    res.type('js').set('Cache-Control', 'no-cache').send(listaCaja);
});

logger.info('Sirviendo archivos estáticos del frontend.');

// Fuentes y Chart.js desde sus paquetes de npm, sin exponer el resto de node_modules.
app.use('/vendor/fontawesome', express.static(path.join(__dirname, '../node_modules/@fortawesome/fontawesome-free')));
app.use('/vendor/inter', express.static(path.join(__dirname, '../node_modules/@fontsource/inter')));
app.use('/vendor/chartjs', express.static(path.join(__dirname, '../node_modules/chart.js/dist')));
app.use(express.static(pathFrontend));

// Fotos de los juegos del catálogo inicial (#217): la única copia está en la landing (ADR-013), que las
// publica en /juegos/ de su sitio. Express las sirve en la misma ruta para que el panel y el POS las
// vean con la imagen que guarda la base ("/juegos/ark nova.jpg").
const pathFotosJuegos = path.join(__dirname, '..', '..', 'landing', 'public', 'juegos');
app.use('/juegos', express.static(pathFotosJuegos));

app.get('/', (req, res) => {
    res.sendFile(path.join(pathFrontend, 'html', 'login.html'));
});

app.use(`${API_PREFIX}/auth`, authRoute);
app.use(`${API_PREFIX}/empleados`, empleadoRoute);
app.use(`${API_PREFIX}/categorias`, categoriaRoute);
app.use(`${API_PREFIX}/productos`, productoRoute);
app.use(`${API_PREFIX}/juegos`, juegoRoute);
app.use(`${API_PREFIX}/tamanos-juego`, tamanoJuegoRoute);
app.use(`${API_PREFIX}/pisos`, pisoRoute);
app.use(`${API_PREFIX}/mesas`, mesaRoute);
app.use(`${API_PREFIX}/ordenes`, ordenRoute);
app.use(`${API_PREFIX}/ordenes-productos`, contenedorProductoRoute);
app.use(`${API_PREFIX}/ordenes-juegos`, contenedorJuegoRoute);
app.use(`${API_PREFIX}/clientes`, clienteRoute);
app.use(`${API_PREFIX}/reservas`, reservaRoute);
app.use(`${API_PREFIX}/comandas`, comandaRoute);
app.use(`${API_PREFIX}/jornadas`, jornadaRoute);
app.use(`${API_PREFIX}/asistencias`, asistenciaRoute);
app.use(`${API_PREFIX}/reportes`, reportesRoute);
app.use(`${API_PREFIX}/descuentos`, descuentoRoute);
app.use(`${API_PREFIX}/configuracion`, configuracionRoutes);
app.use(`${API_PREFIX}/importacion`, importacionRoute);
app.use(`${API_PREFIX}/puntos`, puntosRoute);
app.use(`${API_PREFIX}/respaldos`, respaldoRoute);
app.use(`${API_PREFIX}/avisos`, avisosRoute);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
