// Un documento de mentira para probar la pantalla de la orden (js/modules/productos.js) con node --test: solo lo que
// la pantalla toca. Importarlo antes que el módulo: deja puestos document, window y los almacenes del navegador.
export class Elemento {
    constructor() {
        this.dataset = {};
        this.style = {};
        this.hijos = [];
        this.partes = new Map();
        this.hidden = this.disabled = false;
        this.value = this.textContent = this.className = '';
        this.classList = { add() {}, remove() {}, toggle() {} };
    }
    set innerHTML(html) {
        this.hijos = [];
    }
    append(...hijos) {
        this.hijos.push(...hijos);
    }
    appendChild(hijo) {
        this.hijos.push(hijo);
    }
    replaceChildren(...hijos) {
        this.hijos = hijos;
    }
    // Cada selector devuelve siempre el mismo elemento
    querySelector(selector) {
        if (!this.partes.has(selector)) this.partes.set(selector, new Elemento());
        return this.partes.get(selector);
    }
    // Las plantillas (<template>)
    get content() {
        return { cloneNode: () => new Elemento(), firstElementChild: { cloneNode: () => new Elemento() } };
    }
    contains() {
        return false;
    }
    closest() {
        return new Elemento();
    }
    setAttribute() {}
    removeAttribute() {}
    addEventListener() {}
    showModal() {}
    close() {}
    focus() {}
}

let documento = new Elemento();
export const porId = (id) => documento.querySelector(`#${id}`);
// Una pantalla en blanco, para empezar cada prueba
export const limpiarPantalla = () => (documento = new Elemento());

const almacen = { token_drg: 'token', usuario_rol: 'CAJERO' };
globalThis.localStorage = { getItem: (clave) => almacen[clave] ?? null };
globalThis.sessionStorage = {
    getItem: (clave) => almacen[clave] ?? null,
    setItem: (clave, valor) => (almacen[clave] = String(valor)),
    removeItem: (clave) => delete almacen[clave]
};
globalThis.window = { location: {}, dispatchEvent() {} };
globalThis.document = {
    body: new Elemento(),
    getElementById: (id) => porId(id),
    createElement: () => new Elemento(),
    querySelector: (selector) => documento.querySelector(selector),
    querySelectorAll: () => []
};
// Deja terminar las peticiones que la pantalla no espera
export const asentar = async () => {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};
