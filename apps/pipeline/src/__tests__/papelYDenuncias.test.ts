import assert from 'node:assert/strict';
import { it } from 'node:test';
import { abrirPreguntas, devolverTildes } from '../editorial/tildes.js';
import { cifraDestacada } from '../media/escenaTinta.js';
import { estadoDelPapel } from '../media/papelArrugado.js';
import { planearReelDibujado } from '../media/reelDibujado.js';
import { invitaADenunciar, invitacionDenuncias } from '../media/videoGenerator.js';

const base = { title: 'Nuevos grafitis dañan los arcos del Puente Roto en Cuenca', keyPoints: ['Limpiar los arcos exige productos especiales'], lugar: 'Puente Roto, Cuenca', duracion: 16, guion: 'En dos horas mancharon lo que costó dos semanas limpiar. El Puente Roto de Cuenca volvió a ser rayado con grafitis. Limpiarlos exige productos especiales y mucho cuidado. ¿Cómo lo cuidarías tú?' };

it('la foto sale una sola vez, después del titular, y la pregunta tiene su pantalla', () => {
  const p = planearReelDibujado({ ...base, foto: { path: 'x.jpg', credito: 'Foto de archivo' } });
  assert.equal(p[0]!.escena, 'grafiti');
  assert.equal(p.filter((x) => x.foto).length, 1);
  assert.ok(p[1]!.foto);
  assert.equal(p[1]!.texto, 'Puente Roto');
  assert.equal(p.at(-1)!.etiqueta, 'TÚ QUÉ DICES');
  assert.ok(planearReelDibujado(base).every((x) => !x.foto && x.escena !== 'papel'));
});

it('el papel llega cerrado, se abre del todo y termina arrugado', () => {
  assert.equal(estadoDelPapel(0.2, 4).abierto, 0);
  assert.equal(estadoDelPapel(2, 4).abierto, 1);
  assert.ok(estadoDelPapel(3.99, 4).abierto < 0.05);
});

it('Denuncias sale en todos los videos y el tono cambia con la nota', () => {
  const casos = [
    ['Roban luminarias en Totoracocha', 'Cuenca', 'denuncias'],
    ['Roban luminarias en Paute', 'Azuay', 'denuncias-general'],
    ['Orquesta ofrece un concierto navideño', 'Cuenca', 'denuncias-general'],
    ['Asalto deja un fallecido en Cuenca', 'Cuenca', 'denuncias-sobria'],
  ] as const;
  for (const [titulo, zona, clave] of casos) {
    const i = invitacionDenuncias(titulo, zona);
    assert.equal(i.clave, clave);
    assert.match(i.voz, /cholofino\.com\/denuncias/);
  }
  // Con una muerte de por medio no se le pregunta nada a la gente.
  assert.doesNotMatch(invitacionDenuncias('Hallan sin vida a un hombre', 'Cuenca').voz, /\?/);
});

it('si el guion abre con una pregunta, esa va primero y el titular la contesta', () => {
  const p = planearReelDibujado({
    title: 'EMAC admite cobros duplicados y ofrece devolver el dinero',
    keyPoints: ['Los reclamos se reciben en las oficinas de la empresa'],
    lugar: 'Cuenca',
    duracion: 15,
    guion: '¿Por qué te cobraron doble la basura? EMAC admitió cobros duplicados en las planillas de Cuenca. Puedes pedir la devolución en sus oficinas con tu planilla. ¿Te ha pasado?',
    foto: { path: 'x.jpg', credito: 'Foto de archivo' },
  });
  assert.equal(p[0]!.texto, '¿Por qué te cobraron doble la basura?');
  assert.match(p[1]!.texto, /^EMAC admite/);
  assert.equal(p.filter((x) => x.foto).length, 1);
  assert.ok(p.every((x) => x.durationSec <= 6));
});

it('la invitación completa a denunciar es para hechos de barrio en Cuenca', () => {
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

it('una pregunta sin "¿" tiene su propia pantalla y no se repite', () => {
  assert.equal(abrirPreguntas('Destruyeron dos motobombas. Conoces de otras zonas afectadas en Azuay?'), 'Destruyeron dos motobombas. ¿Conoces de otras zonas afectadas en Azuay?');
  assert.equal(abrirPreguntas('¿Qué opinas? Y tu barrio?'), '¿Qué opinas? ¿Y tu barrio?');
  for (const igual of ['¿Qué cambiarías primero en tu calle?', 'Y ahora, ¿qué sigue?', 'No hubo detenidos.']) assert.equal(abrirPreguntas(igual), igual);
  assert.equal(devolverTildes('Como lo cuidarias tu?'), '¿Cómo lo cuidarías tú?');

  const guion = devolverTildes('Militares destruyeron dos motobombas y material de minería ilegal en el sector Infiernillo de Sígsig. El operativo cerró sin personas detenidas, según el reporte militar. Conoces de otras zonas afectadas en Azuay?');
  const planos = planearReelDibujado({ title: 'Militares destruyen material de minería ilegal en Infiernillo, Sígsig', keyPoints: ['Incautación y destrucción de 2 motobombas y 2 platos de lavado'], lugar: 'Sígsig, Azuay', guion, duracion: 13 });
  const ultimo = planos.at(-1)!;
  // Se contesta con sí o no: salen los carteles.
  assert.deepEqual([ultimo.escena, ultimo.etiqueta, ultimo.texto], ['si-o-no', 'TÚ QUÉ DICES', '¿Conoces de otras zonas afectadas en Azuay?']);
});
