import { API_URL } from './api.js';
import { pedirIngreso } from './ingreso.js';
import { paginaDeInicio, usaLaWeb } from './inicioPorRol.js';
import { trabajando } from './utils.js';

const loginForm = document.getElementById('loginForm');

// Motivo por el que se volvió al login (sesión vencida o token inválido, #26), puesto por api.js
const avisoEl = document.getElementById('aviso-login');

// Con el aviso vacío se esconde. Al volver a escribirlo, el lector de pantalla lo anuncia otra vez
function mostrarAviso(mensaje) {
    if (!avisoEl) return;
    avisoEl.textContent = mensaje ?? '';
    avisoEl.hidden = !mensaje;
}

mostrarAviso(sessionStorage.getItem('aviso_login'));
sessionStorage.removeItem('aviso_login');

// El estado del día (abierto o cerrado) ya no se guarda en este navegador: lo consulta la pantalla
// principal al servidor después del login (#34). Se borra la marca vieja de las versiones anteriores.
localStorage.removeItem('dia_cerrado');

if (loginForm) {
    const boton = loginForm.querySelector('button[type="submit"]');
    // El giro del botón no frena un segundo Enter: esto sí
    let entrando = false;

    loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (entrando) return;
        entrando = true;
        mostrarAviso(null);

        const ci = document.getElementById('ci').value;
        const contrasenia = document.getElementById('password').value;

        const ingreso = await trabajando(boton, () => pedirIngreso(`${API_URL}/auth/login`, { ci, contrasenia }));

        if (ingreso.mensaje) {
            entrando = false;
            mostrarAviso(ingreso.mensaje);
            return;
        }

        // La página siguiente tarda en cargar: el botón sigue trabajando hasta entonces
        boton.setAttribute('aria-busy', 'true');
        // Cocina y cafetería van a la PWA del personal sin guardar la sesión de la web (#200)
        if (usaLaWeb(ingreso.rol)) {
            localStorage.setItem('token_drg', ingreso.token);
            localStorage.setItem('usuario_rol', ingreso.rol);
        }
        window.location.href = paginaDeInicio(ingreso.rol);
    });

    // Al volver con "Atrás", el navegador puede restaurar la página tal como quedó
    window.addEventListener('pageshow', () => {
        entrando = false;
        boton.removeAttribute('aria-busy');
    });
}
