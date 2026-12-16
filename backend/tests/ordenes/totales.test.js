'use strict';

// Cálculo único del total (#248, D2): la función pura de utils/totales.js, sin base de datos. Todo en
// centavos. Las pruebas de API (descuentos, cobros, panel) comprueban que todos los lugares la usan.
const { calcularTotales, valorDeUnidades, claveDeLinea, nominal } = require('../../src/utils/totales');
const { aCobrarPorItems } = require('../../src/utils/dinero');

// 2 cafés de 10 Bs (línea p:1) y un Catan de 15 Bs (línea j:7): subtotal 35 Bs
const cafes = { clave: 'p:1', precio: 1000, cantidad: 2 };
const catan = { clave: 'j:7', precio: 1500, cantidad: 1 };
const general = (id, valor) => ({ id, linea: null, ...valor });
const deLinea = (id, linea, valor) => ({ id, linea, ...valor });
const pct = (porcentaje) => ({ porcentaje, monto: 0 });
const bs = (monto) => ({ porcentaje: 0, monto });

describe('sin descuentos por ítem: lo mismo de siempre', () => {
    test('sin descuentos el total es el subtotal', () => {
        const r = calcularTotales({ lineas: [cafes, catan], descuentos: [] });
        expect(r).toMatchObject({ subtotal: 3500, neto: 3500, total: 3500, totalSinTope: 3500 });
        expect(r.lineas['p:1']).toEqual({ bruto: 2000, descuento: 0, neto: 2000 });
    });

    test('un porcentaje y un monto generales: 10 % de 35 y 5 Bs → 26.50', () => {
        const r = calcularTotales({ lineas: [cafes, catan], descuentos: [general(1, pct(10)), general(2, bs(500))] });
        expect(r.total).toBe(2650);
        expect(r.descontado).toEqual({ 1: 350, 2: 500 });
    });

    test('varios porcentajes se suman sobre la misma base (no en cascada), como hasta hoy', () => {
        const r = calcularTotales({ lineas: [cafes, catan], descuentos: [general(1, pct(50)), general(2, pct(50))] });
        expect(r.total).toBe(0);
        expect(r.descontado).toEqual({ 1: 1750, 2: 1750 });
    });

    test('el total no baja de 0 y cada descuento cuenta solo hasta llegar a 0, en orden', () => {
        const r = calcularTotales({ lineas: [cafes, catan], descuentos: [general(2, bs(2000)), general(1, bs(3000))] });
        expect(r.total).toBe(0);
        expect(r.totalSinTope).toBe(-1500);
        // Por id: el 1 (30 Bs) se aplica primero y el 2 solo descuenta los 5 que quedan
        expect(r.descontado).toEqual({ 1: 3000, 2: 500 });
    });

    test('la mitad de un centavo se redondea hacia abajo en el descuento: 15 % de 18.50 → 2.77, total 15.73', () => {
        const r = calcularTotales({
            lineas: [{ clave: 'p:1', precio: 1850, cantidad: 1 }],
            descuentos: [general(1, pct(15))]
        });
        expect(r.descontado[1]).toBe(277);
        expect(r.total).toBe(1573);
        // y lo que no es la mitad, al más cercano
        expect(nominal(pct(15), 1851)).toBe(278); // 277.65
        expect(nominal(pct(15), 1849)).toBe(277); // 277.35
    });
});

describe('descuentos por ítem (D2)', () => {
    test('el ejemplo del plan: 5 Bs en el Catan y 10 % general → 27.00; cada uno paga 9.00', () => {
        const r = calcularTotales({
            lineas: [cafes, catan],
            descuentos: [deLinea(1, 'j:7', bs(500)), general(2, pct(10))]
        });
        expect(r).toMatchObject({ subtotal: 3500, neto: 3000, total: 2700 });
        expect(r.lineas['j:7']).toEqual({ bruto: 1500, descuento: 500, neto: 1000 });
        expect(r.descontado).toEqual({ 1: 500, 2: 300 });

        const cuenta = (valor) => aCobrarPorItems({ valor, subtotal: r.neto, total: r.total, falta: r.total });
        expect(cuenta(valorDeUnidades(r.lineas['j:7'], 1, 1))).toBe(900);
        expect(cuenta(valorDeUnidades(r.lineas['p:1'], 2, 1))).toBe(900);
    });

    test('el porcentaje general se calcula sobre el neto aunque el descuento por ítem se haya puesto después', () => {
        // El id manda el orden dentro de cada grupo, pero los de ítem van siempre primero
        const r = calcularTotales({
            lineas: [cafes, catan],
            descuentos: [general(1, pct(10)), deLinea(2, 'j:7', bs(500))]
        });
        expect(r.total).toBe(2700);
    });

    test('un porcentaje por ítem es sobre el valor de su línea: 50 % de los 2 cafés', () => {
        const r = calcularTotales({ lineas: [cafes, catan], descuentos: [deLinea(1, 'p:1', pct(50))] });
        expect(r.lineas['p:1']).toEqual({ bruto: 2000, descuento: 1000, neto: 1000 });
        expect(r.total).toBe(2500);
    });

    test('un descuento por ítem nunca deja su línea por debajo de 0 (ni toca las demás)', () => {
        const r = calcularTotales({
            lineas: [cafes, catan],
            descuentos: [deLinea(1, 'j:7', bs(1000)), deLinea(2, 'j:7', bs(1000))]
        });
        expect(r.lineas['j:7'].neto).toBe(0);
        expect(r.descontado).toEqual({ 1: 1000, 2: 500 });
        expect(r.total).toBe(2000);
    });

    test('un descuento de una línea que ya no está no descuenta nada', () => {
        const r = calcularTotales({ lineas: [cafes], descuentos: [deLinea(1, 'j:7', bs(500))] });
        expect(r.total).toBe(2000);
        expect(r.descontado[1]).toBe(0);
    });

    test('una línea de 3 unidades reparte su descuento entre las 3', () => {
        const tres = { clave: 'p:1', precio: 1000, cantidad: 3 };
        const r = calcularTotales({ lineas: [tres], descuentos: [deLinea(1, 'p:1', bs(600))] });
        expect(r.total).toBe(2400);
        expect(valorDeUnidades(r.lineas['p:1'], 3, 1)).toBe(800);
        expect(valorDeUnidades(r.lineas['p:1'], 3, 2)).toBe(1600);
    });

    test('redondeo en la cuenta por ítems: 3 unidades de 3.33 con 1 Bs de descuento; el último paga lo que falta', () => {
        const tres = { clave: 'p:1', precio: 333, cantidad: 3 };
        const r = calcularTotales({ lineas: [tres, catan], descuentos: [deLinea(1, 'p:1', bs(100))] });
        // neto de la línea 8.99: una unidad vale 2.9967 Bs
        expect(r.total).toBe(2399);
        const unidad = (falta) =>
            aCobrarPorItems({ valor: valorDeUnidades(r.lineas['p:1'], 3, 1), subtotal: r.neto, total: r.total, falta });
        const primero = unidad(r.total);
        const segundo = unidad(r.total - primero);
        expect([primero, segundo]).toEqual([300, 300]);
        // El último elige todo lo que queda (la tercera unidad y el Catan): paga exactamente lo que falta
        const ultimo = aCobrarPorItems({
            valor: valorDeUnidades(r.lineas['p:1'], 3, 1) + 1500,
            subtotal: r.neto,
            total: r.total,
            falta: r.total - primero - segundo,
            todasLasPendientes: true
        });
        expect(ultimo).toBe(1799);
        expect(primero + segundo + ultimo).toBe(r.total);
    });

    test('claveDeLinea distingue productos y juegos (la entrada es una línea de juegos)', () => {
        expect(claveDeLinea('producto', 4)).toBe('p:4');
        expect(claveDeLinea('juego', 4)).toBe('j:4');
    });
});
