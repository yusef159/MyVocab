import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import WordSelector, { type WordSelectorDraft } from './WordSelector';
import {
  discardReadingEntry,
  finishReadingEntry,
  loadReadingInbox,
  suggestReadingMeaning,
  type ReadingInboxEntry,
} from '../lib/readingInbox';
import type { WordSuggestion } from '../types';
import { useVocabStore } from '../stores/vocabStore';

interface ReadingReviewProps {
  entry: ReadingInboxEntry;
  onLater: () => void;
  onDone: (message: string) => void;
  onEndBatch?: () => void;
}

function ReadingReview({ entry, onLater, onDone, onEndBatch }: ReadingReviewProps) {
  const [suggestion, setSuggestion] = useState<WordSuggestion>({
    english: entry.english,
    arabicMeanings: [],
    exampleSentences: [],
  });
  const [draft, setDraft] = useState<WordSelectorDraft>({ meanings: [], sentences: [], explanations: [], english: '' });
  const [working, setWorking] = useState<'suggest' | 'save'>();
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const hasSuggestions = suggestion.arabicMeanings.length > 0 && suggestion.exampleSentences.length > 0;
  const request = useRef<AbortController>();
  const loadWords = useVocabStore(state => state.loadWords);
  const loadStats = useVocabStore(state => state.loadStats);

  const inBatch = !!onEndBatch;
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (inBatch) window.scrollTo(0, 0);
  }, [entry.id, inBatch]);

  async function suggest() {
    const controller = new AbortController();
    request.current = controller;
    setWorking('suggest');
    setError('');
    try {
      const next = await suggestReadingMeaning(entry, controller.signal);
      if (controller.signal.aborted) return;
      if (!next.arabicMeanings.length || !next.exampleSentences.length) {
        setError('AI didn’t return both a meaning and an example. Try again or enter them manually.');
        return;
      }
      setSuggestion(next);
      setDraft(previous => ({
        ...previous,
        meanings: previous.arabicEdit?.trim() ? [] : [0],
        sentences: previous.sentenceEdit?.trim() ? [] : [0],
        explanations: [],
      }));
      setEditing(false);
    } catch {
      if (!controller.signal.aborted) setError('Could not get AI suggestions. Try again or enter them manually.');
    } finally {
      if (!controller.signal.aborted) setWorking(undefined);
    }
  }

  async function save(arabicMeanings: string[], examples: string[], englishMeaning?: string) {
    setWorking('save');
    setError('');
    try {
      const result = await finishReadingEntry(entry.id, arabicMeanings, examples, englishMeaning);
      if (result !== 'missing') {
        void loadWords();
        void loadStats();
      }
      onDone(result === 'saved'
        ? `Saved “${entry.english}” to My Words.`
        : result === 'duplicate'
          ? `“${entry.english}” is already in My Words.`
          : 'This entry has already been removed from the inbox.');
    } catch {
      setError('Could not save this entry. Your edits are still here.');
      setWorking(undefined);
    }
  }


  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {!hasSuggestions && (
          <button type="button" disabled={!!working} onClick={() => void suggest()}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">
            {working === 'suggest' ? 'Getting suggestions…' : 'Suggest with AI'}
          </button>
        )}
        <button type="button" disabled={!!working} aria-expanded={editing} onClick={() => setEditing(value => !value)}
          className="rounded-lg border border-gray-600 px-4 py-2 text-sm text-gray-200 hover:bg-gray-700 disabled:opacity-50">
          {editing ? 'Done editing' : hasSuggestions ? 'Edit details' : 'Enter manually'}
        </button>
        {onEndBatch && (
          <button type="button" disabled={!!working} onClick={onEndBatch}
            className="text-sm font-semibold text-gray-300 hover:underline disabled:opacity-50">
            Back to inbox
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <WordSelector
        suggestion={suggestion}
        controlledDraft={draft}
        onDraftChange={setDraft}
        compact={{ editing }}
        busy={!!working}
        skipLabel="Later"
        saveLabel="Save to My Words"
        onSkip={onLater}
        onSave={(_english, meanings, examples, _topic, englishMeaning) => void save(meanings, examples, englishMeaning)}
      />
    </div>
  );
}

export default function ReadingInbox() {
  const location = useLocation();
  const [entries, setEntries] = useState<ReadingInboxEntry[]>([]);
  const [active, setActive] = useState<string>();
  const [batch, setBatch] = useState<string[]>();
  const [removeId, setRemoveId] = useState<string>();
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState<string>(location.state?.captureNotice ?? '');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    void loadReadingInbox(controller.signal).then(items => {
      if (!controller.signal.aborted) setEntries(items);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [refresh]);

  const current = entries.find(item => item.id === (batch?.[0] ?? active));

  function startBatch() {
    setActive(undefined);
    setRemoveId(undefined);
    setRemoveError('');
    setNotice('');
    setBatch(entries.map(entry => entry.id));
  }

  function advanceBatch() {
    setBatch(previous => previous && previous.length > 1 ? previous.slice(1) : undefined);
  }

  function reviewLater() {
    setNotice('');
    if (batch) advanceBatch();
    else setActive(undefined);
  }

  function complete(message: string) {
    const remaining = entries.filter(item => item.id !== current?.id);
    setEntries(remaining);
    if (batch) advanceBatch();
    else {
      const nextIndex = Math.min(entries.findIndex(item => item.id === active), remaining.length - 1);
      setActive(remaining[nextIndex]?.id);
    }
    setNotice(message);
  }

  async function removeEntry(entry: ReadingInboxEntry) {
    setRemoving(true);
    setRemoveError('');
    try {
      await discardReadingEntry(entry.id);
      setEntries(previous => previous.filter(item => item.id !== entry.id));
      setRemoveId(undefined);
      setNotice(`Removed “${entry.english}” from the inbox.`);
    } catch {
      setRemoveError('Could not remove this entry. Try again.');
    } finally {
      setRemoving(false);
    }
  }

  return (
    <section className="mx-auto max-w-4xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-white">Reading Inbox</h2>
          {!loading && !error && <p className="text-sm text-gray-400">{entries.length} pending</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!loading && !error && !current && entries.length > 0 && (
            <button type="button" disabled={removing} onClick={startBatch}
              className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">
              Review all
            </button>
          )}
          <Link to="/scan" className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-500">
            Scan Book
          </Link>
        </div>
      </header>
      {notice && <p role="status" className="rounded-lg border border-emerald-800 bg-emerald-950/40 px-4 py-3 text-sm text-emerald-200">{notice}</p>}
      {removeError && <p role="alert" className="text-sm text-red-300">{removeError}</p>}
      {loading && <p role="status" className="text-gray-300">Loading inbox…</p>}
      {error && (
        <p role="alert" className="text-red-300">
          Could not load the inbox. <button className="underline" onClick={() => setRefresh(value => value + 1)}>Retry</button>
        </p>
      )}
      {!loading && !error && !entries.length && <p className="rounded-xl border border-gray-700 bg-gray-800 p-5 text-gray-300">No words waiting to be reviewed.</p>}
      {!loading && !error && !current && entries.length > 0 && (
        <ul className="divide-y divide-gray-700 rounded-xl border border-gray-700 bg-gray-800">
          {entries.map(entry => (
            <li key={entry.id} className="flex min-w-0 items-center gap-2 pr-2">
              <button type="button" disabled={removing}
                onClick={() => { setActive(entry.id); setRemoveId(undefined); setRemoveError(''); setNotice(''); }}
                className="min-w-0 flex-1 break-words rounded-lg px-4 py-3 text-left font-semibold text-white hover:bg-gray-700">
                {entry.english}
              </button>
              {removeId === entry.id ? (
                <div className="flex shrink-0 gap-2">
                  <button type="button" disabled={removing} onClick={() => void removeEntry(entry)}
                    aria-label={`Confirm removal of ${entry.english}`}
                    className="min-h-11 rounded-lg px-2 text-sm font-semibold text-red-300 hover:bg-gray-700 disabled:opacity-50">
                    {removing ? 'Removing…' : 'Remove'}
                  </button>
                  <button type="button" disabled={removing} onClick={() => { setRemoveId(undefined); setRemoveError(''); }}
                    className="min-h-11 rounded-lg px-2 text-sm text-gray-300 hover:bg-gray-700 disabled:opacity-50">
                    Cancel
                  </button>
                </div>
              ) : (
                <button type="button" disabled={removing} aria-label={`Remove ${entry.english}`}
                  onClick={() => { setRemoveId(entry.id); setRemoveError(''); setNotice(''); }}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-gray-400 hover:bg-gray-700 hover:text-red-300 disabled:opacity-50">
                  <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5" />
                  </svg>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {current && <ReadingReview key={current.id} entry={current} onLater={reviewLater} onDone={complete}
        onEndBatch={batch ? () => { setBatch(undefined); setNotice(''); } : undefined} />}
    </section>
  );
}
