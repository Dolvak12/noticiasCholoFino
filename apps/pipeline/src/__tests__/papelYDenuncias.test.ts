import assert from 'node:assert/strict';
import { it } from 'node:test';
import { devolverTildes } from '../editorial/tildes.js';
import { cifraDestacada } from '../media/escenaTinta.js';
import { crujido, estadoDelPapel } from '../media/papelArrugado.js';
import { planearReelDibujado } from '../media/reelDibujado.js';
import { invitaADenunciar } from '../media/videoGenerator.js';

const base = { title: 'Nuevos grafitis dañan los arcos del Puente Roto en Cuenca', keyPoints: ['Limpiar los arcos exige productos especiales'], lugar: 'Puente Roto, Cuenca', duracion: 16, guion: 'En dos horas mancharon lo que costó dos semanas limpiar. El Puente Roto de Cuenca volvió a ser rayado con grafitis. Limpiarlos exige productos especiales y mucho cuidado. ¿Cómo lo cuidarías tú?' };

it('la foto sale una sola vez, después del titular, y la pregunta tiene su pantalla', () => {
  const p = planearReelDibujado({ ...base, foto: { path: 'x.jpg', credito: 'Foto de archivo' } });
  assert.equal(p[0]!.escena, 'grafiti');
  assert.deepEqual(p.map((x) => Boolean(x.foto)), [false, true, false, false]);
  assert.equal(p[1]!.texto, 'Puente Roto');
  assert.equal(p.at(-1)!.etiqueta, 'TÚ QUÉ DICES');
  assert.ok(planearReelDibujado(base).every((x) => !x.foto && x.escena !== 'papel'));
});

it('el papel llega cerrado, se abre del todo y termina arrugado', () => {
  assert.equal(estadoDelPapel(0.2, 4).abierto, 0);
  assert.equal(estadoDelPapel(2, 4).abierto, 1);
  assert.ok(estadoDelPapel(3.99, 4).abierto < 0.05);
  assert.equal(crujido(0.5).length, 24000);
});

it('invita a Denuncias solo cuando sirve y nunca en una nota dolorosa', () => {
  assert.ok(invitaADenunciar('Nuevos grafitis dañan el Puente Roto', 'Cuenca'));
  assert.ok(invitaADenunciar('Roban luminarias en Totoracocha', 'Cuenca'));
  assert.ok(!invitaADenunciar('Asalto deja un fallecido en Cuenca', 'Cuenca'));
  assert.ok(!invitaADenunciar('Roban luminarias en Paute', 'Azuay'));
  assert.ok(!invitaADenunciar('Orquesta ofrece un concierto navideño', 'Cuenca'));
});

it('devuelve las tildes que faltan sin tocar lo que está bien', () => {
  assert.equal(devolverTildes('¿Como frenar la delincuencia en la policia?'), '¿Cómo frenar la delincuencia en la policía?');
  assert.equal(devolverTildes('¿Como lo cuidarias tu?'), '¿Cómo lo cuidarías tú?');
  assert.equal(devolverTildes('¿Crees que varias calles como tu barrio necesitan luz?'), '¿Crees que varias calles como tu barrio necesitan luz?');
  assert.equal(devolverTildes('El cantón esta en alerta', 'Esta semana está en alerta'), 'El cantón esta en alerta');
  assert.equal(cifraDestacada('Se construyeron entre 1840 y 1850'), '');
});
