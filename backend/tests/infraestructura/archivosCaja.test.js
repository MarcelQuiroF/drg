'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const request = require('supertest');
const app = require('../../src/app');
const { recursosCaja } = require('../../src/config/archivosCaja');

const raiz = path.resolve(__dirname, '../../../frontend');
const lista = recursosCaja(raiz);

test('la lista que recibe el worker cubre la caja y excluye el login y los workers', async () => {
    const respuesta = await request(app)
        .get('/html/archivos-caja.js')
        .expect(200)
        .expect('Content-Type', /javascript/);
    expect(respuesta.text).toBe('self.recursosCaja = ' + JSON.stringify(lista) + ';');
    const { archivos } = lista;
    for (const carpeta of ['html', 'css', 'js']) {
        for (const archivo of fs.readdirSync(path.join(raiz, carpeta), { recursive: true })) {
            if (!/\.(html|css|js|webmanifest)$/.test(archivo)) continue;
            if (['login.html', 'login.js', 'sw.js'].includes(archivo)) continue;
            expect(archivos).toContain('/' + carpeta + '/' + archivo.replaceAll('\\', '/'));
        }
    }
    expect(archivos).toContain('/assets/iconos/caja-192.png');
    expect(archivos).toContain('/vendor/fontawesome/css/all.min.css');
    expect(archivos).toContain('/vendor/poppins/latin-400.css');
    expect(archivos).toContain('/vendor/chartjs/chart.umd.min.js');
    // De la PWA de puntos, solo la regla de los celulares, que es la misma para las dos (#392)
    expect(archivos).toContain('/puntos/telefono.js');
    expect(
        archivos.filter((ruta) =>
            /\/(login\.(html|js)|sw\.js|archivos-caja\.js)$|^\/(api|puntos(?!\/telefono\.js$)|pedidos)\//.test(ruta)
        )
    ).toEqual([]);
});

test.each(lista.archivos)('el recurso de caja %s responde 200', async (ruta) => {
    await request(app).get(ruta).expect(200);
});

test('cambiar el contenido sin renombrar un archivo cambia la versión', () => {
    const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'drg-caja-'));
    try {
        for (const carpeta of ['html', 'js', 'css', 'assets/iconos', 'assets/productos', 'assets/imagenes', 'puntos']) {
            fs.mkdirSync(path.join(temporal, carpeta), { recursive: true });
        }
        fs.writeFileSync(path.join(temporal, 'puntos', 'telefono.js'), '');
        const archivo = path.join(temporal, 'js', 'caja.js');
        fs.writeFileSync(archivo, 'const valor = 1;');
        const antes = recursosCaja(temporal);
        fs.writeFileSync(archivo, 'const valor = 2;');
        const despues = recursosCaja(temporal);
        expect(despues.archivos).toEqual(antes.archivos);
        expect(despues.version).not.toBe(antes.version);
    } finally {
        fs.rmSync(temporal, { recursive: true });
    }
});
