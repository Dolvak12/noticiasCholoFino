import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { RewrittenArticle } from '../ai/paraphraser.js';
import { evaluarFrenoCalidad } from '../editorial/frenoCalidad.js';
import { nombreVisibleFuente } from '../editorial/hechosDuros.js';
import { OFFICIAL_SOURCES } from '../config/sources.js';

function baseArticle(overrides: Partial<RewrittenArticle> = {}): RewrittenArticle {
  return {
    title: 'Titular informativo de prueba en Cuenca',
    summary: 'Resumen periodístico de prueba sobre un hecho local en Cuenca.',
    keyPoints: [
      'Primer dato confirmado por la entidad responsable en Cuenca.',
      'Segundo dato relevante para los habitantes del sector.',
    ],
    bodyParagraphs: [
      'La entidad competente informó sobre la situación registrada este jueves en Cuenca.',
      'Según el reporte preliminar, los equipos técnicos permanecen en el sitio.',
      'Las autoridades señalaron que las labores continuarán durante la jornada.',
      'Se recomienda a la ciudadanía seguir los canales oficiales para actualizaciones.',
    ],
    sections: [],
    factBox: [
      { label: 'Zona', value: 'Cuenca' },
      { label: 'Estado', value: 'En seguimiento' },
    ],
    citizenImpact: 'La ciudadanía debe seguir las recomendaciones oficiales de seguridad.',
    category: 'actualidad',
    zone: 'Cuenca',
    badge: 'Cuenca',
    tags: ['cuenca', 'ecuador'],
    fbCaption: 'Actualización verificada desde Cuenca con información de servicio ciudadano.',
    ...overrides,
  };
}

describe('Freno de calidad previo a publicación', () => {
  it('retiene el caso real de pirotecnia mezclado con tranvía y fuente "(API)"', () => {
    const pirotecniaMixta = baseArticle({
      title: 'Cuenca prohíbe la pirotecnia en el Centro Histórico tras incendio en San Francisco',
      summary:
        'El Municipio de Cuenca restringió la venta y uso de fuegos artificiales en el casco central tras el incendio del árbol navideño en la plaza de San Francisco.',
      keyPoints: [
        'El incendio del árbol navideño fue provocado por un artefacto pirotécnico.',
        'La nueva disposición prohíbe la venta y uso de pirotecnia en el Centro Histórico.',
        'El sistema tranviario mantiene un déficit operativo anual de dos millones de dólares.',
      ],
      bodyParagraphs: [
        'El Municipio de Cuenca prohibió la venta y el uso de pirotecnia en el Centro Histórico tras el incendio del árbol navideño en la plaza de San Francisco.',
        'La administración municipal informó que la decisión busca evitar nuevos incidentes.',
        'El sistema tranviario, que requiere 45.000 pasajeros diarios, registra un déficit operativo anual de dos millones de dólares.',
      ],
      sections: [
        {
          heading: 'Restricción de pirotecnia en el Centro Histórico',
          paragraphs: [
            'La prohibición abarca la comercialización y detonación de fuegos artificiales en el casco central.',
          ],
        },
        {
          heading: 'Déficit operativo y sostenibilidad del tranvía',
          paragraphs: [
            'El sistema tranviario opera con 29.000 pasajeros diarios y el municipio enfrenta laudos arbitrales que superan los 34 millones de dólares.',
          ],
        },
      ],
      factBox: [
        { label: 'Zona afectada', value: 'Plaza de San Francisco, Centro Histórico' },
        { label: 'Entidad responsable', value: 'Municipio de Cuenca' },
        { label: 'Déficit tranviario', value: 'USD 2 millones anuales' },
        { label: 'Demanda actual', value: '29.000 pasajeros diarios' },
        { label: 'Estado actual', value: 'Prohibición vigente de pirotecnia' },
      ],
    });

    const res = evaluarFrenoCalidad({
      article: pirotecniaMixta,
      sourceName: 'W Radio Cuenca (API)',
    });
    assert.equal(res.aprobada, false);
    assert.ok(res.motivos.some((m) => m.includes('etiqueta interna')));
    assert.ok(res.motivos.some((m) => m.includes('mezcla de dos noticias')));
    assert.ok(res.motivos.some((m) => m.includes('Déficit tranviario')));
  });

  it('retiene fuentes con etiqueta interna "(RSSHub)"', () => {
    const res = evaluarFrenoCalidad({
      article: baseArticle(),
      sourceName: 'Crónica Cuenca (RSSHub)',
    });
    assert.equal(res.aprobada, false);
    assert.ok(res.motivos.some((m) => m.includes('etiqueta interna')));
  });

  it('retiene el caso real de EMAC descrita como agua potable/alcantarillado y estatal; aprueba la versión corregida', () => {
    const emacMala = baseArticle({
      title: 'EMAC Cuenca aclara cobro doble de tasa de recolección por ajuste de enero',
      summary:
        'Un usuario reportó una factura duplicada. La entidad estatal explicó que se trata de un ajuste administrativo.',
      bodyParagraphs: [
        'Un habitante de Cuenca reportó haber recibido una factura de la Empresa Municipal de Agua Potable y Alcantarillado (EMAC EP) con un valor duplicado.',
        'Juan Vicuña, gerente de la EMAC EP, intervino en la emisión radial para explicar la situación.',
        'La entidad estatal señaló que este caso es una excepción derivada de un problema administrativo interno.',
      ],
      factBox: [
        { label: 'Entidad', value: 'EMAC EP (Empresa Municipal de Agua Potable y Alcantarillado)' },
        { label: 'Vocero', value: 'Juan Vicuña, Gerente General' },
      ],
    });

    const resMala = evaluarFrenoCalidad({
      article: emacMala,
      sourceName: 'W Radio Cuenca (YouTube)',
    });
    assert.equal(resMala.aprobada, false);
    assert.ok(resMala.motivos.some((m) => m.includes('agua potable')));
    assert.ok(resMala.motivos.some((m) => m.includes('no estatal')));

    const emacCorregida = baseArticle({
      title: 'EMAC Cuenca aclara cobro doble de tasa de recolección por ajuste de enero',
      summary:
        'Un usuario reportó una factura duplicada. La empresa municipal explicó que se trata de un ajuste administrativo.',
      bodyParagraphs: [
        'Un habitante de Cuenca reportó haber recibido una factura de la Empresa Pública Municipal de Aseo de Cuenca (EMAC EP) con un valor duplicado.',
        'Juan Vicuña, gerente de la EMAC EP, intervino en la emisión radial para explicar la situación.',
        'La empresa municipal señaló que este caso es una excepción derivada de un problema administrativo interno.',
      ],
      factBox: [
        { label: 'Entidad', value: 'EMAC EP (Empresa Pública Municipal de Aseo de Cuenca)' },
        { label: 'Vocero', value: 'Juan Vicuña, Gerente General' },
      ],
    });

    const resOk = evaluarFrenoCalidad({
      article: emacCorregida,
      sourceName: 'W Radio Cuenca (YouTube)',
    });
    assert.equal(resOk.aprobada, true, resOk.motivos.join(' | '));
  });

  it('retiene datos de relleno o cifras clave que no aparecen en el hecho', () => {
    const relleno = baseArticle({
      factBox: [
        { label: 'Cifra clave', value: 'Por confirmar' },
        { label: 'Entidad', value: 'Municipio de Cuenca' },
      ],
    });
    assert.equal(evaluarFrenoCalidad({ article: relleno, sourceName: 'El Mercurio' }).aprobada, false);

    const cifraAjena = baseArticle({
      title: 'Cierre vial en Sayausí por caída de material pétreo',
      summary: 'La vía en Sayausí permanece cerrada por trabajos de limpieza preventiva.',
      factBox: [
        { label: 'Cifra clave', value: '450 detenidos' },
        { label: 'Zona', value: 'Sayausí' },
      ],
    });
    const resAjena = evaluarFrenoCalidad({ article: cifraAjena, sourceName: 'El Mercurio' });
    assert.equal(resAjena.aprobada, false);
    assert.ok(resAjena.motivos.some((m) => m.includes('Cifra clave')));
  });

  it('retiene declaraciones personales sin nombre y cargo, y aprueba cuando sí constan', () => {
    const sinNombreNiCargo = baseArticle({
      bodyParagraphs: [
        'Un vocero municipal explicó que los controles continuarán durante el feriado.',
        '«Los operativos no se detendrán hasta fin de año en todo el Centro Histórico», manifestó.',
      ],
    });
    const resSin = evaluarFrenoCalidad({ article: sinNombreNiCargo, sourceName: 'Crónica Cuenca' });
    assert.equal(resSin.aprobada, false);
    assert.ok(resSin.motivos.some((m) => m.includes('nombre completo y cargo')));

    const conNombreYCargo = baseArticle({
      bodyParagraphs: [
        'El director de control, Carlos Paredes, explicó que los controles continuarán durante el feriado.',
        '«Los operativos no se detendrán hasta fin de año en todo el Centro Histórico», manifestó Carlos Paredes, director de control.',
      ],
    });
    const resCon = evaluarFrenoCalidad({ article: conNombreYCargo, sourceName: 'Crónica Cuenca' });
    assert.equal(resCon.aprobada, true, resCon.motivos.join(' | '));
  });

  it('no frena noticias urgentes bien hechas con atribución institucional', () => {
    const urgente = baseArticle({
      title: 'Militares destruyen material de minería ilegal en Infiernillo, Sígsig',
      summary:
        'Las Fuerzas Armadas deshabilitaron maquinaria y explosivos en un operativo en Sígsig, sin personas detenidas.',
      keyPoints: [
        'El operativo se ejecutó en el sector Infiernillo del cantón Sígsig.',
        'No se registraron personas aprehendidas durante la intervención.',
      ],
      bodyParagraphs: [
        'Las Fuerzas Armadas destruyeron material vinculado a minería ilegal en el sector Infiernillo, cantón Sígsig, este jueves.',
        'Según el reporte preliminar, los uniformados inhabilitaron una excavadora y tres motores de succión.',
        'La Policía Nacional indicó que el perímetro quedó bajo control y no se registraron personas detenidas.',
        'Las investigaciones continúan para determinar a los responsables del campamento clandestino.',
      ],
      sections: [
        {
          heading: 'Operativo militar en el sector Infiernillo',
          paragraphs: [
            'Los equipos tácticos ingresaron a la zona durante la madrugada y aseguraron los indicios de la actividad ilícita en Sígsig.',
          ],
        },
      ],
      factBox: [
        { label: 'Zona exacta', value: 'Sector Infiernillo, Sígsig' },
        { label: 'Entidad o vocero', value: 'Fuerzas Armadas' },
        { label: 'Cifra clave', value: '3 motores destruidos' },
        { label: 'Estado actual', value: 'En investigación' },
      ],
      category: 'actualidad',
      zone: 'Azuay',
    });

    const res = evaluarFrenoCalidad({ article: urgente, sourceName: 'Diario El Mercurio · Sucesos' });
    assert.equal(res.aprobada, true, res.motivos.join(' | '));
  });

  it('ninguna fuente configurada queda bloqueada por su propio nombre', () => {
    const redes = ['CrónicaCuenca (RSSHub)', 'Azuay 24/7 (RSSHub)', 'Bomberos Cuenca (RSSHub)', 'Troncal Live · Cañar (ScrapeAtlas)'];
    for (const nombre of [...OFFICIAL_SOURCES.map((f) => f.name), ...redes]) {
      const res = evaluarFrenoCalidad({ article: baseArticle(), sourceName: nombreVisibleFuente(nombre) });
      assert.equal(res.aprobada, true, `${nombre}: ${res.motivos.join(' | ')}`);
    }
    assert.equal(nombreVisibleFuente('Diario El Mercurio · Sucesos (API)'), 'Diario El Mercurio · Sucesos');
  });
});
