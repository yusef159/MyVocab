import Database from 'better-sqlite3';
import { randomUUID } from 'crypto';
import { mkdirSync } from 'fs';
import path from 'path';

export type WordStatus = 'new' | 'known' | 'problem';
export type ReviewResult = 'known' | 'problem';

export interface Word {
  id: string;
  english: string;
  arabicMeanings: string[];
  exampleSentences: string[];
  /** Optional concise English explanation of the word */
  englishMeaning?: string;
  tags?: string[];
  /** Legacy single-tag backups and clients. */
  tag?: string;
  topic?: string;
  status: WordStatus;
  wrongCount: number;
  correctCount: number;
  streak: number;
  /** Spaced-repetition interval in days: a known word becomes at-risk once daysSinceReview >= interval */
  interval: number;
  createdAt: string;
  lastReviewedAt?: string;
}

export interface RiskWord extends Word {
  daysSinceReview: number;
}

export interface WordReviewEvent {
  id: string;
  wordId: string;
  result: ReviewResult;
  delta: 1 | -1;
  createdAt: string;
  intervalAfter?: number;
  quickRecall?: true;
}

export interface StreakData {
  id: string;
  currentStreak: number;
  longestStreak: number;
  lastActivityDate: string;
  reviewsToday: number;
  reviewsDate: string;
}

export interface DailyReviewCount {
  date: string;
  count: number;
}

export type GrammarSkillStatus = 'not_started' | 'in_progress' | 'mastered';
export type AutoScheduleCadence = 'daily' | 'weekly' | 'monthly';
export type AutoScheduleRunStatus = 'running' | 'success' | 'failed';

export interface GrammarProgress {
  skillId: string;
  levelId: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
  attempts: number;
  correct: number;
  masteryPercent: number;
  status: GrammarSkillStatus;
  lastResult?: 'correct' | 'incorrect';
  lastUpdated?: string;
}

export interface AutoScheduleConfig {
  id: string;
  prompt: string;
  count: number;
  cadence: AutoScheduleCadence;
  timezone: string;
  timeOfDay: string;
  dayOfWeek?: number;
  dayOfMonth?: number;
  nextRunAt: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BackupScheduleConfig {
  id: string;
  cadence: AutoScheduleCadence;
  timezone: string;
  timeOfDay: string;
  dayOfWeek?: number;
  dayOfMonth?: number;
  destinationPath: string;
  nextRunAt: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type BackupRunTrigger = 'manual' | 'scheduled';

export interface BackupRunRecord {
  status: 'success' | 'failed';
  completedAt: string;
  destination: string;
  error?: string;
  trigger: BackupRunTrigger;
}

export interface BackupRunStatus {
  lastRun: BackupRunRecord | null;
  lastSuccess: BackupRunRecord | null;
}

export interface AutoScheduleRun {
  id: string;
  scheduleId: string;
  startedAt: string;
  finishedAt?: string;
  generatedCount: number;
  savedCount: number;
  skippedExistingCount: number;
  status: AutoScheduleRunStatus;
  error?: string;
}

export type FlashcardSessionFilterType = 'all' | 'new' | 'problem' | 'risk' | 'date';

export interface FlashcardSessionSnapshot {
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
  | 'problem:streak_goal'
  | 'telegram:reminder_config'
  | 'telegram:reminder_state';

export interface ReadingInboxEntry {
  id: string;
  english: string;
  context?: string;
  createdAt: string;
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

const STREAK_ID = 'main-streak';
const STREAK_DAILY_GOAL_KEY = 'streak:daily_goal';
const PROBLEM_STREAK_GOAL_KEY = 'problem:streak_goal';
export const QUICK_RECALL_SECONDS_KEY = 'flashcards:quick_recall_seconds';
const MIN_STREAK_DAILY_GOAL = 20;
const DEFAULT_STREAK_DAILY_GOAL = 20;
const MIN_PROBLEM_STREAK_GOAL = 0;
const DEFAULT_PROBLEM_STREAK_GOAL = 3;
const MAX_PROBLEM_STREAK_GOAL = 10;
/** Interval (in days) assigned to a word the moment it first becomes "known" */
const INITIAL_KNOWN_INTERVAL = 1;
const FLASHCARD_LAST_COMPLETED_SESSION_KEY = 'flashcards:last_completed_session';
const AUTO_SCHEDULE_DEFAULT_ID = 'main-auto-schedule';
const BACKUP_SCHEDULE_DEFAULT_ID = 'main-backup-schedule';
const BACKUP_RUN_STATUS_KEY = 'backup:run_status';

const DB_PATH = process.env.DB_PATH || './data/myvocab.db';
mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function nowIso(): string {
  return new Date().toISOString();
}

function normalizeSentences(input: string[]): string[] {
  const out = (input ?? []).filter(Boolean).map((s) => String(s).trim()).slice(0, 3);
  return out.length ? out : [''];
}

/** Normalize English headwords to all lowercase */
function normalizeEnglishWord(english: string): string {
  return String(english ?? '').trim().toLowerCase();
}

function isAutoScheduleCadence(value: unknown): value is AutoScheduleCadence {
  return value === 'daily' || value === 'weekly' || value === 'monthly';
}

function isAutoScheduleRunStatus(value: unknown): value is AutoScheduleRunStatus {
  return value === 'running' || value === 'success' || value === 'failed';
}

function parseJsonArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x) => typeof x === 'string');
  } catch {
    return [];
  }
}

function isFlashcardSessionFilterType(value: unknown): value is FlashcardSessionFilterType {
  return value === 'all' || value === 'new' || value === 'problem' || value === 'risk' || value === 'date';
}

function normalizeFlashcardSessionSnapshot(input: unknown): FlashcardSessionSnapshot | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  if (!Array.isArray(raw.wordIds) || raw.wordIds.some((id) => typeof id !== 'string')) return null;
  if (!isFlashcardSessionFilterType(raw.filterType)) return null;

  const currentIndex = Number(raw.currentIndex);
  const dateRange = Number(raw.dateRange);
  const knownCount = Number(raw.knownCount);
  const problemCount = Number(raw.problemCount);

  return {
    wordIds: raw.wordIds,
    currentIndex: Number.isFinite(currentIndex) ? Math.max(0, Math.floor(currentIndex)) : 0,
    filterType: raw.filterType,
    dateRange: Number.isFinite(dateRange) ? Math.max(0, Math.floor(dateRange)) : 30,
    savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : nowIso(),
    knownCount: Number.isFinite(knownCount) ? Math.max(0, Math.floor(knownCount)) : 0,
    problemCount: Number.isFinite(problemCount) ? Math.max(0, Math.floor(problemCount)) : 0,
  };
}

function toWord(row: Record<string, unknown>): Word {
  return {
    id: String(row.id),
    english: normalizeEnglishWord(String(row.english)),
    tags: parseJsonArray(row.tags as string | null),
    arabicMeanings: parseJsonArray(String(row.arabic_meanings ?? '[]')),
    exampleSentences: normalizeSentences(parseJsonArray(String(row.example_sentences ?? '[]'))),
    englishMeaning: row.english_meaning ? String(row.english_meaning) : undefined,
    topic: row.topic ? String(row.topic) : undefined,
    status: String(row.status) as WordStatus,
    wrongCount: Number(row.wrong_count ?? 0),
    correctCount: Number(row.correct_count ?? 0),
    streak: Number(row.streak ?? 0),
    interval: Number(row.interval ?? 0),
    createdAt: String(row.created_at),
    lastReviewedAt: row.last_reviewed_at ? String(row.last_reviewed_at) : undefined,
  };
}

function toReviewEvent(row: Record<string, unknown>): WordReviewEvent {
  return {
    id: String(row.id),
    wordId: String(row.word_id),
    result: String(row.result) as ReviewResult,
    delta: Number(row.delta) as 1 | -1,
    createdAt: String(row.created_at),
    ...(row.interval_after == null ? {} : { intervalAfter: Number(row.interval_after) }),
    ...(row.quick_recall === 1 ? { quickRecall: true as const } : {}),
  };
}

function toAutoScheduleConfig(row: Record<string, unknown>): AutoScheduleConfig {
  const cadence = String(row.cadence);
  return {
    id: String(row.id),
    prompt: String(row.prompt),
    count: Number(row.count ?? 1),
    cadence: isAutoScheduleCadence(cadence) ? cadence : 'daily',
    timezone: String(row.timezone ?? 'UTC'),
    timeOfDay: String(row.time_of_day ?? '09:00'),
    dayOfWeek: row.day_of_week == null ? undefined : Number(row.day_of_week),
    dayOfMonth: row.day_of_month == null ? undefined : Number(row.day_of_month),
    nextRunAt: String(row.next_run_at),
    active: Number(row.active ?? 0) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function toAutoScheduleRun(row: Record<string, unknown>): AutoScheduleRun {
  const status = String(row.status);
  return {
    id: String(row.id),
    scheduleId: String(row.schedule_id),
    startedAt: String(row.started_at),
    finishedAt: row.finished_at ? String(row.finished_at) : undefined,
    generatedCount: Number(row.generated_count ?? 0),
    savedCount: Number(row.saved_count ?? 0),
    skippedExistingCount: Number(row.skipped_existing_count ?? 0),
    status: isAutoScheduleRunStatus(status) ? status : 'failed',
    error: row.error == null ? undefined : String(row.error),
  };
}

function toBackupScheduleConfig(row: Record<string, unknown>): BackupScheduleConfig {
  const cadence = String(row.cadence);
  return {
    id: String(row.id),
    cadence: isAutoScheduleCadence(cadence) ? cadence : 'weekly',
    timezone: String(row.timezone ?? 'UTC'),
    timeOfDay: String(row.time_of_day ?? '03:00'),
    dayOfWeek: row.day_of_week == null ? undefined : Number(row.day_of_week),
    dayOfMonth: row.day_of_month == null ? undefined : Number(row.day_of_month),
    destinationPath: String(row.destination_path ?? 'gdrive:MyVocab backup/myvocab-backup.json'),
    nextRunAt: String(row.next_run_at),
    active: Number(row.active ?? 0) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function toStreakData(row: Record<string, unknown> | undefined): StreakData {
  if (!row) {
    return {
      id: STREAK_ID,
      currentStreak: 0,
      longestStreak: 0,
      lastActivityDate: '',
      reviewsToday: 0,
      reviewsDate: '',
    };
  }

  return {
    id: String(row.id),
    currentStreak: Number(row.current_streak ?? 0),
    longestStreak: Number(row.longest_streak ?? 0),
    lastActivityDate: String(row.last_activity_date ?? ''),
    reviewsToday: Number(row.reviews_today ?? 0),
    reviewsDate: String(row.reviews_date ?? ''),
  };
}

export function getStreakDailyGoal(): number {
  const value = getAppStateJson<number>(STREAK_DAILY_GOAL_KEY);
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_STREAK_DAILY_GOAL;
  }
  return Math.max(MIN_STREAK_DAILY_GOAL, Math.floor(value));
}

function getProblemStreakGoal(): number {
  const value = getAppStateJson<number>(PROBLEM_STREAK_GOAL_KEY);
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_PROBLEM_STREAK_GOAL;
  }
  return Math.min(MAX_PROBLEM_STREAK_GOAL, Math.max(MIN_PROBLEM_STREAK_GOAL, Math.floor(value)));
}

export function isQuickRecallSeconds(value: unknown): value is 2 | 3 | 5 {
  return value === 2 || value === 3 || value === 5;
}

function getQuickRecallSeconds(): number {
  const value = getAppStateJson<number>(QUICK_RECALL_SECONDS_KEY);
  return isQuickRecallSeconds(value) ? value : 3;
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS words (
      id TEXT PRIMARY KEY,
      english TEXT NOT NULL COLLATE NOCASE UNIQUE,
      arabic_meanings TEXT NOT NULL,
      example_sentences TEXT NOT NULL,
      topic TEXT,
      status TEXT NOT NULL,
      wrong_count INTEGER NOT NULL DEFAULT 0,
      correct_count INTEGER NOT NULL DEFAULT 0,
      streak INTEGER NOT NULL DEFAULT 0,
      interval INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      last_reviewed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS reading_inbox (
      id TEXT PRIMARY KEY,
      english TEXT NOT NULL UNIQUE,
      context TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS word_review_events (
      id TEXT PRIMARY KEY,
      word_id TEXT NOT NULL,
      result TEXT NOT NULL,
      delta INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      interval_after INTEGER,
      quick_recall INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS word_import_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      undone INTEGER NOT NULL DEFAULT 0,
      words TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS streak_data (
      id TEXT PRIMARY KEY,
      current_streak INTEGER NOT NULL DEFAULT 0,
      longest_streak INTEGER NOT NULL DEFAULT 0,
      last_activity_date TEXT NOT NULL DEFAULT '',
      reviews_today INTEGER NOT NULL DEFAULT 0,
      reviews_date TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS daily_review_counts (
      date TEXT PRIMARY KEY,
      count INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS grammar_progress (
      skill_id TEXT PRIMARY KEY,
      level_id TEXT NOT NULL,
      attempts INTEGER NOT NULL,
      correct INTEGER NOT NULL,
      mastery_percent INTEGER NOT NULL,
      status TEXT NOT NULL,
      last_result TEXT,
      last_updated TEXT
    );

    CREATE TABLE IF NOT EXISTS app_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schedule_config (
      id TEXT PRIMARY KEY,
      prompt TEXT NOT NULL,
      count INTEGER NOT NULL,
      cadence TEXT NOT NULL,
      timezone TEXT NOT NULL,
      time_of_day TEXT NOT NULL,
      day_of_week INTEGER,
      day_of_month INTEGER,
      next_run_at TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schedule_runs (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      generated_count INTEGER NOT NULL DEFAULT 0,
      saved_count INTEGER NOT NULL DEFAULT 0,
      skipped_existing_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      error TEXT,
      FOREIGN KEY (schedule_id) REFERENCES schedule_config(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS backup_schedule_config (
      id TEXT PRIMARY KEY,
      cadence TEXT NOT NULL,
      timezone TEXT NOT NULL,
      time_of_day TEXT NOT NULL,
      day_of_week INTEGER,
      day_of_month INTEGER,
      destination_path TEXT NOT NULL DEFAULT 'gdrive:Raspberry Pi/MyVocab/myvocab-backup.json',
      next_run_at TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_words_status ON words(status);
    CREATE INDEX IF NOT EXISTS idx_word_review_events_word_id ON word_review_events(word_id);
    CREATE INDEX IF NOT EXISTS idx_word_review_events_created_at ON word_review_events(created_at);
    CREATE INDEX IF NOT EXISTS idx_schedule_config_active_next_run ON schedule_config(active, next_run_at);
    CREATE INDEX IF NOT EXISTS idx_schedule_runs_schedule_started ON schedule_runs(schedule_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_backup_schedule_active_next_run ON backup_schedule_config(active, next_run_at);
  `);

  const reviewColumns = db.prepare('PRAGMA table_info(word_review_events)').all() as Array<{ name: string }>;
  if (!reviewColumns.some(column => column.name === 'interval_after')) {
    db.exec('ALTER TABLE word_review_events ADD COLUMN interval_after INTEGER');
  }
  if (!reviewColumns.some(column => column.name === 'quick_recall')) {
    db.exec('ALTER TABLE word_review_events ADD COLUMN quick_recall INTEGER NOT NULL DEFAULT 0');
  }

  const backupColumns = db.prepare('PRAGMA table_info(backup_schedule_config)').all() as Array<{ name: string }>;
  const hasDestinationPath = backupColumns.some((column) => column.name === 'destination_path');
  if (!hasDestinationPath) {
    db.exec(
      "ALTER TABLE backup_schedule_config ADD COLUMN destination_path TEXT NOT NULL DEFAULT 'gdrive:Raspberry Pi/MyVocab/myvocab-backup.json'"
    );
  }

  const wordColumns = db.prepare('PRAGMA table_info(words)').all() as Array<{ name: string }>;
  const hasInterval = wordColumns.some((column) => column.name === 'interval');
  if (!hasInterval) {
    db.exec('ALTER TABLE words ADD COLUMN interval INTEGER NOT NULL DEFAULT 0');
    // Backfill existing known words so they follow the new interval-based schedule
    db.prepare('UPDATE words SET interval = ? WHERE status = ? AND interval = 0').run(
      INITIAL_KNOWN_INTERVAL,
      'known'
    );
  }

  const hasEnglishMeaning = (db.prepare('PRAGMA table_info(words)').all() as Array<{ name: string }>).some(
    (column) => column.name === 'english_meaning'
  );
  if (!hasEnglishMeaning) {
    db.exec('ALTER TABLE words ADD COLUMN english_meaning TEXT');
  }

  if (!wordColumns.some(column => column.name === 'tag')) db.exec('ALTER TABLE words ADD COLUMN tag TEXT');
  db.exec('CREATE TABLE IF NOT EXISTS word_tags (name TEXT PRIMARY KEY, last_used_at TEXT NOT NULL)');
  if (!wordColumns.some(column => column.name === 'tags')) {
    db.transaction(() => {
      db.exec("ALTER TABLE words ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'");
      const rows = db.prepare('SELECT id, tag FROM words WHERE tag IS NOT NULL').all() as { id: string; tag: string }[];
      for (const row of rows) {
        db.prepare('UPDATE words SET tags = ? WHERE id = ?').run(JSON.stringify([row.tag]), row.id);
      }
    })();
  }
  backfillEnglishWordLowercase();
}

/** Runs on every startup; only updates rows that are not already lowercase */
function backfillEnglishWordLowercase(): void {
  const rows = db.prepare('SELECT id, english FROM words').all() as Array<{ id: string; english: string }>;
  const update = db.prepare('UPDATE words SET english = ? WHERE id = ?');
  for (const row of rows) {
    const normalized = normalizeEnglishWord(row.english);
    if (normalized !== row.english) {
      update.run(normalized, row.id);
    }
  }
}

export function getAutoScheduleConfig(): AutoScheduleConfig | null {
  const row = db.prepare('SELECT * FROM schedule_config WHERE id = ?').get(AUTO_SCHEDULE_DEFAULT_ID) as
    | Record<string, unknown>
    | undefined;
  return row ? toAutoScheduleConfig(row) : null;
}

export function saveAutoScheduleConfig(input: {
  prompt: string;
  count: number;
  cadence: AutoScheduleCadence;
  timezone: string;
  timeOfDay: string;
  dayOfWeek?: number;
  dayOfMonth?: number;
  nextRunAt: string;
  active: boolean;
}): AutoScheduleConfig {
  const now = nowIso();
  db.prepare(
    `INSERT INTO schedule_config (
      id, prompt, count, cadence, timezone, time_of_day, day_of_week, day_of_month, next_run_at, active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      prompt = excluded.prompt,
      count = excluded.count,
      cadence = excluded.cadence,
      timezone = excluded.timezone,
      time_of_day = excluded.time_of_day,
      day_of_week = excluded.day_of_week,
      day_of_month = excluded.day_of_month,
      next_run_at = excluded.next_run_at,
      active = excluded.active,
      updated_at = excluded.updated_at`
  ).run(
    AUTO_SCHEDULE_DEFAULT_ID,
    input.prompt,
    input.count,
    input.cadence,
    input.timezone,
    input.timeOfDay,
    input.dayOfWeek ?? null,
    input.dayOfMonth ?? null,
    input.nextRunAt,
    input.active ? 1 : 0,
    now,
    now
  );

  return getAutoScheduleConfig() as AutoScheduleConfig;
}

export function setAutoScheduleActive(active: boolean): AutoScheduleConfig | null {
  const config = getAutoScheduleConfig();
  if (!config) return null;

  db.prepare('UPDATE schedule_config SET active = ?, updated_at = ? WHERE id = ?').run(
    active ? 1 : 0,
    nowIso(),
    AUTO_SCHEDULE_DEFAULT_ID
  );
  return getAutoScheduleConfig();
}

export function updateAutoScheduleNextRun(nextRunAt: string): AutoScheduleConfig | null {
  const config = getAutoScheduleConfig();
  if (!config) return null;

  db.prepare('UPDATE schedule_config SET next_run_at = ?, updated_at = ? WHERE id = ?').run(
    nextRunAt,
    nowIso(),
    AUTO_SCHEDULE_DEFAULT_ID
  );
  return getAutoScheduleConfig();
}

export function getDueAutoScheduleConfigs(now = nowIso()): AutoScheduleConfig[] {
  const rows = db
    .prepare(
      'SELECT * FROM schedule_config WHERE active = 1 AND datetime(next_run_at) <= datetime(?) ORDER BY next_run_at ASC'
    )
    .all(now) as Record<string, unknown>[];
  return rows.map(toAutoScheduleConfig);
}

export function createAutoScheduleRun(scheduleId: string): AutoScheduleRun {
  const id = randomUUID();
  const startedAt = nowIso();
  db.prepare(
    `INSERT INTO schedule_runs (
      id, schedule_id, started_at, finished_at, generated_count, saved_count, skipped_existing_count, status, error
    ) VALUES (?, ?, ?, NULL, 0, 0, 0, 'running', NULL)`
  ).run(id, scheduleId, startedAt);

  const row = db.prepare('SELECT * FROM schedule_runs WHERE id = ?').get(id) as Record<string, unknown>;
  return toAutoScheduleRun(row);
}

export function finishAutoScheduleRun(input: {
  runId: string;
  generatedCount: number;
  savedCount: number;
  skippedExistingCount: number;
  status: Exclude<AutoScheduleRunStatus, 'running'>;
  error?: string;
}): void {
  db.prepare(
    `UPDATE schedule_runs SET
      finished_at = ?,
      generated_count = ?,
      saved_count = ?,
      skipped_existing_count = ?,
      status = ?,
      error = ?
    WHERE id = ?`
  ).run(
    nowIso(),
    Math.max(0, Math.floor(input.generatedCount)),
    Math.max(0, Math.floor(input.savedCount)),
    Math.max(0, Math.floor(input.skippedExistingCount)),
    input.status,
    input.error ?? null,
    input.runId
  );
}

export function getRecentAutoScheduleRuns(limit = 20): AutoScheduleRun[] {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const rows = db
    .prepare('SELECT * FROM schedule_runs ORDER BY started_at DESC LIMIT ?')
    .all(safeLimit) as Record<string, unknown>[];
  return rows.map(toAutoScheduleRun);
}

export function getBackupScheduleConfig(): BackupScheduleConfig | null {
  const row = db.prepare('SELECT * FROM backup_schedule_config WHERE id = ?').get(BACKUP_SCHEDULE_DEFAULT_ID) as
    | Record<string, unknown>
    | undefined;
  return row ? toBackupScheduleConfig(row) : null;
}

export function saveBackupScheduleConfig(input: {
  cadence: AutoScheduleCadence;
  timezone: string;
  timeOfDay: string;
  dayOfWeek?: number;
  dayOfMonth?: number;
  destinationPath: string;
  nextRunAt: string;
  active: boolean;
}): BackupScheduleConfig {
  const now = nowIso();
  db.prepare(
    `INSERT INTO backup_schedule_config (
      id, cadence, timezone, time_of_day, day_of_week, day_of_month, destination_path, next_run_at, active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      cadence = excluded.cadence,
      timezone = excluded.timezone,
      time_of_day = excluded.time_of_day,
      day_of_week = excluded.day_of_week,
      day_of_month = excluded.day_of_month,
      destination_path = excluded.destination_path,
      next_run_at = excluded.next_run_at,
      active = excluded.active,
      updated_at = excluded.updated_at`
  ).run(
    BACKUP_SCHEDULE_DEFAULT_ID,
    input.cadence,
    input.timezone,
    input.timeOfDay,
    input.dayOfWeek ?? null,
    input.dayOfMonth ?? null,
    input.destinationPath,
    input.nextRunAt,
    input.active ? 1 : 0,
    now,
    now
  );

  return getBackupScheduleConfig() as BackupScheduleConfig;
}

export function setBackupScheduleActive(active: boolean): BackupScheduleConfig | null {
  const config = getBackupScheduleConfig();
  if (!config) return null;

  db.prepare('UPDATE backup_schedule_config SET active = ?, updated_at = ? WHERE id = ?').run(
    active ? 1 : 0,
    nowIso(),
    BACKUP_SCHEDULE_DEFAULT_ID
  );
  return getBackupScheduleConfig();
}

export function updateBackupScheduleNextRun(nextRunAt: string): BackupScheduleConfig | null {
  const config = getBackupScheduleConfig();
  if (!config) return null;

  db.prepare('UPDATE backup_schedule_config SET next_run_at = ?, updated_at = ? WHERE id = ?').run(
    nextRunAt,
    nowIso(),
    BACKUP_SCHEDULE_DEFAULT_ID
  );
  return getBackupScheduleConfig();
}

export function getDueBackupScheduleConfigs(now = nowIso()): BackupScheduleConfig[] {
  const rows = db
    .prepare(
      'SELECT * FROM backup_schedule_config WHERE active = 1 AND datetime(next_run_at) <= datetime(?) ORDER BY next_run_at ASC'
    )
    .all(now) as Record<string, unknown>[];
  return rows.map(toBackupScheduleConfig);
}

function readAppStateValue<T>(key: string): T | null {
  const row = db.prepare('SELECT value FROM app_state WHERE key = ?').get(key) as { value: string } | undefined;
  if (!row?.value) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

function writeAppStateValue(key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO app_state (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at`
  ).run(key, JSON.stringify(value ?? null), nowIso());
}

export function readSubtitleQueue<T>(): T | null {
  return readAppStateValue<T>('subtitles:queue');
}

export function updateSubtitleQueue<T, R>(initial: () => T, update: (state: T) => R): R {
  return db.transaction(() => {
    const state = readSubtitleQueue<T>() ?? initial();
    const result = update(state);
    writeAppStateValue('subtitles:queue', state);
    return result;
  }).immediate();
}

export function getBackupRunStatus(): BackupRunStatus {
  const stored = readAppStateValue<BackupRunStatus>(BACKUP_RUN_STATUS_KEY);
  return {
    lastRun: stored?.lastRun ?? null,
    lastSuccess: stored?.lastSuccess ?? null,
  };
}

export function recordBackupRun(record: BackupRunRecord): BackupRunStatus {
  const current = getBackupRunStatus();
  const next: BackupRunStatus = {
    lastRun: record,
    lastSuccess: record.status === 'success' ? record : current.lastSuccess,
  };
  writeAppStateValue(BACKUP_RUN_STATUS_KEY, next);
  return next;
}

export function saveFlashcardLastCompletedSession(session: FlashcardSessionSnapshot): void {
  const normalized = normalizeFlashcardSessionSnapshot(session);
  if (!normalized) return;
  db.prepare(
    `INSERT INTO app_state (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at`
  ).run(FLASHCARD_LAST_COMPLETED_SESSION_KEY, JSON.stringify(normalized), nowIso());
}

export function getFlashcardLastCompletedSession(): FlashcardSessionSnapshot | null {
  const row = db.prepare('SELECT value FROM app_state WHERE key = ?').get(FLASHCARD_LAST_COMPLETED_SESSION_KEY) as
    | { value: string }
    | undefined;
  if (!row?.value) return null;
  try {
    const parsed = JSON.parse(row.value);
    return normalizeFlashcardSessionSnapshot(parsed);
  } catch {
    return null;
  }
}

export function saveAppStateJson(key: AppStateKey, value: unknown): void {
  db.prepare(
    `INSERT INTO app_state (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at`
  ).run(key, JSON.stringify(value ?? null), nowIso());
}

export function getAppStateJson<T = unknown>(key: AppStateKey): T | null {
  const row = db.prepare('SELECT value FROM app_state WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  if (!row?.value) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export function wordExists(english: string): boolean {
  const normalized = normalizeEnglishWord(english);
  const row = db.prepare('SELECT 1 FROM words WHERE lower(english) = lower(?) LIMIT 1').get(normalized);
  return Boolean(row);
}

export function getAllWords(): Word[] {
  const rows = db.prepare('SELECT * FROM words ORDER BY created_at ASC, id ASC').all() as Record<string, unknown>[];
  return rows.map(toWord);
}

export function getWordsByStatus(status: WordStatus): Word[] {
  const rows = db
    .prepare('SELECT * FROM words WHERE status = ? ORDER BY created_at ASC, id ASC')
    .all(status) as Record<string, unknown>[];
  return rows.map(toWord);
}

export function getTags(): { name: string; lastUsedAt: string }[] {
  return db.prepare('SELECT name, last_used_at AS lastUsedAt FROM word_tags ORDER BY last_used_at DESC, rowid DESC').all() as { name: string; lastUsedAt: string }[];
}

function useTag(value: string | null | undefined, touch = true): string | null {
  const name = value?.trim();
  if (!name) return null;
  const tags = getTags();
  const existing = tags.find(tag => tag.name.toLowerCase() === name.toLowerCase());
  if (existing && !touch) return existing.name;
  const latestUsage = tags.length ? Date.parse(tags[0].lastUsedAt) : 0;
  const lastUsedAt = new Date(Math.max(Date.now(), latestUsage + 1)).toISOString();
  const canonical = existing?.name ?? name;
  db.prepare('INSERT INTO word_tags (name, last_used_at) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET last_used_at = excluded.last_used_at').run(canonical, lastUsedAt);
  return canonical;
}

function setWordTags(id: string, values: string[]): void {
  db.transaction(() => {
    const row = db.prepare('SELECT tags FROM words WHERE id = ?').get(id) as { tags: string } | undefined;
    if (!row) return;
    const previous = parseJsonArray(row.tags).map(name => name.toLowerCase());
    const names: string[] = [];
    const seen = new Set<string>();
    for (const value of values) {
      const key = value.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const name = useTag(value, !previous.includes(key));
      if (name) names.push(name);
    }
    db.prepare('UPDATE words SET tags = ?, tag = NULL WHERE id = ?').run(JSON.stringify(names), id);
  })();
}

export function addWord(input: {
  english: string;
  arabicMeanings: string[];
  exampleSentences: string[];
  englishMeaning?: string;
  tags?: string[];
  /** Legacy single-tag backups and clients. */
  tag?: string;
  topic?: string;
}): { id: string | null; isDuplicate: boolean } {
  const english = normalizeEnglishWord(input.english);
  if (!english) {
    return { id: null, isDuplicate: false };
  }
  if (wordExists(english)) {
    return { id: null, isDuplicate: true };
  }

  const id = randomUUID();
  const englishMeaning = input.englishMeaning?.trim() || null;
  db.prepare(`
    INSERT INTO words (
      id, english, arabic_meanings, example_sentences, english_meaning, topic, status,
      wrong_count, correct_count, streak, interval, created_at, last_reviewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'new', 0, 0, 0, 0, ?, NULL)
  `).run(
    id,
    english,
    JSON.stringify(input.arabicMeanings ?? []),
    JSON.stringify(normalizeSentences(input.exampleSentences ?? [])),
    englishMeaning,
    input.topic ?? null,
    nowIso()
  );

  setWordTags(id, input.tags ?? (input.tag ? [input.tag] : []));
  return { id, isDuplicate: false };
}

export function getReadingInbox(): ReadingInboxEntry[] {
  return db.prepare(`
    SELECT id, english, context, created_at AS createdAt
    FROM reading_inbox ORDER BY created_at, rowid
  `).all().map(row => {
    const { context, ...entry } = row as Omit<ReadingInboxEntry, 'context'> & { context: string | null };
    return { ...entry, context: context ?? undefined };
  });
}

function insertReadingInboxEntry(entry: ReadingInboxEntry): boolean {
  const english = normalizeEnglishWord(entry.english);
  if (wordExists(english)) return false;
  return db.prepare(`
    INSERT INTO reading_inbox (id, english, context, created_at)
    VALUES (?, ?, ?, ?) ON CONFLICT(english) DO NOTHING
  `).run(entry.id, english, entry.context ?? null, entry.createdAt).changes > 0;
}

export function addReadingInboxBatch(entries: Pick<ReadingInboxEntry, 'english' | 'context'>[]) {
  return db.transaction(() => {
    const createdAt = nowIso();
    const skipped: string[] = [];
    for (const entry of entries) {
      if (!insertReadingInboxEntry({ ...entry, id: randomUUID(), createdAt })) {
        skipped.push(entry.english);
      }
    }
    return { added: entries.length - skipped.length, skipped };
  }).immediate();
}

export function discardReadingInboxEntry(id: string): void {
  db.prepare('DELETE FROM reading_inbox WHERE id = ?').run(id);
}

export function finishReadingInboxEntry(id: string, input: Omit<Parameters<typeof addWord>[0], 'english'>) {
  return db.transaction(() => {
    const entry = db.prepare('SELECT english FROM reading_inbox WHERE id = ?').get(id) as
      Pick<ReadingInboxEntry, 'english'> | undefined;
    if (!entry) return undefined;
    const result = addWord({ ...input, english: entry.english });
    discardReadingInboxEntry(id);
    return result;
  }).immediate();
}

function logWordReviewEvent(
  wordId: string,
  result: ReviewResult,
  createdAt: string,
  intervalAfter: number,
  eventId: string = randomUUID(),
  quickRecall = false,
): void {
  db.prepare(
    'INSERT INTO word_review_events (id, word_id, result, delta, created_at, interval_after, quick_recall) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(eventId, wordId, result, result === 'known' ? 1 : -1, createdAt, intervalAfter, Number(quickRecall));
}

function incrementDailyReviewCount(date: string): void {
  db.prepare(
    `INSERT INTO daily_review_counts (date, count)
     VALUES (?, 1)
     ON CONFLICT(date) DO UPDATE SET count = count + 1`
  ).run(date);
}

export function getStreakData(): StreakData {
  const row = db.prepare('SELECT * FROM streak_data WHERE id = ?').get(STREAK_ID) as Record<string, unknown> | undefined;
  const streak = toStreakData(row);
  if (!row) {
    db.prepare(
      'INSERT INTO streak_data (id, current_streak, longest_streak, last_activity_date, reviews_today, reviews_date) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(streak.id, streak.currentStreak, streak.longestStreak, streak.lastActivityDate, streak.reviewsToday, streak.reviewsDate);
  }
  // Reading the dashboard must not expose a previous day's review total.
  const today = new Date().toISOString().split('T')[0];
  return streak.reviewsDate === today
    ? streak
    : { ...streak, reviewsToday: 0, reviewsDate: today };
}

export function updateStreak(): StreakData {
  const today = new Date().toISOString().split('T')[0];
  const streak = getStreakData();
  const streakDailyGoal = getStreakDailyGoal();

  let reviewsToday = streak.reviewsToday || 0;
  let reviewsDate = streak.reviewsDate || '';

  if (reviewsDate !== today) {
    reviewsToday = 0;
    reviewsDate = today;
  }

  reviewsToday += 1;
  incrementDailyReviewCount(today);

  let updated: StreakData;
  if (reviewsToday === streakDailyGoal) {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = yesterday.toISOString().split('T')[0];

    const newCurrentStreak = streak.lastActivityDate === yesterdayStr ? streak.currentStreak + 1 : 1;
    const newLongestStreak = Math.max(streak.longestStreak, newCurrentStreak);

    updated = {
      ...streak,
      currentStreak: newCurrentStreak,
      longestStreak: newLongestStreak,
      lastActivityDate: today,
      reviewsToday,
      reviewsDate,
    };
  } else {
    updated = {
      ...streak,
      reviewsToday,
      reviewsDate,
    };
  }

  db.prepare(
    `INSERT INTO streak_data (id, current_streak, longest_streak, last_activity_date, reviews_today, reviews_date)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
      current_streak = excluded.current_streak,
      longest_streak = excluded.longest_streak,
      last_activity_date = excluded.last_activity_date,
      reviews_today = excluded.reviews_today,
      reviews_date = excluded.reviews_date`
  ).run(
    updated.id,
    updated.currentStreak,
    updated.longestStreak,
    updated.lastActivityDate,
    updated.reviewsToday,
    updated.reviewsDate
  );

  return updated;
}

export function incrementWrongCount(id: string, eventId?: string): void {
  const row = db.prepare('SELECT * FROM words WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return;

  const word = toWord(row);
  const updates = {
    wrongCount: word.wrongCount + 1,
    correctCount: word.correctCount,
    status: 'problem' as WordStatus,
    streak: 0,
    // Reduce the interval by 30% only when a known word becomes a problem word.
    interval: word.status === 'known'
      ? Math.max(INITIAL_KNOWN_INTERVAL, Math.floor((word.interval * 7) / 10))
      : word.interval,
    lastReviewedAt: nowIso(),
  };

  db.prepare(
    'UPDATE words SET wrong_count = ?, correct_count = ?, status = ?, streak = ?, interval = ?, last_reviewed_at = ? WHERE id = ?'
  ).run(
    updates.wrongCount,
    updates.correctCount,
    updates.status,
    updates.streak,
    updates.interval,
    updates.lastReviewedAt,
    id
  );

  logWordReviewEvent(id, 'problem', updates.lastReviewedAt, updates.interval, eventId);
}

export function incrementCorrectCount(id: string, eventId?: string, recallMs?: number): boolean {
  const row = db.prepare('SELECT * FROM words WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return false;

  const word = toWord(row);
  const newCorrect = word.correctCount + 1;
  const quickRecall = word.status === 'known' && recallMs !== undefined
    && Number.isFinite(recallMs) && recallMs >= 0 && recallMs <= getQuickRecallSeconds() * 1000;

  let newStatus: WordStatus;
  let newStreak: number;
  let newInterval: number;

  if (word.status === 'new') {
    // First time learned: becomes known and starts the interval schedule
    newStatus = 'known';
    newStreak = 0;
    newInterval = INITIAL_KNOWN_INTERVAL;
  } else if (word.status === 'problem') {
    newStreak = word.streak + 1;
    const problemStreakGoal = getProblemStreakGoal();
    if (newStreak >= problemStreakGoal) {
      // Cleared the streak requirement: promote back to known while keeping the
      // (already halved) interval so it resurfaces on the shortened schedule.
      newStatus = 'known';
      newStreak = 0;
      newInterval = Math.max(INITIAL_KNOWN_INTERVAL, word.interval);
    } else {
      // Still a problem word: interval does not grow while not known
      newStatus = 'problem';
      newInterval = word.interval;
    }
  } else {
    newStatus = 'known';
    newStreak = 0;
    newInterval = word.interval + (quickRecall ? 2 : 1);
  }

  const reviewedAt = nowIso();
  db.prepare(
    'UPDATE words SET correct_count = ?, wrong_count = ?, status = ?, streak = ?, interval = ?, last_reviewed_at = ? WHERE id = ?'
  ).run(newCorrect, word.wrongCount, newStatus, newStreak, newInterval, reviewedAt, id);

  logWordReviewEvent(id, 'known', reviewedAt, newInterval, eventId, quickRecall);
  return quickRecall;
}

export function updateWordReviewCounts(id: string, correctCount: number, wrongCount: number): void {
  const safeCorrect = Math.max(0, Math.floor(Number.isFinite(correctCount) ? correctCount : 0));
  const safeWrong = Math.max(0, Math.floor(Number.isFinite(wrongCount) ? wrongCount : 0));

  let newStatus: WordStatus;
  if (safeCorrect === 0 && safeWrong === 0) {
    newStatus = 'new';
  } else if (safeCorrect >= safeWrong) {
    newStatus = 'known';
  } else {
    newStatus = 'problem';
  }

  db.prepare('UPDATE words SET correct_count = ?, wrong_count = ?, status = ?, streak = 0 WHERE id = ?').run(
    safeCorrect,
    safeWrong,
    newStatus,
    id
  );
}

export function updateWordContent(
  id: string,
  updates: { arabicMeanings?: string[]; exampleSentences?: string[]; englishMeaning?: string | null; tags?: string[]; tag?: string | null }
): void {
  const current = db.prepare('SELECT * FROM words WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!current) return;

  if (updates.tags !== undefined || updates.tag !== undefined) setWordTags(id, updates.tags ?? (updates.tag ? [updates.tag] : []));
  const word = toWord(current);
  const nextArabic = updates.arabicMeanings ?? word.arabicMeanings;
  const nextSentences = updates.exampleSentences ? normalizeSentences(updates.exampleSentences) : word.exampleSentences;
  const nextEnglishMeaning =
    updates.englishMeaning !== undefined
      ? (updates.englishMeaning?.trim() || null)
      : (word.englishMeaning?.trim() || null);

  db.prepare('UPDATE words SET arabic_meanings = ?, example_sentences = ?, english_meaning = ? WHERE id = ?').run(
    JSON.stringify(nextArabic),
    JSON.stringify(nextSentences),
    nextEnglishMeaning,
    id
  );
}

export function deleteWord(id: string): void {
  db.prepare('DELETE FROM words WHERE id = ?').run(id);
}

export function getWordReviewHistory(wordId: string): WordReviewEvent[] {
  const rows = db
    .prepare('SELECT * FROM word_review_events WHERE word_id = ? ORDER BY created_at ASC, id ASC')
    .all(wordId) as Record<string, unknown>[];
  return rows.map(toReviewEvent);
}

function prepareImportedWordInsert() {
  return db.prepare(`
    INSERT INTO words (
      id, english, arabic_meanings, example_sentences, english_meaning, topic, status,
      wrong_count, correct_count, streak, interval, created_at, last_reviewed_at, tags
    ) VALUES (?, ?, ?, ?, ?, NULL, 'new', 0, 0, 0, 0, ?, NULL, ?)
  `);
}

export function bulkAddWords(
  words: Array<{ english: string; arabicMeanings: string[]; exampleSentences: string[]; englishMeaning?: string; tags?: string[] }>,
  trackImport = false,
): { added: number; skipped: number; skippedWords: string[] } {
  return db.transaction(() => {
    const existingRows = db.prepare('SELECT english FROM words').all() as Array<{ english: string }>;
    const seen = new Set(existingRows.map(word => word.english.toLowerCase()));
    const skippedWords: string[] = [];
    const snapshots: Word[] = [];
    const insert = prepareImportedWordInsert();
    const readWord = db.prepare('SELECT * FROM words WHERE id = ?');
    let added = 0;
    for (const word of words) {
      const english = normalizeEnglishWord(word.english);
      if (!english || seen.has(english)) {
        skippedWords.push(word.english);
        continue;
      }
      seen.add(english);
      const id = randomUUID();
      insert.run(
        id,
        english,
        JSON.stringify(word.arabicMeanings ?? []),
        JSON.stringify(normalizeSentences(word.exampleSentences ?? [])),
        word.englishMeaning?.trim() || null,
        nowIso(),
        '[]'
      );
      if (word.tags?.length) setWordTags(id, word.tags);
      if (trackImport) snapshots.push(toWord(readWord.get(id) as Record<string, unknown>));
      added += 1;
    }
    if (snapshots.length) {
      db.prepare('DELETE FROM word_import_history WHERE undone = 1').run();
      db.prepare('INSERT INTO word_import_history (words) VALUES (?)').run(JSON.stringify(snapshots));
    }
    return { added, skipped: skippedWords.length, skippedWords };
  }).immediate();
}

export type WordImportAction = 'undo' | 'redo';

export function getWordImportHistory(): Record<WordImportAction, number | null> {
  return db.prepare(`
    SELECT max(CASE WHEN undone = 0 THEN id END) AS undo,
           min(CASE WHEN undone = 1 THEN id END) AS redo
    FROM word_import_history
  `).get() as Record<WordImportAction, number | null>;
}

export function changeWordImportHistory(action: WordImportAction, id: number) {
  return db.transaction(() => {
    if (getWordImportHistory()[action] !== id) {
      return { error: 'Import history changed. Open the Data menu and try again.' };
    }
    const batch = db.prepare('SELECT words FROM word_import_history WHERE id = ?').get(id) as { words: string };
    const words = JSON.parse(batch.words) as Word[];
    if (action === 'undo') {
      const readWord = db.prepare('SELECT * FROM words WHERE id = ?');
      const hasReview = db.prepare('SELECT 1 FROM word_review_events WHERE word_id = ? LIMIT 1');
      for (const word of words) {
        const current = readWord.get(word.id) as Record<string, unknown> | undefined;
        if (!current || JSON.stringify(toWord(current)) !== JSON.stringify(word) || hasReview.get(word.id)) {
          return { error: `Cannot undo this import because "${word.english}" was edited, reviewed, or deleted after import.` };
        }
      }
      const remove = db.prepare('DELETE FROM words WHERE id = ?');
      for (const word of words) remove.run(word.id);
    } else {
      const exists = db.prepare('SELECT 1 FROM words WHERE id = ? OR english = ?');
      for (const word of words) {
        if (exists.get(word.id, word.english)) {
          return { error: `Cannot redo this import because "${word.english}" already exists.` };
        }
      }
      const insert = prepareImportedWordInsert();
      for (const word of words) {
        insert.run(word.id, word.english, JSON.stringify(word.arabicMeanings), JSON.stringify(word.exampleSentences),
          word.englishMeaning ?? null, word.createdAt, JSON.stringify(word.tags ?? []));
      }
    }
    db.prepare('UPDATE word_import_history SET undone = ? WHERE id = ?').run(action === 'undo' ? 1 : 0, id);
    return { count: words.length };
  }).immediate();
}


export function getWordStats(): { total: number; known: number; problem: number; new: number } {
  const total = Number((db.prepare('SELECT COUNT(*) AS c FROM words').get() as { c: number }).c);
  const known = Number((db.prepare("SELECT COUNT(*) AS c FROM words WHERE status = 'known'").get() as { c: number }).c);
  const problem = Number((db.prepare("SELECT COUNT(*) AS c FROM words WHERE status = 'problem'").get() as { c: number }).c);
  const newCount = Number((db.prepare("SELECT COUNT(*) AS c FROM words WHERE status = 'new'").get() as { c: number }).c);
  return { total, known, problem, new: newCount };
}

function computeIntervalFromEvents(events: ReviewResult[], status: WordStatus): number {
  if (events.length === 0) {
    return status === 'new' ? 0 : INITIAL_KNOWN_INTERVAL;
  }
  if (events[events.length - 1] === 'problem') {
    return INITIAL_KNOWN_INTERVAL;
  }
  let run = 0;
  for (let i = events.length - 1; i >= 0 && events[i] === 'known'; i--) {
    run += 1;
  }
  return run;
}

export function refreshWordIntervals(): { updated: number; distribution: Record<number, number> } {
  return db.transaction(() => {
    const eventRows = db
      .prepare('SELECT word_id, result, interval_after FROM word_review_events ORDER BY created_at ASC, rowid ASC')
      .all() as Array<{ word_id: string; result: ReviewResult; interval_after: number | null }>;

    const eventsByWord = new Map<string, ReviewResult[]>();
    const intervalsByWord = new Map<string, number | null>();
    for (const row of eventRows) {
      const list = eventsByWord.get(row.word_id) ?? [];
      list.push(row.result);
      eventsByWord.set(row.word_id, list);
      intervalsByWord.set(row.word_id, row.interval_after);
    }

    const words = db.prepare('SELECT id, status FROM words').all() as Array<{ id: string; status: WordStatus }>;
    const updateStmt = db.prepare('UPDATE words SET interval = ? WHERE id = ?');
    const distribution: Record<number, number> = {};

    for (const word of words) {
      const events = eventsByWord.get(word.id) ?? [];
      const interval = intervalsByWord.get(word.id) ?? computeIntervalFromEvents(events, word.status);
      updateStmt.run(interval, word.id);
      distribution[interval] = (distribution[interval] ?? 0) + 1;
    }
    return { updated: words.length, distribution };
  }).immediate();
}

export function getRiskWords(): RiskWord[] {
  const words = getAllWords();
  const now = Date.now();
  const oneDayMs = 24 * 60 * 60 * 1000;

  return words
    .filter((w) => w.status === 'known')
    .map((w) => {
      const correct = w.correctCount || 0;
      const wrong = w.wrongCount || 0;
      const totalReviews = correct + wrong;
      const learningRate = totalReviews > 0 ? correct / totalReviews : 0;
      const lastReviewedAt = w.lastReviewedAt ? new Date(w.lastReviewedAt).getTime() : null;
      const daysSinceReview = lastReviewedAt != null ? Math.floor((now - lastReviewedAt) / oneDayMs) : 365;
      return { ...w, daysSinceReview, learningRate, totalReviews };
    })
    .filter((w) => w.totalReviews > 0)
    .filter((w) => w.learningRate < 1)
    // Spaced-repetition gate: a known word is only at risk once it has gone
    // unreviewed for at least its current interval (in days).
    .filter((w) => w.interval > 0 && w.daysSinceReview >= w.interval)
    .sort((a, b) => {
      // Most overdue relative to its own interval comes first
      const overdueA = a.daysSinceReview - a.interval;
      const overdueB = b.daysSinceReview - b.interval;
      if (overdueB !== overdueA) return overdueB - overdueA;
      if (b.daysSinceReview !== a.daysSinceReview) return b.daysSinceReview - a.daysSinceReview;
      if (a.learningRate !== b.learningRate) return a.learningRate - b.learningRate;
      if ((b.wrongCount || 0) !== (a.wrongCount || 0)) return (b.wrongCount || 0) - (a.wrongCount || 0);
      return (a.correctCount || 0) - (b.correctCount || 0);
    })
    .map(({ learningRate: _, totalReviews: __, ...rest }) => rest);
}

function getDatesInRange(start: string, end: string): string[] {
  const out: string[] = [];
  const d = new Date(`${start}T12:00:00`);
  const endD = new Date(`${end}T12:00:00`);
  while (d <= endD) {
    out.push(d.toISOString().split('T')[0]);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

export function getReviewCountsByDateRange(startDate: string, endDate: string): DailyReviewCount[] {
  const dates = getDatesInRange(startDate, endDate);
  const stmt = db.prepare('SELECT count FROM daily_review_counts WHERE date = ?');
  return dates.map((date) => {
    const row = stmt.get(date) as { count: number } | undefined;
    return { date, count: row?.count ?? 0 };
  });
}

export function getEarliestReviewDate(): string | null {
  const row = db.prepare('SELECT date FROM daily_review_counts ORDER BY date ASC LIMIT 1').get() as
    | { date: string }
    | undefined;
  return row?.date ?? null;
}

export function getVocabularyProgress(startDate: string | null, endDate: string): Array<{
  date: string;
  added: number;
  reviewed: number;
}> {
  return db.prepare(`
    WITH cohort AS (
      SELECT id, created_at, date(created_at) AS added_on
      FROM words
      WHERE date(created_at) BETWEEN COALESCE(@startDate, '0000-01-01') AND @endDate
    ),
    first_reviews AS (
      SELECT MIN(date(events.created_at)) AS reviewed_on
      FROM cohort
      JOIN word_review_events AS events ON events.word_id = cohort.id
      WHERE julianday(events.created_at) >= julianday(cohort.created_at)
        AND date(events.created_at) <= @endDate
      GROUP BY cohort.id
    ),
    activity AS (
      SELECT added_on AS date, COUNT(*) AS added, 0 AS reviewed FROM cohort GROUP BY added_on
      UNION ALL
      SELECT reviewed_on, 0, COUNT(*) FROM first_reviews GROUP BY reviewed_on
    )
    SELECT date, SUM(added) AS added, SUM(reviewed) AS reviewed
    FROM activity
    GROUP BY date
    ORDER BY date
  `).all({ startDate, endDate }) as Array<{ date: string; added: number; reviewed: number }>;
}

export function getNewWordsLearned(startDate: string, endDate: string): Array<{ date: string; count: number }> {
  // Find each word's first review before filtering so later reviews cannot count in a new period.
  return db.prepare(`
    WITH first_reviews AS (
      SELECT MIN(date(created_at)) AS date
      FROM word_review_events
      GROUP BY word_id
    )
    SELECT date, COUNT(*) AS count
    FROM first_reviews
    WHERE date BETWEEN @startDate AND @endDate
    GROUP BY date
    ORDER BY date
  `).all({ startDate, endDate }) as Array<{ date: string; count: number }>;
}

export function getAllGrammarProgress(): GrammarProgress[] {
  const rows = db.prepare('SELECT * FROM grammar_progress ORDER BY level_id ASC, skill_id ASC').all() as Record<
    string,
    unknown
  >[];

  return rows.map((row) => ({
    skillId: String(row.skill_id),
    levelId: String(row.level_id) as GrammarProgress['levelId'],
    attempts: Number(row.attempts ?? 0),
    correct: Number(row.correct ?? 0),
    masteryPercent: Number(row.mastery_percent ?? 0),
    status: String(row.status) as GrammarSkillStatus,
    lastResult: row.last_result ? (String(row.last_result) as 'correct' | 'incorrect') : undefined,
    lastUpdated: row.last_updated ? String(row.last_updated) : undefined,
  }));
}

export function saveGrammarProgress(progress: GrammarProgress): void {
  const safe: GrammarProgress = {
    ...progress,
    attempts: Math.max(0, Math.floor(progress.attempts ?? 0)),
    correct: Math.max(0, Math.floor(progress.correct ?? 0)),
    masteryPercent: Math.max(0, Math.min(100, Math.floor(progress.masteryPercent ?? 0))),
    lastUpdated: progress.lastUpdated ?? nowIso(),
  };

  db.prepare(
    `INSERT INTO grammar_progress (
      skill_id, level_id, attempts, correct, mastery_percent, status, last_result, last_updated
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(skill_id) DO UPDATE SET
      level_id = excluded.level_id,
      attempts = excluded.attempts,
      correct = excluded.correct,
      mastery_percent = excluded.mastery_percent,
      status = excluded.status,
      last_result = excluded.last_result,
      last_updated = excluded.last_updated`
  ).run(
    safe.skillId,
    safe.levelId,
    safe.attempts,
    safe.correct,
    safe.masteryPercent,
    safe.status,
    safe.lastResult ?? null,
    safe.lastUpdated
  );
}

export function resetGrammarProgressForSkill(skillId: string): void {
  db.prepare('DELETE FROM grammar_progress WHERE skill_id = ?').run(skillId);
}

export function exportFullBackup(): BackupPayloadV1 {
  const words = getAllWords();
  const wordReviewEvents = (db
    .prepare('SELECT * FROM word_review_events ORDER BY created_at ASC, rowid ASC')
    .all() as Record<string, unknown>[]).map(toReviewEvent);

  const streakDataRows = db.prepare('SELECT * FROM streak_data').all() as Record<string, unknown>[];
  const streakData = streakDataRows.map((row) => toStreakData(row));

  const dailyReviewCounts = (db
    .prepare('SELECT * FROM daily_review_counts ORDER BY date ASC')
    .all() as Record<string, unknown>[]).map((row) => ({
    date: String(row.date),
    count: Number(row.count ?? 0),
  }));

  const grammarProgress = getAllGrammarProgress();
  const readingInbox = getReadingInbox();

  return {
    schemaVersion: 1,
    exportedAt: nowIso(),
    words,
    tags: getTags(),
    wordReviewEvents,
    streakData,
    dailyReviewCounts,
    grammarProgress,
    ...(readingInbox.length ? { readingInbox } : {}),
  };
}

export function importFullBackup(payload: BackupPayloadV1): {
  words: number;
  wordReviewEvents: number;
  streakData: number;
  dailyReviewCounts: number;
  grammarProgress: number;
} {
  const insertWord = db.prepare(`
    INSERT INTO words (
      id, english, arabic_meanings, example_sentences, english_meaning, topic, status,
      wrong_count, correct_count, streak, interval, created_at, last_reviewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertEvent = db.prepare(
    'INSERT INTO word_review_events (id, word_id, result, delta, created_at, interval_after, quick_recall) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  const insertStreak = db.prepare(
    'INSERT INTO streak_data (id, current_streak, longest_streak, last_activity_date, reviews_today, reviews_date) VALUES (?, ?, ?, ?, ?, ?)'
  );

  const insertDaily = db.prepare('INSERT INTO daily_review_counts (date, count) VALUES (?, ?)');

  const insertGrammar = db.prepare(
    `INSERT INTO grammar_progress (skill_id, level_id, attempts, correct, mastery_percent, status, last_result, last_updated)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM word_review_events').run();
    db.prepare('DELETE FROM words').run();
    db.prepare('DELETE FROM word_import_history').run();
    db.prepare('DELETE FROM word_tags').run();
    db.prepare('DELETE FROM streak_data').run();
    db.prepare('DELETE FROM daily_review_counts').run();
    db.prepare('DELETE FROM grammar_progress').run();
    db.prepare('DELETE FROM reading_inbox').run();

    for (const word of payload.words) {
      insertWord.run(
        word.id,
        normalizeEnglishWord(word.english),
        JSON.stringify(word.arabicMeanings ?? []),
        JSON.stringify(normalizeSentences(word.exampleSentences ?? [])),
        word.englishMeaning?.trim() || null,
        word.topic ?? null,
        word.status,
        word.wrongCount ?? 0,
        word.correctCount ?? 0,
        word.streak ?? 0,
        word.interval ?? 0,
        word.createdAt,
        word.lastReviewedAt ?? null
      );
    }

    for (const word of payload.words) {
      setWordTags(word.id, word.tags ?? (word.tag ? [word.tag] : []));
    }
    for (const entry of payload.readingInbox ?? []) {
      insertReadingInboxEntry(entry);
    }
    for (const tag of payload.tags ?? []) {
      db.prepare('INSERT INTO word_tags (name, last_used_at) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET last_used_at = excluded.last_used_at').run(tag.name, tag.lastUsedAt);
    }

    for (const event of payload.wordReviewEvents) {
      insertEvent.run(event.id, event.wordId, event.result, event.delta, event.createdAt, event.intervalAfter ?? null, Number(event.quickRecall === true));
    }

    for (const streak of payload.streakData) {
      insertStreak.run(
        streak.id,
        streak.currentStreak ?? 0,
        streak.longestStreak ?? 0,
        streak.lastActivityDate ?? '',
        streak.reviewsToday ?? 0,
        streak.reviewsDate ?? ''
      );
    }

    for (const row of payload.dailyReviewCounts) {
      insertDaily.run(row.date, row.count ?? 0);
    }

    for (const progress of payload.grammarProgress) {
      insertGrammar.run(
        progress.skillId,
        progress.levelId,
        progress.attempts ?? 0,
        progress.correct ?? 0,
        progress.masteryPercent ?? 0,
        progress.status,
        progress.lastResult ?? null,
        progress.lastUpdated ?? null
      );
    }
  });

  tx();

  return {
    words: payload.words.length,
    wordReviewEvents: payload.wordReviewEvents.length,
    streakData: payload.streakData.length,
    dailyReviewCounts: payload.dailyReviewCounts.length,
    grammarProgress: payload.grammarProgress.length,
  };
}

/** Commit review and activity together; retrying an event ID never counts twice. */
export function recordReview(wordId: string, result: ReviewResult, reviewId: string, recallMs?: number) {
  return db.transaction(() => {
    const findWord = db.prepare('SELECT * FROM words WHERE id = ?');
    const previous = db.prepare('SELECT * FROM word_review_events WHERE id = ?').get(reviewId) as Record<string, unknown> | undefined;
    if (previous) {
      const event = toReviewEvent(previous);
      if (event.wordId !== wordId || event.result !== result) throw new Error('Review ID conflict');
      const row = findWord.get(wordId) as Record<string, unknown>;
      return {
        streak: getStreakData(),
        word: toWord(row),
        quickRecallInterval: event.quickRecall ? event.intervalAfter : undefined,
      };
    }
    if (!findWord.get(wordId)) throw new Error('Word not found');

    let quickRecall = false;
    if (result === 'known') quickRecall = incrementCorrectCount(wordId, reviewId, recallMs);
    else incrementWrongCount(wordId, reviewId);

    const word = toWord(findWord.get(wordId) as Record<string, unknown>);
    return { streak: updateStreak(), word, quickRecallInterval: quickRecall ? word.interval : undefined };
  }).immediate();
}
