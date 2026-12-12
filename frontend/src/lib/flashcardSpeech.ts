// Keep the utterance alive until the browser reports that it finished or failed.
export function createFlashcardSpeech() {
  let active: SpeechSynthesisUtterance | null = null;
  let timer: number | undefined;

  function stop() {
    window.clearTimeout(timer);
    const previous = active;
    active = null;
    const engine = window.speechSynthesis;
    if (previous && (engine?.speaking || engine?.pending)) engine.cancel();
  }

  function speak(text: string, onError: (error: string) => void) {
    const engine = window.speechSynthesis;
    if (!engine || typeof window.SpeechSynthesisUtterance !== 'function') {
      onError('unsupported');
      return;
    }
    if (!text.trim()) return;

    stop();
    function attempt(retry: boolean) {
      const utterance = new SpeechSynthesisUtterance(text.trim());
      utterance.lang = 'en-US';
      utterance.rate = 0.85;
      active = utterance;

      function failed(error: string) {
        if (active !== utterance) return;
        stop();
        if (retry && ['audio-busy', 'canceled', 'interrupted', 'synthesis-failed', 'timeout'].includes(error)) {
          timer = window.setTimeout(() => attempt(false), 120);
        } else {
          onError(error);
        }
      }

      utterance.onstart = () => {
        if (active === utterance) window.clearTimeout(timer);
      };
      utterance.onend = () => {
        if (active !== utterance) return;
        window.clearTimeout(timer);
        active = null;
      };
      utterance.onerror = (event) => failed(event.error);
      timer = window.setTimeout(() => failed('timeout'), 3000);
      try {
        if (engine.paused) engine.resume();
        engine.speak(utterance);
      } catch {
        failed('synthesis-failed');
      }
    }

    attempt(true);
  }

  return { speak, stop };
}
