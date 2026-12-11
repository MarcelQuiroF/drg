import { API_URL } from './api.js';
import { paginaDeInicio, usaLaWeb } from './inicioPorRol.js';

const loginForm = document.getElementById('loginForm');

// Motivo por el que se volvió al login (sesión vencida o token inválido, #26), puesto por api.js
const avisoLogin = sessionStorage.getItem('aviso_login');
const avisoEl = document.getElementById('aviso-login');
if (avisoLogin && avisoEl) {
    avisoEl.textContent = avisoLogin;
    avisoEl.hidden = false;
}
sessionStorage.removeItem('aviso_login');

// El estado del día (abierto o cerrado) ya no se guarda en este navegador: lo consulta la pantalla
// principal al servidor después del login (#34). Se borra la marca vieja de las versiones anteriores.
localStorage.removeItem('dia_cerrado');

if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();

        const ci = document.getElementById('ci').value;
        const contrasenia = document.getElementById('password').value;

        try {
            const response = await fetch(`${API_URL}/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ci, contrasenia })
            });

            const data = await response.json();

            if (response.ok) {
                const rolUsuario = data.empleado.rol;
                // Cocina y cafetería van a la PWA del personal sin guardar la sesión de la web (#200)
                if (usaLaWeb(rolUsuario)) {
                    localStorage.setItem('token_drg', data.token);
                    localStorage.setItem('usuario_rol', rolUsuario);
                }
                window.location.href = paginaDeInicio(rolUsuario);
            } else {
                alert(data.message || 'Error al iniciar sesión');
            }
        } catch (error) {
            console.error('Error:', error);
            alert('No se pudo conectar con el servidor. Revisa que el backend esté corriendo.');
        }
    });
}
