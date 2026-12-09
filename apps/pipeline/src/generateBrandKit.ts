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
  const sansMediumPath = resolve(outfitPkg, 'files/outfit-latin-500-normal.woff');
  const sansMedium = existsSync(sansMediumPath) ? readFileSync(sansMediumPath) : sansRegular;
  const sansBold = readFileSync(resolve(outfitPkg, 'files/outfit-latin-700-normal.woff'));
  const sansExtraBoldPath = resolve(outfitPkg, 'files/outfit-latin-800-normal.woff');
  const sansExtraBold = existsSync(sansExtraBoldPath) ? readFileSync(sansExtraBoldPath) : sansBold;

  return [
    { name: 'Playfair Display', data: serifBold, weight: 700 as const, style: 'normal' as const },
    { name: 'Outfit', data: sansRegular, weight: 400 as const, style: 'normal' as const },
    { name: 'Outfit', data: sansMedium, weight: 500 as const, style: 'normal' as const },
    { name: 'Outfit', data: sansBold, weight: 700 as const, style: 'normal' as const },
    { name: 'Outfit', data: sansExtraBold, weight: 800 as const, style: 'normal' as const },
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

  // 2. Portada universal Facebook Page (1640x720 = 820x360@2x):
  // Todo contenido va estrictamente dentro de x=280..1360 e y=110..520 para lucir intacto en PC (820x312) y Móvil (640x360) sin choque de avatar.
  const backdropPath = resolve(BRAND_DIR, 'cuenca-backdrop.webp');
  const baseBuffer = existsSync(backdropPath)
    ? await sharp(backdropPath).resize(1640, 720, { fit: 'cover', position: 'center' }).png().toBuffer()
    : await sharp({
        create: { width: 1640, height: 720, channels: 4, background: { r: 11, g: 17, b: 32, alpha: 1 } },
      })
        .png()
        .toBuffer();

  const topics = ['ACTUALIDAD', 'MOVILIDAD', 'SERVICIOS', 'ECONOMÍA'];
  const coverOverlaySvg = await satori(
    {
      type: 'div',
      props: {
        style: {
          width: '1640px',
          height: '720px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          paddingBottom: '56px',
          backgroundImage:
            'linear-gradient(90deg, rgba(6,11,25,0.38) 0%, rgba(6,11,25,0.88) 26%, rgba(6,11,25,0.92) 50%, rgba(6,11,25,0.88) 74%, rgba(6,11,25,0.38) 100%)',
          fontFamily: 'Outfit',
          color: '#F8FAFC',
        },
        children: [
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                maxWidth: '1020px',
                gap: '22px',
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      backgroundColor: 'rgba(9,15,30,0.82)',
                      border: '1px solid rgba(255,255,255,0.18)',
                      borderRadius: '999px',
                      padding: '8px 22px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            width: '10px',
                            height: '10px',
                            borderRadius: '5px',
                            backgroundColor: '#EF4444',
                          },
                        },
                      },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '17px',
                            fontWeight: 700,
                            letterSpacing: '0.16em',
                            color: '#F8FAFC',
                          },
                          children: 'DIARIO DIGITAL · CUENCA · AZUAY · ECUADOR',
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
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '26px',
                    },
                    children: [
                      {
                        type: 'div',
                        props: {
                          style: {
                            width: '116px',
                            height: '116px',
                            borderRadius: '26px',
                            border: '3px solid #EF4444',
                            backgroundColor: '#0B1120',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          },
                          children: [
                            {
                              type: 'img',
                              props: {
                                src: logoDataUri,
                                width: 92,
                                height: 92,
                                style: { width: '92px', height: '92px', borderRadius: '18px' },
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
                            flexDirection: 'column',
                            alignItems: 'flex-start',
                            gap: '10px',
                          },
                          children: [
                            {
                              type: 'div',
                              props: {
                                style: {
                                  fontFamily: 'Outfit',
                                  fontSize: '88px',
                                  fontWeight: 800,
                                  lineHeight: 0.92,
                                  letterSpacing: '-0.02em',
                                  color: '#FFFFFF',
                                },
                                children: 'CHOLOFINO',
                              },
                            },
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
                                        backgroundColor: '#DC2626',
                                        color: '#FFFFFF',
                                        padding: '5px 16px',
                                        borderRadius: '6px',
                                        fontSize: '20px',
                                        fontWeight: 700,
                                        letterSpacing: '0.2em',
                                      },
                                      children: 'NOTICIAS',
                                    },
                                  },
                                  {
                                    type: 'div',
                                    props: {
                                      style: {
                                        width: '110px',
                                        height: '3px',
                                        borderRadius: '2px',
                                        backgroundColor: '#FBBF24',
                                      },
                                    },
                                  },
                                ],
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
                      fontSize: '25px',
                      fontWeight: 500,
                      lineHeight: 1.3,
                      color: '#E2E8F0',
                      textAlign: 'center',
                      maxWidth: '900px',
                    },
                    children: 'Noticias verificadas al instante · Alertas viales y pulso del Austro',
                  },
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '16px',
                      marginTop: '2px',
                    },
                    children: topics.flatMap((label, idx) => [
                      ...(idx > 0
                        ? [
                            {
                              type: 'div',
                              props: {
                                style: {
                                  width: '6px',
                                  height: '6px',
                                  borderRadius: '3px',
                                  backgroundColor: '#EF4444',
                                },
                              },
                            },
                          ]
                        : []),
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: '15px',
                            fontWeight: 700,
                            letterSpacing: '0.16em',
                            color: '#CBD5E1',
                          },
                          children: label,
                        },
                      },
                    ]),
                  },
                },
              ],
            },
          },
        ],
      },
    },
    { width: 1640, height: 720, fonts }
  );
  const coverOverlayPng = new Resvg(coverOverlaySvg, { fitTo: { mode: 'width', value: 1640 } })
    .render()
    .asPng();
  const fbCoverUniversalPath = resolve(BRAND_DIR, 'fb-cover-1640x720.png');
  const fbCoverPath = resolve(BRAND_DIR, 'fb-cover-1640x624.png');

  await sharp(baseBuffer)
    .composite([{ input: coverOverlayPng, top: 0, left: 0 }])
    .png({ compressionLevel: 9 })
    .toFile(fbCoverUniversalPath);

  await sharp(fbCoverUniversalPath)
    .extract({ left: 0, top: 48, width: 1640, height: 624 })
    .png({ compressionLevel: 9 })
    .toFile(fbCoverPath);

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
  console.log(' - fb-cover-1640x720.png');
  console.log(' - fb-cover-1640x624.png');
  console.log(' - whatsapp-channel-1080.png');
}

main().catch((err) => {
  console.error('Error generando brand kit:', err);
  process.exit(1);
});
