import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');
const SPONSORS_DIR = resolve(REPO_ROOT, 'apps/web/public/images/sponsors');

function loadFonts() {
  const outfitPkg = dirname(require.resolve('@fontsource/outfit/package.json'));

  return [
    {
      name: 'Outfit',
      data: readFileSync(resolve(outfitPkg, 'files/outfit-latin-400-normal.woff')),
      weight: 400 as const,
      style: 'normal' as const,
    },
    {
      name: 'Outfit',
      data: readFileSync(resolve(outfitPkg, 'files/outfit-latin-700-normal.woff')),
      weight: 700 as const,
      style: 'normal' as const,
    },
  ];
}

async function renderWebp(svg: string, width: number, outPath: string): Promise<void> {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();
  await sharp(png).webp({ quality: 92 }).toFile(outPath);
}

async function main() {
  if (!existsSync(SPONSORS_DIR)) mkdirSync(SPONSORS_DIR, { recursive: true });

  const fonts = loadFonts();
  const logoPath = resolve(SPONSORS_DIR, 'tecnano-real-logo.png');
  const logoPngBuf = await sharp(logoPath)
    .resize(180, 180, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const logoDataUri = `data:image/png;base64,${logoPngBuf.toString('base64')}`;

  // 1. Banner de respaldo estático 1200x220: Tecñaño Solutions
  const bannerSvg = await satori(
    {
      type: 'div',
      props: {
        style: {
          width: '1200px',
          height: '220px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '28px 44px',
          background: 'linear-gradient(135deg, #061429 0%, #0B1F3A 55%, #123A5A 100%)',
          color: '#FFFFFF',
          fontFamily: 'Outfit',
          borderTop: '6px solid #F97316',
        },
        children: [
          {
            type: 'div',
            props: {
              style: { display: 'flex', alignItems: 'center', gap: '26px' },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      width: '110px',
                      height: '110px',
                      borderRadius: '22px',
                      backgroundColor: '#061429',
                      border: '2px solid rgba(249, 115, 22, 0.6)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: '10px',
                    },
                    children: [
                      {
                        type: 'img',
                        props: { src: logoDataUri, width: 88, height: 88, style: { objectFit: 'contain' } },
                      },
                    ],
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: { display: 'flex', flexDirection: 'column', gap: '8px' },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: { display: 'flex', alignItems: 'center', gap: '10px', fontSize: '34px', fontWeight: 700 },
                          children: [
                            { type: 'div', props: { style: { color: '#FFFFFF' }, children: 'Tecñaño' } },
                            { type: 'div', props: { style: { color: '#F97316' }, children: 'Solutions' } },
                          ],
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: { fontSize: '21px', color: '#E2E8F0', fontWeight: 700 },
                          children: 'Convierte tu WhatsApp en un vendedor IA 24/7',
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: { display: 'flex', gap: '10px', marginTop: '2px' },
                          children: ['+50 Automatizaciones', '+30 Clientes', 'Voz IA & CRM'].map((pill) => ({
                            type: 'div',
                            props: {
                              style: {
                                backgroundColor: 'rgba(249, 115, 22, 0.14)',
                                border: '1px solid rgba(249, 115, 22, 0.45)',
                                color: '#FACC15',
                                fontSize: '14px',
                                fontWeight: 700,
                                padding: '5px 12px',
                                borderRadius: '999px',
                              },
                              children: pill,
                            },
                          })),
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
          {
            type: 'div',
            props: {
              style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '10px' },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      backgroundColor: '#F97316',
                      color: '#061429',
                      fontSize: '18px',
                      fontWeight: 700,
                      padding: '14px 26px',
                      borderRadius: '12px',
                    },
                    children: 'Cotizar por WhatsApp',
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: { fontSize: '14px', color: '#9CA3AF' },
                    children: 'tecnano-solutions.vercel.app · +593 98 163 8097',
                  },
                },
              ],
            },
          },
        ],
      },
    },
    { width: 1200, height: 220, fonts }
  );

  await renderWebp(bannerSvg, 1200, resolve(SPONSORS_DIR, 'tecnano-banner-v2.webp'));
  console.log('OK -> tecnano-banner-v2.webp');

  // 2. Tarjeta de respaldo 800x450: Tecñaño Solutions
  const cardSvg = await satori(
    {
      type: 'div',
      props: {
        style: {
          width: '800px',
          height: '450px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '36px 40px',
          background: 'linear-gradient(155deg, #0B1F3A 0%, #061429 100%)',
          color: '#FFFFFF',
          fontFamily: 'Outfit',
          borderTop: '8px solid #F97316',
        },
        children: [
          {
            type: 'div',
            props: {
              style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      backgroundColor: 'rgba(34, 197, 94, 0.14)',
                      border: '1px solid rgba(34, 197, 94, 0.45)',
                      color: '#86EFAC',
                      padding: '7px 14px',
                      borderRadius: '999px',
                      fontSize: '15px',
                      fontWeight: 700,
                    },
                    children: 'Disponible para nuevos proyectos',
                  },
                },
                {
                  type: 'img',
                  props: { src: logoDataUri, width: 64, height: 64, style: { objectFit: 'contain' } },
                },
              ],
            },
          },
          {
            type: 'div',
            props: {
              style: { display: 'flex', flexDirection: 'column', gap: '12px' },
              children: [
                {
                  type: 'div',
                  props: {
                    style: { display: 'flex', gap: '10px', fontSize: '40px', fontWeight: 700 },
                    children: [
                      { type: 'div', props: { style: { color: '#FFFFFF' }, children: 'Tecñaño' } },
                      { type: 'div', props: { style: { color: '#F97316' }, children: 'Solutions' } },
                    ],
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: { fontSize: '24px', color: '#E5E7EB', lineHeight: 1.35 },
                    children: 'Tu negocio operando en piloto automático 24/7 con Agentes IA, Voz IA y Sistemas Web.',
                  },
                },
              ],
            },
          },
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                borderTop: '1px solid rgba(255,255,255,0.14)',
                paddingTop: '18px',
              },
              children: [
                {
                  type: 'div',
                  props: { style: { fontSize: '17px', color: '#FACC15', fontWeight: 700 }, children: 'tecnano-solutions.vercel.app' },
                },
                {
                  type: 'div',
                  props: { style: { fontSize: '16px', color: '#9CA3AF' }, children: '+593 98 163 8097' },
                },
              ],
            },
          },
        ],
      },
    },
    { width: 800, height: 450, fonts }
  );

  await renderWebp(cardSvg, 800, resolve(SPONSORS_DIR, 'tecnano-card-v2.webp'));
  console.log('OK -> tecnano-card-v2.webp');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
