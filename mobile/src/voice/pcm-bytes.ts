/** Bytes from the native module back to float32 samples (copying when unaligned). Pure. */
export function pcmFromBytes(bytes: Uint8Array): Float32Array {
  const usable = bytes.byteLength - (bytes.byteLength % 4);
  if (bytes.byteOffset % 4 === 0) return new Float32Array(bytes.buffer, bytes.byteOffset, usable / 4);
  return new Float32Array(bytes.slice(0, usable).buffer);
}
