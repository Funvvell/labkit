import { VaultFormatError } from './types';

export type RandomSource = (() => number) | { random(): number } | { rng: () => number };
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function randomFloat(source: RandomSource): number {
  if (typeof source === 'function') return source();
  if ('rng' in source) return source.rng();
  return source.random();
}

function defaultRandom(): number {
  const crypto = globalThis.crypto;
  if (crypto?.getRandomValues) {
    const values = new Uint32Array(1);
    crypto.getRandomValues(values);
    return (values[0] ?? 0) / 0x1_0000_0000;
  }
  return Math.random();
}

function randomBase32(length: number, source: RandomSource): string {
  let token = '';
  while (token.length < length) {
    const value = randomFloat(source);
    if (!Number.isFinite(value) || value < 0 || value >= 1) {
      throw new VaultFormatError('INVALID_FIELD', 'ID RNG must return a finite number in [0, 1).');
    }
    // Rejection sampling avoids modulo bias.
    const limit = Math.floor(0x1_0000_0000 / BASE32.length) * BASE32.length;
    const scaled = Math.floor(value * 0x1_0000_0000);
    if (scaled >= limit) continue;
    token += BASE32[scaled % BASE32.length];
  }
  return token;
}

export function newProjectId(source: RandomSource = defaultRandom): string {
  return `p_${randomBase32(16, source)}`;
}

export function newRecordId(source: RandomSource = defaultRandom): string {
  return `r_${randomBase32(16, source)}`;
}

export function newTaskId(source: RandomSource = defaultRandom): string {
  return `t_${randomBase32(16, source)}`;
}

export function newRootId(source: RandomSource = defaultRandom): string {
  return `root_${randomBase32(16, source)}`;
}
