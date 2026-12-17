import decoder from '../vendor/decoder.wasm';
import { decodeExtra } from './decoder';
import { reason } from './safety';

self.onmessage = async (ev: MessageEvent<{ data: Uint8Array; seven: boolean; selection?: string[] }>) => {
  try {
    const { data, seven, selection } = ev.data;
    const result = await decodeExtra(decoder, data, seven, selection);
    self.postMessage({ result }, { transfer: result.files.map((e) => e.data.buffer as ArrayBuffer) });
  } catch (e) {
    self.postMessage({ error: 'RAR / 7z 处理失败。' + reason(e) });
  }
};
