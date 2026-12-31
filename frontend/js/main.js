import { iniciarAccesibilidad } from './accesibilidad.js';
import { colocarGlobo, iniciarMenuMovil } from './menuMovil.js';
import { authFetch, cerrarSesion } from './api.js';
import { cerrarNotificacion } from './utils.js';
import { paginaDeInicio, usaLaWeb } from './inicioPorRol.js';
import { cargarHTML, nombreRol } from './utils.js';

import { initMesas } from './modules/mesas.js';
import { cargarProductosPage } from './modules/productos.js';
import { cargarOrdenesPage } from './modules/ordenes.js';
import { cargarAsistenciaPage } from './modules/asistencia.js';
import { cargarReservasPage } from './modules/reservas.js';
import { initCargaMasivaPuntos } from './modules/cargaMasivaPuntos.js';

import { initAdminDashboard } from './modules/adminDashboard.js';
import { initAdminProductos } from './modules/adminProductos.js';
import { initAdminEspacio } from './modules/adminEspacio.js';
import { initAdminEmpleados } from './modules/adminEmpleados.js';
import { initAdminImportacion } from './modules/adminImportacion.js';
import { initAdminAsistencias } from './modules/adminAsistencias.js';
import { initAdminDescuentos } from './modules/adminDescuentos.js';
import { initAdminPuntos } from './modules/adminPuntos.js';
import { initAdminConfiguracion } from './modules/adminConfiguracion.js';
import { initAdminSinConexion } from './modules/adminSinConexion.js';
import { initAdminCierres } from './modules/adminCierres.js';
import { initAdminOperaciones } from './modules/adminOperaciones.js';
import { initAdminOrdenes } from './modules/adminOrdenes.js';

const token = localStorage.getItem('token_drg');
const rol = localStorage.getItem('usuario_rol');
const path = window.location.pathname;

if (!token) {
    window.location.href = 'login.html';
}

if (path.includes('indexAdmin.html') && rol !== 'ADMIN') {
    alert('Acceso denegado: Área restringida.');
    window.location.href = 'index.html';
}

document.addEventListener('click', (e) => {
    if (e.target.id === 'btn-close-notification' || e.target.id === 'close-notification-modal') {
        cerrarNotificacion();
        return;
    }

    if (e.target.id === 'modal-overlay') {
        const notificationModal = document.getElementById('notification-modal');
        if (notificationModal && notificationModal.classList.contains('custom-modal-visible')) {
            cerrarNotificacion();
        }

        const deleteModal = document.getElementById('delete-modal');
        if (deleteModal && deleteModal.classList.contains('custom-modal-visible')) {
            document.getElementById('close-delete-modal')?.click();
        }

        const modalAprobar = document.getElementById('modal-aprobar');
        if (modalAprobar && modalAprobar.classList.contains('custom-modal-visible')) {
            document.getElementById('btn-cerrar-aprobar')?.click();
        }

        const reservaModal = document.getElementById('reserva-modal');
        if (reservaModal && reservaModal.classList.contains('custom-modal-visible')) {
            document.getElementById('close-reserva-modal')?.click();
        }
    }
});

// Estado del día en el servidor (#34): sin un día abierto no se toman órdenes
async function verificarDiaAbierto() {
    const res = await authFetch('/jornadas/actual');
    if (!res.ok) return;
    const { abierta } = await res.json();
    if (!abierta) window.location.href = 'cerrado.html';
}

async function habilitarMenuPuntos() {
    const enlace = document.getElementById('menu-puntos');
    try {
        const res = await authFetch('/puntos/carga-masiva', { avisarSinPermiso: false });
        if (!res.ok || (await res.json()).puede_usar !== true) return;
        enlace.closest('.menu-item').hidden = false;
        enlace.addEventListener('click', () => cargarHTML('../html/carga-masiva-puntos.html', initCargaMasivaPuntos));
    } catch {
        // El menú queda oculto si no se puede comprobar el permiso.
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    const sidebar = document.getElementById('sidebar');
    const menuBtn = document.getElementById('menu-btn');
    const menusItemsDropDown = document.querySelectorAll('.menu-item-dropdown');
    const menusItemsStatic = document.querySelectorAll('.menu-item-static');

    if (path.includes('indexAdmin.html')) {
        cargarHTML('../html/admin-registros.html', initAdminDashboard);

        // #347: historial de cierres de caja
        document.getElementById('menu-admin-cierres')?.addEventListener('click', () => {
            cargarHTML('../html/admin-cierres.html', initAdminCierres);
        });

        // #47: órdenes que abrió y cobros que registró un empleado en un rango de días
        document.getElementById('menu-admin-operaciones')?.addEventListener('click', () => {
            cargarHTML('../html/admin-operaciones.html', initAdminOperaciones);
        });
        // #46: órdenes de un día, con quién abrió y quién cobró cada una
        document.getElementById('menu-admin-ordenes')?.addEventListener('click', () => {
            cargarHTML('../html/admin-ordenes.html', initAdminOrdenes);
        });

        document.getElementById('menu-admin-asistencias')?.addEventListener('click', () => {
            cargarHTML('../html/admin-asistencias.html', initAdminAsistencias);
        });

        document.getElementById('menu-admin-registros')?.addEventListener('click', () => {
            cargarHTML('../html/admin-registros.html', initAdminDashboard);
        });

        document.getElementById('menu-admin-empleados')?.addEventListener('click', () => {
            cargarHTML('../html/admin-empleados.html', initAdminEmpleados);
        });

        document.getElementById('menu-admin-espacio')?.addEventListener('click', () => {
            cargarHTML('../html/admin-espacio.html', initAdminEspacio);
        });

        document.getElementById('menu-admin-productos')?.addEventListener('click', () => {
            cargarHTML('../html/admin-productos.html', initAdminProductos);
        });

        document.getElementById('menu-admin-importacion')?.addEventListener('click', () => {
            cargarHTML('../html/admin-importacion.html', initAdminImportacion);
        });

        // Control de descuentos (#39, RF-49)
        document.getElementById('menu-admin-descuentos')?.addEventListener('click', () => {
            cargarHTML('../html/admin-descuentos.html', initAdminDescuentos);
        });
        document.getElementById('menu-admin-puntos')?.addEventListener('click', () => {
            cargarHTML('../html/admin-puntos.html', initAdminPuntos);
        });
        document.getElementById('menu-admin-configuracion')?.addEventListener('click', () => {
            cargarHTML('../html/admin-configuracion.html', initAdminConfiguracion);
        });
        // #298: revisión de lo subido sin internet (conflictos y avisos)
        document.getElementById('menu-admin-sin-conexion')?.addEventListener('click', () => {
            cargarHTML('../html/admin-sin-conexion.html', initAdminSinConexion);
        });
    } else {
        cargarHTML('../html/mesas.html', initMesas);

        document
            .getElementById('menu-mesas')
            ?.addEventListener('click', () => cargarHTML('../html/mesas.html', initMesas));

        document.getElementById('menu-productos')?.addEventListener('click', () => {
            const mesaGuardada = sessionStorage.getItem('mesaSeleccionada');
            if (mesaGuardada) cargarProductosPage(mesaGuardada);
            else alert('Seleccione una mesa primero.');
        });

        document.getElementById('menu-ordenes')?.addEventListener('click', cargarOrdenesPage);

        document.getElementById('menu-asistencia')?.addEventListener('click', () => {
            cargarHTML('../html/asistencia.html', cargarAsistenciaPage);
        });

        document.getElementById('menu-reservar')?.addEventListener('click', cargarReservasPage);
        void habilitarMenuPuntos();

        // "Cerrar el día" lleva a cerrado.html, que cierra en el servidor con el CI y la contraseña (#34).
        // Con el día cerrado (aquí o desde otro navegador), la pantalla principal manda ahí.
        verificarDiaAbierto().catch(() => {
            // Si falla la red, la caja comprueba /salud. No asumir que la jornada está cerrada.
        });
    }

    try {
        const response = await authFetch('/empleados/perfil');
        if (response && response.ok) {
            const data = await response.json();
            const nombreEl = document.getElementById('user-name');
            const rolEl = document.getElementById('user-role');
            if (nombreEl) nombreEl.textContent = data.empleado.nombre;
            if (rolEl) rolEl.textContent = nombreRol(data.empleado.rol);
            // El perfil trae el rol de la base (#60). Si el administrador lo cambió después del login,
            // se guarda el nuevo y se recarga la pantalla que le toca, para que el menú coincida con lo
            // que el servidor le deja hacer
            if (data.empleado.rol && data.empleado.rol !== rol) {
                // Si ahora es de cocina o cafetería, la sesión de la web ya no le sirve (#200)
                if (usaLaWeb(data.empleado.rol)) {
                    localStorage.setItem('usuario_rol', data.empleado.rol);
                } else {
                    localStorage.removeItem('token_drg');
                    localStorage.removeItem('usuario_rol');
                }
                window.location.href = paginaDeInicio(data.empleado.rol);
            }
        }
    } catch (error) {
        console.error(error);
    }

    document.getElementById('logout-btn')?.addEventListener('click', cerrarSesion);

    menuBtn?.addEventListener('click', () => sidebar.classList.toggle('minimize'));
    iniciarMenuMovil(sidebar);
    iniciarAccesibilidad();

    menusItemsDropDown.forEach((menuItem) =>
        menuItem.addEventListener('click', () => {
            const subMenu = menuItem.querySelector('.sub-menu');
            const isActive = menuItem.classList.toggle('sub-menu-toggle');
            if (subMenu) {
                subMenu.style.height = isActive ? `${subMenu.scrollHeight + 6}px` : '0';
                subMenu.style.padding = isActive ? '0.2rem 0' : '0';
            }
            menusItemsDropDown.forEach((item) => {
                if (item !== menuItem) {
                    const otherSubmenu = item.querySelector('.sub-menu');
                    if (otherSubmenu) {
                        item.classList.remove('sub-menu-toggle');
                        otherSubmenu.style.height = '0';
                        otherSubmenu.style.padding = '0';
                    }
                }
            });
        })
    );

    menusItemsStatic.forEach((menuItem) =>
        menuItem.addEventListener('mouseenter', () => {
            if (!sidebar.classList.contains('minimize')) return;
            colocarGlobo(menuItem);
            menusItemsDropDown.forEach((item) => {
                const otherSubmenu = item.querySelector('.sub-menu');
                if (otherSubmenu) {
                    item.classList.remove('sub-menu-toggle');
                    otherSubmenu.style.height = '0';
                    otherSubmenu.style.padding = '0';
                }
            });
        })
    );

    document.addEventListener('click', (e) => {
        // «Modo oscuro» no abre una pantalla: no queda marcada como la activa
        const link = e.target.closest('.menu-link:not(.menu-tema)');
        if (!link) return;
        document.querySelectorAll('.menu-item, .menu-link').forEach((i) => i.classList.remove('active'));
        link.classList.add('active');
        const parentItem = link.closest('.menu-item');
        if (parentItem) parentItem.classList.add('active');
    });
});
