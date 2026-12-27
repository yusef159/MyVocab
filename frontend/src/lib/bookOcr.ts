import { createWorker, OEM, PSM } from 'tesseract.js';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import corePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import languagePath from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';

export interface BookWord {
  text: string;
  context: string;
  block: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export async function openBookOcr(signal: AbortSignal) {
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
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
  } catch (error) {
    stop();
    throw error;
  }

  return async (frame: HTMLCanvasElement): Promise<BookWord[]> => {
    const { data: page } = await worker.recognize(frame, {}, { blocks: true, text: false });
    return (page.blocks ?? []).flatMap((block, index) => block.paragraphs.flatMap(paragraph =>
      paragraph.lines.flatMap(line => line.words.flatMap(word => {
        const text = word.text.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
        const { x0, y0, x1, y1 } = word.bbox;
        if (!text || word.confidence < 45 || x1 <= x0 || y1 <= y0) return [];
        return [{
          text,
          context: line.text.trim().slice(0, 1000),
          block: index,
          left: x0 / frame.width,
          top: y0 / frame.height,
          right: x1 / frame.width,
          bottom: y1 / frame.height,
        }];
      }))
    ));
  };
}

export function stableBookWords(previous: BookWord[], current: BookWord[]): boolean {
  if (!current.length || !previous.length) return false;
  let matches = 0;
  for (const word of current) {
    if (previous.some(candidate => candidate.text.toLowerCase() === word.text.toLowerCase()
      && Math.abs(candidate.left - word.left) < 0.025
      && Math.abs(candidate.top - word.top) < 0.025)) matches += 1;
  }
  return matches >= Math.max(current.length, previous.length) * 0.65;
}
