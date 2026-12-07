interface PronunciationButtonProps {
  word: string;
}

export default function PronunciationButton({ word }: PronunciationButtonProps) {
  const text = word.trim();
  const canSpeak = typeof window !== 'undefined' &&
    Boolean(window.speechSynthesis) && typeof window.SpeechSynthesisUtterance === 'function';

  const speak = () => {
    const utterance = new window.SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    utterance.rate = 0.9;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  };

  return (
    <button
      type="button"
      onClick={speak}
      disabled={!text || !canSpeak}
      aria-label={text ? `Hear pronunciation of ${text}` : 'Hear pronunciation'}
      title={canSpeak ? 'Listen to pronunciation' : 'Pronunciation is unavailable in this browser'}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gray-700 text-gray-300 transition-colors enabled:hover:bg-emerald-600 enabled:hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 disabled:opacity-50"
    >
      <svg aria-hidden="true" className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
      </svg>
    </button>
  );
}
