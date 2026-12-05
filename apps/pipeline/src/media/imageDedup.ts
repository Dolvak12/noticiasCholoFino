import sharp from 'sharp';

/**
 * Computes a 64-bit difference hash (dHash) over a 9x8 grayscale grid.
 * Resistant to JPEG/WebP recompression and proportional resizing.
 */
export async function computeImageDHash(input: Buffer | string): Promise<string> {
  const pixels = await sharp(input)
    .resize(9, 8, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer();

  if (pixels.length < 72) {
    throw new Error(`Invalid raw buffer length for dHash: ${pixels.length}`);
  }

  let bits = 0n;
  for (let row = 0; row < 8; row += 1) {
    const rowOffset = row * 9;
    for (let col = 0; col < 8; col += 1) {
      bits <<= 1n;
      if (pixels[rowOffset + col] > pixels[rowOffset + col + 1]) {
        bits |= 1n;
      }
    }
  }

  return bits.toString(16).padStart(16, '0');
}

/**
 * Computes bitwise Hamming distance between two 16-hex-char (64-bit) dHashes.
 */
export function hammingDistanceHex(a: string, b: string): number {
  if (!/^[0-9a-f]{16}$/i.test(a) || !/^[0-9a-f]{16}$/i.test(b)) {
    return 64;
  }

  let xor = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let distance = 0;
  while (xor > 0n) {
    distance += Number(xor & 1n);
    xor >>= 1n;
  }
  return distance;
}

/**
 * Checks whether a candidate dHash matches any existing image within a Hamming threshold.
 */
export function isVisuallyDuplicate(
  dhash: string,
  existingDHashes: Iterable<string>,
  maxDistance = 8
): boolean {
  for (const existing of existingDHashes) {
    if (hammingDistanceHex(dhash, existing) <= maxDistance) {
      return true;
    }
  }
  return false;
}
