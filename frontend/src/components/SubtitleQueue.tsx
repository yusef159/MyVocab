import { useEffect, useRef, useState } from 'react';
import type { WordSuggestion } from '../types';
import { useVocabStore } from '../stores/vocabStore';
import TagPicker from './TagPicker';
import WordSelector, { type WordSelectorDraft } from './WordSelector';

interface QueuedWord {
  id: string;
  english: string;
  excerpt: string;
  timestamp: string;
  source: string;
  level: string;
}
interface QueueView {
  words: QueuedWord[];
  imports: { id: string; name: string; status: 'pending' | 'failed' | 'done'; completed: number; total: number; added: number }[];
  session: {
    id: string;
    tags: string[];
    completed: number;
    total: number;
    remaining: number;
    current?: QueuedWord & { suggestion?: Omit<WordSuggestion, 'english'>; error?: boolean; draft?: WordSelectorDraft };
  } | null;
}

async function request(path = '', method = 'GET', data?: unknown): Promise<QueueView> {
  const response = await fetch('/api/subtitles' + path, {
    method,
    headers: data === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
    keepalive: method === 'PATCH',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error ?? 'Could not update the subtitle queue.');
  }
  return response.json();
}

// Keep edits and actions in order, including when Generate Words is remounted.
let outstanding: Promise<unknown> = Promise.resolve();
const button = 'rounded-lg border border-gray-600 px-3 py-2 text-sm text-gray-200 hover:bg-gray-700 disabled:opacity-50';
function readPendingEdit<T>(key: string): T | undefined {
  try {
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) as T : undefined;
  } catch {
    return undefined;
  }
}

const primary = 'rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50';

export default function SubtitleQueue() {
  const [view, setView] = useState<QueueView>();
  const [panel, setPanel] = useState<'queue' | 'session' | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [minimum, setMinimum] = useState('B2');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [savingEdits, setSavingEdits] = useState(0);
  const [editFailed, setEditFailed] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const confirmClear = useRef<HTMLDialogElement>(null);
  const mutationCount = useRef(0);
  const loadWords = useVocabStore(state => state.loadWords);
  const loadTags = useVocabStore(state => state.loadTags);
  const loadStats = useVocabStore(state => state.loadStats);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      const version = mutationCount.current;
      await outstanding;
      try {
        const next = await request();
        if (active && mutationCount.current === version) setView(next);
      } catch {
        if (active) setError('Could not load the subtitle queue. Retrying…');
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const mutate = (path: string, method: string, data?: unknown, edit = false) => {
    mutationCount.current++;
    const operation = outstanding.then(() => request(path, method, data));
    outstanding = operation.catch(() => {});
    setError('');
    if (edit) setSavingEdits(count => count + 1);
    else setBusy(true);
    return operation.then(next => {
      setView(next);
      return true;
    }).catch(reason => {
      if (edit) setEditFailed(true);
      setError(reason instanceof Error ? reason.message : 'Could not save changes.');
      return false;
    }).finally(() => {
      if (edit) setSavingEdits(count => count - 1);
      else setBusy(false);
    });
  };

  const session = view?.session;
  const sessionPath = session ? '/session/' + session.id : '';
  const current = session?.current;
  const draftKey = current ? `subtitle-draft:${session?.id}:${current.id}` : '';
  const tagsKey = session ? `subtitle-tags:${session.id}` : '';
  const pendingTags = tagsKey ? readPendingEdit<string[]>(tagsKey) : undefined;

  const persistEdit = (key: string, value: WordSelectorDraft | string[], payload: unknown) => {
    const encoded = JSON.stringify(value);
    try { localStorage.setItem(key, encoded); } catch { /* server remains available */ }
    return mutate(sessionPath, 'PATCH', payload, true).then(ok => {
      if (ok) {
        try { if (localStorage.getItem(key) === encoded) localStorage.removeItem(key); } catch { /* storage unavailable */ }
      }
      return ok;
    });
  };

  const retryEdits = async () => {
    setEditFailed(false);
    const draft = draftKey ? readPendingEdit<WordSelectorDraft>(draftKey) : undefined;
    const tags = tagsKey ? readPendingEdit<string[]>(tagsKey) : undefined;
    if (draft && current) await persistEdit(draftKey, draft, { wordId: current.id, draft });
    if (tags) await persistEdit(tagsKey, tags, { tags });
  };

  const openSession = () => {
    setPanel('session');
    void retryEdits();
  };

  const queuedIds = new Set(view?.words.map(word => word.id));
  const validSelection = selected.filter(id => queuedIds.has(id));
  const imports = view?.imports ?? [];
  const visibleImports = [
    ...imports.filter(job => job.status !== 'done').reverse(),
    ...imports.filter(job => job.status === 'done').slice(-5).reverse(),
  ];

  const upload = async () => {
    if (!file) return;
    if (file.size > 1_000_000) { setError('Choose a subtitle file under 1 MB.'); return; }
    setBusy(true);
    try {
      if (await mutate('/imports', 'POST', { name: file.name, minimum, content: await file.text() })) {
        setFile(null);
        if (fileInput.current) fileInput.current.value = '';
        setPanel('queue');
      }
    } catch {
      setError('Could not read the subtitle file.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4 rounded-xl border border-gray-700 bg-gray-800 p-4 sm:p-6" aria-labelledby="subtitle-queue-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="subtitle-queue-heading" className="text-lg font-semibold text-white">Subtitle vocabulary</h2>
        <div className="flex flex-wrap gap-2">
          <button className={button} aria-expanded={panel === 'queue'} onClick={() => setPanel(panel === 'queue' ? null : 'queue')}>
            Queued words{view ? ` (${view.words.length})` : ''}
          </button>
          {!!session?.remaining && panel !== 'session' && (
            <button className={primary} onClick={openSession}>Resume session</button>
          )}
        </div>
      </div>

      <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void upload(); }}>
        <label className="min-w-0 text-sm text-gray-300">
          Subtitle file
          <input ref={fileInput} type="file" accept=".srt,.vtt" onChange={event => setFile(event.target.files?.[0] ?? null)}
            className="mt-1 block w-full max-w-xs text-sm file:mr-3 file:rounded file:border-0 file:bg-gray-700 file:px-3 file:py-2 file:text-white" />
        </label>
        <label className="text-sm text-gray-300">
          Difficulty
          <select value={minimum} onChange={event => setMinimum(event.target.value)} className="mt-1 block rounded-lg border border-gray-600 bg-gray-900 p-2">
            <option value="B2">B2 and above</option>
            <option value="C1">C1–C2</option>
          </select>
        </label>
        <button disabled={!file || busy} className={primary}>Analyze subtitles</button>
      </form>
      <p className="text-sm text-gray-400">
        Dialogue is sent to OpenAI in batches for vocabulary analysis.
      </p>

      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {visibleImports.map(job => (
        <div key={job.id} className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-300">
          <span className="break-all">{job.name} · {job.status === 'done' ? `${job.added} words queued` : `${job.completed} of ${job.total} batches analyzed`}</span>
          {job.status === 'pending' && <progress aria-label={`Analyzing ${job.name}`} value={job.completed} max={job.total} className="accent-emerald-500" />}
          {job.status === 'failed' && <button className={button} disabled={busy} onClick={() => void mutate(`/imports/${job.id}/retry`, 'POST')}>Retry analysis</button>}
        </div>
      ))}

      {panel === 'queue' && (
        <div className="space-y-3 border-t border-gray-700 pt-4">
          {view?.words.length === 0 && <p className="text-sm text-gray-400">No words in the queue.</p>}
          {!!view?.words.length && <>
            <div className="flex flex-wrap items-center gap-2">
              <button className={primary} disabled={busy || !validSelection.length || !!session?.remaining} onClick={async () => {
                if (await mutate('/session', 'POST', { ids: validSelection })) {
                  setSelected([]);
                  setPanel('session');
                }
              }}>Start session{validSelection.length ? ` (${validSelection.length})` : ''}</button>
              {!session?.remaining && <button className={button} disabled={busy} onClick={() => setSelected(
                validSelection.length === view.words.length ? [] : view.words.map(word => word.id)
              )}>{validSelection.length === view.words.length ? 'Deselect all' : 'Select all'}</button>}
              <button className={button} disabled={busy} onClick={() => confirmClear.current?.showModal()}>Clear queue</button>
            </div>
            <ul className="max-h-96 divide-y divide-gray-700 overflow-auto">
              {view.words.map(word => (
                <li key={word.id} className="flex items-start gap-3 py-3">
                  <label className="flex min-w-0 flex-1 items-start gap-3">
                    <input type="checkbox" className="mt-1 accent-emerald-500" checked={selected.includes(word.id)}
                      disabled={!!session?.remaining || busy} onChange={event => {
                        const checked = event.target.checked;
                        setSelected(previous => checked ? [...previous, word.id] : previous.filter(id => id !== word.id));
                      }} />
                    <span className="min-w-0 break-words text-sm text-gray-300">
                      <strong className="text-white">{word.english}</strong> · {word.level}
                      <span className="block text-gray-400">{word.source} · {word.timestamp}</span>
                      <span className="block">{word.excerpt}</span>
                    </span>
                  </label>
                  <button className={button} aria-label={`Remove ${word.english}`} disabled={busy}
                    onClick={() => void mutate('/words/' + word.id, 'DELETE')}>Remove</button>
                </li>
              ))}
            </ul>
          </>}
        </div>
      )}

      {panel === 'session' && session && (
        <div className="space-y-3 border-t border-gray-700 pt-4">
          <p className="text-sm font-medium text-gray-200" id="subtitle-session-progress">
            {session.completed} of {session.total} words added
          </p>
          <progress aria-labelledby="subtitle-session-progress" className="h-2 w-full accent-emerald-500" value={session.completed} max={session.total || 1} />
          {!current ? <p className="text-sm text-emerald-300">Session complete.</p> : <>
            <p className="text-sm text-gray-300">{current.source} · {current.timestamp} · {current.excerpt}</p>
            <TagPicker label="Session tags" disabled={busy} value={pendingTags ?? session.tags}
              onChange={tags => { void persistEdit(tagsKey, tags, { tags }); }} />
            {editFailed && <button className={button} disabled={busy} onClick={() => void retryEdits()}>Retry saving edits</button>}
            {savingEdits > 0 && <p role="status" className="text-xs text-gray-400">Saving session edits…</p>}
            {current.error && <button className={button} disabled={busy} onClick={() => void mutate(sessionPath, 'PATCH', { wordId: current.id, action: 'retry' })}>
              Retry AI suggestions for {current.english}
            </button>}
            {!current.suggestion && !current.error && <p role="status" className="text-sm text-gray-300">Preparing suggestions for {current.english}…</p>}
            {!current.suggestion && session.remaining > 1 && <button className={button} disabled={busy}
              onClick={() => void mutate(sessionPath, 'PATCH', { wordId: current.id, action: 'later' })}>Review later</button>}
            {current.suggestion && <WordSelector key={current.id}
              suggestion={{ ...current.suggestion, english: current.english }}
              initialDraft={readPendingEdit<WordSelectorDraft>(draftKey) ?? current.draft}
              onDraftChange={draft => { void persistEdit(draftKey, draft, { wordId: current.id, draft }); }}
              busy={busy || !!pendingTags || editFailed}
              skipLabel="Review later"
              hideSkip={session.remaining < 2}
              onSkip={() => { if (session.remaining > 1) void mutate(sessionPath, 'PATCH', { wordId: current.id, action: 'later' }); }}
              onSave={async (_english, arabicMeanings, exampleSentences, _topic, englishMeaning) => {
                if (await mutate(`${sessionPath}/save/${current.id}`, 'POST', { arabicMeanings, exampleSentences, englishMeaning })) {
                  void Promise.allSettled([loadWords(), loadTags(), loadStats()]);
                }
              }}
            />}
          </>}
        </div>
      )}

      <dialog ref={confirmClear} className="m-auto max-w-md rounded-xl border border-gray-600 bg-gray-800 p-6 text-white backdrop:bg-black/60">
        <h3 className="text-lg font-semibold">Clear queued words?</h3>
        <p className="my-4 text-sm text-gray-300">This removes all queued words and discards unsaved session work. Words already in My Words will remain.</p>
        <div className="flex justify-end gap-2">
          <button className={button} onClick={() => confirmClear.current?.close()}>Cancel</button>
          <button className="rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold hover:bg-red-600" disabled={busy}
            onClick={async () => {
              confirmClear.current?.close();
              if (await mutate('/words', 'DELETE')) setSelected([]);
            }}>Clear queue</button>
        </div>
      </dialog>
    </section>
  );
}
