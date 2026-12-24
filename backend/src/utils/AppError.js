'use strict';

class AppError extends Error {
    constructor(status, mensaje, datos, headers) {
        super(mensaje);
        this.status = status;
        if (datos !== undefined) this.datos = datos;
        if (headers !== undefined) this.headers = headers;
    }
}

module.exports = AppError;
