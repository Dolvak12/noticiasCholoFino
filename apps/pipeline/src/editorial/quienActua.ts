import type { Acto } from '../media/actos.js';
import { esCasoReservado, esNotaDolorosa } from './sensibles.js';

/**
 * Qué hacen los muñequitos con cada frase. Solo actúan lo que la frase afirma:
 * "campaña para evitar robos" no muestra un robo, y un intento no termina en robo consumado.
 */

type Regla = {
  acto: Acto;
  si: RegExp;
  /** Usos de la misma palabra que no son la acción. */
  no?: RegExp;
  /** Afirma algo grave de alguien: no sale en notas con víctimas ni en casos reservados, ni si la frase lo niega. */
  grave?: true;
  /** Gesto genérico: cede ante el dibujo del tema y ante una cifra. */
  suave?: true;
};

const REGLAS: readonly Regla[] = [
  { acto: 'ebrio', grave: true, si: /\b(ebri[oa]s?|ebriedad|borrach[oa]s?|embriag\w+|embriaguez|(?:efectos|influencia) del alcohol|aliento a licor)\b/, no: /\b(coip|reformas?|leyes|ley|controles|sanciones)\b(?!.*\b(?:detenid|aprehendid|detuv))/ },
  { acto: 'alcotest', si: /\b(alcotest\w*|alcoholemia|alcoholimetr\w+|pruebas? de alcohol|grados de alcohol|gramos por litro|g\/l|alcohol en (?:la )?sangre)|\bcontroles\b.*\b(?:ebri[oa]s?|ebriedad|embriaguez|alcohol)\b/, no: /\b(plomo|glucosa|agua|coip)\b/ },
  { acto: 'asalto-intento', grave: true, si: /\b(intent\w+|tentativa|frustr\w+|impidi\w+|evitaron)\b.{0,45}\b(asalt\w+|robos?|robar\w*|atrac\w+|arranchar\w*)/ },
  { acto: 'persecucion', grave: true, si: /\b(persecucion|persigui\w+|a la fuga|huy(?:o|eron)|se fug(?:o|aron))\b/, no: /\bfugas? de (?:gas|agua|informacion)\b/ },
  { acto: 'detenido', si: /\b(detenid[oa]s?|detencion(?:es)?|detuv\w+|detien\w+|aprehen\w+|captur(?:o|an|aron|ad[oa]s?)|(?:la|su) captura|arrest\w+)\b/, no: /\b(captura (?:de )?(?:agua|carbono|pantalla|imagen\w*)|(?:obras?|proyecto|transito|trafico) (?:estan? )?deten\w+)\b/ },
  { acto: 'asalto', grave: true, si: /\b(asalt(?:o|os|aron|ad[oa]s?|antes?)|atrac(?:o|os|aron)|arranch\w+|despoj(?:o|aron|ad[oa]s?)|(?:robo|robos|robaron|robo de|sustrajeron) (?:de |su |sus |el |la |un |una )*(?:celular\w*|carteras?|bolsos?|mochilas?|telefonos?|pertenencias))\b/, no: /\bpor asalto\b/ },
  { acto: 'pelea', grave: true, si: /\b(rinas?|peleas?|pele(?:o|aron|aban)|agredi(?:o|eron|d[oa]s?)|agresion(?:es)?|golpiza|a golpes|golpearon)\b/, no: /\bagresion(?:es)? (?:sexual\w*|verbal\w*|digital\w*)\b/ },
  { acto: 'llamada-falsa', grave: true, si: /\b(extorsi\w+|vacunador\w+|estafas? (?:telefonicas?|por (?:telefono|llamadas?|whatsapp|mensajes?))|llamadas? (?:falsas?|sospechosas?|extorsivas?|fraudulentas?)|suplanta\w+)\b/ },
  { acto: 'decomiso', si: /\b(decomis\w+|incaut\w+|contrabando|(?:kilos|gramos|paquetes|toneladas|dosis|bloques) de (?:droga|cocaina|marihuana|pasta|alcaloide|sustancias))\b/, no: /\bmaquinaria incautada\b/ },
  { acto: 'mascota-rescatada', si: /\brescat\w+ (?:a |de |un |una |dos |tres |al )*(?:perr\w+|cachorr\w+|mascotas?|can|canes)\b/ },
  { acto: 'mascota', si: /\b(perr[oa]s?|perrit[oa]s?|mascotas?|canin[oa]s?|animales de compania)\b/, no: /\b(ataqu\w+|atac\w+|mord\w+|atropell\w+|envenen\w+|maltrat\w+|murio|muert\w+|guias? canin\w+|unidad canina|raza)\b/ },
  { acto: 'rescate', si: /\b(rescat(?:e|es|o|an|aron|ad[oa]s?|istas?)|puestos? a salvo|a buen recaudo)\b/, no: /\b(?:botes?|equipos?|curso|simulacro) de rescate\b|\brescate vehicular\b|\brescat\w+ (?:de |del |la |las |los |el )*(?:cultur\w*|patrimoni\w*|tradici\w*|memoria|saberes|identidad|financier\w*|economic\w*|valores|espacios?|historia)\b/ },
  { acto: 'busqueda', si: /\b(operativos? de busqueda|busqueda de (?:una?|el|la|los|las|personas?|dos|tres)|buscan a|desaparecid[oa]s?|sigue sin aparecer)\b/, no: /\b(?:aplicacion|app|alertas?|boton)\b/ },
  { acto: 'protesta', si: /\b(protest(?:a|as|an|aron|ar|antes)|planton(?:es)?|manifestantes?|manifestacion(?:es)?|marcha|marchas|marcharon|movilizacion(?:es)? (?:social|indigena|ciudadana)\w*|paro (?:nacional|indigena|de))\b/, no: /\b(?:en marcha|pus\w+ en marcha|marcha blanca|marcha atras|\d+ m marcha|manifestacion(?:es)? (?:religiosa|cultural|artistica|de fe)\w*)\b/ },
  { acto: 'baile', si: /\b(bail(?:e|es|an|ar|aron|arin\w*)|danzas?|danzantes?|comparsas?|pases? del nino|coreografi\w+|folclor\w*)\b/, no: /\b(?:cierres? via\w*|desvios?|rutas alternas)\b/ },
  { acto: 'siembra', si: /\b(siembr(?:a|an|as)|sembr(?:ar|aron|ado|ados|o)|sembraran|reforest\w+|cosech\w+|agricultor\w*|plantas nativas)\b/, no: /\b(?:siembra\w* (?:de )?(?:dudas|terror|panico|miedo)|sembrar (?:terror|panico|miedo))\b/ },
  { acto: 'barrido', si: /\b(mingas?|barr(?:er|ido|en|ieron)|limpiez\w+ (?:de |en |del )(?:las |los |la |el )?(?:calles?|parques?|plazas?|rios?|quebradas?|veredas?|mercados?|sumideros?|barrios?)|recoleccion de (?:basura|desechos|residuos)|recicl\w+|(?:toneladas|bolsas) de (?:basura|desechos|residuos|escombros))\b/, no: /\b(?:tasas?|planillas?|cobros?|tarifas?)\b/ },
  { acto: 'premio', si: /\b(premi(?:o|os|an|aron|ad[oa]s?|acion)|distincion(?:es)?|galard\w+|medallas?|condecor\w+|recib\w+ (?:un |el )?reconocimiento)\b/, no: /\bpremio(?:s)? (?:de la )?loteria\b/ },
  { acto: 'firma', si: /\b(firm(?:a|an|o|aron|aran|ar|ad[oa]s?)|suscrib(?:e|en|io|ieron)|suscripcion de(?:l)?|convenios?|alianzas? (?:con|entre|estrategica\w*|academica\w*))\b/, no: /\b(?:sin firmar|diferencias|no firm\w+)\b|\bfirma (?:electronica|digital|consultora|comercial|auditora)\b|\bfirmas de respaldo\b/ },
  { acto: 'cruce-peatonal', si: /\b(peaton(?:es)?|pasos? cebra|cruces? peatonal\w*|cruzar la (?:calle|via|avenida))\b/, no: /\b(atropell\w+|fallec\w+|muert\w+|puentes?)\b/ },
  { acto: 'cuadrilla', si: /\b(cuadrillas?|obreros?|albanil\w*|jornaler\w*|bacheo|(?:trabajos|labores) de (?:reparacion|mantenimiento|repavimentacion|bacheo)|repar(?:an|aron|aran))\b/, no: /\b(?:agua potable|electric\w+)\b/ },
  { acto: 'venta', suave: true, si: /\b(vende(?:n|r|dor\w*)?|comerciantes?|ferias?|emprendedor\w*|emprendimientos?|productor(?:es|as)|compradores?)\b/, no: /\b(?:sri|declaracion(?:es)?|contribuyentes?|tribut\w+|vende humo|productor(?:es|as)? (?:musical\w*|general\w*|ejecutiv\w*))\b/ },
  { acto: 'consulta-medica', suave: true, si: /\b(brigadas? medicas?|atencion medica|(?:el|la|los|las|un|una|por) medic[oa]s?|pacientes?|enfermer[oa]s?|vacunacion|chequeos?|consultas? (?:medicas?|externa))\b/, no: /\bconsulta popular\b/ },
  { acto: 'aula', suave: true, si: /\b(estudiantes?|docentes?|profesor\w*|alumn[oa]s?|clases|capacit(?:acion\w*|aron|an|ar)|talleres (?:de|sobre|para)|charlas?|(?<!en )cursos?)\b/, no: /\b(?:suspen\w+|sin clases|protest\w+)\b/ },
  { acto: 'fila', suave: true, si: /\b(filas?|turnos?|tramites?|ventanillas?|matricul\w+|inscribirse|inscripcion(?:es)?)\b/ },
  { acto: 'vocero', suave: true, si: /\b(rueda de prensa|anunci(?:a|o|an|aron)|inform(?:o|aron)|declar(?:o|aron)|explic(?:o|aron|a)|senal(?:o|aron)|asegur(?:o|aron)|advirti\w+|advierte\w*|aclar(?:a|o|aron)|sostuvo|voceros?)\b/, no: /\basegur\w+ (?:la |su |el |un |el cupo )*(?:clasificacion|permanencia|cupo|victoria|titulo|puesto)\b/ },
];

/** Palabras que convierten el hecho en algo que no pasó o que se quiere evitar, justo antes de nombrarlo. */
const NO_PASO = /\b(evitar|prevenir|prevencion|contra|combatir|reducir|frenar|disminu\w+|campanas?|simulacros?|sin|cero|ningun\w*|nadie|no (?:hubo|se \w+|fue\w*|esta\w*)|ante posibles?|posibles?|riesgo de|en caso de|si (?:es|eres|fue|sufre|sufres)|denuncie|victimas? de)\b[^.;]{0,38}$/;

/** El delito como estadística o tema: cifras del año, un índice, una ley. */
const EN_GENERAL = /\b(cifras?|estadisticas?|indices?|tasa|porcentaje|bajaron|subieron|aumentaron|disminuyeron|durante (?:el )?20\d\d|al ano)\b/;

const LO_QUE_SE_LLEVA_ENCIMA = /\b(celular\w*|telefonos?|carteras?|bolsos?|mochilas?|billeteras?|pertenencias|joyas?|arranch\w+|transeunte\w*|peaton\w*|prendas)\b/;

const plano = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function actoDe(frase: string, notaCompleta = frase): { acto: Acto; suave: boolean } | null {
  const t = plano(frase);
  const duelo = esNotaDolorosa(notaCompleta);
  const reservado = esCasoReservado(notaCompleta);
  for (const r of REGLAS) {
    const m = r.si.exec(t);
    if (!m || r.no?.test(t)) continue;
    const antes = t.slice(0, m.index);
    if ((r.grave || r.acto === 'detenido' || r.acto === 'decomiso') && NO_PASO.test(antes)) continue;
    if (r.grave && (duelo || reservado || (r.acto !== 'ebrio' && EN_GENERAL.test(t)))) continue;
    // Con víctimas o menores de por medio no hay fiesta ni recreación: solo autoridades, búsqueda y ayuda.
    if (duelo && !['alcotest', 'detenido', 'decomiso', 'rescate', 'busqueda', 'protesta', 'vocero'].includes(r.acto)) continue;
    if (reservado && ['detenido', 'decomiso'].includes(r.acto)) continue;
    let hecho = r.acto;
    // Si a quien rescatan es un animal, no se dibuja a una persona saliendo de un hueco.
    if (hecho === 'rescate') {
      const rescatado = plano(notaCompleta).match(/\brescat\w+ (?:a |al |de |del |un |una |dos |tres |el |la |los |las )*(\w+)/)?.[1] ?? '';
      if (/^(?:perr|cachorr|mascota|can$|canes$|gat[oa])/.test(rescatado)) hecho = 'mascota-rescatada';
      else if (/^(?:venad|vaca|ganado|ave|aves$|oso|condor|animal|fauna|especie|lob|zorr|caball|llama|alpaca|buho|loro|tortuga|puma)/.test(rescatado)) return null;
    }
    // El tirón de la cartera solo si se llevaron algo que se lleva encima: a un departamento no se lo asalta así.
    if (hecho === 'asalto' && !LO_QUE_SE_LLEVA_ENCIMA.test(t)) hecho = 'asalto-susto';
    if (hecho === 'asalto-intento' && !LO_QUE_SE_LLEVA_ENCIMA.test(t)) hecho = 'asalto-frustrado';
    return { acto: hecho, suave: Boolean(r.suave) };
  }
  return null;
}

/** ¿El que aparece ebrio iba manejando? Solo entonces su vehículo se ve detrás. */
export const ibaManejando = (nota: string): boolean => /\b(conduc\w+|chofer\w*|manej\w+|al volante|transportistas?)\b/.test(plano(nota));
