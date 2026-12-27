import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { BookWord } from '../lib/bookOcr';
import type { ReadingCapture } from '../lib/readingInbox';

interface Selection {
  pointerId: number;
  first: number;
  last: number;
}

type CameraPhase = 'starting' | 'live' | 'scanning' | 'review';

const MAX_CAPTURE_EDGE = 2800;
const MAX_ZOOM = 4;
const clampZoom = (zoom: number) => Math.max(1, Math.min(MAX_ZOOM, zoom));

export default function BookCamera({ onSelect }: { onSelect: (entry: ReadingCapture) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const still = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<Selection>();
  const capturePage = useRef<(zoom: number) => void>();
  const rotatePage = useRef<() => void>();
  const touchPoints = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; zoom: number }>();
  const [liveRatio, setLiveRatio] = useState(4 / 3);
  const [captureRatio, setCaptureRatio] = useState(4 / 3);
  const [zoom, setZoom] = useState(1);
  const [words, setWords] = useState<BookWord[]>([]);
  const [selectedRange, setSelectedRange] = useState<[number, number]>();
  const [phase, setPhase] = useState<CameraPhase>('starting');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    const preview = video.current!;
    const snapshot = still.current!;
    function updateLiveRatio() {
      if (preview.videoWidth && preview.videoHeight) setLiveRatio(preview.videoWidth / preview.videoHeight);
    }
    preview.addEventListener('resize', updateLiveRatio, { signal });

    const stop = () => {
      controller.abort();
      window.clearTimeout(timer);
      capturePage.current = undefined;
      rotatePage.current = undefined;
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
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } },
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

      if (signal.aborted) return;
      timer = window.setTimeout(failRecognition, 30000);
      // Warm the OCR worker while the reader frames the page.
      const recognition = import('../lib/bookOcr').then(({ openBookOcr }) => openBookOcr(signal));
      void recognition.then(() => window.clearTimeout(timer), () => {
        if (!signal.aborted) failRecognition();
      });

      let capturing = false;
      async function scan(rotation: 'auto' | 'clockwise') {
        capturing = true;
        setPhase('scanning');
        try {
          const recognize = await recognition;
          if (signal.aborted) return;
          timer = window.setTimeout(failRecognition, 30000);
          const { frame, words: result } = await recognize(snapshot, rotation);
          window.clearTimeout(timer);
          if (signal.aborted) return;
          if (frame !== snapshot) {
            snapshot.width = frame.width;
            snapshot.height = frame.height;
            const context = snapshot.getContext('2d');
            if (!context) throw new Error('Could not show the straightened page');
            context.drawImage(frame, 0, 0);
          }
          setCaptureRatio(snapshot.width / snapshot.height);
          setWords(result);
          setPhase('review');
        } catch {
          if (!signal.aborted) failRecognition();
        } finally {
          capturing = false;
        }
      }

      capturePage.current = async (magnification: number) => {
        if (capturing || signal.aborted || !preview.videoWidth || !preview.videoHeight) return;
        try {
          // Crop to the same centered area shown by the zoomed video.
          const width = preview.videoWidth / magnification;
          const height = preview.videoHeight / magnification;
          const scale = Math.min(1, MAX_CAPTURE_EDGE / Math.max(width, height));
          snapshot.width = Math.round(width * scale);
          snapshot.height = Math.round(height * scale);
          const context = snapshot.getContext('2d');
          if (!context) throw new Error('Could not capture the page');
          context.drawImage(preview, (preview.videoWidth - width) / 2, (preview.videoHeight - height) / 2,
            width, height, 0, 0, snapshot.width, snapshot.height);
          setCaptureRatio(snapshot.width / snapshot.height);
          await scan('auto');
        } catch {
          if (!signal.aborted) failRecognition();
        }
      };
      rotatePage.current = () => {
        if (!capturing && !signal.aborted) void scan('clockwise');
      };
      updateLiveRatio();
      setPhase('live');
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
    setSelectedRange(undefined);
    gesture.current = undefined;
    setPhase('starting');
    setAttempt(value => value + 1);
  }

  function retake() {
    setWords([]);
    setPhase('live');
  }

  function pinchDistance() {
    const [first, second] = touchPoints.current.values();
    return first && second ? Math.hypot(first.x - second.x, first.y - second.y) : 0;
  }

  function startPinch(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'touch' || touchPoints.current.size >= 2) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    touchPoints.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const distance = pinchDistance();
    if (distance) pinch.current = { distance, zoom };
  }

  function movePinch(event: PointerEvent<HTMLDivElement>) {
    if (!touchPoints.current.has(event.pointerId)) return;
    touchPoints.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch.current) {
      setZoom(clampZoom(pinch.current.zoom * pinchDistance() / pinch.current.distance));
    }
  }

  function endPinch(event: PointerEvent<HTMLDivElement>) {
    if (touchPoints.current.delete(event.pointerId)) pinch.current = undefined;
  }

  function takePhoto() {
    touchPoints.current.clear();
    pinch.current = undefined;
    capturePage.current?.(zoom);
  }

  function addRange(first: number, last: number) {
    const from = Math.min(first, last);
    const to = Math.max(first, last);
    const range = words.slice(from, to + 1);
    if (!range.length) return;
    onSelect({ english: range.map(word => word.text).join(' ') });
  }

  function startSelection(event: PointerEvent<HTMLButtonElement>, index: number) {
    if (event.button !== 0 || gesture.current) return;
    const surface = event.currentTarget.parentElement;
    surface?.setPointerCapture(event.pointerId);
    gesture.current = { pointerId: event.pointerId, first: index, last: index };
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

  const captured = phase === 'scanning' || phase === 'review';
  const ratio = captured ? captureRatio : liveRatio;

  return (
    <div className="space-y-3">
      {!error && (
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 text-sm text-gray-400">
          <p role="status">
            {phase === 'starting' && 'Starting camera…'}
            {phase === 'live' && 'Frame the page, then take a photo.'}
            {phase === 'scanning' && 'Straightening the page and finding words…'}
            {phase === 'review' && (words.length
              ? 'Tap a word or drag across a phrase.'
              : 'No readable words found. Retake closer to the text or in better light.')}
          </p>
          {phase === 'review' && (
            <div className="flex gap-2">
              <button type="button" disabled={!!selectedRange} onClick={() => rotatePage.current?.()}
                className="rounded-lg border border-gray-600 px-3 py-1.5 text-gray-200 hover:bg-gray-700 disabled:opacity-40">
                Rotate page
              </button>
              <button type="button" disabled={!!selectedRange} onClick={retake}
                className="rounded-lg border border-gray-600 px-3 py-1.5 text-gray-200 hover:bg-gray-700 disabled:opacity-40">
                Retake
              </button>
            </div>
          )}
        </div>
      )}
      <div className={error ? 'hidden' : 'relative mx-auto overflow-hidden rounded-xl border border-gray-700 bg-black'}
        style={{ aspectRatio: ratio, maxWidth: `min(100%, calc(64dvh * ${ratio}))` }}>
        <video ref={video} autoPlay muted playsInline className="absolute inset-0 h-full w-full"
          style={{ transform: `scale(${zoom})` }} />
        <canvas ref={still} className={`pointer-events-none absolute inset-0 h-full w-full ${captured ? '' : 'invisible'}`} />
        {phase === 'live' && (
          <div className="absolute inset-0 touch-none select-none" onPointerDown={startPinch}
            onPointerMove={movePinch} onPointerUp={endPinch} onPointerCancel={endPinch}
            onLostPointerCapture={endPinch} />
        )}
        {phase === 'review' && words.length > 0 && (
          <div className="absolute inset-0 touch-none select-none"
            onPointerMove={extendSelection}
            onPointerUp={event => endSelection(event, true)}
            onPointerCancel={event => endSelection(event, false)}
            onLostPointerCapture={event => endSelection(event, false)}>
            {words.map((word, index) => {
              const selected = selectedRange && index >= selectedRange[0] && index <= selectedRange[1];
              return (
                <button key={index} type="button" data-word-index={index}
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
        )}
      </div>
      {!error && phase === 'live' && (
        <div className="flex flex-wrap items-center justify-center gap-4">
          <div className="flex items-center gap-2" role="group" aria-label="Camera zoom">
            <button type="button" aria-label="Zoom out" disabled={zoom <= 1}
              onClick={() => setZoom(value => clampZoom(value / 1.25))}
              className="h-11 w-11 rounded-lg border border-gray-600 text-lg text-white disabled:opacity-40">−</button>
            <span className="w-10 text-center text-sm tabular-nums text-gray-200">{zoom.toFixed(1)}×</span>
            <button type="button" aria-label="Zoom in" disabled={zoom >= MAX_ZOOM}
              onClick={() => setZoom(value => clampZoom(value * 1.25))}
              className="h-11 w-11 rounded-lg border border-gray-600 text-lg text-white disabled:opacity-40">+</button>
          </div>
          <button type="button" className="min-h-11 rounded-full bg-emerald-600 px-6 py-2 font-semibold text-white hover:bg-emerald-500"
            onClick={takePhoto}>Capture page</button>
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-gray-700 bg-gray-800 p-4">
          <p role="alert" className="text-sm text-gray-300">{error}</p>
          <button type="button" className="mt-2 text-sm font-semibold text-emerald-300 hover:underline" onClick={restart}>
            Retry camera
          </button>
        </div>
      )}
    </div>
  );
}
