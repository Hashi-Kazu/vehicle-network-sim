export type CrcMode = 'recommended' | 'legacy';

/** 多項式 x^4+x^3+x^2+1 を4bit分進めた結果の表 */
export const CRC4_TABLE = [0, 13, 7, 10, 14, 3, 9, 4, 1, 12, 6, 11, 15, 2, 8, 5];
export const CRC4_SEED = 5;

/** 表引きによる計算。推奨方式は、最後にゼロ4bit分をもう一度処理する */
export function crc4(data: number[], mode: CrcMode = 'recommended'): number {
  let crc = CRC4_SEED;
  for (const d of data) crc = d ^ CRC4_TABLE[crc];
  return mode === 'recommended' ? CRC4_TABLE[crc] : crc;
}

/** 計算の途中経過。画面の説明用 */
export function crc4Steps(data: number[], mode: CrcMode): string[] {
  let crc = CRC4_SEED;
  const out = [`初期値 ${crc}`];
  for (const d of data) {
    const next = d ^ CRC4_TABLE[crc];
    out.push(`${d} XOR 表[${crc}]=${CRC4_TABLE[crc]} → ${next}`);
    crc = next;
  }
  if (mode === 'recommended') out.push(`ゼロを処理: 表[${crc}] → ${CRC4_TABLE[crc]}`);
  else out.push('旧方式なので、最後のゼロは処理しない');
  return out;
}

/** Enhanced Serial Message の CRC6。x^6+x^4+x^3+1、初期値 010101、最後にゼロ6bitを処理する */
export function crc6(bits: number[]): number {
  let crc = 0b010101;
  for (const b of [...bits, 0, 0, 0, 0, 0, 0]) {
    const out = crc >> 5;
    crc = ((crc << 1) & 0b111111) | b;
    if (out) crc ^= 0b011001;
  }
  return crc;
}
