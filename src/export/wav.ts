/** 16-bit PCM WAV, stereo when R is given. */
export function encodeWav(L: Float32Array, R: Float32Array | null, rate: number): Blob {
  return new Blob([encodeWavBytes(L, R, rate) as BlobPart], { type: 'audio/wav' });
}

export function encodeWavBytes(L: Float32Array, R: Float32Array | null, rate: number): Uint8Array {
  const ch = R ? 2 : 1;
  const n = L.length;
  const buf = new ArrayBuffer(44 + n * ch * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * ch * 2, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * ch * 2, true);
  v.setUint16(32, ch * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * ch * 2, true);
  let o = 44;
  const s16 = (x: number) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
  for (let i = 0; i < n; i++) {
    v.setInt16(o, s16(L[i]), true);
    o += 2;
    if (R) {
      v.setInt16(o, s16(R[i]), true);
      o += 2;
    }
  }
  return new Uint8Array(buf);
}

export function pcmToFloat(pcm: Int16Array): Float32Array {
  const f = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768;
  return f;
}
