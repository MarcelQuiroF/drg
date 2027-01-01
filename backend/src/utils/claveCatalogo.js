'use strict';

// 'Ark Nova ', 'ARK NOVA' → 'ark nova': cómo se decide que un nombre "ya existe"
function clave(texto) {
    return String(texto).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

module.exports = { clave };
