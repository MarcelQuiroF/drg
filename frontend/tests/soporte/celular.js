// Un documento de mentira para probar la app de pedidos (pedidos/mesero.js) con node --test: solo lo que la app toca.
// El HTML queda como texto en `innerHTML`.
export class Elemento {
    constructor() {
        this.dataset = {};
        this.oyentes = {};
        this.hijos = {};
        this.atributos = {};
        this.disabled = this.hidden = this.open = false;
        this.value = this.textContent = this.innerHTML = '';
        this.classList = { toggle() {} };
    }
    addEventListener(tipo, oyente) {
        (this.oyentes[tipo] ??= []).push(oyente);
    }
    emitir(tipo, evento = {}) {
        return Promise.all((this.oyentes[tipo] ?? []).map((o) => o({ preventDefault() {}, target: this, ...evento })));
    }
    querySelector(selector) {
        return (this.hijos[selector] ??= new Elemento());
    }
    querySelectorAll() {
        return [];
    }
    setAttribute(nombre, valor) {
        this.atributos[nombre] = valor;
    }
    removeAttribute(nombre) {
        delete this.atributos[nombre];
    }
    getAttribute(nombre) {
        return this.atributos[nombre] ?? null;
    }
    contains() {
        return false;
    }
    replaceChildren() {
        this.innerHTML = '';
    }
    showModal() {
        this.open = true;
    }
    close() {
        this.open = false;
    }
}

globalThis.document = { activeElement: null };
