import sharp from 'sharp';

export interface LocalPixelQualityResult {
  ok: boolean;
  reason?: string;
  entropy?: number;
  meanChroma?: number;
  meanStdev?: number;
  aspect?: number;
}

/**
 * Deterministic zero-API pixel inspection using Sharp statistics.
 * Rejects extreme banner aspect ratios, flat single-color graphics/flyers,
 * and monochrome archival/tombstone photos when expecting modern color portraits.
 */
export async function analyzeImagePixelsLocally(
  buf: Buffer,
  opts?: { isPortrait?: boolean; allowMonochrome?: boolean }
): Promise<LocalPixelQualityResult> {
  try {
    const meta = await sharp(buf).metadata();
    if (!meta.width || !meta.height) {
      return { ok: false, reason: 'missing_dimensions' };
    }

    const aspect = meta.width / meta.height;
    const minAspect = opts?.isPortrait ? 0.45 : 0.55;
    const maxAspect = opts?.isPortrait ? 2.4 : 2.65;
    if (!Number.isFinite(aspect) || aspect < minAspect || aspect > maxAspect) {
      return { ok: false, reason: 'extreme_aspect_ratio', aspect };
    }

    const statsPipe = sharp(buf).resize(256, 256, { fit: 'inside' }).removeAlpha();
    const stats = await statsPipe.stats();
    const entropy = Number(stats.entropy ?? 0);
    if (entropy < 3.4) {
      return { ok: false, reason: 'low_entropy_flat_graphic', entropy, aspect };
    }

    const rgbChannels = stats.channels.slice(0, 3);
    const meanStdev =
      rgbChannels.length > 0
        ? rgbChannels.reduce((acc, ch) => acc + Number(ch.stdev ?? 0), 0) / rgbChannels.length
        : 0;
    if (meanStdev < 14) {
      return { ok: false, reason: 'flat_low_contrast', entropy, meanStdev, aspect };
    }

    const { data, info } = await sharp(buf)
      .resize(64, 64, { fit: 'inside' })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    let chromaSum = 0;
    let pixelCount = 0;
    const step = Math.max(3, info.channels || 3);
    for (let i = 0; i + 2 < data.length; i += step) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      chromaSum += Math.max(r, g, b) - Math.min(r, g, b);
      pixelCount += 1;
    }
    const meanChroma = pixelCount > 0 ? chromaSum / pixelCount : 0;

    if (opts?.isPortrait && !opts?.allowMonochrome && meanChroma < 10) {
      return {
        ok: false,
        reason: 'monochrome_archival_portrait',
        entropy,
        meanStdev,
        meanChroma,
        aspect,
      };
    }

    return { ok: true, entropy, meanStdev, meanChroma, aspect };
  } catch {
    return { ok: true, reason: 'pixel_analysis_skipped' };
  }
}
