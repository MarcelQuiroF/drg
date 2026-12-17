'use strict';

// Repite una carrera varias rondas (#273, #274). El primer par de pedidos de un archivo casi nunca se
// cruza (todavía se están abriendo las conexiones), así que una sola ronda puede pasar aunque falte
// el bloqueo o el índice. `pedidosDeLaRonda(ronda)` devuelve los pedidos de esa ronda (por ejemplo,
// dos `api.post(...)` de Supertest con un nombre distinto por ronda); se lanzan todos a la vez.
// Devuelve, por ronda, los estados HTTP ordenados de menor a mayor: [[201, 409], [201, 409], ...].
async function repetirCarrera(rondas, pedidosDeLaRonda) {
    const estados = [];
    for (let ronda = 1; ronda <= rondas; ronda++) {
        const respuestas = await Promise.all(pedidosDeLaRonda(ronda));
        estados.push(respuestas.map((r) => r.status).sort((a, b) => a - b));
    }
    return estados;
}

module.exports = { repetirCarrera };
