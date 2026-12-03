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
const WEB_PUBLIC_DIR = resolve(REPO_ROOT, 'apps/web/public');
const BRAND_DIR = resolve(WEB_PUBLIC_DIR, 'images/brand');

function loadFonts() {
  const playfairPkg = dirname(require.resolve('@fontsource/playfair-display/package.json'));
  const outfitPkg = dirname(require.resolve('@fontsource/outfit/package.json'));

  const serifBold = readFileSync(
    resolve(playfairPkg, 'files/playfair-display-latin-700-normal.woff')
  );
  const sansRegular = readFileSync(resolve(outfitPkg, 'files/outfit-latin-400-normal.woff'));
  const sansBold = readFileSync(resolve(outfitPkg, 'files/outfit-latin-700-normal.woff'));

  return [
    { name: 'Playfair Display', data: serifBold, weight: 700 as const, style: 'normal' as const },
    { name: 'Outfit', data: sansRegular, weight: 400 as const, style: 'normal' as const },
    { name: 'Outfit', data: sansBold, weight: 700 as const, style: 'normal' as const },
  ];
}

async function renderPng(
  node: Parameters<typeof satori>[0],
  width: number,
  height: number,
  fonts: ReturnType<typeof loadFonts>,
  outPath: string
) {
  const svg = await satori(node, { width, height, fonts });
  const pngBuffer = new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng();
  await sharp(pngBuffer).png({ compressionLevel: 9 }).toFile(outPath);
}

async function main() {
  if (!existsSync(BRAND_DIR)) mkdirSync(BRAND_DIR, { recursive: true });

  const logoPath = resolve(WEB_PUBLIC_DIR, 'images/cholofino-logo-512.png');
  if (!existsSync(logoPath)) {
    throw new Error(`Falta logo base en ${logoPath}`);
  }

  const fonts = loadFonts();
  const logo512 = await sharp(logoPath).resize(512, 512).png().toBuffer();
  const logoDataUri = `data:image/png;base64,${logo512.toString('base64')}`;

  // 1. Foto de perfil Facebook Page (1080x1080 con margen seguro circular)
  const fbProfilePath = resolve(BRAND_DIR, 'fb-profile-1080.png');
  await renderPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1080px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#0B1120',
          position: 'relative',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                width: '860px',
                height: '860px',
                borderRadius: '430px',
                border: '14px solid #B91C1C',
                backgroundColor: '#0B1120',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '20px',
              },
              children: [
                {
                  type: 'img',
                  props: {
                    src: logoDataUri,
                    width: 480,
                    height: 480,
                    style: { width: '480px', height: '480px', borderRadius: '96px' },
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontFamily: 'Playfair Display',
                      fontSize: '58px',
                      fontWeight: 700,
                      color: '#F8F7F4',
                      letterSpacing: '0.08em',
                    },
                    children: 'CHOLOFINO',
                  },
                },
              ],
            },
          },
        ],
      },
    },
    1080,
    1080,
    fonts,
    fbProfilePath
  );

  // 2. Portada Facebook Page (1640x624 con zona segura centrada para PC + movil)
  const fbCoverPath = resolve(BRAND_DIR, 'fb-cover-1640x624.png');
  await renderPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1640px',
          height: '624px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#0B1120',
          color: '#F8F7F4',
          fontFamily: 'Outfit',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                height: '10px',
                width: '1640px',
                backgroundColor: '#FBBF24',
              },
            },
          },
          {
            type: 'div',
            props: {
              style: {
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '48px 180px',
                gap: '48px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '16px',
                      maxWidth: '940px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            display: 'flex',
                            alignItems: 'center',
                            gap: '14px',
                          },
                          children: [
                            {
                              type: 'div',
                              props: {
                                style: {
                                  backgroundColor: '#B91C1C',
                                  color: '#FFFFFF',
                                  padding: '8px 18px',
                                  borderRadius: '6px',
                                  fontSize: '20px',
                                  fontWeight: 700,
                                  letterSpacing: '0.1em',
                                  textTransform: 'uppercase',
                                },
                                children: 'DIARIO DIGITAL',
                              },
                            },
                            {
                              type: 'div',
                              props: {
                                style: {
                                  fontSize: '22px',
                                  fontWeight: 700,
                                  color: '#FBBF24',
                                  letterSpacing: '0.08em',
                                  textTransform: 'uppercase',
                                },
                                children: 'CUENCA - AZUAY - ECUADOR',
                              },
                            },
                          ],
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontFamily: 'Playfair Display',
                            fontSize: '86px',
                            fontWeight: 700,
                            lineHeight: 1.05,
                            color: '#FFFFFF',
                          },
                          children: 'Cholofino Noticias',
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '28px',
                            lineHeight: 1.35,
                            color: '#CBD5E1',
                          },
                          children:
                            'Noticias verificadas al instante, servicio ciudadano y cobertura del Austro.',
                        },
                      },
                    ],
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      width: '250px',
                      height: '250px',
                      borderRadius: '44px',
                      border: '4px solid #B91C1C',
                      backgroundColor: '#111827',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    },
                    children: [
                      {
                        type: 'img',
                        props: {
                          src: logoDataUri,
                          width: 210,
                          height: 210,
                          style: { width: '210px', height: '210px', borderRadius: '34px' },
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
              style: {
                height: '56px',
                width: '1640px',
                backgroundColor: '#B91C1C',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '22px',
                fontWeight: 700,
                letterSpacing: '0.08em',
                color: '#FFFFFF',
                textTransform: 'uppercase',
              },
              children: 'FUENTES OFICIALES VERIFICADAS   |   ALERTAS EN VIVO   |   ECONOMIA Y MOVILIDAD',
            },
          },
        ],
      },
    },
    1640,
    624,
    fonts,
    fbCoverPath
  );

  // 3. Icono Canal Oficial WhatsApp (1080x1080)
  const waIconPath = resolve(BRAND_DIR, 'whatsapp-channel-1080.png');
  await renderPng(
    {
      type: 'div',
      props: {
        style: {
          width: '1080px',
          height: '1080px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#0B1120',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                width: '880px',
                height: '880px',
                borderRadius: '440px',
                border: '18px solid #16A34A',
                backgroundColor: '#0B1120',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '18px',
              },
              children: [
                {
                  type: 'img',
                  props: {
                    src: logoDataUri,
                    width: 470,
                    height: 470,
                    style: { width: '470px', height: '470px', borderRadius: '92px' },
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      backgroundColor: '#16A34A',
                      color: '#FFFFFF',
                      padding: '10px 30px',
                      borderRadius: '999px',
                      fontSize: '30px',
                      fontWeight: 700,
                      letterSpacing: '0.06em',
                      textTransform: 'uppercase',
                    },
                    children: 'CANAL OFICIAL EC',
                  },
                },
              ],
            },
          },
        ],
      },
    },
    1080,
    1080,
    fonts,
    waIconPath
  );

  console.log('Brand kit generado en apps/web/public/images/brand/:');
  console.log(' - fb-profile-1080.png');
  console.log(' - fb-cover-1640x624.png');
  console.log(' - whatsapp-channel-1080.png');
}

main().catch((err) => {
  console.error('Error generando brand kit:', err);
  process.exit(1);
});
