'use strict';

// npm run respaldo:crear (#75, RF-54): hace un respaldo de la base de DATABASE_URL en RESPALDOS_DIR. Lo corre
// cron cada madrugada, y con "-- actualizacion" el script que actualiza el servidor (despliegue-nube.md §9).
//
// Termina con 0 si salió bien; 1 si no hay respaldo; 2 si el respaldo está, pero no la copia de afuera.

require('../src/config/env');

const { crear } = require('../src/services/respaldoService');

async function main() {
    const origen = process.argv[2] === 'actualizacion' ? 'ACTUALIZACION' : 'DIARIO';
    const { ultimo, guardados } = await crear(origen);
    const megas = (ultimo.tamano / 1024 / 1024).toFixed(2);
    console.log(
        `${new Date().toISOString()} Respaldo listo: ${ultimo.archivo} (${megas} MB). Guardados: ${guardados}.`
    );
    if (ultimo.copia_externa.estado === 'SIN_CONFIGURAR') {
        console.warn('Aviso: no hay copia fuera del servidor (faltan RESPALDO_SUBIR y RESPALDO_LLAVE_GPG).');
    }
    if (ultimo.copia_externa.estado === 'FALLO') process.exitCode = 2;
}

main().catch((error) => {
    console.error(`${new Date().toISOString()} ${error.message}`);
    process.exitCode = 1;
});
