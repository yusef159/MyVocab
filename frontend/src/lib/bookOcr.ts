import { createWorker, OEM, PSM } from 'tesseract.js';
import { simd } from 'wasm-feature-detect';
import workerPath from 'tesseract.js/dist/worker.min.js?url';
import standardCorePath from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import simdCorePath from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import languagePath from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';
import { estimateBookTilt, rotateBookPage } from './bookPageOrientation';

export interface BookWord {
  text: string;
  block: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface PageReading {
  words: BookWord[];
  readable: number;
  reliable: number;
  score: number;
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
  async function read(frame: HTMLCanvasElement, mode: PSM): Promise<PageReading> {
    signal.throwIfAborted();
    await worker.setParameters({ tessedit_pageseg_mode: mode });
    const { data: page } = await worker.recognize(frame, {}, { blocks: true, text: false });
    let readable = 0;
    let reliable = 0;
    let score = 0;
    const words = (page.blocks ?? []).flatMap((block, index) => block.paragraphs.flatMap(paragraph =>
      paragraph.lines.flatMap(line => line.words.flatMap(word => {
        const text = word.text.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
        const { x0, y0, x1, y1 } = word.bbox;
        if (!text || x1 <= x0 || y1 <= y0) return [];
        if (/\p{L}/u.test(text)) {
          // Keep low-confidence words selectable. Use confidence to compare OCR passes.
          if (word.confidence >= 30) readable++;
          if (word.confidence >= 80) reliable++;
          score += Math.max(0, word.confidence - 50) / 50;
        }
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
    return { words, readable, reliable, score };
  }

  return async (source: HTMLCanvasElement, rotation: 'auto' | 'clockwise' = 'auto') => {
    const tilt = rotation === 'auto' ? estimateBookTilt(source) : -90;
    let frame = rotateBookPage(source, -tilt);
    let page = await read(frame, PSM.AUTO);

    // The same text-line angle can describe an upright or upside-down page.
    if (rotation === 'auto' && (Math.abs(tilt) >= 65 || page.reliable < 5 || page.reliable < page.readable * 0.6)) {
      const flipped = rotateBookPage(source, 180 - tilt);
      try {
        const candidate = await read(flipped, PSM.AUTO);
        if (candidate.score > page.score + 0.4) {
          if (frame !== source) frame.width = 0;
          frame = flipped;
          page = candidate;
        }
      } catch (error) {
        if (!page.words.length || signal.aborted) throw error;
      } finally {
        if (frame !== flipped) flipped.width = 0;
      }
    }

    if (page.readable < 5) {
      try {
        const sparse = await read(frame, PSM.SPARSE_TEXT);
        if (sparse.readable > page.readable && sparse.score >= page.score) page = sparse;
      } catch (error) {
        if (!page.words.length || signal.aborted) throw error;
      }
    }

    return { frame, words: page.words };
  };
}
