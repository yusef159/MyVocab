import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { BookWord } from '../lib/bookOcr';
import type { ReadingCapture } from '../lib/readingInbox';

interface Selection {
  pointerId: number;
  first: number;
  last: number;
}

const SAMPLE_INTERVAL = 520;

export default function BookCamera({ onSelect }: { onSelect: (entry: ReadingCapture) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const still = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<Selection>();
  const paused = useRef(false);
  const generation = useRef(0);
  const [ratio, setRatio] = useState(4 / 3);
  const [words, setWords] = useState<BookWord[]>([]);
  const [selectedRange, setSelectedRange] = useState<[number, number]>();
  const [isPaused, setIsPaused] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    const preview = video.current!;
    const snapshot = still.current!;
    const frame = document.createElement('canvas');
    const probe = document.createElement('canvas');
    probe.width = 32;
    probe.height = 24;
    const probeContext = probe.getContext('2d', { willReadFrequently: true });
    let previous: BookWord[] = [];
    let previousPixels: Uint8ClampedArray | undefined;
    let recognitionRunning = false;
    let lastSample = -Infinity;
    let lastRatio = 0;

    const stop = () => {
      controller.abort();
      window.clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
      preview.srcObject = null;
    };

    async function start() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError('Camera access needs a secure HTTPS address or localhost. You can paste text below.');
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        });
        if (signal.aborted) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        for (const track of stream.getVideoTracks()) {
          track.addEventListener('ended', () => {
            if (signal.aborted) return;
            setError('The camera disconnected. Reopen it or paste text below.');
            setWords([]);
            stop();
          }, { signal });
        }
        preview.srcObject = stream;
        await preview.play();
      } catch (cause) {
        if (signal.aborted) return;
        const denied = cause instanceof DOMException && cause.name === 'NotAllowedError';
        setError(denied
          ? 'Camera permission was denied. Allow access in your browser and try again, or paste text below.'
          : 'Could not open a camera. Check that one is connected or paste text below.');
        stop();
        return;
      }

      try {
        const { openBookOcr, stableBookWords } = await import('../lib/bookOcr');
        if (signal.aborted) return;
        timer = window.setTimeout(failRecognition, 30000);
        const recognize = await openBookOcr(signal);
        window.clearTimeout(timer);
        if (signal.aborted) return;
        setIsReady(true);

        async function sample(sampleVersion: number) {
          try {
            const scale = Math.min(1, 1280 / Math.max(preview.videoWidth, preview.videoHeight));
            frame.width = Math.round(preview.videoWidth * scale);
            frame.height = Math.round(preview.videoHeight * scale);
            const context = frame.getContext('2d');
            if (!context) throw new Error('Could not read a camera frame');
            context.drawImage(preview, 0, 0, frame.width, frame.height);
            const found = await recognize(frame);
            if (signal.aborted || sampleVersion !== generation.current || paused.current || gesture.current) return;
            if (stableBookWords(previous, found)) {
              snapshot.width = frame.width;
              snapshot.height = frame.height;
              snapshot.getContext('2d')?.drawImage(frame, 0, 0);
              setWords(found);
            } else {
              setWords([]);
            }
            previous = found;
          } catch {
            if (!signal.aborted) failRecognition();
          } finally {
            recognitionRunning = false;
          }
        }

        function tick() {
          if (signal.aborted) return;
          if (!paused.current && !gesture.current && preview.videoWidth && preview.videoHeight) {
            const nextRatio = preview.videoWidth / preview.videoHeight;
            if (nextRatio !== lastRatio) {
              lastRatio = nextRatio;
              setRatio(nextRatio);
              setWords([]);
              previous = [];
              previousPixels = undefined;
              generation.current += 1;
            }
            if (probeContext) {
              probeContext.drawImage(preview, 0, 0, probe.width, probe.height);
              const pixels = probeContext.getImageData(0, 0, probe.width, probe.height).data;
              if (previousPixels) {
                let change = 0;
                for (let index = 0; index < pixels.length; index += 4) {
                  change += Math.abs(pixels[index] - previousPixels[index]);
                }
                if (change / (pixels.length / 4) > 16) {
                  setWords([]);
                  previous = [];
                  generation.current += 1;
                }
              }
              previousPixels = pixels;
            }
            const now = performance.now();
            if (!recognitionRunning && now - lastSample >= SAMPLE_INTERVAL) {
              lastSample = now;
              recognitionRunning = true;
              void sample(generation.current);
            }
          }
          timer = window.setTimeout(tick, 140);
        }

        tick();
      } catch {
        if (!signal.aborted) failRecognition();
      }
    }

    function failRecognition() {
      setError('Text recognition could not start or stopped unexpectedly. Retry the camera or paste text below.');
      setWords([]);
      stop();
    }

    void start();
    return stop;
  }, [attempt]);

  function restart() {
    setError('');
    setWords([]);
    setIsReady(false);
    setIsPaused(false);
    paused.current = false;
    setAttempt(value => value + 1);
  }

  function addRange(first: number, last: number) {
    const from = Math.min(first, last);
    const to = Math.max(first, last);
    const range = words.slice(from, to + 1);
    if (!range.length) return;
    const context = [...new Set(range.map(word => word.context))].join(' ').slice(0, 1000);
    onSelect({ english: range.map(word => word.text).join(' '), context: context || undefined });
  }

  function startSelection(event: PointerEvent<HTMLButtonElement>, index: number) {
    if (event.button !== 0 || gesture.current) return;
    const surface = event.currentTarget.parentElement;
    surface?.setPointerCapture(event.pointerId);
    gesture.current = { pointerId: event.pointerId, first: index, last: index };
    generation.current += 1;
    setSelectedRange([index, index]);
  }

  function extendSelection(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLButtonElement>('[data-word-index]');
    if (!target || target.parentElement !== event.currentTarget) return;
    const index = Number(target.dataset.wordIndex);
    if (words[index]?.block !== words[current.first]?.block) return;
    current.last = index;
    setSelectedRange([Math.min(current.first, index), Math.max(current.first, index)]);
  }

  function endSelection(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (commit) extendSelection(event);
    gesture.current = undefined;
    setSelectedRange(undefined);
    if (commit) addRange(current.first, current.last);
  }

  const isFrozen = isPaused || !!selectedRange;
  return (
    <div className="space-y-3">
      <div className={error ? 'hidden' : 'relative mx-auto overflow-hidden rounded-xl border border-gray-700 bg-black'}
        style={{ aspectRatio: ratio, maxWidth: `min(100%, calc(64dvh * ${ratio}))` }}>
        <video ref={video} autoPlay muted playsInline className="absolute inset-0 h-full w-full" />
        <canvas ref={still} className={`pointer-events-none absolute inset-0 h-full w-full ${isFrozen ? '' : 'invisible'}`} />
        {!error && !words.length && (
          <div aria-hidden="true" className="book-scan-line pointer-events-none absolute inset-x-3 h-px bg-emerald-300 shadow-[0_0_14px_3px_rgba(52,211,153,0.65)]" />
        )}
        <div className="absolute inset-0 touch-none select-none"
          onPointerMove={extendSelection}
          onPointerUp={event => endSelection(event, true)}
          onPointerCancel={event => endSelection(event, false)}
          onLostPointerCapture={event => endSelection(event, false)}>
          {words.map((word, index) => {
            const selected = selectedRange && index >= selectedRange[0] && index <= selectedRange[1];
            return (
              <button
                key={`${word.block}-${index}`}
                type="button"
                data-word-index={index}
                aria-label={`Add ${word.text}`}
                onPointerDown={event => startSelection(event, index)}
                onClick={event => { if (event.detail === 0) addRange(index, index); }}
                className={`absolute rounded-sm border focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${selected
                  ? 'border-emerald-200 bg-emerald-400/70'
                  : 'border-emerald-300/75 bg-emerald-500/10 hover:bg-emerald-400/40'}`}
                style={{
                  left: `${word.left * 100}%`, top: `${word.top * 100}%`,
                  width: `${(word.right - word.left) * 100}%`, height: `${(word.bottom - word.top) * 100}%`,
                }}
              />
            );
          })}
        </div>
      </div>
      {error ? (
        <div className="rounded-xl border border-gray-700 bg-gray-800 p-4">
          <p role="alert" className="text-sm text-gray-300">{error}</p>
          <button type="button" className="mt-2 text-sm font-semibold text-emerald-300 hover:underline" onClick={restart}>
            Retry camera
          </button>
        </div>
      ) : (
        <div className="flex min-h-9 items-center justify-between gap-3 text-sm text-gray-400">
          <p>{isPaused ? 'Preview paused' : !isReady ? 'Starting camera and text recognition…' : words.length
            ? 'Tap a word or drag across a phrase.' : 'Hold the page steady while text is detected.'}</p>
          <button type="button" disabled={!words.length || !!selectedRange}
            className="shrink-0 rounded-lg border border-gray-600 px-3 py-1.5 text-gray-200 hover:bg-gray-700 disabled:opacity-40"
            onClick={() => {
              paused.current = !paused.current;
              generation.current += 1;
              setIsPaused(paused.current);
              if (!paused.current) {
                setWords([]);
              }
            }}>
            {isPaused ? 'Resume' : 'Pause'}
          </button>
        </div>
      )}
    </div>
  );
}
