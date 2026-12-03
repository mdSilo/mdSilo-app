import lzo from './lzo1x';

function decompress(buf: Uint8Array, initSize: number, blockSize: number): Uint8Array {
  const result = lzo.decompress({
    inputBuffer: buf,
    initSize: initSize > 0 ? initSize : 16000,
    blockSize: blockSize > 0 ? blockSize : 8192,
  });
  return result;
}

function compress(state : { inputBuffer: Uint8Array; outBuffer: Uint8Array; }) {
  return lzo.compress(state);
}

export { decompress, compress };
export default { decompress, compress };
