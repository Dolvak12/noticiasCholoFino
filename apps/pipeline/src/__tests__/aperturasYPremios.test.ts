import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateAdvertorialFilter } from '../editorial/advertorialFilter.js';

const publicidad = (title: string, summary: string) => evaluateAdvertorialFilter({ title, summary }).rejected;

test('la apertura de un negocio y el premio a una empresa no son noticia', () => {
  assert.equal(publicidad('Plaza Santa Cecilia abre nuevo complejo comercial en el sector El Cebollar de Cuenca', 'El nuevo centro comercial cuenta con 10 locales y gimnasio.'), true);
  assert.equal(publicidad('Arca Continental Ecuador recibe distinción por sus 20 años de trayectoria', 'La corporación empresarial fue reconocida como benefactora.'), true);
});

test('la obra pública, los productores y los problemas de un local siguen entrando', () => {
  assert.equal(publicidad('Municipio de Cuenca inaugura locales comerciales en el mercado 10 de Agosto', 'La Alcaldía entregó los puestos.'), false);
  assert.equal(publicidad('Productores de Cumbe lanzan su marca de lácteos Nuna Warmi en Cuenca', 'La Asociación de Productores inauguró una planta.'), false);
  assert.equal(publicidad('Farmasol cierra 15 puntos de venta en Cuenca', 'La cadena abre un proceso de traslado de su tienda central.'), false);
  assert.equal(publicidad('Vecinos rechazan la apertura de una tienda de licores', 'Los moradores piden que no se abra.'), false);
});
