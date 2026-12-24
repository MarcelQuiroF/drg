// Estructura de las hojas de estilo (#71): las reglas de css/README en forma de prueba, para que
// una hoja nueva no vuelva a redefinir el reset, repetir variables ni escribir colores a mano.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const CSS = join(RAIZ, 'css');
const PEDIDOS = join(RAIZ, 'pedidos');

const listar = (dir, ext) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? listar(join(dir, e.name), ext) : e.name.endsWith(ext) ? [join(dir, e.name)] : []
    );

const hojas = [...listar(CSS, '.css'), ...listar(PEDIDOS, '.css')].map((ruta) => ({
    ruta,
    nombre: relative(CSS, ruta).replaceAll('\\', '/'),
    texto: readFileSync(ruta, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
}));
const htmls = [...listar(join(RAIZ, 'html'), '.html'), ...listar(PEDIDOS, '.html')].map((ruta) => ({
    nombre: relative(RAIZ, ruta).replaceAll('\\', '/'),
    texto: readFileSync(ruta, 'utf8')
}));
const scripts = [...listar(join(RAIZ, 'js'), '.js'), ...listar(PEDIDOS, '.js')].map((ruta) => ({
    nombre: relative(RAIZ, ruta).replaceAll('\\', '/'),
    texto: readFileSync(ruta, 'utf8')
}));

// Selectores de una hoja, con las llaves anidadas (@media) y sin los @keyframes
function selectoresDe(texto) {
    const salida = [];
    const recorrer = (t) => {
        let i = 0;
        while (i < t.length) {
            const abre = t.indexOf('{', i);
            if (abre < 0) break;
            let nivel = 1;
            let j = abre + 1;
            while (nivel > 0 && j < t.length) {
                if (t[j] === '{') nivel++;
                else if (t[j] === '}') nivel--;
                j++;
            }
            const cabecera = t.slice(i, abre).trim();
            const cuerpo = t.slice(abre + 1, j - 1);
            if (cabecera.startsWith('@media')) recorrer(cuerpo);
            else if (!cabecera.startsWith('@'))
                for (const s of cabecera.split(',')) salida.push(s.trim().replace(/\s+/g, ' '));
            i = j;
        }
    };
    recorrer(texto);
    return salida;
}

test('el fondo de anular asistencia no se aplica a la papelera de reservas (#379)', () => {
    const asistencia = hojas.find((h) => h.nombre === 'vistas/asistencia.css');
    const botones = selectoresDe(asistencia.texto).filter((s) => s.includes('.btn-eliminar'));
    assert.ok(botones.includes('[data-vista="asistencia"] .btn-eliminar'));
    for (const selector of botones) {
        assert.ok(selector.startsWith('[data-vista="asistencia"] '), selector);
    }
});

// Los valores de las declaraciones (lo que va después de "propiedad:"), sin las URL de los url(...)
function valoresDe(texto) {
    const valores = [];
    for (const m of texto.matchAll(/(?:^|[;{\s])([a-z-]+)\s*:\s*([^;{}]+?)\s*(?:;|(?=\}))/g)) {
        valores.push({ propiedad: m[1], valor: m[2].replace(/url\([^)]*\)/g, '') });
    }
    return valores;
}

test('el único :root está en base/variables.css', () => {
    const conRoot = hojas.filter((h) => /:root\b/.test(h.texto)).map((h) => h.nombre);
    assert.deepEqual(conRoot, ['base/variables.css']);
    assert.equal(hojas.find((h) => h.nombre === 'base/variables.css').texto.match(/:root\b/g).length, 1);
});

test('solo base/reset.css redefine * y ninguna hoja redefine html o body sin una clase', () => {
    for (const h of hojas) {
        for (const s of selectoresDe(h.texto)) {
            if (s === '*' || s.startsWith('* ')) assert.equal(h.nombre, 'base/reset.css', `${h.nombre}: "${s}"`);
            assert.ok(!/^(html|body)$/.test(s), `${h.nombre} redefine "${s}": usa body.clase o body[data-vista]`);
        }
    }
});

test('los colores se escriben solo en base/variables.css', () => {
    const nombrados = /(^|[\s,(])(white|black|gray|grey|red|blue|green|orange|yellow)(?=$|[\s,;)!])/i;
    const sueltos = [];
    for (const h of hojas.filter((x) => x.nombre !== 'base/variables.css')) {
        for (const { propiedad, valor } of valoresDe(h.texto)) {
            if (propiedad.startsWith('--')) continue;
            if (/#[0-9a-f]{3,8}\b/i.test(valor) || /\brgba?\(/i.test(valor) || nombrados.test(valor)) {
                sueltos.push(`${h.nombre}: ${propiedad}: ${valor}`);
            }
        }
    }
    assert.deepEqual(sueltos, []);
});

test('las familias de fuente salen de las variables', () => {
    const sueltas = [];
    for (const h of hojas.filter((x) => x.nombre !== 'base/variables.css')) {
        for (const { propiedad, valor } of valoresDe(h.texto)) {
            if (propiedad === 'font-family' && !/^(var\(--fuente-[a-z-]+\)|inherit)$/.test(valor)) {
                sueltas.push(`${h.nombre}: ${valor}`);
            }
        }
    }
    assert.deepEqual(sueltas, []);
});

test('un selector no se define en dos hojas que se cargan en la misma página', () => {
    // login y cerrado son páginas aparte: cada una carga solo la suya. admin.css solo se carga
    // en indexAdmin.html y le da su aspecto al panel pisando estas clases compartidas a propósito.
    const PAGINAS_APARTE = ['vistas/login.css', 'vistas/cerrado.css'];
    const PISADOS_POR_ADMIN = new Set([
        '.contenido',
        '.modal-header',
        '.close-btn',
        '.custom-modal-visible',
        '.modal-overlay-visible'
    ]);
    const dondeEsta = new Map();
    for (const h of hojas.filter((x) => !PAGINAS_APARTE.includes(x.nombre))) {
        for (const s of new Set(selectoresDe(h.texto))) {
            if (!dondeEsta.has(s)) dondeEsta.set(s, []);
            dondeEsta.get(s).push(h.nombre);
        }
    }
    const repetidos = [];
    for (const [s, en] of dondeEsta) {
        if (en.length < 2) continue;
        if (PISADOS_POR_ADMIN.has(s) && en.includes('componentes/admin.css')) continue;
        repetidos.push(`${s}  →  ${en.join(', ')}`);
    }
    assert.deepEqual(repetidos, []);
});

test('el HTML y el JS no usan style en línea, salvo display:none que cambia el JS', () => {
    const permitido = /^display:\s*none;?$/;
    const usos = [];
    for (const a of [...htmls, ...scripts]) {
        for (const m of a.texto.matchAll(/\bstyle=(["'])(.*?)\1/g)) {
            if (!permitido.test(m[2].trim())) usos.push(`${a.nombre}: style="${m[2]}"`);
        }
    }
    assert.deepEqual(usos, []);
});

test('hay una sola librería de íconos: Font Awesome', () => {
    const boxicons = [...htmls, ...scripts].filter((a) => /boxicons|\bbx[sl]?-[a-z]|class=['"]bx\b/.test(a.texto));
    assert.deepEqual(
        boxicons.map((a) => a.nombre),
        []
    );
});

test('todas las hojas enlazadas existen y ninguna hoja queda sin enlazar', () => {
    const enlazadas = new Set();
    const faltan = [];
    for (const h of htmls) {
        for (const [, url] of h.texto.matchAll(/<link[^>]+href=["']((?:\.\.\/css\/|\/)[^"']+\.css)["']/g)) {
            const ruta = url.startsWith('/') ? resolve(RAIZ, url.slice(1)) : resolve(RAIZ, dirname(h.nombre), url);
            enlazadas.add(relative(CSS, ruta).replaceAll('\\', '/'));
            if (!existsSync(ruta)) faltan.push(`${h.nombre}: ${url}`);
        }
    }
    assert.deepEqual(faltan, []);
    const sinEnlazar = hojas.map((h) => h.nombre).filter((n) => !enlazadas.has(n));
    // fuentes.css la importa nadie: se enlaza desde las páginas principales como las demás
    assert.deepEqual(sinEnlazar, []);
});

test('toda variable que se usa está definida (en variables.css o en la misma hoja)', () => {
    // Antes (#72) --color-text-light se usaba sin estar definida: el navegador la ignoraba en silencio
    const globales = new Set(
        [...hojas.find((h) => h.nombre === 'base/variables.css').texto.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1])
    );
    const sinDefinir = [];
    for (const h of hojas) {
        const propias = new Set([...h.texto.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
        for (const m of h.texto.matchAll(/var\((--[a-z0-9-]+)/g)) {
            if (!globales.has(m[1]) && !propias.has(m[1])) sinDefinir.push(`${h.nombre}: ${m[1]}`);
        }
    }
    assert.deepEqual(sinDefinir, []);
});

test('la única fuente de texto es Poppins; las otras son la del ticket y la monoespaciada', () => {
    const vars = readFileSync(join(CSS, 'base/variables.css'), 'utf8');
    const familias = [...vars.matchAll(/--fuente-[a-z-]+\s*:\s*([^;]+);/g)].map((m) => m[1]);
    assert.equal(familias.length, 3);
    assert.ok(familias.some((f) => f.includes('Poppins')));
    for (const nombre of ['Roboto', 'Montserrat', 'Arial']) assert.ok(!vars.includes(nombre), `sobra ${nombre}`);
});
