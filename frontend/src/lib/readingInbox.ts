import axios from 'axios';
import type { WordSuggestion } from '../types';

export interface ReadingCapture {
  english: string;
  context?: string;
}

export interface ReadingInboxEntry extends ReadingCapture {
  id: string;
  createdAt: string;
}

const inboxUrl = '/api/data/reading-inbox';

export async function loadReadingInbox(signal?: AbortSignal) {
  const { data } = await axios.get<{ entries: ReadingInboxEntry[] }>(inboxUrl, { signal });
  return data.entries;
}

export async function saveReadingBatch(entries: ReadingCapture[]) {
  const { data } = await axios.post<{ added: number; skipped: string[] }>(inboxUrl, entries);
  return data;
}

export async function suggestReadingMeaning(entry: ReadingInboxEntry, signal: AbortSignal) {
  const { data } = await axios.post<{ suggestion?: Partial<WordSuggestion> }>('/api/words/suggest', {
    word: entry.english,
    context: entry.context,
  }, { signal });
  const options = (values: unknown) => Array.isArray(values)
    ? [...new Set(values.filter((value): value is string => typeof value === 'string').map(value => value.trim()).filter(Boolean))]
    : [];
  return {
    english: entry.english,
    arabicMeanings: options(data.suggestion?.arabicMeanings),
    exampleSentences: options(data.suggestion?.exampleSentences),
    englishMeaningOptions: options(data.suggestion?.englishMeaningOptions),
  };
}

export async function finishReadingEntry(
  id: string,
  arabicMeanings: string[],
  exampleSentences: string[],
  englishMeaning?: string,
) {
  try {
    const { data } = await axios.post<{ id: string | null; isDuplicate: boolean }>(`${inboxUrl}/${id}/finish`, {
      arabicMeanings,
      exampleSentences,
      englishMeaning,
    });
    return data.isDuplicate ? 'duplicate' : 'saved';
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) return 'missing';
    throw error;
  }
}

export async function discardReadingEntry(id: string) {
  await axios.delete(`${inboxUrl}/${id}`);
}
