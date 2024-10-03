recuperarTexto=function(idComponente){
    let cmpTexto;
    let valor;
    cmpTexto=document.getElementById(idComponente);
    if (cmpTexto === null) {
        console.error(`No se encontró el elemento con id ${idComponente}.`);
        return null;
    }
    valor=cmpTexto.value;
    return valor;
}

recuperarEntero=function(idComponente){
    let valor;
    let valorEntero;
    valor=recuperarTexto(idComponente);
    valorEntero=parseInt(valor);
    return valorEntero;
}

recuperarFlotante=function(idComponente){
    let valor;
    let valorFloat;
    valor=recuperarTexto(idComponente);
    valorFloat=parseFloat(valor);
    return valorFloat;
}

cambiarTexto=function(idComponente,mensaje){
    let componente;
    componente=document.getElementById(idComponente);
    componente.innerText=mensaje;
}

cambiarImagen=function(idComponente,imagen){
    let componente;
    componente=document.getElementById(idComponente);
    componente.src=imagen;
}

mostrarImagen = function (idComponente, rutaImagen) {
    let componente;
    componente = document.getElementById(idComponente);
    componente.src = rutaImagen;
}

mostrarTexto = function (idComponente, mensaje) {
    let componente;
    componente = document.getElementById(idComponente);
    componente.innerText = mensaje;
}

mostrarTextoEnCaja = function (idComponente, mensaje) {
    let componente;
    componente = document.getElementById(idComponente);
    componente.value = mensaje;
}

window.onload = function() {
    // Asignar evento de clic a la imagen para mostrar el pop-up
    const noticiaImagen = document.getElementById('noticiaImagen');
    const closePopup = document.getElementById('closePopup');
    
    if (noticiaImagen && closePopup) {
        noticiaImagen.addEventListener('click', mostrarPopup);
        closePopup.addEventListener('click', cerrarPopup);
    } else {
        console.error("No se encontraron los elementos necesarios para el pop-up.");
    }
};

document.addEventListener('DOMContentLoaded', function() {
    const noticiaImagen = document.getElementById('noticiaImagen');
    const closePopup = document.getElementById('closePopup');
    
    if (noticiaImagen && closePopup) {
        noticiaImagen.addEventListener('click', mostrarPopup);
        closePopup.addEventListener('click', cerrarPopup);
    } else {
        console.error("No se encontraron los elementos necesarios para el pop-up.");
    }
});

// Función para mostrar el pop-up
function mostrarPopup() {
    const popup = document.getElementById('popup');
    popup.style.display = 'block'; // Muestra el pop-up
}

// Función para cerrar el pop-up
function cerrarPopup() {
    const popup = document.getElementById('popup');
    popup.style.display = 'none'; // Oculta el pop-up
}

// Asignar evento de clic a la imagen para mostrar el pop-up
document.getElementById('noticiaImagen').addEventListener('click', mostrarPopup);

// Asignar evento de clic al botón de cerrar para ocultar el pop-up
document.getElementById('closePopup').addEventListener('click', cerrarPopup);
