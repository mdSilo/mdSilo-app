/**
 * The token Edge's Read Aloud asks, `Sec-MS-GEC`, in its version 2: of the
 * time rounded down to 5 minutes, a CS64 digest and a salted SHA-256, as
 * `<16 hex>-<64 hex>`. The salt is not known, only the SHA-256 state after
 * it, so the hash is not a plain SHA-256 (nor crypto.subtle's).
 *
 * A port of `generate_sec_ms_gec_v2` of the `edge-tts` project
 * (src/edge_tts/drm.py); the same in Rust: src-tauri/src/tts/edge_token.rs.
 * All arithmetic is of 32 bits: Math.imul, and `>>> 0` to keep it unsigned.
 */

/** The version of the token, as the query names it: `2-<Chromium version>`. */
export const GEC_TOKEN_VERSION = 2;

const WIN_EPOCH = BigInt(11644473600);

const SHA256_INITIAL = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
  0x1f83d9ab, 0x5be0cd19,
];
/** the state after the salt's first 14 rounds */
const SHA256_STATE = [
  0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a, 0x6c006f49, 0x04bd35ab,
  0xfeb0a7e4, 0x03effbd2,
];
/** the salt's part of the schedule's words 16 to 29 */
const SHA256_SCHEDULE = [
  0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba, 0xa622ee8c, 0xd1dd9491,
  0xc0dd25a0, 0xf9e70ab6, 0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33,
  0xd258b060, 0x72766564,
];
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
/** in the first block, in place of `K[14]`: the salt's last word folded in */
const SHA256_ADJUSTMENT = 0xc9dc06a7;
const SHA256_SIGMA0_ADJUSTMENT = 0x059c0b80;
const SHA256_SIGMA1_ADJUSTMENT = 0x000b92c0;

const CS64_COEFFICIENTS: [number, number][] = [
  [0xe82e91b1, 0xb32700d0],
  [0x44de24c6, 0x88dff51d],
  [0x3beb65bc, 0x29514038],
  [0xc89c5933, 0xb328cbdf],
  [0x8d1ec211, 0xd405b4d5],
  [0x314ef5d5, 0x26e55f3c],
  [0xe92491b1, 0x607801c6],
  [0xf0a5b9d5, 0x82b2c1fb],
  [0x06064cf3, 0xfa51a3da],
  [0xda79fa60, 0x207cc464],
  [0xbed20560, 0x3c3c74f3],
  [0x89f9c9f8, 0xd2d14b61],
  [0x35fa38c6, 0xbb04a2c1],
  [0xcb49e3c6, 0xc5626167],
];
const CS64_FACTOR = 0x82893933;
const CS64_ADJUSTMENT0 = 0xf2f90b1a;
const CS64_ADJUSTMENT1 = 0x0b1a0000;

const u32 = (v: number) => v >>> 0;
const mul = (a: number, b: number) => Math.imul(a, b) >>> 0;
const rotr = (v: number, n: number) => ((v >>> n) | (v << (32 - n))) >>> 0;
const rol16 = (v: number) => rotr(v, 16);
const sigma0 = (v: number) => (rotr(v, 7) ^ rotr(v, 18) ^ (v >>> 3)) >>> 0;
const sigma1 = (v: number) => (rotr(v, 17) ^ rotr(v, 19) ^ (v >>> 10)) >>> 0;

/** The SHA-256 rounds from `first` on; from round 14, those of the first block, of its constants. */
function rounds(state: number[], w: number[], first: number): number[] {
  let [a, b, c, d, e, f, g, h] = state;
  for (let i = first; i < 64; i++) {
    const k = first === 14 && i === 14 ? SHA256_ADJUSTMENT : K[i];
    const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    const ch = g ^ (e & (f ^ g));
    const t1 = u32(h + u32(s1) + u32(ch) + k + w[i]);
    const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    const maj = (a & b) | (c & (a | b));
    const t2 = u32(u32(s0) + u32(maj));
    h = g;
    g = f;
    f = e;
    e = u32(d + t1);
    d = c;
    c = b;
    b = a;
    a = u32(t1 + t2);
  }
  return [a, b, c, d, e, f, g, h];
}

function expand(w: number[], first: number) {
  for (let i = first; i < 64; i++)
    w[i] = u32(sigma1(w[i - 2]) + w[i - 7] + sigma0(w[i - 15]) + w[i - 16]);
}

const add = (state: number[], working: number[]) =>
  state.map((x, i) => u32(x + working[i]));

/** The state after the first block: the salt, then the 7 first bytes. */
function sha256Init(data: Uint8Array): number[] {
  const w = new Array<number>(64).fill(0);
  w[14] = u32((data[0] << 16) | (data[1] << 8) | data[2]);
  w[15] = u32((data[3] << 24) | (data[4] << 16) | (data[5] << 8) | data[6]);
  for (let i = 16; i < 30; i++) {
    let v = SHA256_SCHEDULE[i - 16];
    if (i - 2 >= 14) {
      const s = sigma1(w[i - 2]);
      v += i === 16 ? u32(s ^ SHA256_SIGMA1_ADJUSTMENT) : s;
    }
    if (i - 7 >= 14) v += w[i - 7];
    if (i - 15 >= 14) {
      const s = sigma0(w[i - 15]);
      v += i === 29 ? u32(s ^ SHA256_SIGMA0_ADJUSTMENT) : s;
    }
    w[i] = u32(v);
  }
  w[30] = u32(
    sigma1(w[28]) + w[23] + sigma0(w[15]) + w[14] + SHA256_ADJUSTMENT - K[14],
  );
  expand(w, 31);
  return add(SHA256_INITIAL, rounds(SHA256_STATE, w, 14));
}

/** The SHA-256 of the 57 bytes of the salt, then the data. */
function sha256Digest(data: Uint8Array): Uint8Array {
  const length = 57 + data.length;
  const pad = (((55 - length) % 64) + 64) % 64;
  const padded = new Uint8Array(data.length - 7 + 1 + pad + 8);
  padded.set(data.subarray(7));
  padded[data.length - 7] = 0x80;
  new DataView(padded.buffer).setBigUint64(
    padded.length - 8,
    BigInt(length * 8),
  );
  let state = sha256Init(data.subarray(0, 7));
  const view = new DataView(padded.buffer);
  for (let off = 0; off < padded.length; off += 64) {
    const w = new Array<number>(64).fill(0);
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + 4 * i);
    expand(w, 16);
    state = add(state, rounds(state, w, 0));
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  state.forEach((word, i) => outView.setUint32(4 * i, word));
  return out;
}

/** The little-endian words of the data, padded with zeros to an even count. */
function wordsLe4Even(data: Uint8Array): number[] {
  const padded = new Uint8Array(Math.ceil(data.length / 4) * 4);
  padded.set(data);
  const view = new DataView(padded.buffer);
  const words: number[] = [];
  for (let i = 0; i < padded.length; i += 4)
    words.push(view.getUint32(i, true));
  if (words.length % 2) words.push(0);
  return words;
}

function cs64Digest(data: Uint8Array, digest: Uint8Array): [number, number] {
  const dv = new DataView(digest.buffer, digest.byteOffset);
  const keyA = u32(dv.getUint32(0, true) | 1);
  const keyB = u32(dv.getUint32(4, true) | 1);
  const factors = [mul(keyA, CS64_FACTOR), mul(keyB, CS64_FACTOR)];
  const terms = CS64_COEFFICIENTS.map(([c], i) => mul(c, factors[i % 2]));
  const offsets = CS64_COEFFICIENTS.map(([, o]) => o);
  const bytes = new Uint8Array(data.length + 1);
  bytes.set(data, 1);
  wordsLe4Even(bytes).forEach((word, i) => {
    const even = i % 2 === 0;
    let term = mul(word, even ? keyA : keyB);
    let offset = mul(rol16(word), even ? 0xef0569fb : 0xc31713db);
    if (i === 0) {
      term = u32(term + mul(CS64_ADJUSTMENT0, factors[0]));
      offset = u32(offset + CS64_ADJUSTMENT1);
    }
    terms.push(term);
    offsets.push(offset);
  });
  let swapAcc = 0;
  let swapLast = 0;
  let state = 0;
  let acc = 0;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i];
    const y = terms[i + 1];
    let q = mul(rol16(u32(offsets[i] + x)), 0x76f50f34);
    swapAcc = u32(swapAcc + u32(mul(rol16(q), 0xc3efea97) + q));
    q = mul(rol16(u32(offsets[i + 1] + y)), 0x1881ce3c);
    swapLast = u32(mul(rol16(q), 0x35bd1ec9) + q);
    swapAcc = u32(swapAcc + swapLast);

    state = u32(mul(state, keyA) + x);
    state = mul(rol16(state), 0xcf98b111);
    state = mul(rol16(state), 0x87085b9f);
    state = mul(rol16(state), 0x12ceb96d);
    state = mul(rol16(state), 0x257e1d83);
    acc = u32(acc + state);
    let t = u32(mul(state, keyB) + y);
    t = mul(rol16(t), 0xa27416f5);
    t = mul(rol16(t), 0xd38396ff);
    state = mul(rol16(mul(rol16(t), 0x7c932b89)), 0xbfa49f69);
    acc = u32(acc + state);
  }
  return [u32(swapLast ^ state), u32(swapAcc ^ acc)];
}

const hex = (bytes: Uint8Array) =>
  [...bytes]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();

/** The token of the time, of the client token. */
export function secMsGec(unixSecs: number, clientToken: string): string {
  let ticks = BigInt(Math.floor(unixSecs)) + WIN_EPOCH;
  ticks -= ticks % BigInt(300);
  const data = new TextEncoder().encode(
    `${ticks * BigInt(10000000)}${clientToken}`,
  );
  const digest = sha256Digest(data);
  const [a, b] = cs64Digest(data, digest);
  const cs64 = new Uint8Array(8);
  const view = new DataView(cs64.buffer);
  view.setUint32(0, a, true);
  view.setUint32(4, b, true);
  return `${hex(cs64)}-${hex(digest)}`;
}
