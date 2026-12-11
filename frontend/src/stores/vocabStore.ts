import { newReviewId } from '../lib/reviewSubmission';
import { create } from 'zustand';
import axios from 'axios';
import type {
  AutoScheduleConfig,
  AutoScheduleRun,
  BackupScheduleConfig,
  BackupRunStatus,
  Word,
  WordSuggestion,
  StreakData,
  WordReviewEvent,
  ReadingArticle,
  ReadingFluencyEvaluation,
  ReadingArticleLength,
} from '../types';
import {
  getAllWords,
  getAutoScheduleConfig as dbGetAutoScheduleConfig,
  getAutoScheduleRuns as dbGetAutoScheduleRuns,
  getBackupScheduleConfig as dbGetBackupScheduleConfig,
  getStreakDailyGoal as dbGetStreakDailyGoal,
  getProblemStreakGoal as dbGetProblemStreakGoal,
  getWordsByStatus,
  addWord,
  saveReview,
  deleteWord,
  bulkAddWords,
  getWordStats,
  getStreakData,
  updateWordContent as dbUpdateWordContent,
  updateWordReviewCounts as dbUpdateWordReviewCounts,
  getReviewCountsByDateRange,
  getEarliestReviewDate,
  getWordReviewHistory as dbGetWordReviewHistory,
  saveAutoScheduleConfig as dbSaveAutoScheduleConfig,
  saveBackupScheduleConfig as dbSaveBackupScheduleConfig,
  saveStreakDailyGoal as dbSaveStreakDailyGoal,
  saveProblemStreakGoal as dbSaveProblemStreakGoal,
  setAutoScheduleActive as dbSetAutoScheduleActive,
  setBackupScheduleActive as dbSetBackupScheduleActive,
  runBackupNow as dbRunBackupNow,
} from '../db';

// Use relative URL since frontend is served from the same server as the API
const API_URL = '';
const MAX_READING_ARTICLE_WORDS = 120;

function applyLocalReviewUpdate(
  state: Pick<VocabState, 'words' | 'stats' | 'streak' | 'problemStreakGoal'>,
  id: string,
  result: 'known' | 'problem'
): Pick<VocabState, 'words' | 'stats' | 'streak'> {
  let didUpdate = false;
  const now = new Date();
  const nextWords = state.words.map((word) => {
    if (word.id !== id) return word;
    didUpdate = true;

    if (result === 'problem') {
      return {
        ...word,
        wrongCount: word.wrongCount + 1,
        status: 'problem' as const,
        streak: 0,
        interval: word.status === 'known'
          ? Math.max(1, Math.floor(word.interval / 2))
          : word.interval,
        lastReviewedAt: now,
      };
    }

    const nextCorrect = word.correctCount + 1;
    let nextStatus: Word['status'];
    let nextStreak: number;
    let nextInterval: number;

    if (word.status === 'new') {
      nextStatus = 'known';
      nextStreak = 0;
      nextInterval = 1;
    } else if (word.status === 'problem') {
      nextStreak = word.streak + 1;
      if (nextStreak >= state.problemStreakGoal) {
        nextStatus = 'known';
        nextStreak = 0;
        nextInterval = Math.max(1, word.interval);
      } else {
        nextStatus = 'problem';
        nextInterval = word.interval;
      }
    } else {
      nextStatus = 'known';
      nextStreak = 0;
      nextInterval = word.interval + 1;
    }

    return {
      ...word,
      correctCount: nextCorrect,
      status: nextStatus,
      streak: nextStreak,
      interval: nextInterval,
      lastReviewedAt: now,
    };
  });

  if (!didUpdate) {
    return state;
  }

  const previousWord = state.words.find((word) => word.id === id);
  const currentWord = nextWords.find((word) => word.id === id);
  const nextStats = { ...state.stats };

  if (previousWord && currentWord && previousWord.status !== currentWord.status) {
    const prevStatusKey = previousWord.status as 'new' | 'known' | 'problem';
    const nextStatusKey = currentWord.status as 'new' | 'known' | 'problem';
    nextStats[prevStatusKey] = Math.max(0, nextStats[prevStatusKey] - 1);
    nextStats[nextStatusKey] += 1;
  }

  let nextStreak = state.streak;
  if (state.streak) {
    const today = now.toISOString().slice(0, 10);
    const isSameDay = state.streak.reviewsDate === today;
    nextStreak = {
      ...state.streak,
      reviewsDate: today,
      reviewsToday: (isSameDay ? state.streak.reviewsToday : 0) + 1,
    };
  }

  return {
    words: nextWords,
    stats: nextStats,
    streak: nextStreak,
  };
}

interface VocabState {
  // Words
  tags: { name: string; lastUsedAt: string }[];
  loadTags: () => Promise<void>;
  setWordTags: (id: string, tags: string[]) => Promise<void>;
  words: Word[];
  problemWords: Word[];
  isLoading: boolean;
  error: string | null;

  // Suggestions from AI
  suggestions: WordSuggestion[];
  isSuggestingLoading: boolean;
  englishExplanationOptions: string[];
  isExplainingLoading: boolean;
  autoSchedule: AutoScheduleConfig | null;
  autoScheduleRuns: AutoScheduleRun[];
  backupSchedule: BackupScheduleConfig | null;
  backupDefaultDestinationPath: string;
  backupRunStatus: BackupRunStatus;
  streakDailyGoal: number;
  problemStreakGoal: number;

  // Stats
  stats: {
    total: number;
    known: number;
    problem: number;
    new: number;
  };
  streak: StreakData | null;
  reviewCounts: { date: string; count: number }[];

  // Actions
  loadWords: () => Promise<void>;
  loadProblemWords: () => Promise<void>;
  loadStats: () => Promise<void>;
  loadStreak: () => Promise<void>;
  loadReviewCounts: (startDate: string, endDate: string) => Promise<void>;
  getEarliestReviewDate: () => Promise<string | null>;
  
  generateWords: (count: number, topic?: string, level?: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2') => Promise<void>;
  suggestMeanings: (word: string) => Promise<void>;
  explainWord: (word: string) => Promise<void>;
  clearSuggestions: () => void;
  clearEnglishExplanation: () => void;
  loadAutoSchedule: () => Promise<void>;
  saveAutoSchedule: (payload: {
    prompt: string;
    count: number;
    cadence: 'daily' | 'weekly' | 'monthly';
    timezone: string;
    timeOfDay: string;
    dayOfWeek?: number;
    dayOfMonth?: number;
    active: boolean;
  }) => Promise<boolean>;
  setAutoScheduleActive: (active: boolean) => Promise<void>;
  loadAutoScheduleRuns: (limit?: number) => Promise<void>;
  loadBackupSchedule: () => Promise<void>;
  loadStreakDailyGoal: () => Promise<void>;
  saveStreakDailyGoal: (goal: number) => Promise<boolean>;
  loadProblemStreakGoal: () => Promise<void>;
  saveProblemStreakGoal: (goal: number) => Promise<boolean>;
  saveBackupSchedule: (payload: {
    cadence: 'daily' | 'weekly' | 'monthly';
    timezone: string;
    timeOfDay: string;
    dayOfWeek?: number;
    dayOfMonth?: number;
    destinationPath: string;
    active: boolean;
  }) => Promise<boolean>;
  setBackupScheduleActive: (active: boolean) => Promise<boolean>;
  runBackupNow: (destinationPath?: string) => Promise<{ ok: boolean; destination?: string; message?: string }>;
  
  saveWord: (
    english: string,
    arabicMeanings: string[],
    exampleSentences: string[],
    topic?: string,
    englishMeaning?: string,
    tags?: string[]
  ) => Promise<{ success: boolean; isDuplicate: boolean }>;
  
  markAsKnown: (id: string, reviewId?: string) => Promise<boolean>;
  markAsProblem: (id: string, reviewId?: string) => Promise<boolean>;
  markProblemAsKnown: (id: string, reviewId?: string) => Promise<boolean>;
  markProblemAsStillProblem: (id: string, reviewId?: string) => Promise<boolean>;
  removeWord: (id: string) => Promise<void>;
  updateWordContent: (
    id: string,
    arabicMeanings?: string[],
    exampleSentences?: string[],
    englishMeaning?: string | null
  ) => Promise<boolean>;
  importWords: (words: Array<{ english: string; arabicMeanings: string[]; exampleSentences: string[] }>) => Promise<{ added: number; skipped: number; skippedWords: string[] }>;
  updateWordReviewCounts: (id: string, correctCount: number, wrongCount: number) => Promise<void>;
  getWordReviewHistory: (wordId: string) => Promise<WordReviewEvent[]>;
  
  analyzeSentence: (words: Word[], sentence: string, targetWordId?: string, scenarioDescription?: string) => Promise<{
    detectedWords: string[];
    grammarFeedback: { isCorrect: boolean; issues: string[]; corrections: string };
    contextFeedback: { isAppropriate: boolean; issues: string[]; explanation: string };
    naturalnessFeedback: { isNatural: boolean; comment: string };
    scenarioFitFeedback?: { fitsScenario: boolean; comment: string };
    score: number;
    overallFeedback: string;
  }>;
  generateContextPrompt: (words: Word[]) => Promise<{ prompt: string; suggestedFocus?: string[]; context?: string }>;

  generateScenarios: (words: Word[], wordsPerScenario?: 1 | 2 | 3) => Promise<Array<{ scenarioId: string; description: string; wordIds: string[] }>>;
  generateReadingArticleFromWords: (
    words: Word[],
    length: ReadingArticleLength
  ) => Promise<{
    article: ReadingArticle;
    expectedWords: string[];
  }>;
  generateReadingArticleFromKnownWords: (length: ReadingArticleLength) => Promise<{
    article: ReadingArticle;
    expectedWords: string[];
  }>;
  evaluateReadingFluency: (
    audioBlob: Blob,
    articleText: string,
    expectedWords: string[],
    audioDurationSeconds?: number
  ) => Promise<ReadingFluencyEvaluation>;
}

export const useVocabStore = create<VocabState>((set, get) => ({
  tags: [],
  words: [],
  problemWords: [],
  isLoading: false,
  error: null,
  suggestions: [],
  isSuggestingLoading: false,
  englishExplanationOptions: [],
  isExplainingLoading: false,
  autoSchedule: null,
  autoScheduleRuns: [],
  backupSchedule: null,
  backupDefaultDestinationPath: 'gdrive:MyVocab backup/myvocab-backup.json',
  backupRunStatus: { lastRun: null, lastSuccess: null },
  streakDailyGoal: 20,
  problemStreakGoal: 3,
  stats: { total: 0, known: 0, problem: 0, new: 0 },
  streak: null,
  reviewCounts: [],

  loadTags: async () => {
    const response = await axios.get<{ tags: { name: string; lastUsedAt: string }[] }>('/api/data/tags');
    set({ tags: response.data.tags });
  },
  setWordTags: async (id, tags) => {
    await dbUpdateWordContent(id, { tags });
    await Promise.all([get().loadWords(), get().loadTags().catch(() => {})]);
  },
  loadWords: async () => {
    set({ isLoading: true, error: null });
    try {
      const words = await getAllWords();
      set({ words, isLoading: false });
    } catch (error) {
      set({ error: 'Failed to load words', isLoading: false });
    }
  },

  loadProblemWords: async () => {
    set({ isLoading: true, error: null });
    try {
      const problemWords = await getWordsByStatus('problem');
      set({ problemWords, isLoading: false });
    } catch (error) {
      set({ error: 'Failed to load problem words', isLoading: false });
    }
  },

  loadStats: async () => {
    try {
      const stats = await getWordStats();
      set({ stats });
    } catch (error) {
      console.error('Failed to load stats:', error);
    }
  },

  loadStreak: async () => {
    try {
      const streak = await getStreakData();
      set({ streak });
    } catch (error) {
      console.error('Failed to load streak:', error);
    }
  },

  loadReviewCounts: async (startDate, endDate) => {
    try {
      const reviewCounts = await getReviewCountsByDateRange(startDate, endDate);
      set({ reviewCounts });
    } catch (error) {
      console.error('Failed to load review counts:', error);
      set({ reviewCounts: [] });
    }
  },

  getEarliestReviewDate: async () => {
    try {
      return await getEarliestReviewDate();
    } catch (error) {
      console.error('Failed to get earliest review date:', error);
      return null;
    }
  },

  generateWords: async (count, topic, level) => {
    set({ isSuggestingLoading: true, error: null, suggestions: [] });
    try {
      const response = await axios.post(`${API_URL}/api/words/generate`, {
        count,
        topic: topic || undefined,
        level: level || 'B2',
      });
      set({ suggestions: response.data.words, isSuggestingLoading: false });
    } catch (error) {
      set({ error: 'Failed to generate words', isSuggestingLoading: false });
    }
  },

  suggestMeanings: async (word) => {
    set({ isSuggestingLoading: true, error: null, suggestions: [] });
    try {
      const response = await axios.post(`${API_URL}/api/words/suggest`, { word });
      set({ suggestions: [response.data.suggestion], isSuggestingLoading: false });
    } catch (error) {
      set({ error: 'Failed to get suggestions', isSuggestingLoading: false });
    }
  },

  explainWord: async (word) => {
    set({ isExplainingLoading: true, error: null, englishExplanationOptions: [] });
    try {
      const response = await axios.post<{ options: string[] }>(`${API_URL}/api/words/explain`, { word });
      set({ englishExplanationOptions: response.data.options ?? [], isExplainingLoading: false });
    } catch (error) {
      set({ error: 'Failed to explain word', isExplainingLoading: false });
    }
  },

  clearSuggestions: () => {
    set({ suggestions: [], error: null });
  },

  clearEnglishExplanation: () => {
    set({ englishExplanationOptions: [], error: null });
  },

  loadAutoSchedule: async () => {
    try {
      const autoSchedule = await dbGetAutoScheduleConfig();
      set({ autoSchedule });
    } catch (error) {
      console.error('Failed to load auto schedule:', error);
      set({ error: 'Failed to load auto schedule' });
    }
  },

  saveAutoSchedule: async (payload) => {
    try {
      const autoSchedule = await dbSaveAutoScheduleConfig(payload);
      set({ autoSchedule, error: null });
      await Promise.allSettled([get().loadAutoScheduleRuns(10), get().loadWords(), get().loadStats()]);
      return true;
    } catch (error) {
      console.error('Failed to save auto schedule:', error);
      set({ error: 'Failed to save auto schedule' });
      return false;
    }
  },

  setAutoScheduleActive: async (active) => {
    try {
      const autoSchedule = await dbSetAutoScheduleActive(active);
      set({ autoSchedule, error: null });
    } catch (error) {
      console.error('Failed to update auto schedule state:', error);
      set({ error: 'Failed to update auto schedule state' });
    }
  },

  loadAutoScheduleRuns: async (limit = 20) => {
    try {
      const autoScheduleRuns = await dbGetAutoScheduleRuns(limit);
      set({ autoScheduleRuns });
    } catch (error) {
      console.error('Failed to load auto schedule runs:', error);
      set({ autoScheduleRuns: [] });
    }
  },

  loadBackupSchedule: async () => {
    try {
      const { schedule, defaultDestinationPath, backupRunStatus } = await dbGetBackupScheduleConfig();
      set({ backupSchedule: schedule, backupDefaultDestinationPath: defaultDestinationPath, backupRunStatus, error: null });
    } catch (error) {
      console.error('Failed to load backup schedule:', error);
      set({ error: 'Failed to load backup schedule' });
    }
  },

  loadStreakDailyGoal: async () => {
    try {
      const streakDailyGoal = await dbGetStreakDailyGoal();
      set({ streakDailyGoal, error: null });
    } catch (error) {
      console.error('Failed to load streak daily goal:', error);
      set({ error: 'Failed to load streak daily goal' });
    }
  },

  saveStreakDailyGoal: async (goal) => {
    try {
      const streakDailyGoal = await dbSaveStreakDailyGoal(goal);
      set({ streakDailyGoal, error: null });
      return true;
    } catch (error) {
      console.error('Failed to save streak daily goal:', error);
      set({ error: 'Failed to save streak daily goal' });
      return false;
    }
  },

  loadProblemStreakGoal: async () => {
    try {
      const problemStreakGoal = await dbGetProblemStreakGoal();
      set({ problemStreakGoal, error: null });
    } catch (error) {
      console.error('Failed to load problem streak goal:', error);
      set({ error: 'Failed to load problem streak goal' });
    }
  },

  saveProblemStreakGoal: async (goal) => {
    try {
      const problemStreakGoal = await dbSaveProblemStreakGoal(goal);
      set({ problemStreakGoal, error: null });
      return true;
    } catch (error) {
      console.error('Failed to save problem streak goal:', error);
      set({ error: 'Failed to save problem streak goal' });
      return false;
    }
  },

  saveBackupSchedule: async (payload) => {
    try {
      const backupSchedule = await dbSaveBackupScheduleConfig(payload);
      set({ backupSchedule, error: null });
      return true;
    } catch (error) {
      console.error('Failed to save backup schedule:', error);
      set({ error: 'Failed to save backup schedule' });
      return false;
    }
  },

  setBackupScheduleActive: async (active) => {
    try {
      const backupSchedule = await dbSetBackupScheduleActive(active);
      set({ backupSchedule, error: null });
      return true;
    } catch (error) {
      console.error('Failed to update backup schedule state:', error);
      set({ error: 'Failed to update backup schedule state' });
      return false;
    }
  },

  runBackupNow: async (destinationPath) => {
    try {
      const result = await dbRunBackupNow(destinationPath);
      await get().loadBackupSchedule();
      set({ error: null });
      return { ok: true, destination: result.destination };
    } catch (error) {
      await get().loadBackupSchedule();
      console.error('Failed to run backup:', error);
      const message =
        axios.isAxiosError(error) && typeof error.response?.data?.message === 'string'
          ? error.response.data.message
          : 'Failed to run backup';
      set({ error: message });
      return { ok: false, message };
    }
  },

  saveWord: async (english, arabicMeanings, exampleSentences, topic, englishMeaning, tags) => {
    try {
      const trimmedMeaning = englishMeaning?.trim();
      const result = await addWord({
        english,
        arabicMeanings,
        exampleSentences,
        topic,
        englishMeaning: trimmedMeaning || undefined,
        tags,
      });
      
      if (result.isDuplicate) {
        set({ error: `Word "${english}" already exists in your vocabulary` });
        return { success: false, isDuplicate: true };
      }
      
      await get().loadTags().catch(() => {});
      await get().loadWords();
      await get().loadStats();
      await get().loadStreak();
      set({ error: null });
      return { success: true, isDuplicate: false };
    } catch (error) {
      set({ error: 'Failed to save word' });
      return { success: false, isDuplicate: false };
    }
  },

  markAsKnown: async (id, reviewId = newReviewId()) => {
    try {
      const streak = await saveReview(id, 'known', reviewId);
      set((state) => ({ ...applyLocalReviewUpdate(state, id, 'known'), streak, error: null }));
      return true;
    } catch {
      set({ error: 'Review could not be confirmed. Please retry before continuing.' });
      return false;
    }
  },
  markAsProblem: async (id, reviewId = newReviewId()) => {
    try {
      const streak = await saveReview(id, 'problem', reviewId);
      set((state) => ({ ...applyLocalReviewUpdate(state, id, 'problem'), streak, error: null }));
      return true;
    } catch {
      set({ error: 'Review could not be confirmed. Please retry before continuing.' });
      return false;
    }
  },
  markProblemAsKnown: async (id, reviewId) => {
    const saved = await get().markAsKnown(id, reviewId);
    if (saved) await get().loadProblemWords();
    return saved;
  },
  markProblemAsStillProblem: async (id, reviewId) => {
    const saved = await get().markAsProblem(id, reviewId);
    if (saved) await get().loadProblemWords();
    return saved;
  },
  removeWord: async (id) => {
    try {
      await deleteWord(id);
      await get().loadWords();
      await get().loadProblemWords();
      await get().loadStats();
    } catch (error) {
      set({ error: 'Failed to delete word' });
    }
  },

  updateWordReviewCounts: async (id, correctCount, wrongCount) => {
    try {
      await dbUpdateWordReviewCounts(id, correctCount, wrongCount);
      await get().loadWords();
      await get().loadStats();
    } catch (error) {
      set({ error: 'Failed to update review counts' });
    }
  },

  updateWordContent: async (id, arabicMeanings, exampleSentences, englishMeaning) => {
    try {
      const updates: {
        arabicMeanings?: string[];
        exampleSentences?: string[];
        englishMeaning?: string | null;
      } = {};
      if (arabicMeanings !== undefined) updates.arabicMeanings = arabicMeanings;
      if (exampleSentences !== undefined) updates.exampleSentences = exampleSentences;
      if (englishMeaning !== undefined) updates.englishMeaning = englishMeaning;
      await dbUpdateWordContent(id, updates);
      await get().loadWords();
      await get().loadProblemWords();
      return true;
    } catch (error) {
      set({ error: 'Failed to update word' });
      return false;
    }
  },

  importWords: async (words) => {
    try {
      const result = await bulkAddWords(words);
      await get().loadWords();
      await get().loadStats();
      return result;
    } catch (error) {
      set({ error: 'Failed to import words' });
      return { added: 0, skipped: 0, skippedWords: [] };
    }
  },

  getWordReviewHistory: async (wordId) => {
    try {
      return await dbGetWordReviewHistory(wordId);
    } catch (error) {
      console.error('Failed to load review history:', error);
      return [];
    }
  },

  analyzeSentence: async (words, sentence, targetWordId, scenarioDescription) => {
    try {
      const response = await axios.post(`${API_URL}/api/words/test/feedback`, {
        words: words.map(w => ({
          id: w.id,
          english: w.english,
          arabicMeanings: w.arabicMeanings,
          exampleSentence: (w.exampleSentences && w.exampleSentences[0]) || '',
        })),
        sentence,
        targetWordId,
        scenarioDescription,
      });
      return response.data.feedback;
    } catch (error) {
      console.error('Error analyzing sentence:', error);
      throw new Error('Failed to analyze sentence');
    }
  },

  generateContextPrompt: async (words) => {
    try {
      const response = await axios.post(`${API_URL}/api/words/test/prompt`, {
        words: words.map(w => ({
          english: w.english,
          arabicMeanings: w.arabicMeanings,
          exampleSentence: (w.exampleSentences && w.exampleSentences[0]) || '',
        })),
      });
      return response.data.prompt;
    } catch (error) {
      console.error('Error generating context prompt:', error);
      throw new Error('Failed to generate context prompt');
    }
  },

  generateScenarios: async (words, wordsPerScenario = 2) => {
    try {
      const response = await axios.post(`${API_URL}/api/words/test/scenarios`, {
        words: words.map(w => ({
          id: w.id,
          english: w.english,
          arabicMeanings: w.arabicMeanings,
          exampleSentence: (w.exampleSentences && w.exampleSentences[0]) || '',
        })),
        wordsPerScenario,
      });
      return response.data.scenarios ?? [];
    } catch (error) {
      console.error('Error generating scenarios:', error);
      throw new Error('Failed to generate scenarios');
    }
  },

  generateReadingArticleFromWords: async (words, length) => {
    try {
      if (words.length === 0) {
        throw new Error('No words available to build a reading article.');
      }

      // Avoid oversized payloads and overly long prompts for article generation.
      const wordsForArticle = words.slice(0, MAX_READING_ARTICLE_WORDS);

      const maxWordsByLength: Record<ReadingArticleLength, 80 | 140 | 200> = {
        short: 80,
        medium: 140,
        large: 200,
      };

      const response = await axios.post(`${API_URL}/api/words/reading/article`, {
        words: wordsForArticle.map((w) => ({
          id: w.id,
          english: w.english,
          arabicMeanings: w.arabicMeanings,
          exampleSentence: (w.exampleSentences && w.exampleSentences[0]) || '',
        })),
        maxWords: maxWordsByLength[length],
      });

      const article = response.data.article as ReadingArticle;
      const usedWordsFromIds = wordsForArticle
        .filter((w) => article.usedWordIds.includes(w.id))
        .map((w) => w.english);
      const expectedWords =
        usedWordsFromIds.length > 0
          ? usedWordsFromIds
          : wordsForArticle.map((w) => w.english);

      return {
        article,
        expectedWords,
      };
    } catch (error) {
      console.error('Error generating reading article:', error);
      throw new Error('Failed to generate reading article');
    }
  },

  generateReadingArticleFromKnownWords: async (length) => {
    try {
      if (get().words.length === 0) {
        await get().loadWords();
      }

      const knownWords = get().words.filter((w) => w.status === 'known');
      if (knownWords.length === 0) {
        throw new Error('No known words available. Mark words as known first.');
      }

      return await get().generateReadingArticleFromWords(knownWords, length);
    } catch (error) {
      console.error('Error generating reading article:', error);
      throw new Error('Failed to generate reading article');
    }
  },

  evaluateReadingFluency: async (
    audioBlob,
    articleText,
    expectedWords,
    audioDurationSeconds
  ) => {
    try {
      const formData = new FormData();
      formData.append('audio', audioBlob, 'reading-audio.webm');
      formData.append('articleText', articleText);
      formData.append('expectedWords', JSON.stringify(expectedWords));
      if (typeof audioDurationSeconds === 'number' && Number.isFinite(audioDurationSeconds)) {
        formData.append('audioDurationSeconds', String(audioDurationSeconds));
      }

      const response = await axios.post(`${API_URL}/api/words/reading/evaluate`, formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });

      return response.data.evaluation as ReadingFluencyEvaluation;
    } catch (error) {
      console.error('Error evaluating reading fluency:', error);
      throw new Error('Failed to evaluate reading fluency');
    }
  },
}));
