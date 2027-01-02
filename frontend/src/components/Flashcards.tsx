import SessionMastery from './SessionMastery';
import type { MasteryReview } from '../lib/wordMastery';
import TagPicker from './TagPicker';
import { filterWords, calculateLearningPercentage, getAllProblemWords, getRemainingSessionProblems, type FilterType, type ProgressFilter } from '../lib/flashcardFilters';
import { createReviewSubmission } from '../lib/reviewSubmission';
import { createFlashcardSwipe } from '../lib/flashcardSwipe';
import { createQuickRecallWindow, DEFAULT_QUICK_RECALL_SECONDS, type QuickRecallSeconds } from '../lib/quickRecall';
import { selectRiskReviewWords } from '../lib/riskReview';
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useVocabStore } from '../stores/vocabStore';
import {
  getFlashcardsActiveSession,
  getFlashcardsLastCompletedSession,
  getFlashcardsSessionSize,
  getQuickRecallSeconds,
  getRiskWords,
  saveFlashcardsActiveSession,
  saveFlashcardsLastCompletedSession,
  saveFlashcardsSessionSize,
  type FlashcardSessionSnapshot,
  type FlashcardsSessionSize,
} from '../db';
import type { RiskWord, Word } from '../types';
import { setRiskSessionCompletedToday } from './RiskWordsReminder';
import TestSession from './TestSession';
import { createFlashcardSpeech } from '../lib/flashcardSpeech';

// Fisher-Yates shuffle algorithm
function shuffleArray<T>(array: T[]): T[] {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

// Highlight word in sentence
function highlightWordInSentence(sentence: string, word: string): JSX.Element {
  if (!sentence || !word) {
    return <>{sentence}</>;
  }

  // Create a regex that matches the word as a whole word (case-insensitive)
  // This handles punctuation and word boundaries
  const regex = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
  const parts: Array<{ text: string; isHighlight: boolean }> = [];
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(sentence)) !== null) {
    // Add text before the match
    if (match.index > lastIndex) {
      parts.push({ text: sentence.substring(lastIndex, match.index), isHighlight: false });
    }
    // Add the highlighted match
    parts.push({ text: match[0], isHighlight: true });
    lastIndex = regex.lastIndex;
  }

  // Add remaining text after the last match
  if (lastIndex < sentence.length) {
    parts.push({ text: sentence.substring(lastIndex), isHighlight: false });
  }

  // If no matches found, return the sentence as-is
  if (parts.length === 0) {
    return <>{sentence}</>;
  }

  return (
    <>
      {parts.map((part, index) =>
        part.isHighlight ? (
          <span key={index} className="text-emerald-400">
            {part.text}
          </span>
        ) : (
          <span key={index}>{part.text}</span>
        )
      )}
    </>
  );
}

const DATE_OPTIONS = [
  { label: 'Today', days: 0 },
  { label: 'Today And Yesterday', days: 2 },
  { label: 'Last Week', days: 7 },
  { label: 'Last Month', days: 30 },
  { label: 'Last 2 Months', days: 60 },
  { label: 'Last 3 Months', days: 90 },
  { label: 'Last 6 Months', days: 180 },
];

export default function Flashcards() {
  const {
    words,
    isLoading,
    loadWords,
    submitWordReview,
    updateWordContent,
    explainWord,
    clearEnglishExplanation,
    streak,
    streakDailyGoal,
    loadStreak,
    loadStreakDailyGoal,
    loadProblemStreakGoal,
  } = useVocabStore();
  const englishExplanationOptions = useVocabStore((s) => s.englishExplanationOptions);
  const isExplainingLoading = useVocabStore((s) => s.isExplainingLoading);
  const location = useLocation();
  const navigate = useNavigate();
  
  // Session options state
  const [sessionStarted, setSessionStarted] = useState(false);
  const [filterType, setFilterType] = useState<FilterType>('all');
  const [selectedTag, setSelectedTag] = useState('');
  const taggedWords = useMemo(() => selectedTag ? words.filter(w => w.tags?.includes(selectedTag)) : words, [words, selectedTag]);
  const [dateRange, setDateRange] = useState(30);
  const [sessionSize, setSessionSize] = useState<FlashcardsSessionSize>(20);
  const [sessionSizeDraft, setSessionSizeDraft] = useState<string | null>(null);
  const [sessionSizeLoaded, setSessionSizeLoaded] = useState(false);
  const [problemProgressFilter, setProblemProgressFilter] = useState<ProgressFilter>('all');
  const [allWordsProgressFilter, setAllWordsProgressFilter] = useState<ProgressFilter>('all');
  const [riskWords, setRiskWords] = useState<RiskWord[]>([]);
  const taggedRiskWords = useMemo(() => selectedTag ? riskWords.filter(w => w.tags?.includes(selectedTag)) : riskWords, [riskWords, selectedTag]);
  const eligibleWords = useMemo(() => filterWords(
    words, riskWords, filterType, dateRange,
    filterType === 'problem' ? problemProgressFilter : filterType === 'all' ? allWordsProgressFilter : undefined,
    selectedTag
  ), [words, riskWords, filterType, dateRange, problemProgressFilter, allWordsProgressFilter, selectedTag]);
  const effectiveSessionSize = sessionSize === 'all'
    ? eligibleWords.length
    : Math.min(sessionSize, eligibleWords.length);
  const [activeSessionSnapshot, setActiveSessionSnapshot] = useState<FlashcardSessionSnapshot | null>(null);

  // Flashcard session state
  const [shuffledWords, setShuffledWords] = useState<Word[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [sessionComplete, setSessionComplete] = useState(false);
  const [sessionKnownCount, setSessionKnownCount] = useState(0);
  const [sessionProblemCount, setSessionProblemCount] = useState(0);
  const [testSessionWords, setTestSessionWords] = useState<Word[] | null>(null);
  const [isRiskReminderSession, setIsRiskReminderSession] = useState(false);
  const [quickRecallSeconds, setQuickRecallSeconds] = useState<QuickRecallSeconds | null>(null);
  const [quickRecallWindow] = useState(createQuickRecallWindow);
  const timedCard = useRef<string | null>(null);
  const [quickRecallFeedback, setQuickRecallFeedback] = useState<{ index: number; interval: number } | null>(null);
  const [lastCompletedSession, setLastCompletedSession] = useState<{
    words: Word[];
    filterType: FilterType;
    dateRange: number;
    savedAt: string;
    knownCount: number;
    problemCount: number;
    totalWords: number;
  } | null>(null);

  // Streak notification state
  const [showStreakMessage, setShowStreakMessage] = useState(false);
  const [previousReviewsToday, setPreviousReviewsToday] = useState<number | null>(null);

  // Audio state: word auto-speak, sentence auto-speak (toggle via back-card icon)
  const [isMuted, setIsMuted] = useState(() => {
    try {
      return localStorage.getItem('myvocab.flashcards.muted') === 'true';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('myvocab.flashcards.muted', String(isMuted));
    } catch {
      // Keep the toggle usable when browser storage is unavailable.
    }
  }, [isMuted]);
  const [isSentenceAutoSpeak, setIsSentenceAutoSpeak] = useState(false);
  const lastAutoWordRef = useRef<string | null>(null);
  const [speech] = useState(createFlashcardSpeech);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const playSpeech = useCallback((text: string) => {
    setSpeechError(null);
    speech.speak(text, (error) => setSpeechError(
      error === 'unsupported' ? 'This browser doesn’t support pronunciation.'
        : error === 'not-allowed' ? 'Tap Listen to play pronunciation.'
        : 'Pronunciation couldn’t play. Tap Listen to try again.'
    ));
  }, [speech]);

  useEffect(() => speech.stop, [speech]);
  useEffect(() => {
    if (sessionStarted && !sessionComplete) return;
    speech.stop();
    setSpeechError(null);
  }, [sessionStarted, sessionComplete, speech]);

  const playCardWord = useCallback((word: Word, index: number) => {
    lastAutoWordRef.current = `${word.id}-${index}`;
    playSpeech(word.english);
  }, [playSpeech]);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const swipeGestureRef = useRef(createFlashcardSwipe());
  const swipeTouchIdRef = useRef<number | null>(null);
  const swipeHandledRef = useRef(false);
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const [isSwipePending, setIsSwipePending] = useState(false);
  const [swipeFeedback, setSwipeFeedback] = useState<{ answer: 'known' | 'problem'; id: number } | null>(null);
  const swipeFeedbackIdRef = useRef(0);
  const [showInstructions, setShowInstructions] = useState(false);
  const [isExplainingEnglish, setIsExplainingEnglish] = useState(false);
  const [selectedExplainIndex, setSelectedExplainIndex] = useState<number | null>(null);

  const masteryReviews = useRef<MasteryReview[]>([]);
  const persistActiveSession = useCallback((session: FlashcardSessionSnapshot | null) => {
    if (session?.currentIndex === 0) masteryReviews.current = [];
    setActiveSessionSnapshot(session);
    void saveFlashcardsActiveSession(session).catch(() => {
      // ignore network issues
    });
  }, []);

  useEffect(() => {
    loadWords();
    loadStreak();
    loadStreakDailyGoal();
    loadProblemStreakGoal();
  }, [loadWords, loadStreak, loadStreakDailyGoal, loadProblemStreakGoal]);

  useEffect(() => {
    let cancelled = false;
    getRiskWords()
      .then((items) => {
        if (!cancelled) {
          setRiskWords(items);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRiskWords([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [words]);

  // Start dashboard quizzes directly in the existing flashcard flow.
  useEffect(() => {
    const state = location.state as {
      riskWordIds?: string[];
      quickQuiz?: { wordIds: string[]; filterType: 'risk' | 'problem' };
    } | null;
    const wordIds = state?.quickQuiz?.wordIds ?? state?.riskWordIds;
    const sessionFilter = state?.quickQuiz?.filterType ?? 'risk';
    if (!wordIds?.length || words.length === 0 || sessionStarted) return;
    const selectedIds = new Set(wordIds);
    const sessionWords = shuffleArray(words.filter((w) => selectedIds.has(w.id)));
    if (sessionWords.length === 0) return;
    navigate('/flashcards', { replace: true, state: {} });
    setShuffledWords(sessionWords);
    setCurrentIndex(0);
    setIsFlipped(false);
    setSessionComplete(false);
    setSessionKnownCount(0);
    setSessionProblemCount(0);
    setFilterType(sessionFilter);
    setSessionStarted(true);
    setIsRiskReminderSession(sessionFilter === 'risk');
    persistActiveSession({
      wordIds: sessionWords.map((w) => w.id),
      currentIndex: 0,
      filterType: sessionFilter,
      dateRange: 30,
      savedAt: new Date().toISOString(),
      knownCount: 0,
      problemCount: 0,
    });
  }, [location.state, words, sessionStarted, navigate, persistActiveSession]);

  // When a risk-reminder session is completed, mark so we don't show reminder again today
  useEffect(() => {
    if (sessionComplete && isRiskReminderSession) {
      void setRiskSessionCompletedToday();
      setIsRiskReminderSession(false);
    }
  }, [sessionComplete, isRiskReminderSession]);

  // Initialize previousReviewsToday when streak loads
  useEffect(() => {
    if (streak && previousReviewsToday === null) {
      setPreviousReviewsToday(streak.reviewsToday || 0);
    }
  }, [streak, previousReviewsToday]);

  // Track streak progress and show toast when daily goal is first reached this session
  useEffect(() => {
    if (!streak || previousReviewsToday === null) return;

    const currentReviews = streak.reviewsToday || 0;

    if (previousReviewsToday < streakDailyGoal && currentReviews >= streakDailyGoal) {
      setShowStreakMessage(true);
      setPreviousReviewsToday(currentReviews);
      return;
    }

    if (currentReviews !== previousReviewsToday) {
      setPreviousReviewsToday(currentReviews);
    }
  }, [streak, previousReviewsToday, streakDailyGoal]);

  // Auto-dismiss streak toast (separate so answering more cards can't cancel the timer)
  useEffect(() => {
    if (!showStreakMessage) return;
    const timer = window.setTimeout(() => {
      setShowStreakMessage(false);
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [showStreakMessage]);

  useEffect(() => {
    let cancelled = false;
    void getQuickRecallSeconds().then(seconds => {
      if (!cancelled) setQuickRecallSeconds(seconds);
    }).catch(() => {
      if (!cancelled) setQuickRecallSeconds(DEFAULT_QUICK_RECALL_SECONDS);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getFlashcardsSessionSize()
      .then((savedSize) => {
        if (cancelled) return;
        if (savedSize === 'all') {
          setSessionSize(savedSize);
        } else if (typeof savedSize === 'number' && Number.isFinite(savedSize) && savedSize >= 1) {
          setSessionSize(Math.floor(savedSize));
        }
      })
      .catch(() => {
        // Keep the default if the saved preference is unavailable.
      })
      .finally(() => {
        if (!cancelled) setSessionSizeLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!sessionSizeLoaded) return;
    void saveFlashcardsSessionSize(sessionSize).catch(() => {
      // ignore network issues
    });
  }, [sessionSize, sessionSizeLoaded]);

  useEffect(() => {
    let cancelled = false;
    getFlashcardsActiveSession()
      .then((saved) => {
        if (!cancelled) setActiveSessionSnapshot(saved);
      })
      .catch(() => {
        if (!cancelled) setActiveSessionSnapshot(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Reset progress filters when switching away from their respective filters
  useEffect(() => {
    if (filterType !== 'problem') {
      setProblemProgressFilter('all');
    }
    if (filterType !== 'all') {
      setAllWordsProgressFilter('all');
    }
  }, [filterType]);

  // Request auto-speech once per card, even if the word data refreshes.
  useEffect(() => {
    const word = shuffledWords[currentIndex];
    if (!word || !sessionStarted || sessionComplete || isMuted) return;

    const key = `${word.id}-${currentIndex}`;
    if (lastAutoWordRef.current === key) return;

    playCardWord(word, currentIndex);
  }, [currentIndex, sessionStarted, sessionComplete, isMuted, shuffledWords, playCardWord]);

  // Calculate word counts for each filter option.
  const filterCounts = useMemo(() => {
    const words = taggedWords;
    const riskWords = taggedRiskWords;
    const now = new Date();
    const problemWords = words.filter(w => w.status === 'problem');
    return {
      all: words.length,
      new: words.filter(w => w.status === 'new').length,
      problem: problemWords.length,
      risk: riskWords.length,
      allByProgress: {
        all: words.length,
        moderate: words.filter(w => {
          const progress = calculateLearningPercentage(w.correctCount, w.wrongCount);
          return progress >= 66 && progress < 90;
        }).length,
        hard: words.filter(w => {
          const progress = calculateLearningPercentage(w.correctCount, w.wrongCount);
          return progress >= 33 && progress < 66;
        }).length,
        'very hard': words.filter(w => {
          const progress = calculateLearningPercentage(w.correctCount, w.wrongCount);
          return progress < 33;
        }).length,
      },
      problemByProgress: {
        all: problemWords.length,
        moderate: problemWords.filter(w => {
          const progress = calculateLearningPercentage(w.correctCount, w.wrongCount);
          return progress >= 66 && progress < 90;
        }).length,
        hard: problemWords.filter(w => {
          const progress = calculateLearningPercentage(w.correctCount, w.wrongCount);
          return progress >= 33 && progress < 66;
        }).length,
        'very hard': problemWords.filter(w => {
          const progress = calculateLearningPercentage(w.correctCount, w.wrongCount);
          return progress < 33;
        }).length,
      },
      date: DATE_OPTIONS.map(opt => {
        const cutoff =
          opt.days === 0
            ? (() => {
                const startOfToday = new Date(now);
                startOfToday.setHours(0, 0, 0, 0);
                return startOfToday;
              })()
            : new Date(now.getTime() - opt.days * 24 * 60 * 60 * 1000);
        return {
          days: opt.days,
          count: words.filter(w => new Date(w.createdAt) >= cutoff).length,
        };
      }),
    };
  }, [taggedWords, taggedRiskWords]);

  const currentWord = shuffledWords[currentIndex];

  // Keep shuffledWords in sync with latest word data (status/counts) from the store
  useEffect(() => {
    if (!sessionStarted || shuffledWords.length === 0) return;
    const wordMap = new Map(words.map(w => [w.id, w]));
    setShuffledWords(prev =>
      prev.map(w => {
        const latest = wordMap.get(w.id);
        return latest ?? w;
      })
    );
  }, [words, sessionStarted]);

  const handleFlip = () => {
    if (isSavingReview) return;
    quickRecallWindow.stop();
    const next = !isFlipped;
    setIsFlipped(next);
    const sentence = currentWord?.exampleSentences?.find(text => text?.trim());
    if (next && isSentenceAutoSpeak && sentence) playSpeech(sentence);
  };

  const handleCardTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    swipeGestureRef.current.cancel();
    swipeTouchIdRef.current = null;
    setSwipeOffsetX(0);
    if (isSavingReview || e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (!touch) return;
    swipeGestureRef.current.start(touch.clientX, touch.clientY);
    swipeTouchIdRef.current = touch.identifier;
    swipeHandledRef.current = false;
  };

  const handleCardTouchCancel = () => {
    swipeGestureRef.current.cancel();
    swipeTouchIdRef.current = null;
    setSwipeOffsetX(0);
  };

  // React's delegated touchmove listener is passive. Attach directly so a
  // horizontal gesture can prevent page scrolling while vertical gestures scroll normally.
  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const onTouchMove = (e: TouchEvent) => {
      if (isSavingReview || e.touches.length !== 1) {
        handleCardTouchCancel();
        return;
      }
      const touch = Array.from(e.touches).find(t => t.identifier === swipeTouchIdRef.current);
      if (!touch) return;
      const gesture = swipeGestureRef.current.move(touch.clientX, touch.clientY);
      if (gesture.axis === 'horizontal') {
        if (e.cancelable) e.preventDefault();
        swipeHandledRef.current = true;
      }
      setSwipeOffsetX(gesture.offset);
    };
    card.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => card.removeEventListener('touchmove', onTouchMove);
  });

  useEffect(() => {
    if (!swipeFeedback) return;
    const timer = window.setTimeout(() => setSwipeFeedback(null), 400);
    return () => window.clearTimeout(timer);
  }, [swipeFeedback]);

  useEffect(() => {
    if (!quickRecallFeedback) return;
    const timer = window.setTimeout(() => setQuickRecallFeedback(null), 1000);
    return () => window.clearTimeout(timer);
  }, [quickRecallFeedback]);

  const moveToNext = useCallback(
    (counts?: { knownCount: number; problemCount: number }) => {
      if (currentIndex < shuffledWords.length - 1) {
        const nextIndex = currentIndex + 1;
        setCurrentIndex(nextIndex);
        setIsFlipped(false);
        persistActiveSession({
          wordIds: shuffledWords.map(w => w.id),
          currentIndex: nextIndex,
          masteryReviews: masteryReviews.current,
          filterType,
          dateRange,
          savedAt: new Date().toISOString(),
          knownCount: counts?.knownCount ?? 0,
          problemCount: counts?.problemCount ?? 0,
        });
      } else {
        // Save completed session before clearing
        const completedSession = {
          wordIds: shuffledWords.map(w => w.id),
          currentIndex: shuffledWords.length,
          filterType,
          dateRange,
          savedAt: new Date().toISOString(),
          knownCount: counts?.knownCount ?? 0,
          problemCount: counts?.problemCount ?? 0,
        };
        void saveFlashcardsLastCompletedSession(completedSession).catch(() => {
          // ignore network failures
        });
        setLastCompletedSession({
          words: shuffledWords,
          filterType,
          dateRange,
          savedAt: completedSession.savedAt,
          knownCount: completedSession.knownCount,
          problemCount: completedSession.problemCount,
          totalWords: shuffledWords.length,
        });
        setSessionComplete(true);
        persistActiveSession(null);
      }
    },
    [currentIndex, shuffledWords, filterType, dateRange, setLastCompletedSession, persistActiveSession]
  );

  const reviewSubmission = useRef(createReviewSubmission());
  const [isSavingReview, setIsSavingReview] = useState(false);
  const [reviewSaveError, setReviewSaveError] = useState<string | null>(null);
  const currentWordId = currentWord?.id;
  const currentWordStatus = currentWord?.status;

  useLayoutEffect(() => {
    if (!sessionStarted || sessionComplete || testSessionWords?.length) {
      timedCard.current = null;
      quickRecallWindow.stop();
      return;
    }
    if (isLoading) {
      quickRecallWindow.stop();
      return;
    }
    if (!currentWordId || isSavingReview || isSwipePending) return;

    const cardKey = `${currentIndex}:${currentWordId}`;
    if (timedCard.current === cardKey) return;
    timedCard.current = cardKey;
    if (currentWordStatus === 'known' && quickRecallSeconds !== null && document.visibilityState === 'visible') {
      quickRecallWindow.start(quickRecallSeconds);
    }
  }, [currentIndex, currentWordId, currentWordStatus, isLoading, isSavingReview, isSwipePending, quickRecallSeconds, quickRecallWindow, sessionComplete, sessionStarted, testSessionWords]);

  useLayoutEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') quickRecallWindow.stop();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      timedCard.current = null;
      quickRecallWindow.stop();
    };
  }, [quickRecallWindow]);

  const submitReview = async (result: 'known' | 'problem') => {
    if (!currentWord || isSavingReview) return;
    const elapsedMs = quickRecallWindow.finish();
    const recallMs = result === 'known' && document.visibilityState === 'visible' ? elapsedMs : undefined;
    setIsSavingReview(true);
    setReviewSaveError(null);
    setQuickRecallFeedback(null);
    try {
      const saved = await reviewSubmission.current(currentWord.id, result, submitWordReview,
        (savedResult, review) => {
          const knownCount = sessionKnownCount + (savedResult === 'known' ? 1 : 0);
          const problemCount = sessionProblemCount + (savedResult === 'problem' ? 1 : 0);
          setSessionKnownCount(knownCount);
          setSessionProblemCount(problemCount);
          masteryReviews.current = [...masteryReviews.current, { before: currentWord.interval, after: review.word.interval }];
          if (review.quickRecallInterval !== undefined) {
            setSwipeFeedback(null);
            setQuickRecallFeedback({ index: currentIndex, interval: review.quickRecallInterval });
          }
          moveToNext({ knownCount, problemCount });
        }, recallMs);
      if (!saved) {
        setSwipeFeedback(null);
        setReviewSaveError('Review could not be confirmed. Retry your answer to continue.');
      }
    } catch {
      setSwipeFeedback(null);
      setReviewSaveError('Review could not be confirmed. Retry your answer to continue.');
    } finally {
      setIsSavingReview(false);
      setIsSwipePending(false);
    }
  };
  const handleKnow = () => submitReview('known');
  const handleDontKnow = () => submitReview('problem');

  const handleCardTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isSavingReview) return;
    const touch = Array.from(e.changedTouches).find(t => t.identifier === swipeTouchIdRef.current);
    if (!touch) return;
    const answer = swipeGestureRef.current.finish(touch.clientX, touch.clientY);
    swipeTouchIdRef.current = null;
    setSwipeOffsetX(0);
    if (!answer) return;

    swipeHandledRef.current = true;
    if (e.cancelable) e.preventDefault();
    setSwipeFeedback({ answer, id: ++swipeFeedbackIdRef.current });
    setIsSwipePending(true);
    void submitReview(answer);
  };

  const handleCardClick = () => {
    if (isSavingReview) return;
    if (swipeHandledRef.current) {
      swipeHandledRef.current = false;
      return;
    }
    handleFlip();
  };

  useEffect(() => {
    setSwipeOffsetX(0);
    setIsExplainingEnglish(false);
    setSelectedExplainIndex(null);
    clearEnglishExplanation();
  }, [currentIndex, clearEnglishExplanation]);

  useEffect(() => {
    if (!isFlipped) {
      setIsExplainingEnglish(false);
      setSelectedExplainIndex(null);
      clearEnglishExplanation();
    }
  }, [isFlipped, clearEnglishExplanation]);

  useEffect(() => {
    if (isExplainingEnglish && englishExplanationOptions.length === 1 && selectedExplainIndex === null) {
      setSelectedExplainIndex(0);
    }
  }, [isExplainingEnglish, englishExplanationOptions, selectedExplainIndex]);

  const handleExplainWord = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!currentWord) return;
    setIsExplainingEnglish(true);
    setSelectedExplainIndex(null);
    await explainWord(currentWord.english);
  };

  const handleSaveEnglishMeaning = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!currentWord || selectedExplainIndex === null) return;
    const meaning = englishExplanationOptions[selectedExplainIndex];
    if (!meaning) return;
    await updateWordContent(currentWord.id, undefined, undefined, meaning);
    setIsExplainingEnglish(false);
    setSelectedExplainIndex(null);
    clearEnglishExplanation();
  };

  const handleCancelExplain = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsExplainingEnglish(false);
    setSelectedExplainIndex(null);
    clearEnglishExplanation();
  };

  const swipeStrength = Math.min(1, Math.abs(swipeOffsetX) / 120);
  const swipeTilt = Math.max(-9, Math.min(9, swipeOffsetX * 0.05));
  const dontKnowOpacity = swipeOffsetX < 0 ? swipeStrength : 0;
  const knowOpacity = swipeOffsetX > 0 ? swipeStrength : 0;
  const swipeTransform = `translateX(${swipeOffsetX}px) rotate(${swipeTilt}deg)`;
  // Preview the next front immediately; commit progress only after the review saves.
  // A failed save restores the answered card so its review can be retried safely.
  const displayedIndex = currentIndex + (isSwipePending ? 1 : 0);
  const displayedWord = shuffledWords[displayedIndex];
  const displayedFlipped = isFlipped && !isSwipePending;

  // Keyboard shortcuts during session (always active)
  useEffect(() => {
    if (!sessionStarted || sessionComplete) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      switch (e.key) {
        case ' ':
        case 'Spacebar':
          if (e.target instanceof HTMLButtonElement) return;
          e.preventDefault();
          handleSpeakSentence();
          break;
        case 'ArrowRight':
          e.preventDefault();
          if (!e.repeat) handleKnow();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          handleDontKnow();
          break;
        case 'ArrowDown':
          e.preventDefault();
          handleFlip();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sessionStarted, sessionComplete, handleKnow, handleDontKnow, handleFlip]);

  const startSession = () => {
    const filtered = eligibleWords;
    if (filtered.length > 0) {
      const shuffled = filterType === 'risk'
        ? shuffleArray(selectRiskReviewWords(taggedRiskWords, effectiveSessionSize))
        : shuffleArray(filtered).slice(0, effectiveSessionSize);
      lastAutoWordRef.current = null;
      if (!isMuted) playCardWord(shuffled[0], 0);
      setShuffledWords(shuffled);
      setCurrentIndex(0);
      setIsFlipped(false);
      setSessionComplete(false);
      setSessionKnownCount(0);
      setSessionProblemCount(0);
      setSessionStarted(true);
      persistActiveSession({
        wordIds: shuffled.map(w => w.id),
        currentIndex: 0,
        filterType,
        dateRange,
        savedAt: new Date().toISOString(),
        knownCount: 0,
        problemCount: 0,
      });
    }
  };

  const backToOptions = useCallback(() => {
    setSessionStarted(false);
    setSessionComplete(false);
    setCurrentIndex(0);
    setIsFlipped(false);
    setSessionKnownCount(0);
    setSessionProblemCount(0);
    setTestSessionWords(null);
    setIsRiskReminderSession(false);
    lastAutoWordRef.current = null;
    setShowInstructions(false);
    setQuickRecallFeedback(null);
  }, []);

  // Nav re-click on Flashcards tab → return to the options (first) page
  useEffect(() => {
    const state = location.state as { resetToOptions?: number } | null;
    if (!state?.resetToOptions) return;
    backToOptions();
    navigate('/flashcards', { replace: true, state: {} });
  }, [location.state, navigate, backToOptions]);

  const regenerateCurrentSession = () => {
    if (shuffledWords.length === 0) return;
    setQuickRecallFeedback(null);
    // Shuffle the current session's words to change the order
    const shuffled = shuffleArray(shuffledWords);
    lastAutoWordRef.current = null;
    if (!isMuted) playCardWord(shuffled[0], 0);
    setShuffledWords(shuffled);
    setCurrentIndex(0);
    setIsFlipped(false);
    setSessionComplete(false);
    setSessionKnownCount(0);
    setSessionProblemCount(0);
    setSessionStarted(true);
    // Save as new session (with shuffled order)
    persistActiveSession({
      wordIds: shuffled.map(w => w.id),
      currentIndex: 0,
      filterType,
      dateRange,
      savedAt: new Date().toISOString(),
      knownCount: 0,
      problemCount: 0,
    });
  };

  const remainingSessionProblems = useMemo(
    () => getRemainingSessionProblems(shuffledWords, words), [shuffledWords, words]
  );
  const remainingLastSessionProblems = useMemo(
    () => getRemainingSessionProblems(lastCompletedSession?.words ?? [], words), [lastCompletedSession, words]
  );

  const allProblemWords = useMemo(() => getAllProblemWords(words), [words]);

  const completeProblemWords = () => {
    const remaining = getAllProblemWords(useVocabStore.getState().words);
    if (remaining.length === 0) return;
    const shuffled = shuffleArray(remaining);
    lastAutoWordRef.current = null;
    if (!isMuted) playCardWord(shuffled[0], 0);
    swipeGestureRef.current.cancel();
    swipeTouchIdRef.current = null;
    swipeHandledRef.current = false;
    setSwipeOffsetX(0);
    setSwipeFeedback(null);
    setIsSwipePending(false);
    setReviewSaveError(null);
    setShuffledWords(shuffled);
    setCurrentIndex(0);
    setIsFlipped(false);
    setIsExplainingEnglish(false);
    setSelectedExplainIndex(null);
    clearEnglishExplanation();
    setSessionComplete(false);
    setSessionKnownCount(0);
    setSessionProblemCount(0);
    setTestSessionWords(null);
    setIsRiskReminderSession(false);
    setFilterType('problem');
    setSelectedTag('');
    setProblemProgressFilter('all');
    setSessionStarted(true);
    persistActiveSession({
      wordIds: shuffled.map(word => word.id),
      currentIndex: 0,
      filterType: 'problem',
      dateRange,
      savedAt: new Date().toISOString(),
      knownCount: 0,
      problemCount: 0,
    });
  };

  const getDateRangeCount = () => filterCounts.date.find(d => d.days === dateRange)?.count ?? 0;

  const getSelectedFilterCount = () => eligibleWords.length;

  // Validated saved session for "Continue last session" (only when on options screen)
  const resumableSession = useMemo(() => {
    const saved = activeSessionSnapshot;
    if (!saved || !saved.wordIds.length) return null;
    const wordMap = new Map(words.map(w => [w.id, w]));
    const ordered = saved.wordIds.map(id => wordMap.get(id)).filter(Boolean) as Word[];
    if (ordered.length === 0) return null;
    const index = Math.min(Math.max(0, saved.currentIndex), ordered.length - 1);
    const cardsLeft = ordered.length - index;
    return {
      words: ordered,
      currentIndex: index,
      cardsLeft,
      knownCount: saved.knownCount,
      problemCount: saved.problemCount,
    };
  }, [words, activeSessionSnapshot]);

  // Load last completed session for display and regeneration
  useEffect(() => {
    let cancelled = false;
    const loadLastCompletedSession = async () => {
      const saved = await getFlashcardsLastCompletedSession().catch(() => null);
      if (!saved || !saved.wordIds.length) {
        if (!cancelled) setLastCompletedSession(null);
        return;
      }

      const wordMap = new Map(words.map(w => [w.id, w]));
      const ordered = saved.wordIds.map(id => wordMap.get(id)).filter(Boolean) as Word[];
      if (ordered.length === 0) {
        if (!cancelled) setLastCompletedSession(null);
        return;
      }

      if (!cancelled) {
        setLastCompletedSession({
          words: ordered,
          filterType: saved.filterType,
          dateRange: saved.dateRange,
          savedAt: saved.savedAt,
          knownCount: saved.knownCount,
          problemCount: saved.problemCount,
          totalWords: saved.wordIds.length,
        });
      }
    };

    void loadLastCompletedSession();
    return () => {
      cancelled = true;
    };
  }, [words]);

  const continueLastSession = () => {
    if (!resumableSession) return;
    masteryReviews.current = activeSessionSnapshot?.masteryReviews ?? [];
    setShuffledWords(resumableSession.words);
    setCurrentIndex(resumableSession.currentIndex);
    setIsFlipped(false);
    setSessionComplete(false);
    setSessionKnownCount(resumableSession.knownCount);
    setSessionProblemCount(resumableSession.problemCount);
    lastAutoWordRef.current = null;
    if (!isMuted) playCardWord(resumableSession.words[resumableSession.currentIndex], resumableSession.currentIndex);
    setSessionStarted(true);
  };

  const regenerateLastSession = () => {
    if (!lastCompletedSession) return;
    // Set filter options to match the last session
    setFilterType(lastCompletedSession.filterType);
    setDateRange(lastCompletedSession.dateRange);
    // Shuffle the words so the order is different each time
    const shuffled = shuffleArray(lastCompletedSession.words);
    lastAutoWordRef.current = null;
    if (!isMuted) playCardWord(shuffled[0], 0);
    setShuffledWords(shuffled);
    setCurrentIndex(0);
    setIsFlipped(false);
    setSessionComplete(false);
    setSessionKnownCount(0);
    setSessionProblemCount(0);
    setSessionStarted(true);
    // Save as new session (with shuffled order)
    persistActiveSession({
      wordIds: shuffled.map(w => w.id),
      currentIndex: 0,
      filterType: lastCompletedSession.filterType,
      dateRange: lastCompletedSession.dateRange,
      savedAt: new Date().toISOString(),
      knownCount: 0,
      problemCount: 0,
    });
  };

  const getFilterTypeLabel = (type: FilterType): string => {
    switch (type) {
      case 'all': return 'All Words';
      case 'new': return 'New Words';
      case 'problem': return 'Problem Words';
      case 'risk': return 'Risk Words';
      case 'date': return 'By Date Added';
      default: return 'Unknown';
    }
  };

  const getDateRangeLabel = (days: number): string => {
    const found = DATE_OPTIONS.find(opt => opt.days === days);
    return found ? found.label : `${days} days`;
  };

  const quickRecallNotice = quickRecallFeedback && (
    <div className="pointer-events-none absolute inset-x-0 top-4 z-30 flex justify-center">
      <span
        key={quickRecallFeedback.index}
        role="status"
        className="quick-recall-feedback inline-flex items-center gap-2 rounded-full border border-amber-300/50 bg-gray-900 px-3 py-1.5 text-sm font-semibold text-amber-100 shadow-lg"
      >
        <svg aria-hidden="true" className="h-4 w-4 text-amber-300" viewBox="0 0 24 24" fill="currentColor">
          <path d="M13 2 3.5 13H10l-1 9 11.5-12H14l1-8z" />
        </svg>
        Quick recall
        <span className="border-l border-amber-300/30 pl-2 tabular-nums">
          {quickRecallFeedback.interval - 2} → {quickRecallFeedback.interval} days
        </span>
      </span>
    </div>
  );

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <svg className="animate-spin h-8 w-8 text-emerald-500" viewBox="0 0 24 24">
          <circle
            className="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            strokeWidth="4"
            fill="none"
          />
          <path
            className="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
          />
        </svg>
      </div>
    );
  }

  if (words.length === 0) {
    return (
      <div className="space-y-6">
        <div className="bg-gray-800 rounded-xl p-5 sm:p-8 border border-gray-700 text-center">
          <p className="text-gray-400 text-lg">No words to review!</p>
          <p className="text-gray-500 mt-2">
            Add some words first by generating or entering them manually.
          </p>
        </div>
      </div>
    );
  }

  // Show test session when we have words to test (from just-completed session or from Last Completed Session card)
  // This check must come before !sessionStarted so that "Test Session" from the options screen works.
  if (testSessionWords && testSessionWords.length > 0) {
    return (
      <TestSession
        words={testSessionWords}
        onBack={() => setTestSessionWords(null)}
      />
    );
  }

  // Session Options Screen
  if (!sessionStarted) {
    return (
      <div className="space-y-6">
        
        <div className="bg-gray-800 rounded-xl p-4 sm:p-6 border border-gray-700">
          <h3 className="text-xl font-semibold text-white mb-4">Choose Your Session</h3>
          <p className="text-gray-400 mb-6">Select which words you want to practice</p>

          {resumableSession && (
            <button
              type="button"
              onClick={continueLastSession}
              className="w-full mb-6 p-4 rounded-lg border-2 border-amber-500/50 bg-amber-500/10 text-left hover:bg-amber-500/20 transition-colors flex items-center justify-between"
            >
              <div className="flex items-center gap-3">
                <span className="text-2xl">▶</span>
                <div>
                  <span className="text-white font-semibold block">Continue last session</span>
                  <span className="text-amber-200/90 text-sm">{resumableSession.cardsLeft} cards left</span>
                </div>
              </div>
            </button>
          )}

          {lastCompletedSession && (
            <div className="mb-6 p-4 rounded-lg border-2 border-blue-500/50 bg-blue-500/10">
              <div className="flex items-start justify-between mb-3">
                <div className="flex items-center gap-3">
                  <span className="text-2xl">📋</span>
                  <div>
                    <span className="text-white font-semibold block">Last Completed Session</span>
                    <span className="text-blue-200/90 text-sm">
                      {(() => {
                        const d = new Date(lastCompletedSession.savedAt);
                        const day = String(d.getDate()).padStart(2, '0');
                        const month = String(d.getMonth() + 1).padStart(2, '0');
                        const year = d.getFullYear();
                        return `${day}/${month}/${year}`;
                      })()}
                    </span>
                  </div>
                </div>
              </div>
              
              <div className="mb-4 space-y-3 text-sm text-gray-300">
                <p>
                  <span className="text-gray-400">Filter:</span> {getFilterTypeLabel(lastCompletedSession.filterType)}
                  {lastCompletedSession.filterType === 'date' && ` (${getDateRangeLabel(lastCompletedSession.dateRange)})`}
                </p>
                <p>
                  <span className="text-gray-400">Words:</span> {lastCompletedSession.totalWords}
                </p>
                {/* Performance Bar */}
                {(() => {
                  const total = lastCompletedSession.totalWords;
                  const knownPct = total > 0 ? Math.round((lastCompletedSession.knownCount / total) * 100) : 0;
                  const problemPct = total > 0 ? Math.round((lastCompletedSession.problemCount / total) * 100) : 0;
                  // Some of the words from this session might still be "problem"
                  // words in your overall vocabulary (problem words need several
                  // successful reviews before they are promoted to "known").
                  const currentProblemWords = remainingLastSessionProblems.length;
                  const currentProblemPct =
                    total > 0 ? Math.round((currentProblemWords / total) * 100) : 0;
                  return (
                    <div className="max-w-xs">
                      <div className="h-6 rounded-full overflow-hidden flex bg-gray-700">
                        {knownPct > 0 && (
                          <div
                            className="h-full bg-emerald-500 transition-all duration-500"
                            style={{ width: `${knownPct}%` }}
                          />
                        )}
                        {problemPct > 0 && (
                          <div
                            className="h-full bg-red-500 transition-all duration-500"
                            style={{ width: `${problemPct}%` }}
                          />
                        )}
                      </div>
                      <div className="flex justify-between mt-2 text-xs">
                        <span className="text-emerald-400">
                          Known: {lastCompletedSession.knownCount} ({knownPct}%)
                        </span>
                        <span className="text-red-400">
                          Problems: {lastCompletedSession.problemCount} ({problemPct}%)
                        </span>
                      </div>
                      {currentProblemWords > 0 && knownPct === 100 && (
                        <p className="mt-1 text-[11px] text-amber-300">
                          <span className="font-bold text-amber-200 text-sm">{currentProblemWords}</span> problem words
                          (<span className="font-bold text-amber-200 text-sm">{currentProblemPct}%</span>)
                        </p>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={regenerateLastSession}
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg font-semibold hover:bg-blue-500 transition-colors"
                >
                  Regenerate This Session
                </button>
                {allProblemWords.length > 0 && <button
                  type="button"
                  onClick={completeProblemWords}
                  title="Practice all problem words in your vocabulary"
                  className="px-4 py-2 bg-amber-500 text-gray-950 rounded-lg font-semibold hover:bg-amber-400 transition-colors"
                >
                  Complete Problem ({allProblemWords.length})
                </button>}
                {(() => {
                  const total = lastCompletedSession.totalWords;
                  const knownPct = total > 0 ? Math.round((lastCompletedSession.knownCount / total) * 100) : 0;
                  const allWordsKnown = lastCompletedSession.words.every(word => word.status === 'known');
                  const isUnlocked = knownPct === 100 && allWordsKnown;
                  
                  return (
                    <button
                      type="button"
                      onClick={() => setTestSessionWords(lastCompletedSession!.words)}
                      disabled={!isUnlocked}
                      className={`px-4 py-2 rounded-lg font-semibold transition-colors ${
                        isUnlocked
                          ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                          : 'bg-gray-600 text-gray-400 cursor-not-allowed opacity-50'
                      }`}
                      title={!isUnlocked ? 'Achieve 100% score and mark all words as known to unlock Test Session' : 'Test your knowledge by writing sentences'}
                    >
                      <span className="inline-flex items-center gap-2">
                        {!isUnlocked && (
                          <img src="/lock.svg" alt="" className="w-4 h-4 opacity-90 shrink-0" aria-hidden />
                        )}
                        Test Session
                      </span>
                    </button>
                  );
                })()}
              </div>
            </div>
          )}

          <div className="space-y-3">
            {/* All Words Option */}
            <label
              className={`flex flex-col p-4 rounded-lg border cursor-pointer transition-colors ${
                filterType === 'all'
                  ? 'bg-emerald-600/20 border-emerald-500'
                  : 'bg-gray-700/50 border-gray-600 hover:bg-gray-700'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <input
                    type="radio"
                    name="filterType"
                    value="all"
                    checked={filterType === 'all'}
                    onChange={() => {
                      setFilterType('all');
                      setAllWordsProgressFilter('all');
                    }}
                    className="w-4 h-4 text-emerald-500 bg-gray-700 border-gray-600 focus:ring-emerald-500"
                  />
                  <div>
                    <span className="text-white font-medium">All Words</span>
                    <p className="text-gray-400 text-sm">Review all your vocabulary</p>
                  </div>
                </div>
                <span className="text-emerald-400 bg-emerald-500/20 px-3 py-1 rounded-full text-sm">
                  {filterType === 'all' && allWordsProgressFilter !== 'all'
                    ? filterCounts.allByProgress[allWordsProgressFilter]
                    : filterCounts.all}
                </span>
              </div>
              
              {filterType === 'all' && (
                <div className="mt-4 ml-7 flex items-center gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAllWordsProgressFilter('all');
                    }}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors text-white ${
                      allWordsProgressFilter === 'all'
                        ? 'border-emerald-500 bg-emerald-500/20 hover:bg-emerald-500/30'
                        : 'border-gray-600 bg-gray-800/50 hover:bg-gray-800'
                    }`}
                  >
                    <span className="text-sm">All</span>
                    <span className={`text-xs px-2 py-1 rounded ${
                      allWordsProgressFilter === 'all'
                        ? 'bg-emerald-500/30 text-white'
                        : 'bg-gray-700 text-white'
                    }`}>
                      {filterCounts.allByProgress.all}
                    </span>
                  </button>
                  
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAllWordsProgressFilter('moderate');
                    }}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors text-white ${
                      allWordsProgressFilter === 'moderate'
                        ? 'border-emerald-500 bg-emerald-500/20 hover:bg-emerald-500/30'
                        : 'border-gray-600 bg-gray-800/50 hover:bg-gray-800'
                    }`}
                  >
                    <span className="text-sm">Moderate</span>
                    <span className={`text-xs px-2 py-1 rounded ${
                      allWordsProgressFilter === 'moderate'
                        ? 'bg-emerald-500/30 text-white'
                        : 'bg-gray-700 text-white'
                    }`}>
                      {filterCounts.allByProgress.moderate}
                    </span>
                  </button>
                  
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAllWordsProgressFilter('hard');
                    }}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors text-white ${
                      allWordsProgressFilter === 'hard'
                        ? 'border-emerald-500 bg-emerald-500/20 hover:bg-emerald-500/30'
                        : 'border-gray-600 bg-gray-800/50 hover:bg-gray-800'
                    }`}
                  >
                    <span className="text-sm">Hard</span>
                    <span className={`text-xs px-2 py-1 rounded ${
                      allWordsProgressFilter === 'hard'
                        ? 'bg-emerald-500/30 text-white'
                        : 'bg-gray-700 text-white'
                    }`}>
                      {filterCounts.allByProgress.hard}
                    </span>
                  </button>
                  
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAllWordsProgressFilter('very hard');
                    }}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors text-white ${
                      allWordsProgressFilter === 'very hard'
                        ? 'border-emerald-500 bg-emerald-500/20 hover:bg-emerald-500/30'
                        : 'border-gray-600 bg-gray-800/50 hover:bg-gray-800'
                    }`}
                  >
                    <span className="text-sm">Very Hard</span>
                    <span className={`text-xs px-2 py-1 rounded ${
                      allWordsProgressFilter === 'very hard'
                        ? 'bg-emerald-500/30 text-white'
                        : 'bg-gray-700 text-white'
                    }`}>
                      {filterCounts.allByProgress['very hard']}
                    </span>
                  </button>
                </div>
              )}
            </label>

            {/* New Words Option */}
            <label
              className={`flex items-center justify-between p-4 rounded-lg border cursor-pointer transition-colors ${
                filterType === 'new'
                  ? 'bg-blue-600/20 border-blue-500'
                  : 'bg-gray-700/50 border-gray-600 hover:bg-gray-700'
              }`}
            >
              <div className="flex items-center gap-3">
                <input
                  type="radio"
                  name="filterType"
                  value="new"
                  checked={filterType === 'new'}
                  onChange={() => setFilterType('new')}
                  className="w-4 h-4 text-blue-500 bg-gray-700 border-gray-600 focus:ring-blue-500"
                />
                <div>
                  <span className="text-white font-medium">New Words Only</span>
                  <p className="text-gray-400 text-sm">Words you haven't reviewed yet</p>
                </div>
              </div>
              <span className="text-blue-400 bg-blue-500/20 px-3 py-1 rounded-full text-sm">
                {filterCounts.new}
              </span>
            </label>

            {/* Problem Words Option */}
            <label
              className={`flex flex-col p-4 rounded-lg border cursor-pointer transition-colors ${
                filterType === 'problem'
                  ? 'bg-red-600/20 border-red-500'
                  : 'bg-gray-700/50 border-gray-600 hover:bg-gray-700'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <input
                    type="radio"
                    name="filterType"
                    value="problem"
                    checked={filterType === 'problem'}
                    onChange={() => {
                      setFilterType('problem');
                      setProblemProgressFilter('all');
                    }}
                    className="w-4 h-4 text-red-500 bg-gray-700 border-gray-600 focus:ring-red-500"
                  />
                  <div>
                    <span className="text-white font-medium">Problem Words Only</span>
                    <p className="text-gray-400 text-sm">Focus on words you struggle with</p>
                  </div>
                </div>
                <span className="text-red-400 bg-red-500/20 px-3 py-1 rounded-full text-sm">
                  {filterType === 'problem' && problemProgressFilter !== 'all'
                    ? filterCounts.problemByProgress[problemProgressFilter]
                    : filterCounts.problem}
                </span>
              </div>
              
              {filterType === 'problem' && (
                <div className="mt-4 ml-7 flex items-center gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setProblemProgressFilter('all');
                    }}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors text-white ${
                      problemProgressFilter === 'all'
                        ? 'border-red-500 bg-red-500/20 hover:bg-red-500/30'
                        : 'border-gray-600 bg-gray-800/50 hover:bg-gray-800'
                    }`}
                  >
                    <span className="text-sm">All</span>
                    <span className={`text-xs px-2 py-1 rounded ${
                      problemProgressFilter === 'all'
                        ? 'bg-red-500/30 text-white'
                        : 'bg-gray-700 text-white'
                    }`}>
                      {filterCounts.problemByProgress.all}
                    </span>
                  </button>
                  
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setProblemProgressFilter('moderate');
                    }}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors text-white ${
                      problemProgressFilter === 'moderate'
                        ? 'border-red-500 bg-red-500/20 hover:bg-red-500/30'
                        : 'border-gray-600 bg-gray-800/50 hover:bg-gray-800'
                    }`}
                  >
                    <span className="text-sm">Moderate</span>
                    <span className={`text-xs px-2 py-1 rounded ${
                      problemProgressFilter === 'moderate'
                        ? 'bg-red-500/30 text-white'
                        : 'bg-gray-700 text-white'
                    }`}>
                      {filterCounts.problemByProgress.moderate}
                    </span>
                  </button>
                  
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setProblemProgressFilter('hard');
                    }}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors text-white ${
                      problemProgressFilter === 'hard'
                        ? 'border-red-500 bg-red-500/20 hover:bg-red-500/30'
                        : 'border-gray-600 bg-gray-800/50 hover:bg-gray-800'
                    }`}
                  >
                    <span className="text-sm">Hard</span>
                    <span className={`text-xs px-2 py-1 rounded ${
                      problemProgressFilter === 'hard'
                        ? 'bg-red-500/30 text-white'
                        : 'bg-gray-700 text-white'
                    }`}>
                      {filterCounts.problemByProgress.hard}
                    </span>
                  </button>
                  
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setProblemProgressFilter('very hard');
                    }}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border transition-colors text-white ${
                      problemProgressFilter === 'very hard'
                        ? 'border-red-500 bg-red-500/20 hover:bg-red-500/30'
                        : 'border-gray-600 bg-gray-800/50 hover:bg-gray-800'
                    }`}
                  >
                    <span className="text-sm">Very Hard</span>
                    <span className={`text-xs px-2 py-1 rounded ${
                      problemProgressFilter === 'very hard'
                        ? 'bg-red-500/30 text-white'
                        : 'bg-gray-700 text-white'
                    }`}>
                      {filterCounts.problemByProgress['very hard']}
                    </span>
                  </button>
                </div>
              )}
            </label>

            {/* Risk Words Option */}
            <label
              className={`flex items-center justify-between p-4 rounded-lg border cursor-pointer transition-colors ${
                filterType === 'risk'
                  ? 'bg-amber-600/20 border-amber-500'
                  : 'bg-gray-700/50 border-gray-600 hover:bg-gray-700'
              }`}
            >
              <div className="flex items-center gap-3">
                <input
                  type="radio"
                  name="filterType"
                  value="risk"
                  checked={filterType === 'risk'}
                  onChange={() => setFilterType('risk')}
                  className="w-4 h-4 text-amber-500 bg-gray-700 border-gray-600 focus:ring-amber-500"
                />
                <div>
                  <span className="text-white font-medium">Risk Words</span>
                  <p className="text-gray-400 text-sm">Known words at risk of being forgotten</p>
                </div>
              </div>
              <span className="text-amber-300 bg-amber-500/20 px-3 py-1 rounded-full text-sm">
                {filterCounts.risk}
              </span>
            </label>

            {/* By Date Option */}
            <label
              className={`flex flex-col p-4 rounded-lg border cursor-pointer transition-colors ${
                filterType === 'date'
                  ? 'bg-purple-600/20 border-purple-500'
                  : 'bg-gray-700/50 border-gray-600 hover:bg-gray-700'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <input
                    type="radio"
                    name="filterType"
                    value="date"
                    checked={filterType === 'date'}
                    onChange={() => setFilterType('date')}
                    className="w-4 h-4 text-purple-500 bg-gray-700 border-gray-600 focus:ring-purple-500"
                  />
                  <div>
                    <span className="text-white font-medium">By Date Added</span>
                    <p className="text-gray-400 text-sm">Review recently added words</p>
                  </div>
                </div>
                <span className="text-purple-400 bg-purple-500/20 px-3 py-1 rounded-full text-sm">
                  {getDateRangeCount()}
                </span>
              </div>
              
              {filterType === 'date' && (
                <div className="mt-4 ml-7">
                  <select
                    value={dateRange}
                    onChange={(e) => setDateRange(Number(e.target.value))}
                    className="w-full bg-gray-700 text-white border border-gray-600 rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-purple-500"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {DATE_OPTIONS.map((opt) => {
                      const count = filterCounts.date.find(d => d.days === opt.days)?.count || 0;
                      return (
                        <option key={opt.days} value={opt.days}>
                          {opt.label} ({count})
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}
            </label>
          </div>

          <div className="mt-4 p-4 rounded-lg border border-gray-600 bg-gray-700/30">
            <TagPicker
              value={selectedTag ? [selectedTag] : []}
              onChange={tags => setSelectedTag(tags[0] ?? '')}
              multiple={false}
              label="Filter by tag"
              allowCreate={false}
              emptyLabel="All tags"
            />
            <p role="status" className="text-gray-300 text-sm mt-2">{getSelectedFilterCount()} {getSelectedFilterCount() === 1 ? 'word matches' : 'words match'} your quiz filters.</p>
          </div>

          <div className="mt-4 rounded-xl border border-gray-600 bg-gray-900/40 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="flashcard-session-size-input" className="font-medium text-white">Number of words</label>
              <input
                id="flashcard-session-size-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={eligibleWords.length}
                value={sessionSizeDraft ?? effectiveSessionSize}
                disabled={eligibleWords.length === 0}
                onChange={(event) => {
                  const { value, valueAsNumber } = event.currentTarget;
                  setSessionSizeDraft(value);
                  if (Number.isInteger(valueAsNumber) && valueAsNumber >= 1 && valueAsNumber <= eligibleWords.length) {
                    setSessionSize(valueAsNumber);
                  }
                }}
                onBlur={(event) => {
                  if (sessionSizeDraft === null) return;
                  const value = event.currentTarget.valueAsNumber;
                  if (Number.isFinite(value) && eligibleWords.length > 0) {
                    setSessionSize(Math.min(eligibleWords.length, Math.max(1, Math.floor(value))));
                  }
                  setSessionSizeDraft(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                }}
                className="h-11 w-24 rounded-lg border border-emerald-500/50 bg-gray-900 px-3 text-right text-base font-semibold tabular-nums text-emerald-200 [color-scheme:dark] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:opacity-50"
              />
            </div>
            <input
              aria-label="Session size slider"
              type="range"
              min={1}
              max={Math.max(1, eligibleWords.length)}
              value={Math.max(1, effectiveSessionSize)}
              disabled={eligibleWords.length < 2}
              aria-valuetext={`${effectiveSessionSize} of ${eligibleWords.length} words`}
              onChange={(event) => setSessionSize(event.currentTarget.valueAsNumber)}
              className="mt-1 block h-11 w-full cursor-pointer accent-emerald-400 [color-scheme:dark] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-default disabled:opacity-50"
            />
            <div aria-hidden="true" className="-mt-1 flex justify-between text-xs tabular-nums text-gray-400">
              <span>{eligibleWords.length ? 1 : 0}</span>
              <span>{eligibleWords.length}</span>
            </div>
            <div role="group" aria-label="Quick word counts" className="mt-4 grid grid-cols-5 gap-1.5 border-t border-gray-700 pt-4 sm:gap-2">
              {([5, 10, 20, 40, 'all'] as const).map((size) => (
                <button
                  key={size}
                  type="button"
                  aria-pressed={size === 'all' ? sessionSize === 'all' : sessionSize === size && size <= eligibleWords.length}
                  disabled={size === 'all' ? eligibleWords.length === 0 : size > eligibleWords.length}
                  onClick={() => setSessionSize(size)}
                  className="min-h-11 rounded-lg border border-gray-600 bg-gray-700/60 text-sm font-medium text-gray-200 transition-colors hover:bg-gray-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 disabled:opacity-40 aria-pressed:border-emerald-400 aria-pressed:bg-emerald-500/15 aria-pressed:text-emerald-200"
                >
                  {size === 'all' ? 'All' : size}
                </button>
              ))}
            </div>
          </div>

          {/* Start Button */}
          <button
            onClick={startSession}
            disabled={getSelectedFilterCount() === 0}
            className={`w-full mt-6 px-8 py-4 rounded-lg font-semibold transition-colors ${
              getSelectedFilterCount() > 0
                ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                : 'bg-gray-600 text-gray-400 cursor-not-allowed'
            }`}
          >
            {getSelectedFilterCount() > 0
              ? `Start Session (${effectiveSessionSize} ${effectiveSessionSize === 1 ? 'word' : 'words'})`
              : 'No words match this filter'}
          </button>
        </div>
      </div>
    );
  }

  if (sessionComplete) {
    const total = shuffledWords.length;
    const knownPct = total > 0 ? Math.round((sessionKnownCount / total) * 100) : 0;
    const problemPct = total > 0 ? Math.round((sessionProblemCount / total) * 100) : 0;

    return (
      <div className="space-y-6">
        <div className="relative bg-gray-800 rounded-xl p-5 sm:p-8 border border-gray-700 text-center">
          {quickRecallNotice}
          <div aria-hidden="true" className="session-celebration text-6xl mb-4">🎉</div>
          <p className="text-2xl font-bold text-white mb-2">Session Complete!</p>
          <p className="text-gray-400 mb-6">
            You've reviewed all {total}.
          </p>

          <SessionMastery reviews={masteryReviews.current} total={total} words={words} />

          {/* Summary: counts + percentages */}
          {(() => {
            // Some words might still be "problem" in your overall vocabulary even
            // if this session was answered 100% correctly (problem words need a
            // streak of correct answers before they become "known").
            const problemWordsStillTracked = remainingSessionProblems.length;
            const problemWordsStillTrackedPct =
              total > 0 ? Math.round((problemWordsStillTracked / total) * 100) : 0;

            return (
              <>
                <div className="mb-6 text-left max-w-sm mx-auto space-y-2">
                  <p className="text-emerald-400 font-medium">
                    {sessionKnownCount} known ({knownPct}%)
                  </p>
                  <p className="text-red-400 font-medium">
                    {sessionProblemCount} need more practice ({problemPct}%)
                  </p>
                  {problemWordsStillTracked > 0 && knownPct === 100 && (
                    <p className="text-amber-300 text-sm">
                      <span className="font-bold text-amber-200">{problemWordsStillTracked}</span> problem words
                      (<span className="font-bold text-amber-200">{problemWordsStillTrackedPct}%</span>)
                    </p>
                  )}
                </div>

                {/* Cool graph: stacked bar (known % | need-practice %) */}
                <div className="mb-8 max-w-md mx-auto">
                  <div className="h-8 rounded-full overflow-hidden flex bg-gray-700">
                    <div
                      className="h-full bg-emerald-500 transition-all duration-500"
                      style={{ width: `${knownPct}%` }}
                    />
                    <div
                      className="h-full bg-red-500 transition-all duration-500"
                      style={{ width: `${problemPct}%` }}
                    />
                  </div>
                  <div className="flex justify-between mt-2 text-sm text-gray-400">
                    <span className="flex items-center gap-2">
                      <span className="w-3 h-3 rounded-full bg-emerald-500" />
                      Known
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="w-3 h-3 rounded-full bg-red-500" />
                      Need practice
                    </span>
                  </div>
                </div>
              </>
            );
          })()}

          <div className="flex flex-col sm:flex-row sm:flex-wrap gap-3 sm:gap-4 justify-center">
              {(() => {
                const allWordsKnown = shuffledWords.every(word => word.status === 'known');
                const isUnlocked = knownPct === 100 && allWordsKnown;
                
                return (
                  <button
                    onClick={() => setTestSessionWords(shuffledWords)}
                    disabled={!isUnlocked}
                    className={`px-6 py-3 rounded-lg font-semibold transition-colors ${
                      isUnlocked
                        ? 'bg-blue-600 text-white hover:bg-blue-500'
                        : 'bg-gray-600 text-gray-400 cursor-not-allowed opacity-50'
                    }`}
                    title={!isUnlocked ? 'Achieve 100% score and mark all words as known to unlock Test Session' : 'Test your knowledge by writing sentences'}
                  >
                    <span className="inline-flex items-center gap-2">
                      {!isUnlocked && (
                        <img src="/lock.svg" alt="" className="w-5 h-5 opacity-90 shrink-0" aria-hidden />
                      )}
                      Test Session
                    </span>
                  </button>
                );
              })()}
            <button
              onClick={regenerateCurrentSession}
              className="px-6 py-3 bg-emerald-600 text-white rounded-lg font-semibold hover:bg-emerald-500 transition-colors"
            >
              Try Again
            </button>
            {allProblemWords.length > 0 && <button
              type="button"
              onClick={completeProblemWords}
              title="Practice all problem words in your vocabulary"
              className="px-6 py-3 bg-amber-500 text-gray-950 rounded-lg font-semibold hover:bg-amber-400 transition-colors"
            >
              Complete Problem ({allProblemWords.length})
            </button>}
          </div>
        </div>
      </div>
    );
  }

  const handleSpeakWord = () => {
    if (displayedWord) playSpeech(displayedWord.english);
  };

  const handleSpeakSentence = () => {
    const firstSentence = currentWord?.exampleSentences?.filter(Boolean)[0];
    if (firstSentence && !isSavingReview) playSpeech(firstSentence);
  };

  const toggleMute = () => {
    setIsMuted(!isMuted);
    if (isMuted && displayedWord) {
      playCardWord(displayedWord, displayedIndex);
    } else {
      speech.stop();
      setSpeechError(null);
    }
  };

  return (
    <div className="space-y-6">
      {speechError && <p role="status" className="text-sm text-amber-300">{speechError}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="flex items-center gap-2">
          {/* Word auto-speak: Mute/Unmute */}
          <button
            onClick={toggleMute}
            className={`p-2 rounded-lg transition-colors ${
              isMuted 
                ? 'bg-red-600/20 text-red-400 hover:bg-red-600/30' 
                : 'bg-emerald-600/20 text-emerald-400 hover:bg-emerald-600/30'
            }`}
            title={isMuted ? 'Unmute word auto-speak' : 'Mute word auto-speak'}
          >
            {isMuted ? (
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
              </svg>
            ) : (
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
              </svg>
            )}
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowInstructions((prev) => !prev)}
              className="w-9 h-9 rounded-full border border-gray-600 text-gray-300 hover:text-white hover:border-gray-500 hover:bg-gray-700 transition-colors"
              aria-label="Show controls help"
              title="Show controls help"
            >
              i
            </button>
            {showInstructions && (
              <div className="absolute right-0 mt-2 z-20 w-80 max-w-[85vw] rounded-xl border border-gray-600 bg-gray-800/95 shadow-lg p-3 text-sm text-gray-200">
                <p className="text-gray-300">
                  Shortcuts: ← I don't know · → I know · ↓ Flip card · Space Play sentence
                </p>
                <p className="mt-2 text-xs text-gray-400">
                  On phone/tablet: swipe left for "I don't know" or swipe right for "I know".
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Compact streak toast — floats above session, auto-dismisses */}
      {showStreakMessage && (
        <div
          role="status"
          className="fixed top-4 left-1/2 z-50 w-[min(22rem,calc(100vw-1.5rem))] animate-streak-toast"
        >
          <div className="flex items-center gap-2.5 rounded-full border border-orange-400/50 bg-gradient-to-r from-orange-500 to-amber-500 px-3.5 py-2 shadow-lg shadow-orange-900/30">
            <svg className="h-4 w-4 shrink-0 text-white" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M12 2c.4 2.2-.3 3.8-1.5 5.2C9.2 8.6 8 10.2 8 12.2c0 2.4 1.7 4.3 4 4.3s4-1.9 4-4.3c0-1.3-.4-2.4-1-3.4.9 1.1 1.5 2.4 1.5 4 0 3.3-2.5 5.8-5.5 5.8S5.5 15.8 5.5 12.5C5.5 8.8 8.2 6.2 12 2z" />
            </svg>
            <p className="min-w-0 flex-1 text-sm font-semibold text-white truncate">
              Daily streak done · {streak?.currentStreak || 1} day
              {streak?.currentStreak !== 1 ? 's' : ''}
            </p>
            <button
              type="button"
              onClick={() => setShowStreakMessage(false)}
              className="shrink-0 rounded-full p-1 text-white/90 hover:bg-white/15 hover:text-white transition-colors"
              aria-label="Dismiss streak message"
            >
              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* Progress */}
      <div className="flex items-center justify-between text-gray-400 mb-2">
        <span>
          Card {Math.min(displayedIndex + 1, shuffledWords.length)} of {shuffledWords.length}
        </span>
        <span className="text-sm">
          {displayedWord?.status === 'known' && (
            <span className="text-emerald-400">Known</span>
          )}
          {displayedWord?.status === 'problem' && (
            <span className="text-red-400">Problem</span>
          )}
          {displayedWord?.status === 'new' && (
            <span className="text-blue-400">New</span>
          )}
        </span>
      </div>

      {/* Progress Bar */}
      <div className="h-2 bg-gray-700 rounded-full overflow-hidden">
        <div
          className="h-full bg-emerald-500 transition-all duration-300"
          style={{ width: `${(Math.min(displayedIndex + 1, shuffledWords.length) / shuffledWords.length) * 100}%` }}
        />
      </div>

      {/* Flashcard: key so next word appears immediately (no flip animation on advance); flip animation only when revealing this card */}
      <div
        ref={cardRef}
        onClick={handleCardClick}
        onTouchStart={handleCardTouchStart}
        onTouchEnd={handleCardTouchEnd}
        onTouchCancel={handleCardTouchCancel}
        aria-busy={isSavingReview}
        className="relative h-[22rem] sm:h-80 cursor-pointer perspective-1000"
        style={{ touchAction: 'pan-y pinch-zoom' }}
      >
        {quickRecallNotice}
        {swipeFeedback && (
          <div
            key={swipeFeedback.id}
            role="status"
            className="flashcard-answer-feedback pointer-events-none absolute inset-x-0 top-5 z-20 flex justify-center"
          >
            <span className={`flex items-center gap-1.5 rounded-full border bg-gray-900 px-3 py-1.5 text-xs font-medium ${
              swipeFeedback.answer === 'known' ? 'border-emerald-400/40 text-emerald-400' : 'border-red-400/40 text-red-400'
            }`}>
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={swipeFeedback.answer === 'known' ? 'm5 12 4 4L19 6' : 'm6 6 12 12M6 18 18 6'} />
              </svg>
              {swipeFeedback.answer === 'known' ? 'I know' : "I don't know"}
            </span>
          </div>
        )}
        <div
          className="absolute left-5 top-5 z-10 pointer-events-none rounded-full border border-red-400/60 bg-red-500/20 px-3 py-1 text-red-200 text-sm font-semibold"
          style={{
            opacity: dontKnowOpacity,
            transform: `scale(${0.92 + dontKnowOpacity * 0.08})`,
            transition: 'opacity 120ms ease-out, transform 120ms ease-out',
          }}
        >
          I don't know
        </div>
        <div
          className="absolute right-5 top-5 z-10 pointer-events-none rounded-full border border-emerald-400/60 bg-emerald-500/20 px-3 py-1 text-emerald-200 text-sm font-semibold"
          style={{
            opacity: knowOpacity,
            transform: `scale(${0.92 + knowOpacity * 0.08})`,
            transition: 'opacity 120ms ease-out, transform 120ms ease-out',
          }}
        >
          I know
        </div>
        <div className="absolute inset-0" style={{ transform: swipeTransform, transition: 'none' }}>
          <div
            key={displayedIndex}
            className={`absolute inset-0 transition-transform duration-500 transform-style-preserve-3d ${
              displayedFlipped ? 'rotate-y-180' : ''
            }`}
            style={{
              transformStyle: 'preserve-3d',
              transform: displayedFlipped ? 'rotateY(180deg)' : 'rotateY(0deg)',
            }}
          >
          {/* Front */}
          <div
            className="absolute inset-0 h-full w-full bg-gradient-to-br from-gray-800 to-gray-900 rounded-2xl border border-gray-700 overflow-hidden backface-hidden"
            style={{
              backfaceVisibility: 'hidden',
              pointerEvents: displayedFlipped ? 'none' : 'auto',
            }}
          >
            <div className="relative flex h-full w-full flex-col">
              <button
                type="button"
                disabled={!displayedWord || displayedFlipped}
                tabIndex={displayedFlipped ? -1 : undefined}
                onClick={(event) => {
                  event.stopPropagation();
                  handleSpeakWord();
                }}
                onTouchStart={(event) => event.stopPropagation()}
                onTouchEnd={(event) => event.stopPropagation()}
                className="absolute bottom-3 right-3 z-10 grid h-11 w-11 place-items-center rounded-full bg-gray-800/80 text-gray-300 hover:bg-emerald-600 hover:text-white transition-colors"
                aria-label="Listen to word"
                title="Listen to word"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                </svg>
              </button>
              <div className="flex flex-1 items-center justify-center p-5 sm:p-6">
                <div className="text-center">
                  <p className="text-3xl sm:text-4xl font-bold text-white break-words mb-4">
                    {displayedWord?.english ?? 'Saving review...'}
                  </p>
                  <p className="text-gray-500 text-sm">{displayedWord ? 'Click to reveal' : 'Finishing session...'}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Back */}
          <div
            className="absolute inset-0 h-full w-full bg-gradient-to-br from-emerald-900/50 to-gray-900 rounded-2xl border border-emerald-500/30 overflow-hidden backface-hidden"
            style={{
              backfaceVisibility: 'hidden',
              transform: 'rotateY(180deg)',
              pointerEvents: displayedFlipped ? 'auto' : 'none',
            }}
          >
            <div className="relative flex h-full w-full flex-col">
              {/* Sentence auto-speak toggle — corner icon */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const next = !isSentenceAutoSpeak;
                  setIsSentenceAutoSpeak(next);
                  if (next) {
                    const sentence = displayedWord?.exampleSentences?.find(text => text?.trim());
                    if (sentence) playSpeech(sentence);
                  } else {
                    speech.stop();
                    setSpeechError(null);
                  }
                }}
                className={`absolute bottom-3 right-3 z-10 p-2 rounded-full transition-colors ${
                  isSentenceAutoSpeak
                    ? 'bg-amber-600/30 text-amber-400 hover:bg-amber-600/50'
                    : 'bg-gray-800/80 text-gray-300 hover:bg-amber-600 hover:text-white'
                }`}
                title={isSentenceAutoSpeak ? 'Turn off sentence auto-speak' : 'Turn on sentence auto-speak'}
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                </svg>
              </button>

              {/* Explain with AI — bottom-left icon when no English meaning */}
              {!displayedWord?.englishMeaning?.trim() && !isExplainingEnglish && (
                <button
                  type="button"
                  onClick={handleExplainWord}
                  onTouchEnd={(e) => e.stopPropagation()}
                  className="absolute bottom-3 left-3 z-10 p-2 rounded-full bg-gray-800/80 text-gray-300 hover:bg-amber-600 hover:text-white transition-colors"
                  title="Explain with AI"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                  </svg>
                </button>
              )}

              <div className="flex flex-1 flex-col items-center justify-center gap-4 sm:gap-5 w-full max-w-lg mx-auto p-5 sm:p-6 overflow-y-auto min-h-0">
              {/* 1. Arabic meanings — centered */}
              <div className="w-full text-center space-y-1.5">
                {displayedWord?.arabicMeanings.map((meaning, i) => (
                  <p key={i} className="text-xl sm:text-2xl font-bold text-white leading-relaxed">
                    <span dir="rtl" className="inline-block">
                      {meaning}
                    </span>
                  </p>
                ))}
              </div>

              {/* 2. Example sentences */}
              <div className="w-full text-center space-y-2">
                {(displayedWord?.exampleSentences ?? []).filter(Boolean).map((sent, i) => (
                  <p key={i} className="text-gray-300 text-base sm:text-lg italic leading-relaxed px-1">
                    &quot;{displayedWord?.english
                      ? highlightWordInSentence(sent, displayedWord.english)
                      : sent}&quot;
                  </p>
                ))}
                {(!displayedWord?.exampleSentences || displayedWord.exampleSentences.every(s => !s?.trim())) && (
                  <p className="text-gray-500 italic">—</p>
                )}
              </div>

              {/* 3. English meaning — shown when saved or while picking an AI explanation */}
              {(displayedWord?.englishMeaning?.trim() || isExplainingEnglish) && (
              <div
                className="w-full pt-4 border-t border-emerald-500/25"
                onClick={(e) => e.stopPropagation()}
              >
                {displayedWord?.englishMeaning?.trim() ? (
                  <p className="text-gray-200 text-sm sm:text-base leading-relaxed px-1 text-center">
                    {displayedWord.englishMeaning}
                  </p>
                ) : (
                  <div className="w-full">
                    {isExplainingLoading ? (
                      <div className="flex items-center justify-center py-4">
                        <svg className="animate-spin h-7 w-7 text-amber-500" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                        </svg>
                      </div>
                    ) : englishExplanationOptions.length > 0 ? (
                      <>
                        <p className="text-gray-400 text-xs uppercase tracking-wide mb-2 text-center">
                          Choose the explanation you understand best
                        </p>
                        <div className="space-y-2 mb-3">
                          {englishExplanationOptions.map((option, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedExplainIndex(i);
                              }}
                              className={`w-full text-left p-2.5 rounded-lg border transition-all flex items-center justify-between ${
                                selectedExplainIndex === i
                                  ? 'border-amber-500 bg-amber-500/20 text-white'
                                  : 'border-gray-600 bg-gray-800/50 text-gray-300 hover:border-gray-500'
                              }`}
                            >
                              <span className="text-sm">{option}</span>
                              {selectedExplainIndex === i && <span className="text-amber-400 ml-2">✓</span>}
                            </button>
                          ))}
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={handleCancelExplain}
                            className="flex-1 px-3 py-2 rounded-lg border border-gray-600 text-gray-300 hover:bg-gray-800 text-sm"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveEnglishMeaning}
                            disabled={selectedExplainIndex === null}
                            className="flex-1 px-3 py-2 rounded-lg bg-amber-600 text-white hover:bg-amber-500 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium"
                          >
                            Save
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="text-center space-y-3">
                        <p className="text-gray-400 text-sm">No explanations. Try again.</p>
                        <button
                          type="button"
                          onClick={handleExplainWord}
                          className="px-4 py-2 rounded-lg bg-amber-600 text-white hover:bg-amber-500 transition-colors text-sm font-medium"
                        >
                          Try again
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
              )}
              </div>
            </div>
          </div>
        </div>
      </div>
      </div>

      {reviewSaveError && <p role="alert" className="text-red-300 mb-3">{reviewSaveError}</p>}
      {/* Action Buttons */}
      <div className="flex flex-col sm:flex-row gap-3 sm:gap-4">
        <button
          disabled={isSavingReview}
          onClick={handleDontKnow}
          className="flex-1 px-6 py-4 bg-red-600 text-white rounded-lg font-semibold hover:bg-red-500 transition-colors"
        >
          I Don't Know
        </button>
        <button
          disabled={isSavingReview}
          onClick={handleKnow}
          className="flex-1 px-6 py-4 bg-emerald-600 text-white rounded-lg font-semibold hover:bg-emerald-500 transition-colors"
        >
          I Know
        </button>
      </div>
    </div>
  );
}
