import { createWorker, OEM, PSM } from 'tesseract.js';
import { simd } from 'wasm-feature-detect';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import standardCorePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import simdCorePath from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import languagePath from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';

export interface BookWord {
  text: string;
  block: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export async function openBookOcr(signal: AbortSignal) {
  const corePath = await simd() ? simdCorePath : standardCorePath;
  signal.throwIfAborted();
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    workerPath,
    workerBlobURL: false,
    corePath,
    langPath: new URL('.', new URL(languagePath, window.location.href)).href,
    cachePath: 'myvocab-book-ocr-v1',
    errorHandler: error => console.error('Book recognition worker:', error),
  });

  if (signal.aborted) {
    await worker.terminate();
    signal.throwIfAborted();
  }
  const stop = () => { void worker.terminate(); };
  signal.addEventListener('abort', stop, { once: true });
  async function read(frame: HTMLCanvasElement, mode: PSM): Promise<BookWord[]> {
    signal.throwIfAborted();
    await worker.setParameters({ tessedit_pageseg_mode: mode });
    const { data: page } = await worker.recognize(frame, {}, { blocks: true, text: false });
    return (page.blocks ?? []).flatMap((block, index) => block.paragraphs.flatMap(paragraph =>
      paragraph.lines.flatMap(line => line.words.flatMap(word => {
        const text = word.text.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
        const { x0, y0, x1, y1 } = word.bbox;
        if (!text || word.confidence < 30 || x1 <= x0 || y1 <= y0) return [];
        return [{
          text,
          block: index,
          left: x0 / frame.width,
          top: y0 / frame.height,
          right: x1 / frame.width,
          bottom: y1 / frame.height,
        }];
      }))
    ));
  }

  return async (frame: HTMLCanvasElement): Promise<BookWord[]> => {
    const page = await read(frame, PSM.AUTO);
    const countReadable = (results: BookWord[]) => results.filter(word => /\p{L}/u.test(word.text)).length;
    if (countReadable(page) >= 5) return page;

    // A sparsely framed page can be missed by the full-page layout pass.
    try {
      const sparse = await read(frame, PSM.SPARSE_TEXT);
      if (countReadable(sparse) > countReadable(page)) return sparse;
    } catch (error) {
      if (!page.length || signal.aborted) throw error;
    }
    return page;
  };
}
