import sharp from 'sharp';

export interface LabChannelStats {
  meanL: number;
  stdL: number;
  meanA: number;
  stdA: number;
  meanB: number;
  stdB: number;
}

// Calibrated empirically across 56 clean daytime Cuenca street photographs (`cuencavibes/*.jpg`)
export const CUENCA_DAYTIME_LAB_PROFILE: LabChannelStats = {
  meanL: 49.7,
  stdL: 21.6,
  meanA: -0.08,
  stdA: 5.92,
  meanB: -0.48,
  stdB: 9.12,
};

function srgbByteToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgbByte(v: number): number {
  const clamped = v <= 0 ? 0 : v >= 1 ? 1 : v;
  const srgb =
    clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(srgb * 255)));
}

const LAB_EPSILON = 216 / 24389;
const LAB_KAPPA = 24389 / 27;

function labF(t: number): number {
  return t > LAB_EPSILON ? Math.cbrt(t) : (LAB_KAPPA * t + 16) / 116;
}

function labFInv(ft: number): number {
  const cube = ft * ft * ft;
  return cube > LAB_EPSILON ? cube : (116 * ft - 16) / LAB_KAPPA;
}

export function srgbToLab(r: number, g: number, b: number): [number, number, number] {
  const rl = srgbByteToLinear(r);
  const gl = srgbByteToLinear(g);
  const bl = srgbByteToLinear(b);

  const x = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
  const y = 0.2126729 * rl + 0.7151522 * gl + 0.072175 * bl;
  const z = (0.0193339 * rl + 0.119192 * gl + 0.9503041 * bl) / 1.08883;

  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labToSrgb(l: number, a: number, b: number): [number, number, number] {
  const fy = (l + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;

  const x = 0.95047 * labFInv(fx);
  const y = labFInv(fy);
  const z = 1.08883 * labFInv(fz);

  const rl = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const gl = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  const bl = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;

  return [linearToSrgbByte(rl), linearToSrgbByte(gl), linearToSrgbByte(bl)];
}

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

/**
 * Computes empirical CIE-Lab mean and standard deviation across an image buffer.
 */
export async function computeImageLabStats(imgBuf: Buffer): Promise<LabChannelStats> {
  const { data, info } = await sharp(imgBuf)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const totalPixels = info.width * info.height;
  if (totalPixels === 0) return { ...CUENCA_DAYTIME_LAB_PROFILE };

  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  let sumL2 = 0;
  let sumA2 = 0;
  let sumB2 = 0;
  let count = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 16) continue;
    const [l, a, b] = srgbToLab(data[i]!, data[i + 1]!, data[i + 2]!);
    sumL += l;
    sumA += a;
    sumB += b;
    sumL2 += l * l;
    sumA2 += a * a;
    sumB2 += b * b;
    count += 1;
  }

  if (count === 0) return { ...CUENCA_DAYTIME_LAB_PROFILE };

  const meanL = sumL / count;
  const meanA = sumA / count;
  const meanB = sumB / count;

  return {
    meanL,
    stdL: Math.sqrt(Math.max(0, sumL2 / count - meanL * meanL)),
    meanA,
    stdA: Math.sqrt(Math.max(0, sumA2 / count - meanA * meanA)),
    meanB,
    stdB: Math.sqrt(Math.max(0, sumB2 / count - meanB * meanB)),
  };
}

/**
 * Applies gentle Reinhard CIE-Lab statistical atmospheric color calibration so AI renders
 * match overcast Andean Cuenca daylight reflectance and strip glossy synthetic warm/cyan casts.
 */
export async function applyCuencaLabColorCalibration(
  imgBuf: Buffer,
  strength = 0.28,
  target: LabChannelStats = CUENCA_DAYTIME_LAB_PROFILE
): Promise<Buffer> {
  const s = clamp(strength, 0, 1);
  if (s === 0) return imgBuf;

  const { data, info } = await sharp(imgBuf)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixelCount = info.width * info.height;
  if (pixelCount === 0) return imgBuf;

  const lBuf = new Float32Array(pixelCount);
  const aBuf = new Float32Array(pixelCount);
  const bBuf = new Float32Array(pixelCount);

  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  let sumL2 = 0;
  let sumA2 = 0;
  let sumB2 = 0;

  for (let p = 0; p < pixelCount; p += 1) {
    const off = p * 4;
    const [l, a, b] = srgbToLab(data[off]!, data[off + 1]!, data[off + 2]!);
    lBuf[p] = l;
    aBuf[p] = a;
    bBuf[p] = b;
    sumL += l;
    sumA += a;
    sumB += b;
    sumL2 += l * l;
    sumA2 += a * a;
    sumB2 += b * b;
  }

  const meanL = sumL / pixelCount;
  const meanA = sumA / pixelCount;
  const meanB = sumB / pixelCount;
  const stdL = Math.sqrt(Math.max(0, sumL2 / pixelCount - meanL * meanL));
  const stdA = Math.sqrt(Math.max(0, sumA2 / pixelCount - meanA * meanA));
  const stdB = Math.sqrt(Math.max(0, sumB2 / pixelCount - meanB * meanB));

  const scaleL = clamp(target.stdL / clamp(stdL, 8, 45), 0.8, 1.2);
  const scaleA = clamp(target.stdA / clamp(stdA, 4, 30), 0.72, 1.25);
  const scaleB = clamp(target.stdB / clamp(stdB, 4, 35), 0.72, 1.25);

  const out = Buffer.from(data);
  for (let p = 0; p < pixelCount; p += 1) {
    const off = p * 4;
    const srcL = lBuf[p]!;
    const srcA = aBuf[p]!;
    const srcB = bBuf[p]!;

    const dstL = clamp(target.meanL + (srcL - meanL) * scaleL, 0, 100);
    const dstA = clamp(target.meanA + (srcA - meanA) * scaleA, -128, 127);
    const dstB = clamp(target.meanB + (srcB - meanB) * scaleB, -128, 127);

    const mixL = srcL + s * (dstL - srcL);
    const mixA = srcA + s * (dstA - srcA);
    const mixB = srcB + s * (dstB - srcB);

    const [r, g, b] = labToSrgb(mixL, mixA, mixB);
    out[off] = r;
    out[off + 1] = g;
    out[off + 2] = b;
  }

  return sharp(out, {
    raw: {
      width: info.width,
      height: info.height,
      channels: 4,
    },
  })
    .webp({ quality: 78, effort: 4 })
    .toBuffer();
}
