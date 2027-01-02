import type { MasteryReview } from "../lib/wordMastery";
import type { ReadingInboxEntry } from '../lib/readingInbox';
import { DEFAULT_QUICK_RECALL_SECONDS, QUICK_RECALL_SECONDS, type QuickRecallSeconds } from '../lib/quickRecall';
import type { PendingReview } from '../lib/reviewSubmission';
import axios from 'axios';
import Dexie from 'dexie';
import type {
  AutoScheduleConfig,
  AutoScheduleRun,
  BackupScheduleConfig,
  BackupRunStatus,
  GrammarProgress,
  RiskWord,
  StreakData,
  Word,
  WordReviewEvent,
} from '../types';

export interface DailyReviewCount {
  date: string; // YYYY-MM-DD
  count: number;
}

export type FlashcardSessionFilterType = 'all' | 'new' | 'problem' | 'risk' | 'date';

export interface FlashcardSessionSnapshot {
  masteryReviews?: MasteryReview[];
  wordIds: string[];
  currentIndex: number;
  filterType: FlashcardSessionFilterType;
  dateRange: number;
  savedAt: string;
  knownCount: number;
  problemCount: number;
}

export type AppStateKey =
  | 'flashcards:last_completed_session'
  | 'flashcards:active_session'
  | 'flashcards:session_size'
  | 'flashcards:quick_recall_seconds'
  | 'risk:completed_date'
  | 'streak:daily_goal'
  | 'problem:streak_goal';

export const MIN_STREAK_DAILY_GOAL = 20;
export const DEFAULT_STREAK_DAILY_GOAL = 20;
export const MIN_PROBLEM_STREAK_GOAL = 0;
export const DEFAULT_PROBLEM_STREAK_GOAL = 3;
export const MAX_PROBLEM_STREAK_GOAL = 10;

function normalizeStreakDailyGoal(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_STREAK_DAILY_GOAL;
  }
  return Math.max(MIN_STREAK_DAILY_GOAL, Math.floor(value));
}

function normalizeProblemStreakGoal(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_PROBLEM_STREAK_GOAL;
  }
  return Math.min(MAX_PROBLEM_STREAK_GOAL, Math.max(MIN_PROBLEM_STREAK_GOAL, Math.floor(value)));
}

const API_URL = '';

export async function wordExists(english: string): Promise<boolean> {
  const res = await axios.get<{ exists: boolean }>(`${API_URL}/api/data/words/exists`, {
    params: { english },
  });
  return res.data.exists;
}

export async function addWord(word: Omit<Word, 'id' | 'createdAt' | 'wrongCount' | 'correctCount' | 'status' | 'streak' | 'interval'>): Promise<{ id: string | null; isDuplicate: boolean }> {
  const res = await axios.post<{ id: string | null; isDuplicate: boolean }>(`${API_URL}/api/data/words`, {
    english: word.english,
    arabicMeanings: word.arabicMeanings,
    exampleSentences: word.exampleSentences,
    englishMeaning: word.englishMeaning,
    topic: word.topic,
    tags: word.tags,
  });
  return res.data;
}

export async function getAllWords(): Promise<Word[]> {
  const res = await axios.get<{ words: Word[] }>(`${API_URL}/api/data/words`);
  return res.data.words;
}

export async function getWordsByStatus(status: Word['status']): Promise<Word[]> {
  const res = await axios.get<{ words: Word[] }>(`${API_URL}/api/data/words/status/${status}`);
  return res.data.words;
}

/** Min days since last review to consider a known word "at risk" of being forgotten */
export async function getRiskWords(): Promise<RiskWord[]> {
  const res = await axios.get<{ words: RiskWord[] }>(`${API_URL}/api/data/words/risk`);
  return res.data.words;
}

export async function refreshWordIntervals(): Promise<{ updated: number; distribution: Record<number, number> }> {
  const res = await axios.post<{ updated: number; distribution: Record<number, number> }>(
    `${API_URL}/api/data/words/refresh-intervals`
  );
  return res.data;
}

export interface SavedReview {
  streak: StreakData;
  word: Word;
  quickRecallInterval?: number;
}

export async function saveReview({ wordId, result, id: reviewId, recallMs }: PendingReview): Promise<SavedReview> {
  const response = await axios.post<SavedReview>('/api/data/words/' + wordId + '/review', { result, reviewId, recallMs });
  return response.data;
}

/**
 * Manually update a word's review counts.
 * Used from the UI when the user edits the Known / Didn't Know counters.
 */
export async function updateWordReviewCounts(id: string, correctCount: number, wrongCount: number): Promise<void> {
  await axios.patch(`${API_URL}/api/data/words/${id}/review-counts`, { correctCount, wrongCount });
}

export async function getWordReviewHistory(wordId: string): Promise<WordReviewEvent[]> {
  const res = await axios.get<{ events: WordReviewEvent[] }>(`${API_URL}/api/data/words/${wordId}/reviews`);
  return res.data.events;
}

export async function updateWordContent(
  id: string,
  updates: { arabicMeanings?: string[]; exampleSentences?: string[]; englishMeaning?: string | null; tags?: string[] }
): Promise<void> {
  await axios.patch(`${API_URL}/api/data/words/${id}/content`, updates);
}

export async function deleteWord(id: string): Promise<void> {
  await axios.delete(`${API_URL}/api/data/words/${id}`);
}

export async function bulkAddWords(words: Array<{
  english: string;
  arabicMeanings: string[];
  exampleSentences: string[];
}>): Promise<{ added: number; skipped: number; skippedWords: string[] }> {
  const res = await axios.post<{ added: number; skipped: number; skippedWords: string[] }>(
    `${API_URL}/api/data/words/import`,
    words
  );
  return res.data;
}

export async function importJsonWords(words: unknown[]): Promise<{ added: number; skipped: number }> {
  try {
    const res = await axios.post<{ added: number; skipped: number }>(`${API_URL}/api/data/words/import-json`, words);
    return res.data;
  } catch (error) {
    if (axios.isAxiosError<{ error?: string }>(error)) {
      if (error.response?.status === 413) throw new Error('The JSON file is too large. Upload a file up to 5 MB.');
      const message = error.response?.data?.error;
      if (typeof message === 'string') throw new Error(message);
    }
    throw new Error('Could not import the JSON file. Check your connection and try again.');
  }
}

export type WordImportHistory = Record<'undo' | 'redo', number | null>;

export async function getWordImportHistory(): Promise<WordImportHistory> {
  const response = await axios.get<WordImportHistory>(`${API_URL}/api/data/words/import-history`);
  return response.data;
}

export async function changeWordImportHistory(action: keyof WordImportHistory, id: number): Promise<number> {
  try {
    const response = await axios.post<{ count: number }>(`${API_URL}/api/data/words/import-history`, { action, id });
    return response.data.count;
  } catch (error) {
    const message = axios.isAxiosError<{ error?: string }>(error) ? error.response?.data?.error : undefined;
    throw new Error(typeof message === 'string' ? message : 'Could not update import history. Try again.');
  }
}

export async function getWordStats(): Promise<{
  total: number;
  known: number;
  problem: number;
  new: number;
}> {
  const res = await axios.get<{ total: number; known: number; problem: number; new: number }>(`${API_URL}/api/data/words/stats`);
  return res.data;
}

// Streak operations
export async function getStreakData(): Promise<StreakData> {
  const res = await axios.get<StreakData>(`${API_URL}/api/data/streak`);
  return res.data;
}

export async function updateStreak(): Promise<StreakData> {
  const res = await axios.post<StreakData>(`${API_URL}/api/data/streak/increment`);
  return res.data;
}

export async function getReviewCountsByDateRange(
  startDate: string,
  endDate: string,
  signal?: AbortSignal,
): Promise<{ date: string; count: number }[]> {
  const res = await axios.get<{ counts: { date: string; count: number }[] }>(`${API_URL}/api/data/reviews/counts`, {
    params: { startDate, endDate },
    signal,
  });
  return res.data.counts;
}

export async function getEarliestReviewDate(signal?: AbortSignal): Promise<string | null> {
  const res = await axios.get<{ date: string | null }>(`${API_URL}/api/data/reviews/earliest`, { signal });
  return res.data.date;
}

export async function getNewWordsLearned(
  startDate: string,
  endDate: string,
  signal: AbortSignal
): Promise<DailyReviewCount[]> {
  const res = await axios.get<{ counts: DailyReviewCount[] }>(`${API_URL}/api/data/reviews/new-words-learned`, {
    params: { startDate, endDate },
    signal,
  });
  return res.data.counts;
}

export async function getFlashcardsLastCompletedSession(): Promise<FlashcardSessionSnapshot | null> {
  const res = await axios.get<{ session: FlashcardSessionSnapshot | null }>(
    `${API_URL}/api/data/flashcards/last-completed-session`
  );
  return res.data.session;
}

export async function saveFlashcardsLastCompletedSession(session: FlashcardSessionSnapshot): Promise<void> {
  await axios.put(`${API_URL}/api/data/flashcards/last-completed-session`, session);
}

export async function getAppState<T>(key: AppStateKey): Promise<T | null> {
  const res = await axios.get<{ value: T | null }>(`${API_URL}/api/data/app-state/${key}`);
  return res.data.value;
}

export async function setAppState<T>(key: AppStateKey, value: T): Promise<void> {
  await axios.put(`${API_URL}/api/data/app-state/${key}`, { value });
}

export async function getFlashcardsActiveSession(): Promise<FlashcardSessionSnapshot | null> {
  return getAppState<FlashcardSessionSnapshot>('flashcards:active_session');
}

export async function saveFlashcardsActiveSession(session: FlashcardSessionSnapshot | null): Promise<void> {
  await setAppState('flashcards:active_session', session);
}

export type FlashcardsSessionSize = number | 'all';

export async function getFlashcardsSessionSize(): Promise<FlashcardsSessionSize | null> {
  return getAppState<FlashcardsSessionSize>('flashcards:session_size');
}

export async function saveFlashcardsSessionSize(size: FlashcardsSessionSize): Promise<void> {
  await setAppState('flashcards:session_size', size);
}

export async function getQuickRecallSeconds(): Promise<QuickRecallSeconds> {
  const value = await getAppState<number>('flashcards:quick_recall_seconds');
  return QUICK_RECALL_SECONDS.find(seconds => seconds === value) ?? DEFAULT_QUICK_RECALL_SECONDS;
}

export async function saveQuickRecallSeconds(seconds: QuickRecallSeconds): Promise<void> {
  await setAppState('flashcards:quick_recall_seconds', seconds);
}

export async function getRiskSessionCompletedDate(): Promise<string | null> {
  return getAppState<string>('risk:completed_date');
}

export async function saveRiskSessionCompletedDate(date: string): Promise<void> {
  await setAppState('risk:completed_date', date);
}

export async function getStreakDailyGoal(): Promise<number> {
  const value = await getAppState<number>('streak:daily_goal');
  return normalizeStreakDailyGoal(value);
}

export async function saveStreakDailyGoal(goal: number): Promise<number> {
  const normalized = normalizeStreakDailyGoal(goal);
  await setAppState('streak:daily_goal', normalized);
  return normalized;
}

export async function getProblemStreakGoal(): Promise<number> {
  const value = await getAppState<number>('problem:streak_goal');
  return normalizeProblemStreakGoal(value);
}

export async function saveProblemStreakGoal(goal: number): Promise<number> {
  const normalized = normalizeProblemStreakGoal(goal);
  await setAppState('problem:streak_goal', normalized);
  return normalized;
}

export async function getAutoScheduleConfig(): Promise<AutoScheduleConfig | null> {
  const res = await axios.get<{ schedule: AutoScheduleConfig | null }>(`${API_URL}/api/words/auto-schedule`);
  return res.data.schedule;
}

export async function saveAutoScheduleConfig(payload: {
  prompt: string;
  count: number;
  cadence: 'daily' | 'weekly' | 'monthly';
  timezone: string;
  timeOfDay: string;
  dayOfWeek?: number;
  dayOfMonth?: number;
  active: boolean;
}): Promise<AutoScheduleConfig> {
  const res = await axios.post<{ schedule: AutoScheduleConfig }>(`${API_URL}/api/words/auto-schedule`, payload);
  return res.data.schedule;
}

export async function setAutoScheduleActive(active: boolean): Promise<AutoScheduleConfig> {
  const res = await axios.post<{ schedule: AutoScheduleConfig }>(`${API_URL}/api/words/auto-schedule/pause`, { active });
  return res.data.schedule;
}

export async function getAutoScheduleRuns(limit = 20): Promise<AutoScheduleRun[]> {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const res = await axios.get<{ runs: AutoScheduleRun[] }>(`${API_URL}/api/words/auto-schedule/runs`, {
    params: { limit: safeLimit },
  });
  return res.data.runs;
}

export async function getBackupScheduleConfig(): Promise<{
  schedule: BackupScheduleConfig | null;
  defaultDestinationPath: string;
  backupRunStatus: BackupRunStatus;
}> {
  const res = await axios.get<{
    schedule: BackupScheduleConfig | null;
    defaultDestinationPath: string;
    backupRunStatus: BackupRunStatus;
  }>(`${API_URL}/api/data/backup/schedule`);
  return {
    schedule: res.data.schedule,
    defaultDestinationPath: res.data.defaultDestinationPath,
    backupRunStatus: res.data.backupRunStatus ?? { lastRun: null, lastSuccess: null },
  };
}

export async function saveBackupScheduleConfig(payload: {
  cadence: 'daily' | 'weekly' | 'monthly';
  timezone: string;
  timeOfDay: string;
  dayOfWeek?: number;
  dayOfMonth?: number;
  destinationPath: string;
  active: boolean;
}): Promise<BackupScheduleConfig> {
  const res = await axios.post<{ schedule: BackupScheduleConfig }>(`${API_URL}/api/data/backup/schedule`, payload);
  return res.data.schedule;
}

export async function setBackupScheduleActive(active: boolean): Promise<BackupScheduleConfig> {
  const res = await axios.post<{ schedule: BackupScheduleConfig }>(`${API_URL}/api/data/backup/schedule/pause`, { active });
  return res.data.schedule;
}

export async function runBackupNow(destinationPath?: string): Promise<{ destination: string; completedAt: string }> {
  const res = await axios.post<{ ok: boolean; destination: string; completedAt: string }>(
    `${API_URL}/api/data/backup/run`,
    destinationPath ? { destinationPath } : {}
  );
  return { destination: res.data.destination, completedAt: res.data.completedAt };
}

// Grammar progress operations
export async function getAllGrammarProgress(): Promise<GrammarProgress[]> {
  const res = await axios.get<{ items: GrammarProgress[] }>(`${API_URL}/api/data/grammar/progress`);
  return res.data.items;
}

export async function getGrammarProgressForSkill(skillId: string): Promise<GrammarProgress | undefined> {
  const items = await getAllGrammarProgress();
  return items.find((item) => item.skillId === skillId);
}

export async function saveGrammarProgress(progress: GrammarProgress): Promise<void> {
  await axios.put(`${API_URL}/api/data/grammar/progress/${progress.skillId}`, progress);
}

export async function resetGrammarProgressForSkill(skillId: string): Promise<void> {
  await axios.delete(`${API_URL}/api/data/grammar/progress/${skillId}`);
}

export interface BackupPayloadV1 {
  schemaVersion: 1;
  exportedAt: string;
  tags?: { name: string; lastUsedAt: string }[];
  words: Word[];
  wordReviewEvents: WordReviewEvent[];
  streakData: StreakData[];
  dailyReviewCounts: DailyReviewCount[];
  grammarProgress: GrammarProgress[];
  readingInbox?: ReadingInboxEntry[];
}

export async function exportFullBackup(): Promise<BackupPayloadV1> {
  const res = await axios.get<BackupPayloadV1>(`${API_URL}/api/data/backup/export`);
  return res.data;
}

export async function importFullBackup(payload: BackupPayloadV1): Promise<{
  imported: {
    words: number;
    wordReviewEvents: number;
    streakData: number;
    dailyReviewCounts: number;
    grammarProgress: number;
  };
}> {
  const res = await axios.post<{
    imported: {
      words: number;
      wordReviewEvents: number;
      streakData: number;
      dailyReviewCounts: number;
      grammarProgress: number;
    };
  }>(`${API_URL}/api/data/backup/import`, payload);
  return res.data;
}

const legacyDb = new Dexie('MyVocabDB');
legacyDb.version(6).stores({
  words: 'id, english, status, createdAt',
  streakData: 'id',
  dailyReviewCounts: 'date',
  wordReviewEvents: 'id, wordId, createdAt',
  grammarProgress: 'skillId, levelId',
});

function toDateOrNow(input: unknown): Date {
  if (input instanceof Date) return input;
  if (typeof input === 'string' && input) {
    const parsed = new Date(input);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

export async function exportLegacyIndexedDbBackup(): Promise<BackupPayloadV1 | null> {
  const wordsTable = legacyDb.table('words');
  const streakTable = legacyDb.table('streakData');
  const dailyTable = legacyDb.table('dailyReviewCounts');
  const eventsTable = legacyDb.table('wordReviewEvents');
  const grammarTable = legacyDb.table('grammarProgress');

  const [wordsRaw, streakRaw, dailyRaw, eventsRaw, grammarRaw] = await Promise.all([
    wordsTable.toArray(),
    streakTable.toArray(),
    dailyTable.toArray(),
    eventsTable.toArray(),
    grammarTable.toArray(),
  ]);

  if (
    wordsRaw.length === 0 &&
    streakRaw.length === 0 &&
    dailyRaw.length === 0 &&
    eventsRaw.length === 0 &&
    grammarRaw.length === 0
  ) {
    return null;
  }

  const words: Word[] = wordsRaw.map((w: Record<string, unknown>) => ({
    id: String(w.id),
    english: String(w.english ?? ''),
    arabicMeanings: Array.isArray(w.arabicMeanings) ? (w.arabicMeanings as string[]) : [],
    exampleSentences: Array.isArray(w.exampleSentences) && w.exampleSentences.length > 0
      ? (w.exampleSentences as string[])
      : typeof w.exampleSentence === 'string' && w.exampleSentence.trim()
        ? [String(w.exampleSentence)]
        : [''],
    topic: typeof w.topic === 'string' ? w.topic : undefined,
    status: (w.status as Word['status']) ?? 'new',
    wrongCount: Number(w.wrongCount ?? 0),
    correctCount: Number(w.correctCount ?? 0),
    streak: Number(w.streak ?? 0),
    interval: Number(w.interval ?? 0),
    createdAt: toDateOrNow(w.createdAt),
    lastReviewedAt: w.lastReviewedAt ? toDateOrNow(w.lastReviewedAt) : undefined,
  }));

  const wordReviewEvents: WordReviewEvent[] = eventsRaw.map((e: Record<string, unknown>) => ({
    id: String(e.id),
    wordId: String(e.wordId),
    result: e.result === 'problem' ? 'problem' : 'known',
    delta: e.delta === -1 ? -1 : 1,
    createdAt: toDateOrNow(e.createdAt),
  }));

  const streakData: StreakData[] = streakRaw.map((s: Record<string, unknown>) => ({
    id: String(s.id ?? 'main-streak'),
    currentStreak: Number(s.currentStreak ?? 0),
    longestStreak: Number(s.longestStreak ?? 0),
    lastActivityDate: String(s.lastActivityDate ?? ''),
    reviewsToday: Number(s.reviewsToday ?? 0),
    reviewsDate: String(s.reviewsDate ?? ''),
  }));

  const dailyReviewCounts: DailyReviewCount[] = dailyRaw.map((d: Record<string, unknown>) => ({
    date: String(d.date),
    count: Number(d.count ?? 0),
  }));

  const grammarProgress: GrammarProgress[] = grammarRaw.map((g: Record<string, unknown>) => ({
    skillId: String(g.skillId),
    levelId: String(g.levelId) as GrammarProgress['levelId'],
    attempts: Number(g.attempts ?? 0),
    correct: Number(g.correct ?? 0),
    masteryPercent: Number(g.masteryPercent ?? 0),
    status: (g.status as GrammarProgress['status']) ?? 'not_started',
    lastResult: g.lastResult === 'incorrect' ? 'incorrect' : g.lastResult === 'correct' ? 'correct' : undefined,
    lastUpdated: g.lastUpdated ? String(g.lastUpdated) : undefined,
  }));

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    words,
    wordReviewEvents,
    streakData,
    dailyReviewCounts,
    grammarProgress,
  };
}
