import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useVocabStore } from '../stores/vocabStore';
import { getMasteryLevel } from '../lib/wordMastery';
import { calculateLearningPercentage } from '../lib/wordListOptions';
import type { Word, WordReviewEvent } from '../types';
import { MAX_EXAMPLE_SENTENCES } from '../types';
import TagPicker from './TagPicker';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';

const MASTERY_TEXT_COLORS = {
  new: 'text-slate-300',
  learning: 'text-sky-300',
  familiar: 'text-violet-300',
  strong: 'text-amber-300',
  mastered: 'text-emerald-300',
};

function formatDate(date: Date): string {
  const d = new Date(date);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}

type RiskTone = 'safe' | 'soon' | 'atrisk' | 'none';

/**
 * Days until a known word resurfaces as "at risk". A known word is at risk once
 * it has gone unreviewed for at least its interval (in days), so the countdown is
 * interval - daysSinceReview. Only meaningful for known words with an interval.
 */
function getWordRiskInfo(word: Word): { value: string; tone: RiskTone } {
  if (word.status !== 'known' || !word.interval || word.interval <= 0 || !word.lastReviewedAt) {
    return { value: '—', tone: 'none' };
  }
  const oneDayMs = 24 * 60 * 60 * 1000;
  const daysSinceReview = Math.floor((Date.now() - new Date(word.lastReviewedAt).getTime()) / oneDayMs);
  const daysUntilRisk = word.interval - daysSinceReview;
  if (daysUntilRisk <= 0) {
    return { value: 'At risk now', tone: 'atrisk' };
  }
  return {
    value: `${daysUntilRisk} ${daysUntilRisk === 1 ? 'day' : 'days'}`,
    tone: daysUntilRisk <= 2 ? 'soon' : 'safe',
  };
}

type WordInfoModalMode = 'view' | 'edit' | 'suggest' | 'explain';

interface WordInfoModalProps {
  wordId: string | null;
  onClose: () => void;
}

function WordHistoryTooltip(props: any) {
  const { active, payload } = props;
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload as {
    index: number;
    score: number;
    result: 'known' | 'problem';
    knownCount: number;
    wrongCount: number;
    totalReviews: number;
    createdAt: Date;
  };
  const date =
    point.createdAt instanceof Date
      ? point.createdAt
      : new Date(point.createdAt);
  const dateLabel = isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
  const timeLabel = dateLabel;
  const resultColor = point.result === 'known' ? '#6ee7b7' : '#fca5a5';

  return (
    <div
      style={{
        backgroundColor: '#111827',
        border: '1px solid #4b5563',
        borderRadius: '8px',
        padding: '8px 12px',
      }}
    >
      <p style={{ color: '#e5e7eb', margin: 0, marginBottom: 4 }}>
        Review #{point.index}
        {timeLabel && ` • ${timeLabel}`}
      </p>
      <p style={{ color: resultColor, margin: 0, fontSize: 12 }}>
        Result: {point.result === 'known' ? 'Known' : "Didn't know"}
      </p>
      <p style={{ color: '#d1d5db', margin: 0, fontSize: 12 }}>
        Known: {point.knownCount} · Didn&apos;t know: {point.wrongCount}
      </p>
      <p style={{ color: '#d1d5db', margin: 0, fontSize: 12 }}>
        Total reviews: {point.totalReviews}
      </p>
      <p style={{ color: '#6ee7b7', margin: 0, fontSize: 12 }}>
        Learning: {point.score}%
      </p>
    </div>
  );
}

export default function WordInfoModal({ wordId, onClose }: WordInfoModalProps) {
  const word = useVocabStore((s) => (wordId ? s.words.find((w) => w.id === wordId) ?? null : null));
  const {
    updateWordContent,
    suggestMeanings,
    explainWord,
    clearSuggestions,
    clearEnglishExplanation,
    updateWordReviewCounts,
    getWordReviewHistory,
  } = useVocabStore(useShallow(state => ({
    updateWordContent: state.updateWordContent,
    suggestMeanings: state.suggestMeanings,
    explainWord: state.explainWord,
    clearSuggestions: state.clearSuggestions,
    clearEnglishExplanation: state.clearEnglishExplanation,
    updateWordReviewCounts: state.updateWordReviewCounts,
    getWordReviewHistory: state.getWordReviewHistory,
  })));
  const suggestions = useVocabStore((s) => s.suggestions);
  const isSuggestingLoading = useVocabStore((s) => s.isSuggestingLoading);
  const englishExplanationOptions = useVocabStore((s) => s.englishExplanationOptions);
  const isExplainingLoading = useVocabStore((s) => s.isExplainingLoading);
  const problemStreakGoal = useVocabStore((s) => s.problemStreakGoal);

  const [tagSaving, setTagSaving] = useState(false);
  const [tagError, setTagError] = useState('');
  const setWordTags = useVocabStore(s => s.setWordTags);
  const [mode, setMode] = useState<WordInfoModalMode>('view');
  const [editMeanings, setEditMeanings] = useState<string[]>([]);
  const [editSentences, setEditSentences] = useState<string[]>(['', '', '']);
  const [selectedMeaningIndices, setSelectedMeaningIndices] = useState<number[]>([]);
  const [selectedSentenceIndices, setSelectedSentenceIndices] = useState<Set<number>>(new Set());
  const [selectedExplainIndex, setSelectedExplainIndex] = useState<number | null>(null);
  const [isDeletingExplanation, setIsDeletingExplanation] = useState(false);
  const [explanationError, setExplanationError] = useState('');
  const [isEditingCounts, setIsEditingCounts] = useState(false);
  const [editCorrectCount, setEditCorrectCount] = useState(0);
  const [editWrongCount, setEditWrongCount] = useState(0);
  const [reviewHistory, setReviewHistory] = useState<WordReviewEvent[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);

  const wordSentences = word?.exampleSentences?.filter(Boolean) ?? [];

  useEffect(() => {
    if (!wordId) return;
    if (word) {
      setEditMeanings([...word.arabicMeanings]);
      const s = (word.exampleSentences ?? []).filter(Boolean);
      setEditSentences([s[0] ?? '', s[1] ?? '', s[2] ?? '']);
      setEditCorrectCount(word.correctCount);
      setEditWrongCount(word.wrongCount);
      setIsEditingCounts(false);
    }
  }, [wordId, word?.id, word?.arabicMeanings, word?.exampleSentences]);

  const historyWordId = word?.id;
  useEffect(() => {
    let cancelled = false;
    const loadHistory = async () => {
      if (!historyWordId) {
        setReviewHistory([]);
        return;
      }
      setIsHistoryLoading(true);
      try {
        const history = await getWordReviewHistory(historyWordId);
        if (!cancelled) {
          setReviewHistory(history);
        }
      } finally {
        if (!cancelled) {
          setIsHistoryLoading(false);
        }
      }
    };
    void loadHistory();
    return () => {
      cancelled = true;
    };
  }, [historyWordId, word?.correctCount, word?.wrongCount, getWordReviewHistory]);

  useEffect(() => {
    if (mode !== 'suggest') clearSuggestions();
  }, [mode, clearSuggestions]);

  useEffect(() => {
    if (mode !== 'explain') clearEnglishExplanation();
  }, [mode, clearEnglishExplanation]);

  const handleGetSuggestions = async () => {
    if (!word) return;
    setMode('suggest');
    setSelectedMeaningIndices([]);
    setSelectedSentenceIndices(new Set());
    await suggestMeanings(word.english);
  };

  const handleExplainWord = async () => {
    if (!word) return;
    setExplanationError('');
    setMode('explain');
    setSelectedExplainIndex(null);
    await explainWord(word.english);
  };

  useEffect(() => {
    if (mode === 'explain' && englishExplanationOptions.length === 1 && selectedExplainIndex === null) {
      setSelectedExplainIndex(0);
    }
  }, [mode, englishExplanationOptions, selectedExplainIndex]);

  const handleSaveEnglishMeaning = async () => {
    if (!word || selectedExplainIndex === null) return;
    const meaning = englishExplanationOptions[selectedExplainIndex];
    if (!meaning) return;
    await updateWordContent(word.id, undefined, undefined, meaning);
    setMode('view');
    clearEnglishExplanation();
  };

  const handleDeleteEnglishExplanation = async () => {
    if (!word || isDeletingExplanation) return;
    setExplanationError('');
    setIsDeletingExplanation(true);
    const deleted = await updateWordContent(word.id, undefined, undefined, null);
    setIsDeletingExplanation(false);
    if (!deleted) setExplanationError('Could not delete the English explanation. Try again.');
  };

  useEffect(() => {
    if (mode === 'suggest' && suggestions[0]) {
      setSelectedMeaningIndices((prev) => (prev.length === 0 ? [0] : prev));
      setSelectedSentenceIndices((prev) => (prev.size === 0 ? new Set([0]) : prev));
    }
  }, [mode, suggestions]);

  const handleSaveEdit = async () => {
    if (!word) return;
    const meanings = editMeanings.filter((m) => m.trim());
    const sentences = editSentences.map((s) => s.trim()).filter(Boolean).slice(0, MAX_EXAMPLE_SENTENCES);
    if (meanings.length === 0 || sentences.length === 0) return;
    await updateWordContent(word.id, meanings, sentences);
    setMode('view');
  };

  const toggleSentenceIndex = (index: number) => {
    setSelectedSentenceIndices((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else if (next.size < MAX_EXAMPLE_SENTENCES) next.add(index);
      return next;
    });
  };

  const handleApplySuggestions = async () => {
    if (!word) return;
    const s = suggestions[0];
    if (!s || selectedMeaningIndices.length === 0 || selectedSentenceIndices.size === 0) return;
    const meanings = selectedMeaningIndices.map((i) => s.arabicMeanings[i]).filter(Boolean);
    const sentences = Array.from(selectedSentenceIndices)
      .sort((a, b) => a - b)
      .slice(0, MAX_EXAMPLE_SENTENCES)
      .map((i) => s.exampleSentences[i])
      .filter(Boolean);
    await updateWordContent(word.id, meanings, sentences);
    setMode('view');
    clearSuggestions();
  };

  const addMeaningField = () => setEditMeanings((prev) => [...prev, '']);
  const removeMeaningField = (index: number) => setEditMeanings((prev) => prev.filter((_, i) => i !== index));
  const setMeaningAt = (index: number, value: string) =>
    setEditMeanings((prev) => prev.map((m, i) => (i === index ? value : m)));

  const toggleMeaningIndex = (index: number) => {
    setSelectedMeaningIndices((prev) =>
      prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index].sort((a, b) => a - b)
    );
  };

  if (!wordId || !word) return null;

  const effectiveCorrect = isEditingCounts ? editCorrectCount : word.correctCount;
  const effectiveWrong = isEditingCounts ? editWrongCount : word.wrongCount;
  const learningPercentage = calculateLearningPercentage(effectiveCorrect, effectiveWrong);
  const totalReviews = effectiveCorrect + effectiveWrong;
  const masteryLevel = getMasteryLevel(word.interval);
  const suggestion = suggestions[0];

  const chartData = (() => {
    const history = reviewHistory ?? [];
    const correctInEvents = history.filter((e) => e.result === 'known').length;
    const wrongInEvents = history.filter((e) => e.result === 'problem').length;
    const syntheticWrong = Math.max(0, word.wrongCount - wrongInEvents);
    const syntheticCorrect = Math.max(0, word.correctCount - correctInEvents);

    const points: Array<{
      index: number;
      score: number;
      result: 'known' | 'problem';
      knownCount: number;
      wrongCount: number;
      totalReviews: number;
      createdAt: Date;
    }> = [];
    let known = 0;
    let wrong = 0;

    // 1. Synthetic: didn't know first (older problem reviews before tracking)
    for (let i = 0; i < syntheticWrong; i++) {
      wrong += 1;
      const total = known + wrong;
      const score = total === 0 ? 0 : Math.round((known / total) * 100);
      points.push({
        index: points.length + 1,
        score,
        result: 'problem',
        knownCount: known,
        wrongCount: wrong,
        totalReviews: total,
        createdAt: word.createdAt instanceof Date ? word.createdAt : new Date(word.createdAt),
      });
    }
    // 2. Synthetic: known next (older correct reviews before tracking)
    for (let i = 0; i < syntheticCorrect; i++) {
      known += 1;
      const total = known + wrong;
      const score = Math.round((known / total) * 100);
      points.push({
        index: points.length + 1,
        score,
        result: 'known',
        knownCount: known,
        wrongCount: wrong,
        totalReviews: total,
        createdAt: word.createdAt instanceof Date ? word.createdAt : new Date(word.createdAt),
      });
    }
    // 3. Real events (tracked reviews with actual dates)
    for (const event of history) {
      if (event.result === 'known') known += 1;
      else wrong += 1;
      const total = known + wrong;
      const score = Math.round((known / total) * 100);
      points.push({
        index: points.length + 1,
        score,
        result: event.result,
        knownCount: known,
        wrongCount: wrong,
        totalReviews: total,
        createdAt: event.createdAt instanceof Date ? event.createdAt : new Date(event.createdAt),
      });
    }
    return points;
  })();

  const handleSaveCounts = async () => {
    if (!word) return;
    const safeCorrect = Math.max(0, Math.floor(editCorrectCount));
    const safeWrong = Math.max(0, Math.floor(editWrongCount));
    await updateWordReviewCounts(word.id, safeCorrect, safeWrong);
    setIsEditingCounts(false);
  };

  const handleCancelCounts = () => {
    setEditCorrectCount(word.correctCount);
    setEditWrongCount(word.wrongCount);
    setIsEditingCounts(false);
  };

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-3 sm:p-4" onClick={onClose}>
      <div
        className="bg-gray-800 rounded-xl p-4 sm:p-6 max-w-md w-full border border-gray-700 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-xl font-bold text-white">{word.english}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-white transition-colors">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {mode === 'view' && (
          <>
            {/* Meanings & sentence in view */}
            <div className="mb-4">
              <p className="text-gray-400 text-xs uppercase tracking-wide mb-1">Arabic meanings</p>
              <div className="bg-gray-700/50 rounded-lg p-3" dir="rtl">
                {word.arabicMeanings.map((m, i) => (
                  <p key={i} className="text-white text-lg">
                    {m}
                  </p>
                ))}
              </div>
              <p className="text-gray-400 text-xs uppercase tracking-wide mt-2 mb-1">Example sentence(s)</p>
              <div className="space-y-1">
                {wordSentences.map((sent, i) => (
                  <p key={i} className="text-gray-400 italic">"{sent}"</p>
                ))}
                {wordSentences.length === 0 && <p className="text-gray-500 italic">—</p>}
              </div>
            </div>

            {/* Actions */}
            <div className="flex gap-2 mb-6">
              <button
                type="button"
                onClick={() => setMode('edit')}
                className="flex-1 px-3 py-2 rounded-lg border border-gray-600 text-gray-200 hover:bg-gray-700 transition-colors text-sm font-medium"
              >
                Edit manually
              </button>
              <button
                type="button"
                onClick={handleGetSuggestions}
                className="flex-1 px-3 py-2 rounded-lg bg-amber-600 text-white hover:bg-amber-500 transition-colors text-sm font-medium"
              >
                Get AI suggestions
              </button>
            </div>
          </>
        )}

        {mode === 'edit' && (
          <div className="mb-6">
            <p className="text-gray-400 text-xs uppercase tracking-wide mb-2">Arabic meanings</p>
            <div className="space-y-2 mb-4">
              {editMeanings.map((m, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    type="text"
                    value={m}
                    onChange={(e) => setMeaningAt(i, e.target.value)}
                    className="flex-1 bg-gray-700 text-white border border-gray-600 rounded-lg px-3 py-2"
                    dir="rtl"
                    placeholder="Meaning"
                  />
                  <button
                    type="button"
                    onClick={() => removeMeaningField(i)}
                    className="p-2 text-red-400 hover:bg-red-500/20 rounded-lg"
                    title="Remove"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={addMeaningField}
                className="text-sm text-emerald-400 hover:underline"
              >
                + Add meaning
              </button>
            </div>
            <p className="text-gray-400 text-xs uppercase tracking-wide mb-2">Example sentence(s) (up to {MAX_EXAMPLE_SENTENCES})</p>
            <div className="space-y-2 mb-4">
              {editSentences.map((sent, i) => (
                <textarea
                  key={i}
                  value={sent}
                  onChange={(e) => setEditSentences((prev) => prev.map((s, j) => (j === i ? e.target.value : s)))}
                  className="w-full bg-gray-700 text-white border border-gray-600 rounded-lg px-3 py-2 min-h-[60px]"
                  placeholder={i === 0 ? 'Example sentence' : `Optional sentence ${i + 1}`}
                />
              ))}
            </div>
            <div className="flex gap-2 mt-4">
              <button
                type="button"
                onClick={() => setMode('view')}
                className="flex-1 px-3 py-2 rounded-lg border border-gray-600 text-gray-300 hover:bg-gray-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={editMeanings.every((m) => !m.trim()) || !editSentences.some((s) => s.trim())}
                className="flex-1 px-3 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Save
              </button>
            </div>
          </div>
        )}

        {mode === 'suggest' && (
          <div className="mb-6">
            {isSuggestingLoading ? (
              <div className="flex items-center justify-center py-8">
                <svg className="animate-spin h-8 w-8 text-amber-500" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
              </div>
            ) : suggestion ? (
              <>
                <p className="text-gray-400 text-xs uppercase tracking-wide mb-2">
                  Select Arabic Meaning(s) <span className="text-amber-400">• Select one or more</span>
                </p>
                <div className="space-y-2 mb-4">
                  {suggestion.arabicMeanings.map((m, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => toggleMeaningIndex(i)}
                      className={`w-full text-right p-3 rounded-lg border transition-all flex items-center justify-between ${
                        selectedMeaningIndices.includes(i)
                          ? 'border-amber-500 bg-amber-500/20 text-white'
                          : 'border-gray-600 bg-gray-700/50 text-gray-300 hover:border-gray-500'
                      }`}
                      dir="rtl"
                    >
                      <span className="text-base">{m}</span>
                      {selectedMeaningIndices.includes(i) && (
                        <span className="text-amber-400 ml-2">✓</span>
                      )}
                    </button>
                  ))}
                </div>
                {selectedMeaningIndices.length > 0 && (
                  <p className="text-amber-400 text-sm mb-4">
                    {selectedMeaningIndices.length} meaning{selectedMeaningIndices.length > 1 ? 's' : ''} selected
                  </p>
                )}
                <p className="text-gray-400 text-xs uppercase tracking-wide mb-2">Select Example Sentence(s) (up to {MAX_EXAMPLE_SENTENCES})</p>
                <div className="space-y-2 mb-4">
                  {suggestion.exampleSentences.map((sent, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => toggleSentenceIndex(i)}
                      className={`w-full text-left p-3 rounded-lg border transition-all flex items-center justify-between ${
                        selectedSentenceIndices.has(i)
                          ? 'border-amber-500 bg-amber-500/20 text-white'
                          : 'border-gray-600 bg-gray-700/50 text-gray-300 hover:border-gray-500'
                      }`}
                    >
                      <span className="text-sm">"{sent}"</span>
                      {selectedSentenceIndices.has(i) && <span className="text-amber-400">✓</span>}
                    </button>
                  ))}
                </div>
                {selectedSentenceIndices.size > 0 && (
                  <p className="text-amber-400 text-sm mb-2">{selectedSentenceIndices.size} sentence(s) selected</p>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => { setMode('view'); clearSuggestions(); }}
                    className="flex-1 px-3 py-2 rounded-lg border border-gray-600 text-gray-300 hover:bg-gray-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleApplySuggestions}
                    disabled={selectedMeaningIndices.length === 0 || selectedSentenceIndices.size === 0}
                    className="flex-1 px-3 py-2 rounded-lg bg-amber-600 text-white hover:bg-amber-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Apply
                  </button>
                </div>
              </>
            ) : (
              <p className="text-gray-400 py-4">No suggestions. Try again.</p>
            )}
          </div>
        )}

        {mode === 'explain' && (
          <div className="mb-6">
            {isExplainingLoading ? (
              <div className="flex items-center justify-center py-8">
                <svg className="animate-spin h-8 w-8 text-amber-500" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
              </div>
            ) : englishExplanationOptions.length > 0 ? (
              <>
                <p className="text-gray-400 text-xs uppercase tracking-wide mb-2">
                  Choose the explanation you understand best
                </p>
                <div className="space-y-2 mb-4">
                  {englishExplanationOptions.map((option, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setSelectedExplainIndex(i)}
                      className={`w-full text-left p-3 rounded-lg border transition-all flex items-center justify-between ${
                        selectedExplainIndex === i
                          ? 'border-amber-500 bg-amber-500/20 text-white'
                          : 'border-gray-600 bg-gray-700/50 text-gray-300 hover:border-gray-500'
                      }`}
                    >
                      <span className="text-sm">{option}</span>
                      {selectedExplainIndex === i && <span className="text-amber-400">✓</span>}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => { setMode('view'); clearEnglishExplanation(); }}
                    className="flex-1 px-3 py-2 rounded-lg border border-gray-600 text-gray-300 hover:bg-gray-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveEnglishMeaning}
                    disabled={selectedExplainIndex === null}
                    className="flex-1 px-3 py-2 rounded-lg bg-amber-600 text-white hover:bg-amber-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Save
                  </button>
                </div>
              </>
            ) : (
              <p className="text-gray-400 py-4">No explanations. Try again.</p>
            )}
          </div>
        )}

        {/* Learning Progress & review stats - show in view mode only */}
        {mode === 'view' && (
          <>
            <div className="mb-6">
              <div className="flex items-center justify-end mb-2">
                <span className={`font-bold ${learningPercentage >= 70 ? 'text-emerald-400' : learningPercentage >= 40 ? 'text-yellow-400' : 'text-red-400'}`}>
                  {learningPercentage}%
                </span>
              </div>
              <div
                className="h-3 bg-gray-700 rounded-full overflow-hidden cursor-pointer"
                title="LEARNING PROGRESS"
              >
                <div
                  className={`h-full transition-all duration-500 ${learningPercentage >= 70 ? 'bg-emerald-500' : learningPercentage >= 40 ? 'bg-yellow-500' : 'bg-red-500'}`}
                  style={{ width: `${learningPercentage}%` }}
                />
              </div>
            </div>

            <div className="mt-4 mb-6">
              <div className="flex items-center justify-between mb-2">
                <p className="text-gray-400 text-xs uppercase tracking-wide">
                  Performance history
                </p>
                {chartData.length > 0 && (
                  <span className="text-[10px] text-gray-500">
                    Higher line = more known reviews over time
                  </span>
                )}
              </div>
              <div className="bg-gray-900/40 border border-gray-700 rounded-lg p-3 h-48 flex items-center justify-center">
                {isHistoryLoading ? (
                  <p className="text-gray-500 text-sm">Loading history...</p>
                ) : chartData.length === 0 ? (
                  <p className="text-gray-500 text-sm text-center">
                    No tracked reviews yet. Practice this word in flashcards to build your performance chart with dates.
                  </p>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={chartData}
                      margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                    >
                      <CartesianGrid
                        stroke="rgba(55,65,81,0.6)"
                        strokeDasharray="3 3"
                        vertical={false}
                      />
                      <XAxis
                        dataKey="index"
                        tick={{ fill: '#9ca3af', fontSize: 10 }}
                        axisLine={{ stroke: '#4b5563' }}
                        tickLine={{ stroke: '#4b5563' }}
                      />
                      <YAxis
                        tick={{ fill: '#9ca3af', fontSize: 10 }}
                        axisLine={{ stroke: '#4b5563' }}
                        tickLine={{ stroke: '#4b5563' }}
                        allowDecimals={false}
                        domain={[0, 100]}
                        width={36}
                        tickMargin={4}
                      />
                      <RechartsTooltip content={<WordHistoryTooltip />} />
                      <Line
                        type="monotone"
                        dataKey="score"
                        stroke="#10b981"
                        strokeWidth={2}
                        dot={(props: any) => {
                          const { cx, cy, payload } = props;
                          const isProblem = payload?.result === 'problem';
                          const stroke = isProblem ? '#f87171' : '#10b981'; // red for \"didn't know\", green for known
                          const fill = isProblem ? '#7f1d1d' : '#020617';
                          return (
                            <circle
                              cx={cx}
                              cy={cy}
                              r={3}
                              stroke={stroke}
                              strokeWidth={1}
                              fill={fill}
                            />
                          );
                        }}
                        activeDot={(props: any) => {
                          const { cx, cy, payload } = props;
                          const isProblem = payload?.result === 'problem';
                          const stroke = isProblem ? '#f87171' : '#10b981';
                          const fill = isProblem ? '#7f1d1d' : '#022c22';
                          return (
                            <circle
                              cx={cx}
                              cy={cy}
                              r={5}
                              stroke={stroke}
                              strokeWidth={2}
                              fill={fill}
                            />
                          );
                        }}
                        isAnimationActive
                        animationDuration={400}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between mb-2">
              <p className="text-gray-400 text-xs uppercase tracking-wide">Review Counters</p>
              {!isEditingCounts && (
                <button
                  type="button"
                  onClick={() => setIsEditingCounts(true)}
                  className="text-xs text-emerald-400 hover:text-emerald-300 hover:underline"
                >
                  Edit counts
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 sm:gap-4 mb-4">
              <div className="bg-gray-700/50 rounded-lg p-4">
                <p className="text-gray-400 text-xs uppercase tracking-wide">Known Count</p>
                {isEditingCounts ? (
                  <input
                    type="number"
                    min={0}
                    value={editCorrectCount}
                    onChange={(e) => setEditCorrectCount(Math.max(0, Number(e.target.value) || 0))}
                    className="mt-2 w-full bg-gray-800 text-emerald-300 border border-gray-600 rounded-lg px-3 py-1.5 text-lg"
                  />
                ) : (
                  <p className="text-2xl font-bold text-emerald-400">{word.correctCount}</p>
                )}
              </div>
              <div className="bg-gray-700/50 rounded-lg p-4">
                <p className="text-gray-400 text-xs uppercase tracking-wide">Didn't Know</p>
                {isEditingCounts ? (
                  <input
                    type="number"
                    min={0}
                    value={editWrongCount}
                    onChange={(e) => setEditWrongCount(Math.max(0, Number(e.target.value) || 0))}
                    className="mt-2 w-full bg-gray-800 text-red-300 border border-gray-600 rounded-lg px-3 py-1.5 text-lg"
                  />
                ) : (
                  <p className="text-2xl font-bold text-red-400">{word.wrongCount}</p>
                )}
              </div>
            </div>

            {isEditingCounts && (
              <div className="flex justify-between items-center mb-3 text-sm">
                <span className="text-gray-400">Total Reviews (auto)</span>
                <span className="text-white font-semibold">{totalReviews}</span>
              </div>
            )}

            {isEditingCounts && (
              <div className="flex justify-end gap-2 mb-6 text-sm">
                <button
                  type="button"
                  onClick={handleCancelCounts}
                  className="px-3 py-1.5 rounded-lg border border-gray-600 text-gray-300 hover:bg-gray-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveCounts}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-500"
                >
                  Save counts
                </button>
              </div>
            )}

            {!isEditingCounts && (
              <div className="grid grid-cols-2 gap-3 sm:gap-4 [&>div]:min-w-0 [&>div]:break-words [&>div]:p-3 sm:[&>div]:p-4">
                <div className="bg-gray-700/50 rounded-lg p-4">
                  <p className="text-gray-400 text-xs uppercase tracking-wide">Total Reviews</p>
                  <p className="mt-2 text-2xl font-bold text-white">{totalReviews}</p>
                </div>
                <div className="bg-gray-700/50 rounded-lg p-4">
                  <p className="text-gray-400 text-xs uppercase tracking-wide">Status</p>
                  <p className={`mt-2 text-lg font-bold ${word.status === 'known' ? 'text-emerald-400' : word.status === 'problem' ? 'text-red-400' : 'text-blue-400'}`}>
                    {word.status.charAt(0).toUpperCase() + word.status.slice(1)}
                  </p>
                </div>
                <div className="bg-gray-700/50 rounded-lg p-4">
                  <p className="text-gray-400 text-xs uppercase tracking-wide">Mastery Level</p>
                  <p className={`mt-2 text-lg font-bold ${MASTERY_TEXT_COLORS[masteryLevel.id]}`}>
                    {masteryLevel.label}
                  </p>
                  <p className="mt-1 text-xs text-gray-400">Review interval: {masteryLevel.range}</p>
                </div>
                <div className="bg-gray-700/50 rounded-lg p-4">
                  <p className="text-gray-400 text-xs uppercase tracking-wide">Date Added</p>
                  <p className="mt-2 text-xl font-bold text-white">{formatDate(word.createdAt)}</p>
                </div>
                <div className="bg-gray-700/50 rounded-lg p-4">
                  <p className="text-gray-400 text-xs uppercase tracking-wide">Recent Review</p>
                  <p className={`mt-2 text-xl font-bold ${word.lastReviewedAt ? 'text-white' : 'text-gray-500'}`}>
                    {word.lastReviewedAt ? formatDate(word.lastReviewedAt) : 'Not reviewed yet'}
                  </p>
                </div>
                {word.status === 'known' && (() => {
                  const risk = getWordRiskInfo(word);
                  return (
                    <div className="bg-gray-700/50 rounded-lg p-4">
                      <p className="text-gray-400 text-xs uppercase tracking-wide">Risk In</p>
                      <p
                        className={`mt-2 text-xl font-bold ${
                          risk.tone === 'atrisk'
                            ? 'text-red-400'
                            : risk.tone === 'soon'
                            ? 'text-yellow-400'
                            : risk.tone === 'safe'
                            ? 'text-emerald-400'
                            : 'text-gray-500'
                        }`}
                      >
                        {risk.value}
                      </p>
                    </div>
                  );
                })()}
                {word.status === 'problem' && (word.streak || 0) > 0 && (
                  <div className="bg-gray-700/50 rounded-lg p-4">
                    <p className="text-gray-400 text-xs uppercase tracking-wide">Streak</p>
                    <p className="mt-2 text-2xl font-bold text-white flex items-center gap-1">
                      <span>🔥</span>
                      <span>{word.streak}/{problemStreakGoal}</span>
                    </p>
                  </div>
                )}
                {word.topic && (
                  <div className="bg-gray-700/50 rounded-lg p-4">
                    <p className="text-gray-400 text-xs uppercase tracking-wide">Topic</p>
                    <p className="mt-2 text-xl font-bold text-white">{word.topic}</p>
                  </div>
                )}
              </div>
            )}

            <div className="mt-6 pt-6 border-t border-gray-700">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-gray-400 text-xs uppercase tracking-wide">English meaning</p>
                {word.englishMeaning?.trim() && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleExplainWord}
                      disabled={isDeletingExplanation}
                      className="rounded-md px-2 py-1.5 text-xs text-amber-400 enabled:hover:bg-amber-400/10 disabled:opacity-50"
                    >
                      Change
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteEnglishExplanation}
                      disabled={isDeletingExplanation}
                      aria-label="Delete English explanation"
                      className="rounded-md px-2 py-1.5 text-xs text-red-300 enabled:hover:bg-red-500/10 disabled:opacity-50"
                    >
                      {isDeletingExplanation ? 'Deleting…' : 'Delete'}
                    </button>
                  </div>
                )}
              </div>
              {word.englishMeaning?.trim() ? (
                <div className="bg-gray-700/50 rounded-lg p-3">
                  <p className="text-white text-base">{word.englishMeaning}</p>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleExplainWord}
                  disabled={isDeletingExplanation}
                  className="w-full px-3 py-2 rounded-lg bg-amber-600 text-white hover:bg-amber-500 transition-colors text-sm font-medium disabled:opacity-50"
                >
                  Explain with AI
                </button>
              )}
              {explanationError && <p role="alert" className="mt-2 text-sm text-red-300">{explanationError}</p>}
            </div>
          </>
        )}
        <div className="mt-6 pt-6 border-t border-gray-700">
          <TagPicker value={word.tags ?? []} disabled={tagSaving} onChange={tags => {
            setTagSaving(true);
            setTagError('');
            void setWordTags(word.id, tags)
              .catch(() => setTagError('Could not save tag. Please try again.'))
              .finally(() => setTagSaving(false));
          }} />
          {tagError && <p role="alert" className="text-red-400 text-sm mb-3">{tagError}</p>}
        </div>
      </div>
    </div>
  );
}
