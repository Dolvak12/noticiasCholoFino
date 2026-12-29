import assert from 'node:assert/strict';
import test from 'node:test';
import { consejoRespaldado } from '../editorial/consejo.js';
import { pulirNota } from '../editorial/redaccion.js';

// Consejos reales publicados entre el 27 y el 29 de diciembre de 2026.
test('el consejo que la nota no respalda no sale', () => {
  const crea = 'Los ahorristas de la Cooperativa CREA siguen sin recuperar su dinero. Hay calles deterioradas.';
  assert.equal(consejoRespaldado('Los ciudadanos deben revisar las vías alternas ante el deterioro vial y mantenerse atentos a los informes oficiales.', crea), undefined);
  assert.equal(consejoRespaldado('Llame al 1800 335 para recibir la devolución de su dinero.', crea), undefined);
});

test('conserva la oración útil y quita la de relleno', () => {
  assert.equal(
    consejoRespaldado('Evite la vía Tendales-San Rafael por el deslizamiento. Se recomienda utilizar vías alternas y estar atentos a las indicaciones de las autoridades.', 'Un deslizamiento bloquea la vía Tendales-San Rafael.'),
    'Evite la vía Tendales-San Rafael por el deslizamiento.'
  );
});

test('el consejo concreto se queda, aunque la cifra esté escrita de otra forma', () => {
  const c = 'Revisa si superas los $ 12.452 de ingresos y te corresponde declarar en 2027.';
  assert.equal(consejoRespaldado(c, 'La fracción básica exenta será de 12452 dólares en 2027.'), c);
  const via = 'Circule con extrema precaución por el riesgo de colapso en el kilómetro 30.';
  assert.equal(consejoRespaldado(via, 'Hay un socavón en el kilómetro 30.'), via);
});

test('pulirNota quita el recuadro sin respaldo y no toca lo demás', () => {
  const nota = { title: 'Robo de moto', summary: 'Robaron una moto en el sur.', bodyParagraphs: ['Desconocidos robaron una moto en el sur de Cuenca la noche del sábado.'], citizenImpact: 'Los vecinos deben mantenerse informados por los canales oficiales.' };
  const limpia = pulirNota(nota);
  assert.equal('citizenImpact' in limpia, false);
  assert.equal(limpia.title, nota.title);
});
