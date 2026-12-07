import { defaultRangeExtractor, useWindowVirtualizer, type Range } from '@tanstack/react-virtual';
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { calculateLearningPercentage } from '../lib/wordListOptions';
import { MAX_EXAMPLE_SENTENCES, type Word } from '../types';
import PronunciationButton from './PronunciationButton';

function highlightWord(sentence: string, word: string): React.ReactNode {
  const regex = new RegExp(`(${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
  const parts = sentence.split(regex);
  const lowercaseWord = word.toLowerCase();

  return parts.map((part, index) => {
    if (part.toLowerCase() === lowercaseWord) {
      return (
        <span key={index} className="text-emerald-400 font-semibold">
          {part}
        </span>
      );
    }
    return part;
  });
}

interface WordCardProps {
  word: Word;
  problemStreakGoal: number;
  onDetails: (id: string) => void;
  onDelete: (word: Word) => void;
}

const WordCard = memo(function WordCard({ word, problemStreakGoal, onDetails, onDelete }: WordCardProps) {
  const learningPct = calculateLearningPercentage(word.correctCount, word.wrongCount);

  return (
    <div
      className="bg-gray-800 rounded-xl p-4 border border-gray-700 hover:border-gray-600 transition-colors"
    >
      <div className="flex flex-col sm:flex-row items-start justify-between gap-4">
        {/* Word Content */}
        <div className="flex-1 min-w-0">
          {/* English Word with Speaker */}
          <div className="flex items-center gap-3 mb-2">
            <h3 className="text-lg sm:text-xl font-bold text-white break-words">{word.english}</h3>
            <PronunciationButton word={word.english} />
            <span className={`px-2 py-0.5 rounded text-xs font-medium ${
              word.status === 'known' ? 'bg-emerald-500/20 text-emerald-400' :
              word.status === 'problem' ? 'bg-red-500/20 text-red-400' :
              'bg-blue-500/20 text-blue-400'
            }`}>
              {word.status}
            </span>
          </div>

          {/* Arabic Meanings */}
          <div className="mb-2" dir="rtl">
            <p className="text-lg text-gray-200">
              {word.arabicMeanings.join(' • ')}
            </p>
          </div>

          {/* Example Sentence(s) */}
          <div className="text-gray-400 italic text-sm mb-3 space-y-1">
            {(word.exampleSentences ?? []).filter(Boolean).slice(0, MAX_EXAMPLE_SENTENCES).map((sent, i) => (
              <p key={i}>"{highlightWord(sent, word.english)}"</p>
            ))}
            {(!word.exampleSentences || word.exampleSentences.every(s => !s?.trim())) && <p>—</p>}
          </div>

          {/* Learning Progress */}
          <div className="flex items-center gap-3">
            <div
              className="flex-1 max-w-[120px] h-2 bg-gray-700 rounded-full overflow-hidden cursor-pointer"
              title="LEARNING PROGRESS"
            >
              <div
                className={`h-full transition-all duration-300 ${
                  learningPct >= 80 ? 'bg-emerald-500' :
                  learningPct >= 40 ? 'bg-yellow-500' : 'bg-red-500'
                }`}
                style={{ width: `${learningPct}%` }}
              />
            </div>
            <span className={`text-sm font-medium tabular-nums ${
              learningPct >= 80 ? 'text-emerald-400' :
              learningPct >= 40 ? 'text-yellow-400' : 'text-red-400'
            }`}>
              {learningPct}%
            </span>
            {/* Fire Streak Icon - only show for problem words with streak > 0 */}
            {word.status === 'problem' && (word.streak || 0) > 0 && (
              <div className="flex items-center gap-1" title={`Streak: ${word.streak}/${problemStreakGoal}`}>
                <span className="text-lg">🔥</span>
                <span className="text-orange-500 font-bold text-sm">{word.streak}</span>
              </div>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex gap-2 flex-shrink-0 self-end sm:self-auto">
          <button
            onClick={() => onDetails(word.id)}
            className="p-2 rounded-full bg-gray-700 hover:bg-blue-600 text-gray-300 hover:text-white transition-colors"
            title="View details"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </button>
          <button
            onClick={() => onDelete(word)}
            className="p-2 rounded-full bg-gray-700 hover:bg-red-600 text-gray-300 hover:text-white transition-colors"
            title="Delete word"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
});

interface VirtualWordListProps extends Omit<WordCardProps, 'word'> {
  words: Word[];
  controlsRef: RefObject<HTMLDivElement>;
}

export default memo(function VirtualWordList({ words, controlsRef, problemStreakGoal, onDetails, onDelete }: VirtualWordListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [{ width, scrollMargin }, setListLayout] = useState({ width: 0, scrollMargin: 0 });
  const [focusedWordId, setFocusedWordId] = useState<string>();
  const focusedIndex = useMemo(
    () => focusedWordId === undefined ? -1 : words.findIndex(word => word.id === focusedWordId),
    [focusedWordId, words],
  );
  const getItemKey = useCallback((index: number) => words[index].id, [words]);
  const estimatedHeight = width < 600 ? 270 : 205;
  const estimateSize = useCallback(() => estimatedHeight, [estimatedHeight]);
  const rangeExtractor = useCallback((range: Range) => {
    const indices = defaultRangeExtractor(range);
    if (focusedIndex < 0) return indices;

    // Keep focus and the adjacent cards available for keyboard navigation during a scroll.
    for (let index = Math.max(0, focusedIndex - 1); index <= Math.min(words.length - 1, focusedIndex + 1); index += 1) {
      if (!indices.includes(index)) indices.push(index);
    }
    return indices.sort((a, b) => a - b);
  }, [focusedIndex, words.length]);
  const virtualizer = useWindowVirtualizer<HTMLDivElement>({
    count: words.length,
    estimateSize,
    getItemKey,
    rangeExtractor,
    overscan: 3,
    gap: 12,
    scrollMargin,
  });

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;

    const updateLayout = () => {
      const width = list.clientWidth;
      const scrollMargin = list.getBoundingClientRect().top + window.scrollY;
      setListLayout(current => current.width === width && current.scrollMargin === scrollMargin
        ? current
        : { width, scrollMargin });
    };
    updateLayout();
    const observer = new ResizeObserver(updateLayout);
    observer.observe(list);
    if (controlsRef.current) observer.observe(controlsRef.current);
    window.addEventListener('resize', updateLayout);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateLayout);
    };
  }, [controlsRef]);

  const lastWidth = useRef(0);
  useLayoutEffect(() => {
    const previousWidth = lastWidth.current;
    lastWidth.current = width;
    if (!previousWidth || previousWidth === width) return;

    // Cards offscreen may wrap differently after a resize. Reuse only the live measurements.
    virtualizer.measure();
    listRef.current?.querySelectorAll<HTMLDivElement>('[data-index]').forEach(row => {
      virtualizer.measureElement(row);
    });
  }, [virtualizer, width]);

  return (
    <div
      ref={listRef}
      role="list"
      aria-label="Vocabulary"
      className="relative"
      style={{ height: virtualizer.getTotalSize(), overflowAnchor: 'none' }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocusedWordId(undefined);
      }}
    >
      {virtualizer.getVirtualItems().map(item => {
        const word = words[item.index];
        return (
          <div
            key={item.key}
            ref={virtualizer.measureElement}
            data-index={item.index}
            role="listitem"
            aria-posinset={item.index + 1}
            aria-setsize={words.length}
            className="absolute inset-x-0 top-0"
            style={{ transform: `translateY(${item.start - scrollMargin}px)` }}
            onFocus={() => setFocusedWordId(word.id)}
          >
            <WordCard
              word={word}
              problemStreakGoal={problemStreakGoal}
              onDetails={onDetails}
              onDelete={onDelete}
            />
          </div>
        );
      })}
    </div>
  );
});
