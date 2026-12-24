// Teclado en la web de caja y administración (RNF-09, #74). Vale para todas las ventanas sin que cada vista
// tenga que acordarse: se mira qué ventana está visible (por su clase) y, mientras lo está,
//   - el foco entra en ella y Tab no se sale;
//   - Escape pulsa su botón de cerrar (.close-btn o [data-cerrar]), así corre el mismo código que con el mouse;
//   - al cerrarse, el foco vuelve a lo que la abrió.
// Los <dialog> con showModal() ya hacen todo eso solos en el navegador, y aquí se dejan en paz.

const VENTANAS = '.custom-modal-visible, .notepad-visible, .mover-orden-fondo';
const ENFOCABLES = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

const sePuedeEnfocar = (el) => !el.disabled && el.type !== 'hidden' && el.getClientRects().length > 0;

const enfocables = (ventana) => [...ventana.querySelectorAll(ENFOCABLES)].filter(sePuedeEnfocar);

// Dónde cae el foco al abrir: lo marcado con data-foco, el primer campo, "Cancelar" o el primer botón que
// no sea la ×. Así Enter no confirma nada que la persona todavía no eligió.
function focoInicial(ventana) {
    const lista = enfocables(ventana);
    return (
        lista.find((el) => el.matches('[data-foco]')) ??
        lista.find((el) => el.matches('input, select, textarea')) ??
        lista.find((el) => el.matches('.btn-secondary')) ??
        lista.find((el) => !el.matches('.close-btn')) ??
        lista[0]
    );
}

function nombrar(ventana, numero) {
    const dialogo = ventana.querySelector('[role="dialog"]') ?? ventana;
    dialogo.setAttribute('role', 'dialog');
    dialogo.setAttribute('aria-modal', 'true');
    const titulo = dialogo.querySelector('h2, h3');
    if (titulo) {
        titulo.id ||= `titulo-ventana-${numero}`;
        dialogo.setAttribute('aria-labelledby', titulo.id);
    }
}

export function iniciarAccesibilidad(doc = document) {
    const abiertas = []; // { ventana, volverA }, la de arriba al final
    const historial = []; // últimos elementos con foco
    let contador = 0;

    const volver = (elemento) => {
        if (!elemento) return;
        // Si la vista volvió a pintar la lista, el botón es otro con la misma clave
        const clave = elemento.dataset?.focoClave;
        const destino = elemento.isConnected ? elemento : clave && doc.querySelector(`[data-foco-clave="${clave}"]`);
        destino?.focus();
    };

    const enfocar = (ventana) => {
        if (!ventana.contains(doc.activeElement)) focoInicial(ventana)?.focus();
    };

    const sincronizar = () => {
        const visibles = [...doc.querySelectorAll(VENTANAS)];
        const arriba = abiertas.at(-1);
        for (let i = abiertas.length - 1; i >= 0; i--) {
            if (!visibles.includes(abiertas[i].ventana)) abiertas.splice(i, 1);
        }
        if (arriba && !visibles.includes(arriba.ventana)) volver(arriba.volverA);

        for (const ventana of visibles) {
            if (abiertas.some((a) => a.ventana === ventana)) continue;
            const volverA = historial.findLast((el) => el.isConnected && !ventana.contains(el)) ?? historial.at(-1);
            abiertas.push({ ventana, volverA });
            nombrar(ventana, ++contador);
            enfocar(ventana);
            // Con la transición, la ventana recién abierta todavía puede no aceptar el foco
            setTimeout(() => abiertas.at(-1)?.ventana === ventana && enfocar(ventana), 60);
        }
    };

    new MutationObserver(sincronizar).observe(doc.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class']
    });

    doc.addEventListener('focusin', (e) => {
        historial.push(e.target);
        if (historial.length > 10) historial.shift();
    });

    doc.addEventListener('keydown', (e) => {
        // Un elemento con role="button" (no es un <button>) responde a Enter y Espacio
        if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role="button"]:not(button)')) {
            e.preventDefault();
            e.target.click();
            return;
        }

        const ventana = abiertas.at(-1)?.ventana;
        if (!ventana || doc.querySelector('dialog[open]')) return;

        if (e.key === 'Escape') {
            e.preventDefault();
            ventana.querySelector('.close-btn, [data-cerrar]')?.click();
        } else if (e.key === 'Tab') {
            const lista = enfocables(ventana);
            if (lista.length === 0) return;
            const i = lista.indexOf(doc.activeElement);
            const siguiente = e.shiftKey ? (i <= 0 ? lista.length - 1 : i - 1) : (i + 1) % lista.length;
            e.preventDefault();
            lista[siguiente].focus();
        }
    });
}
