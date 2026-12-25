/** Muertes, violencia sexual y casos de menores: el reel cierra solo con la marca. */
export function esNotaDolorosa(texto: string): boolean {
  return /\b(muert\w*|muere\w*|murio|murieron|fallec\w*|asesin\w*|homicid\w*|femicid\w*|sicari\w*|cadaver\w*|sin vida|suicid\w*|violacion|violad[oa]\w*|abus\w* sexual\w*|velorio|sepelio|desaparecid\w*)\b/i.test(
    texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  );
}

/** Casos en que señalar el lugar puede identificar a la víctima: no se muestra el mapa ni se recrea nada. */
export function esCasoReservado(texto: string): boolean {
  return /\b(violaci\w*|violad[oa]\w*|abus\w* sexual\w*|femicid\w*|suicid\w*|violencia (intrafamiliar|de genero)|menor(es)? de edad|adolescente\w*|nin[oa]s?|bebes?)\b/i.test(
    texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  );
}
