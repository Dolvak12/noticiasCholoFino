// Funciones de utilidad para manipular texto, números e imágenes
const recuperarTexto = function(idComponente) {
    const cmpTexto = document.getElementById(idComponente);
    if (!cmpTexto) {
        console.error(`No se encontró el elemento con id ${idComponente}.`);
        return null;
    }
    return cmpTexto.value;
};

const recuperarEntero = function(idComponente) {
    return parseInt(recuperarTexto(idComponente));
};

const recuperarFlotante = function(idComponente) {
    return parseFloat(recuperarTexto(idComponente));
};

const cambiarTexto = function(idComponente, mensaje) {
    const componente = document.getElementById(idComponente);
    if (componente) {
        componente.innerText = mensaje;
    } else {
        console.error(`No se encontró el elemento con id ${idComponente}.`);
    }
};

const cambiarImagen = function(idComponente, imagen) {
    const componente = document.getElementById(idComponente);
    if (componente) {
        componente.src = imagen;
    } else {
        console.error(`No se encontró el elemento con id ${idComponente}.`);
    }
};

const mostrarTexto = function(idComponente, mensaje) {
    const componente = document.getElementById(idComponente);
    if (componente) {
        componente.innerText = mensaje;
    } else {
        console.error(`No se encontró el elemento con id ${idComponente}.`);
    }
};

const mostrarTextoEnCaja = function(idComponente, mensaje) {
    const componente = document.getElementById(idComponente);
    if (componente) {
        componente.value = mensaje;
    } else {
        console.error(`No se encontró el elemento con id ${idComponente}.`);
    }
};

// Manejo de pop-ups para múltiples noticias
window.onload = function() {
    const noticias = document.querySelectorAll('.image-container img');
    const popups = document.querySelectorAll('.popup');
    
    // Asignar eventos de clic a todas las imágenes de noticias
    noticias.forEach(noticia => {
        noticia.addEventListener('click', function() {
            const popupId = noticia.getAttribute('data-id');
            mostrarPopup(popupId);
        });
    });

    // Asignar eventos de clic a todos los botones de cierre
    popups.forEach(popup => {
        const closeBtn = popup.querySelector('.close');
        if (closeBtn) {
            closeBtn.addEventListener('click', function() {
                const popupId = popup.id;
                cerrarPopup(popupId);
            });
        }
    });
};

// Función para mostrar el pop-up correspondiente
function mostrarPopup(popupId) {
    const popup = document.getElementById(popupId);
    if (popup) {
        popup.style.display = 'block';
    } else {
        console.error(`El pop-up con ID ${popupId} no fue encontrado.`);
    }
}

// Función para cerrar el pop-up correspondiente
function cerrarPopup(popupId) {
    const popup = document.getElementById(popupId);
    if (popup) {
        popup.style.display = 'none';
    } else {
        console.error(`El pop-up con ID ${popupId} no fue encontrado.`);
    }
}
