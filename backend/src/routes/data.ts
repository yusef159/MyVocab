import { Router } from 'express';
import { z } from 'zod';
import {
  addReadingInboxBatch,
  addWord,
  getTags,
  bulkAddWords,
  changeWordImportHistory,
  deleteWord,
  discardReadingInboxEntry,
  exportFullBackup,
  finishReadingInboxEntry,
  getAllGrammarProgress,
  getBackupScheduleConfig,
  getBackupRunStatus,
  getAllWords,
  getAppStateJson,
  getEarliestReviewDate,
  getFlashcardLastCompletedSession,
  getNewWordsLearned,
  getReadingInbox,
  getReviewCountsByDateRange,
  getRiskWords,
  getStreakData,
  getVocabularyProgress,
  getWordReviewHistory,
  getWordImportHistory,
  getWordStats,
  getWordsByStatus,
  importFullBackup,
  isQuickRecallSeconds,
  QUICK_RECALL_SECONDS_KEY,
  recordReview,
  resetGrammarProgressForSkill,
  saveGrammarProgress,
  saveAppStateJson,
  saveFlashcardLastCompletedSession,
  updateStreak,
  updateWordContent,
  updateWordReviewCounts,
  refreshWordIntervals,
  wordExists,
  type BackupPayloadV1,
  type AppStateKey,
  type FlashcardSessionSnapshot,
} from '../db/index.js';
import { getBackupDestinationFallback, runBackupNow, saveBackupSchedule, toggleBackupSchedule } from '../services/autoBackupScheduler.js';

const router = Router();

const wordStatusSchema = z.enum(['new', 'known', 'problem']);

const addWordSchema = z.object({
  english: z.string().min(1),
  arabicMeanings: z.array(z.string()).default([]),
  exampleSentences: z.array(z.string()).default(['']),
  englishMeaning: z.string().optional(),
  tags: z.array(z.string().trim().min(1).max(80)).optional(),
  tag: z.string().trim().min(1).max(80).optional(),
  topic: z.string().optional(),
});

const updateWordContentSchema = z.object({
  arabicMeanings: z.array(z.string()).optional(),
  exampleSentences: z.array(z.string()).optional(),
  englishMeaning: z.string().nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(80)).optional(),
  tag: z.string().trim().min(1).max(80).nullable().optional(),
});

const readingInboxCaptureSchema = z.object({
  english: z.string().trim().min(1).max(100).regex(/\p{L}/u),
  context: z.string().trim().max(1000).optional(),
});

const finishReadingInboxSchema = addWordSchema.omit({ english: true }).extend({
  arabicMeanings: z.array(z.string().trim().min(1)).min(1),
  exampleSentences: z.array(z.string().trim().min(1)).min(1).max(3),
});

const updateWordReviewCountsSchema = z.object({
  correctCount: z.number(),
  wrongCount: z.number(),
});

const importWordsSchema = z.array(
  z.object({
    english: z.string().min(1),
    arabicMeanings: z.array(z.string()).default([]),
    exampleSentences: z.array(z.string()).default(['']),
  })
);

const requiredJsonText = (message: string) =>
  z.string({ required_error: message, invalid_type_error: message }).trim().min(1, message);

const requiredJsonTexts = (field: string, description: string) => {
  const message = `Provide at least one ${description} in the "${field}" array.`;
  return z.array(requiredJsonText(`Each entry in "${field}" must be non-empty text.`), {
    required_error: message,
    invalid_type_error: message,
  }).min(1, message);
};

const normalizeExampleText = (text: string) => text.normalize('NFKC').replace(/[‘’]/g, "'").replace(/\s+/g, ' ');

const importJsonWordsSchema = z.array(z.object({
  english: requiredJsonText('Provide a word or phrase in "english".').regex(/\p{L}/u, 'Provide a word or phrase in "english".'),
  arabicMeanings: requiredJsonTexts('arabicMeanings', 'meaning'),
  exampleSentences: requiredJsonTexts('exampleSentences', 'example sentence'),
  englishMeaning: z.string({ invalid_type_error: '"englishMeaning" must be text when provided.' }).trim().nullish()
    .transform(value => value || undefined),
  tags: z.array(z.string().trim().min(1, 'Tag names cannot be empty.').max(80, 'Tag names must be 80 characters or fewer.'), {
    invalid_type_error: 'Provide "tags" as an array of tag names, such as ["Breaking Bad"].',
  }).optional(),
}, { invalid_type_error: 'Each entry must be a JSON object.' }).transform((word, ctx) => {
  const phrase = normalizeExampleText(word.english).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])${phrase}(?![\\p{L}\\p{M}\\p{N}_])`, 'iu');
  const matchIndex = word.exampleSentences.findIndex(sentence => pattern.test(normalizeExampleText(sentence)));
  if (matchIndex < 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['exampleSentences'],
      message: `At least one example sentence must contain "${word.english}".`,
    });
    return z.NEVER;
  }

  // Keep a matching example even when bulk storage keeps only the first three sentences.
  if (matchIndex > 0) {
    const [matchingSentence] = word.exampleSentences.splice(matchIndex, 1);
    word.exampleSentences.unshift(matchingSentence);
  }
  return word;
}), { invalid_type_error: 'Use a JSON array of word entries.' }).min(1, 'Add at least one word entry to the JSON array.');

const grammarProgressSchema = z.object({
  skillId: z.string().min(1),
  levelId: z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']),
  attempts: z.number().int().min(0),
  correct: z.number().int().min(0),
  masteryPercent: z.number().int().min(0).max(100),
  status: z.enum(['not_started', 'in_progress', 'mastered']),
  lastResult: z.enum(['correct', 'incorrect']).optional(),
  lastUpdated: z.string().optional(),
});

const flashcardSessionSchema = z.object({
  wordIds: z.array(z.string()),
  currentIndex: z.number().int().min(0),
  filterType: z.enum(['all', 'new', 'problem', 'risk', 'date']),
  dateRange: z.number().int().min(0),
  savedAt: z.string(),
  knownCount: z.number().int().min(0),
  problemCount: z.number().int().min(0),
});

const appStateKeySchema = z.enum([
  'flashcards:last_completed_session',
  'flashcards:active_session',
  'flashcards:session_size',
  QUICK_RECALL_SECONDS_KEY,
  'risk:completed_date',
  'streak:daily_goal',
  'problem:streak_goal',
]);

const backupSchema = z.object({
  schemaVersion: z.literal(1),
  exportedAt: z.string(),
  readingInbox: z.array(readingInboxCaptureSchema.extend({
    id: z.string().uuid(),
    createdAt: z.string().datetime(),
  })).optional(),
  tags: z.array(z.object({ name: z.string().trim().min(1).max(80), lastUsedAt: z.string() })).optional(),
  words: z.array(
    z.object({
      id: z.string(),
      english: z.string(),
      arabicMeanings: z.array(z.string()),
      exampleSentences: z.array(z.string()),
      englishMeaning: z.string().optional(),
      tags: z.array(z.string().trim().min(1).max(80)).optional(),
      tag: z.string().trim().min(1).max(80).optional(),
      topic: z.string().optional(),
      status: wordStatusSchema,
      wrongCount: z.number().int().min(0),
      correctCount: z.number().int().min(0),
      streak: z.number().int().min(0),
      interval: z.number().int().min(0).optional(),
      createdAt: z.string(),
      lastReviewedAt: z.string().optional(),
    })
  ),
  wordReviewEvents: z.array(
    z.object({
      id: z.string(),
      wordId: z.string(),
      result: z.enum(['known', 'problem']),
      delta: z.union([z.literal(1), z.literal(-1)]),
      createdAt: z.string(),
      intervalAfter: z.number().int().nonnegative().optional(),
      quickRecall: z.literal(true).optional(),
    })
  ),
  streakData: z.array(
    z.object({
      id: z.string(),
      currentStreak: z.number().int().min(0),
      longestStreak: z.number().int().min(0),
      lastActivityDate: z.string(),
      reviewsToday: z.number().int().min(0),
      reviewsDate: z.string(),
    })
  ),
  dailyReviewCounts: z.array(
    z.object({
      date: z.string(),
      count: z.number().int().min(0),
    })
  ),
  grammarProgress: z.array(grammarProgressSchema),
});

const backupScheduleSchema = z.object({
  cadence: z.enum(['daily', 'weekly', 'monthly']),
  timezone: z.string().min(1).max(100).default('UTC'),
  timeOfDay: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
  dayOfWeek: z.number().int().min(0).max(6).optional(),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
  destinationPath: z.string().min(3).max(300),
  active: z.boolean().default(false),
});

const backupScheduleToggleSchema = z.object({
  active: z.boolean(),
});

const backupRunSchema = z.object({
  destinationPath: z.string().min(3).max(300).optional(),
});

router.get('/tags', (_req, res) => res.json({ tags: getTags() }));

router.get('/reading-inbox', (_req, res) => {
  res.json({ entries: getReadingInbox() });
});

router.post('/reading-inbox', (req, res) => {
  const parsed = z.array(readingInboxCaptureSchema).min(1).max(100).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid reading inbox batch' });
  res.json(addReadingInboxBatch(parsed.data));
});

router.post('/reading-inbox/:id/finish', (req, res) => {
  const parsed = finishReadingInboxSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A meaning and an example sentence are required' });
  const result = finishReadingInboxEntry(req.params.id, parsed.data);
  if (!result) return res.status(404).json({ error: 'This entry is no longer in the Reading Inbox' });
  res.json(result);
});

router.delete('/reading-inbox/:id', (req, res) => {
  discardReadingInboxEntry(req.params.id);
  res.status(204).end();
});

router.get('/words', (_req, res) => {
  res.json({ words: getAllWords() });
});

router.get('/words/exists', (req, res) => {
  const english = String(req.query.english ?? '').trim();
  if (!english) {
    return res.status(400).json({ error: 'english is required' });
  }
  res.json({ exists: wordExists(english) });
});

router.get('/words/status/:status', (req, res) => {
  const parsed = wordStatusSchema.safeParse(req.params.status);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  res.json({ words: getWordsByStatus(parsed.data) });
});

router.post('/words', (req, res) => {
  const parsed = addWordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request', details: parsed.error.errors });
  }
  const result = addWord(parsed.data);
  res.json(result);
});

router.patch('/words/:id/content', (req, res) => {
  const parsed = updateWordContentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request', details: parsed.error.errors });
  }
  updateWordContent(req.params.id, parsed.data);
  res.json({ ok: true });
});

router.patch('/words/:id/review-counts', (req, res) => {
  const parsed = updateWordReviewCountsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request', details: parsed.error.errors });
  }
  updateWordReviewCounts(req.params.id, parsed.data.correctCount, parsed.data.wrongCount);
  res.json({ ok: true });
});

router.post('/words/:id/review', (req, res) => {
  const parsed = z.object({
    result: z.enum(['known', 'problem']),
    reviewId: z.string().uuid(),
    recallMs: z.number().finite().nonnegative().optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request', details: parsed.error.errors });
  }

  try {
    const { result, reviewId, recallMs } = parsed.data;
    res.json({ ok: true, ...recordReview(req.params.id, result, reviewId, recallMs) });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to save review';
    res.status(message === 'Word not found' ? 404 : 500).json({ error: message });
  }
});

router.delete('/words/:id', (req, res) => {
  deleteWord(req.params.id);
  res.json({ ok: true });
});

router.post('/words/import', (req, res) => {
  const parsed = importWordsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request', details: parsed.error.errors });
  }
  const result = bulkAddWords(parsed.data, true);
  res.json(result);
});

router.post('/words/import-json', (req, res) => {
  const parsed = importJsonWordsSchema.safeParse(req.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const index = issue.path[0];
    const entry = typeof index === 'number' ? `Entry ${index + 1}. ` : '';
    return res.status(400).json({ error: `${entry}${issue.message}` });
  }
  res.json(bulkAddWords(parsed.data, true));
});

router.get('/words/import-history', (_req, res) => {
  res.json(getWordImportHistory());
});

router.post('/words/import-history', (req, res) => {
  const parsed = z.object({ action: z.enum(['undo', 'redo']), id: z.number().int().positive() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose an import to undo or redo.' });
  const result = changeWordImportHistory(parsed.data.action, parsed.data.id);
  if ('error' in result) return res.status(409).json(result);
  res.json(result);
});

router.get('/words/:id/reviews', (req, res) => {
  res.json({ events: getWordReviewHistory(req.params.id) });
});

router.get('/words/stats', (_req, res) => {
  res.json(getWordStats());
});

router.get('/words/risk', (_req, res) => {
  res.json({ words: getRiskWords() });
});

router.post('/words/refresh-intervals', (_req, res) => {
  res.json(refreshWordIntervals());
});

router.get('/streak', (_req, res) => {
  res.json(getStreakData());
});

router.post('/streak/increment', (_req, res) => {
  res.json(updateStreak());
});

router.get('/reviews/counts', (req, res) => {
  const startDate = String(req.query.startDate ?? '');
  const endDate = String(req.query.endDate ?? '');
  if (!startDate || !endDate) {
    return res.status(400).json({ error: 'startDate and endDate are required' });
  }
  res.json({ counts: getReviewCountsByDateRange(startDate, endDate) });
});

router.get('/reviews/earliest', (_req, res) => {
  res.json({ date: getEarliestReviewDate() });
});

const calendarDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
});

const vocabularyProgressQuery = z.object({
  startDate: calendarDateSchema.optional(),
  endDate: calendarDateSchema,
}).refine(({ startDate, endDate }) => !startDate || startDate <= endDate);

router.get('/reviews/vocabulary-progress', (req, res) => {
  const parsed = vocabularyProgressQuery.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Provide a valid endDate and an optional startDate on or before it' });
  }
  const { startDate, endDate } = parsed.data;
  res.json({ activity: getVocabularyProgress(startDate ?? null, endDate) });
});

const newWordsLearnedQuery = z.object({
  startDate: calendarDateSchema,
  endDate: calendarDateSchema,
}).refine(({ startDate, endDate }) => startDate <= endDate);

router.get('/reviews/new-words-learned', (req, res) => {
  const parsed = newWordsLearnedQuery.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Provide valid startDate and endDate with startDate on or before endDate' });
  }
  const { startDate, endDate } = parsed.data;
  res.json({ counts: getNewWordsLearned(startDate, endDate) });
});

router.get('/grammar/progress', (_req, res) => {
  res.json({ items: getAllGrammarProgress() });
});

router.get('/flashcards/last-completed-session', (_req, res) => {
  res.json({ session: getFlashcardLastCompletedSession() });
});

router.put('/flashcards/last-completed-session', (req, res) => {
  const parsed = flashcardSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request', details: parsed.error.errors });
  }
  saveFlashcardLastCompletedSession(parsed.data as FlashcardSessionSnapshot);
  res.json({ ok: true });
});

router.get('/app-state/:key', (req, res) => {
  const parsed = appStateKeySchema.safeParse(req.params.key);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid app-state key' });
  }
  res.json({ value: getAppStateJson(parsed.data as AppStateKey) });
});

router.put('/app-state/:key', (req, res) => {
  const keyParsed = appStateKeySchema.safeParse(req.params.key);
  if (!keyParsed.success) {
    return res.status(400).json({ error: 'Invalid app-state key' });
  }
  const bodyParsed = z.object({ value: z.unknown() }).safeParse(req.body);
  if (!bodyParsed.success) {
    return res.status(400).json({ error: 'Invalid request', details: bodyParsed.error.errors });
  }
  if (keyParsed.data === QUICK_RECALL_SECONDS_KEY && !isQuickRecallSeconds(bodyParsed.data.value)) {
    return res.status(400).json({ error: 'Quick recall window must be 2, 3, or 5 seconds.' });
  }
  saveAppStateJson(keyParsed.data as AppStateKey, bodyParsed.data.value);
  res.json({ ok: true });
});

router.put('/grammar/progress/:skillId', (req, res) => {
  const parsed = grammarProgressSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request', details: parsed.error.errors });
  }
  if (parsed.data.skillId !== req.params.skillId) {
    return res.status(400).json({ error: 'skillId mismatch between path and body' });
  }
  saveGrammarProgress(parsed.data);
  res.json({ ok: true });
});

router.delete('/grammar/progress/:skillId', (req, res) => {
  resetGrammarProgressForSkill(req.params.skillId);
  res.json({ ok: true });
});

router.get('/backup/export', (_req, res) => {
  res.json(exportFullBackup());
});

router.get('/backup/schedule', (_req, res) => {
  res.json({
    schedule: getBackupScheduleConfig(),
    defaultDestinationPath: getBackupDestinationFallback(),
    backupRunStatus: getBackupRunStatus(),
  });
});

router.post('/backup/schedule', (req, res) => {
  const parsed = backupScheduleSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request', details: parsed.error.errors });
  }

  const body = parsed.data;
  if (body.cadence === 'weekly' && body.dayOfWeek == null) {
    return res.status(400).json({ error: 'dayOfWeek is required for weekly cadence' });
  }
  if (body.cadence === 'monthly' && body.dayOfMonth == null) {
    return res.status(400).json({ error: 'dayOfMonth is required for monthly cadence' });
  }

  const schedule = saveBackupSchedule({
    cadence: body.cadence,
    timezone: body.timezone,
    timeOfDay: body.timeOfDay,
    dayOfWeek: body.dayOfWeek,
    dayOfMonth: body.dayOfMonth,
    destinationPath: body.destinationPath,
    active: body.active,
  });

  res.json({ schedule });
});

router.post('/backup/run', async (req, res) => {
  const parsed = backupRunSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request', details: parsed.error.errors });
  }

  try {
    const result = await runBackupNow(parsed.data.destinationPath);
    res.json({ ok: true, destination: result.destination, completedAt: result.completedAt });
  } catch (error) {
    console.error('Manual backup failed:', error);
    res.status(500).json({
      error: 'Backup failed',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

router.post('/backup/schedule/pause', (req, res) => {
  const parsed = backupScheduleToggleSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid request', details: parsed.error.errors });
  }

  const schedule = toggleBackupSchedule(parsed.data.active);
  if (!schedule) {
    return res.status(404).json({ error: 'No backup schedule found' });
  }
  res.json({ schedule });
});

router.post('/backup/import', (req, res) => {
  const parsed = backupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid backup payload', details: parsed.error.errors });
  }

  const counts = importFullBackup(parsed.data as BackupPayloadV1);
  res.json({ imported: counts });
});

export default router;
