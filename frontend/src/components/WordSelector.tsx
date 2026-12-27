import { useState, useEffect } from 'react';
import { MAX_EXAMPLE_SENTENCES, type WordSuggestion } from '../types';
import { useVocabStore } from '../stores/vocabStore';
import PronunciationButton from './PronunciationButton';

// Highlight the target word in a sentence
function highlightWord(sentence: string, word: string): React.ReactNode {
  const regex = new RegExp(`(${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
  const parts = sentence.split(regex);
  
  return parts.map((part, index) => {
    if (part.toLowerCase() === word.toLowerCase()) {
      return (
        <span key={index} className="text-emerald-400 font-semibold">
          {part}
        </span>
      );
    }
    return part;
  });
}

export interface WordSelectorDraft {
  meanings: number[];
  sentences: number[];
  explanations: number[];
  english: string;
  arabicEdit?: string;
  sentenceEdit?: string;
}

interface WordSelectorProps {
  initialDraft?: WordSelectorDraft;
  controlledDraft?: WordSelectorDraft;
  onDraftChange?: (draft: WordSelectorDraft) => void;
  busy?: boolean;
  skipLabel?: string;
  saveLabel?: string;
  hideSkip?: boolean;
  compact?: { editing: boolean };
  suggestion: WordSuggestion;
  topic?: string;
  onSave: (
    english: string,
    arabicMeanings: string[],
    exampleSentences: string[],
    topic?: string,
    englishMeaning?: string
  ) => void;
  onSkip: () => void;
}

export default function WordSelector({
  suggestion,
  topic,
  onSave,
  onSkip,
  initialDraft,
  controlledDraft,
  onDraftChange,
  busy,
  skipLabel = 'Skip',
  saveLabel = 'Save Word',
  hideSkip,
  compact,
}: WordSelectorProps) {
  const explainWord = useVocabStore((s) => s.explainWord);
  const clearEnglishExplanation = useVocabStore((s) => s.clearEnglishExplanation);
  const englishExplanationOptions = useVocabStore((s) => s.englishExplanationOptions);
  const isExplainingLoading = useVocabStore((s) => s.isExplainingLoading);

  const [localDraft, setDraft] = useState<WordSelectorDraft>(initialDraft ?? {
    meanings: [], sentences: [], explanations: [], english: '',
  });
  const draft = controlledDraft ?? localDraft;
  const showEditors = !compact || compact.editing;
  const customMeaning = draft.arabicEdit?.trim();
  const customSentence = draft.sentenceEdit?.trim();
  const customExplanation = draft.english.trim();
  const selectedMeanings = new Set(draft.meanings);
  const selectedSentenceIndices = new Set(draft.sentences);
  const selectedEnglishMeanings = new Set(draft.explanations);
  const explanationOptions = suggestion.englishMeaningOptions?.length
    ? suggestion.englishMeaningOptions
    : englishExplanationOptions;

  useEffect(() => {
    return () => clearEnglishExplanation();
  }, [clearEnglishExplanation]);

  const updateDraft = (patch: Partial<WordSelectorDraft>) => {
    const next = { ...draft, ...patch };
    if (!controlledDraft) setDraft(next);
    onDraftChange?.(next);
  };

  const toggle = (key: 'meanings' | 'sentences' | 'explanations', index: number) => {
    const selected = draft[key];
    if (selected.includes(index)) {
      updateDraft({ [key]: selected.filter(value => value !== index) });
    } else if (key !== 'sentences' || selected.length < MAX_EXAMPLE_SENTENCES) {
      updateDraft({ [key]: [...selected, index] });
    }
  };

  const meanings = [...draft.meanings].sort((a, b) => a - b).map(index => suggestion.arabicMeanings[index]).filter(Boolean);
  const sentences = [...draft.sentences].sort((a, b) => a - b).map(index => suggestion.exampleSentences[index]).filter(Boolean);
  if (customMeaning) meanings.push(customMeaning);
  if (customSentence) sentences.unshift(customSentence);
  const canSave = !busy && meanings.length > 0 && sentences.length > 0;

  const handleSave = () => {
    if (!canSave) return;
    const explanation = [
      ...[...draft.explanations].sort((a, b) => a - b).map(index => explanationOptions[index]),
      customExplanation,
    ].filter(Boolean).join('\n');
    onSave(suggestion.english, meanings, sentences.slice(0, MAX_EXAMPLE_SENTENCES), topic, explanation || undefined);
  };

  return (
    <div className="bg-gray-800 rounded-xl p-4 sm:p-6 border border-gray-700">
      <div className="mb-6 flex items-center gap-3">
        <h3 className="min-w-0 break-words text-xl font-bold text-white sm:text-2xl">{suggestion.english}</h3>
        <PronunciationButton word={suggestion.english} />
      </div>

      {/* Arabic Meanings */}
      <div className="mb-6" hidden={!!compact && !suggestion.arabicMeanings.length && (showEditors || !customMeaning)}>
        <p className="text-gray-400 text-sm uppercase tracking-wide mb-3">
          {compact ? 'Arabic meaning' : <>Select Arabic Meaning(s) <span className="text-emerald-400">• Select one or more</span></>}
        </p>
        <div className="space-y-2">
          {suggestion.arabicMeanings.map((meaning, index) => (
            <button
              key={index}
              type="button"
              aria-pressed={selectedMeanings.has(index)}
              disabled={!!compact && busy}
              onClick={() => toggle('meanings', index)}
              className={`w-full text-right p-4 rounded-lg border transition-all flex items-center justify-between ${
                selectedMeanings.has(index)
                  ? 'border-emerald-500 bg-emerald-500/20 text-white'
                  : 'border-gray-600 bg-gray-700/50 text-gray-300 hover:border-gray-500'
              }`}
              dir="rtl"
            >
              <span className="text-lg">{meaning}</span>
              {selectedMeanings.has(index) && (
                <span className="text-emerald-400 ml-2">✓</span>
              )}
            </button>
          ))}
        </div>
        {!compact && selectedMeanings.size > 0 && (
          <p className="text-emerald-400 text-sm mt-2">
            {selectedMeanings.size} meaning{selectedMeanings.size > 1 ? 's' : ''} selected
          </p>
        )}
        {!showEditors && customMeaning && <p className="mt-2 break-words text-gray-200" dir="rtl">{customMeaning}</p>}
      </div>

      {/* Example Sentences (select up to 3) */}
      <div className="mb-6" hidden={!!compact && !suggestion.exampleSentences.length && (showEditors || !customSentence)}>
        <p className="text-gray-400 text-sm uppercase tracking-wide mb-3">
          {compact ? 'Example sentence' : <>Select Example Sentence(s) <span className="text-emerald-400">• Up to {MAX_EXAMPLE_SENTENCES}</span></>}
        </p>
        <div className="space-y-2">
          {suggestion.exampleSentences.map((sentence, index) => (
            <button
              key={index}
              type="button"
              aria-pressed={selectedSentenceIndices.has(index)}
              disabled={!!compact && busy}
              onClick={() => toggle('sentences', index)}
              className={`w-full text-left p-4 rounded-lg border transition-all flex items-center justify-between ${
                selectedSentenceIndices.has(index)
                  ? 'border-emerald-500 bg-emerald-500/20 text-white'
                  : 'border-gray-600 bg-gray-700/50 text-gray-300 hover:border-gray-500'
              }`}
            >
              <span className="text-base">{highlightWord(sentence, suggestion.english)}</span>
              {selectedSentenceIndices.has(index) && (
                <span className="text-emerald-400 ml-2">✓</span>
              )}
            </button>
          ))}
        </div>
        {!compact && selectedSentenceIndices.size > 0 && (
          <p className="text-emerald-400 text-sm mt-2">
            {selectedSentenceIndices.size} sentence{selectedSentenceIndices.size > 1 ? 's' : ''} selected
          </p>
        )}
        {!showEditors && customSentence && <p className="mt-2 break-words text-gray-200">{customSentence}</p>}
      </div>

      {onDraftChange && showEditors && (
        <div className="mb-6 grid gap-3">
          <label className="text-sm text-gray-300">
            Add an Arabic meaning
            <input dir="rtl" maxLength={1000} value={draft.arabicEdit ?? ''} disabled={!!compact && busy} onChange={event => updateDraft({ arabicEdit: event.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-600 bg-gray-700 p-2 text-white" />
          </label>
          <label className="text-sm text-gray-300">
            Add an example sentence
            <input maxLength={2000} value={draft.sentenceEdit ?? ''} disabled={!!compact && busy} onChange={event => updateDraft({ sentenceEdit: event.target.value })}
              className="mt-1 w-full rounded-lg border border-gray-600 bg-gray-700 p-2 text-white" />
          </label>
        </div>
      )}

      {/* English meanings are optional and none are selected automatically. */}
      <div className="mb-6" hidden={!!compact && !showEditors && !explanationOptions.length && !customExplanation}>
        {(!compact || explanationOptions.length > 0 || !showEditors) && (
          <p className="text-gray-400 text-sm uppercase tracking-wide mb-2">
            {compact ? 'English meaning' : 'Select English Meaning(s)'} <span className="text-gray-500 normal-case">(optional)</span>
          </p>
        )}
        {!compact && <p className="text-gray-400 text-sm mb-3">Choose one or more, or leave all unselected.</p>}
        <div className="space-y-2 mb-3">
          {explanationOptions.map((option, index) => (
            <button
              key={index}
              type="button"
              aria-pressed={selectedEnglishMeanings.has(index)}
              disabled={!!compact && busy}
              onClick={() => toggle('explanations', index)}
              className={`w-full text-left p-4 rounded-lg border transition-all flex items-center justify-between ${
                selectedEnglishMeanings.has(index)
                  ? 'border-amber-500 bg-amber-500/20 text-white'
                  : 'border-gray-600 bg-gray-700/50 text-gray-300 hover:border-gray-500'
              }`}
            >
              <span className="text-base">{option}</span>
              {selectedEnglishMeanings.has(index) && <span className="text-amber-400 ml-2" aria-hidden="true">&#10003;</span>}
            </button>
          ))}
        </div>
        {!compact && selectedEnglishMeanings.size > 0 && (
          <p className="text-amber-400 text-sm mb-3">
            {selectedEnglishMeanings.size} English meaning{selectedEnglishMeanings.size > 1 ? 's' : ''} selected
          </p>
        )}
        {showEditors ? (
          <>
            <label htmlFor="custom-english-meaning" className="block text-gray-400 text-sm mb-2">
              {compact ? 'English explanation (optional)' : 'Add your own explanation (optional)'}
            </label>
            <textarea
              id="custom-english-meaning"
              value={draft.english}
              maxLength={4000}
              disabled={!!compact && busy}
              onChange={(e) => updateDraft({ english: e.target.value })}
              placeholder={compact ? undefined : 'A short explanation of what the word means in English...'}
              className="w-full px-4 py-3 rounded-lg bg-gray-700 border border-gray-600 text-white placeholder-gray-500 focus:outline-none focus:border-emerald-500 mb-3"
              rows={2}
            />
          </>
        ) : customExplanation && <p className="whitespace-pre-wrap break-words text-gray-200">{customExplanation}</p>}
        {!compact && explanationOptions.length === 0 && (
          <button
            type="button"
            onClick={() => {
              updateDraft({ explanations: [] });
              void explainWord(suggestion.english);
            }}
            disabled={isExplainingLoading}
            className="w-full sm:w-auto px-4 py-2 rounded-lg bg-amber-600 text-white hover:bg-amber-500 transition-colors text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isExplainingLoading ? 'Getting explanations...' : 'Explain with AI'}
          </button>
        )}
      </div>

      {/* Actions */}
      <div className="flex flex-col sm:flex-row gap-3 sm:gap-4">
        {!hideSkip && <button
          onClick={onSkip}
          disabled={busy}
          className="flex-1 px-6 py-3 rounded-lg border border-gray-600 text-gray-300 hover:bg-gray-700 transition-colors"
        >
          {skipLabel}
        </button>}
        <button
          onClick={handleSave}
          disabled={!canSave}
          className={`flex-1 px-6 py-3 rounded-lg font-semibold transition-colors ${
            canSave
              ? 'bg-emerald-600 text-white hover:bg-emerald-500'
              : 'bg-gray-700 text-gray-500 cursor-not-allowed'
          }`}
        >
          {saveLabel}
        </button>
      </div>
    </div>
  );
}
