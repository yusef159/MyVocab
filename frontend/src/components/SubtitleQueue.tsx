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
  level?: string;
}
interface QueueView {
  words: QueuedWord[];
  imports: { id: string; name: string; status: 'pending' | 'failed' | 'done'; completed: number; total: number; added: number }[];
  importedCount?: number;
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
    throw new Error(error?.error ?? 'Could not update the vocabulary queue.');
  }
  return response.json();
}

// Keep edits and actions in order, including when Generate Words is remounted.
let outstanding: Promise<unknown> = Promise.resolve();
const button = 'rounded-lg border border-gray-600 px-3 py-2 text-sm text-gray-200 enabled:hover:bg-gray-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-300 disabled:opacity-50';
function readPendingEdit<T>(key: string): T | undefined {
  try {
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) as T : undefined;
  } catch {
    return undefined;
  }
}

const primary = 'rounded-lg bg-gray-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors enabled:hover:bg-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-300 disabled:cursor-not-allowed disabled:bg-gray-700 disabled:text-gray-400';
const progressBar = 'block h-2 w-full appearance-none overflow-hidden rounded-full bg-gray-700 [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-gray-300 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-gray-700 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-gray-300';
const importModes = [
  { value: 'ai', label: 'Extract with AI', description: 'Find advanced vocabulary in text or subtitles.' },
  { value: 'list', label: 'Import word list', description: 'Queue words from a prepared TXT list.' },
] as const;
type ImportMode = typeof importModes[number]['value'];

export default function SubtitleQueue() {
  const [view, setView] = useState<QueueView>();
  const [panel, setPanel] = useState<'queue' | 'session' | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [importMode, setImportMode] = useState<ImportMode>('ai');
  const [importMessage, setImportMessage] = useState('');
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
        if (active) setError('Could not load the vocabulary queue. Retrying…');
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
      return next;
    }).catch(reason => {
      if (edit) setEditFailed(true);
      setError(reason instanceof Error ? reason.message : 'Could not save changes.');
      return null;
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
  const directImport = importMode === 'list';

  const changeImportMode = (mode: ImportMode) => {
    setImportMode(mode);
    setFile(null);
    setError('');
    setImportMessage('');
    if (fileInput.current) fileInput.current.value = '';
  };

  const upload = async () => {
    if (!file) return;
    setImportMessage('');
    if (file.size > 1_000_000) { setError('Choose a file up to 1 MB.'); return; }
    setBusy(true);
    try {
      const input = { name: file.name, content: await file.text() };
      const next = directImport
        ? await mutate('/word-lists', 'POST', input)
        : await mutate('/imports', 'POST', { ...input, minimum });
      if (next) {
        setFile(null);
        if (fileInput.current) fileInput.current.value = '';
        setPanel('queue');
        if (next.importedCount !== undefined) {
          const count = next.importedCount;
          setImportMessage(count === 0 ? 'Every entry is already queued or saved.' : `${count} ${count === 1 ? 'entry' : 'entries'} added to the queue.`);
        }
      }
    } catch {
      setError('Could not read the file.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-4 rounded-xl border border-gray-700 bg-gray-800 p-4 sm:p-6" aria-labelledby="vocabulary-import-heading">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div>
          <h2 id="vocabulary-import-heading" className="text-lg font-semibold text-white">Import vocabulary</h2>
          <p className="text-sm text-gray-400">Choose how to add words and phrases to your review queue.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" aria-expanded={panel === 'queue'} onClick={() => setPanel(panel === 'queue' ? null : 'queue')}
            className={`${button} inline-flex items-center gap-2 font-medium aria-expanded:border-gray-400 aria-expanded:bg-gray-700`}>
            Queued words
            {view && <span className="min-w-6 rounded-md bg-gray-900 px-1.5 py-0.5 text-center text-xs tabular-nums text-gray-200">{view.words.length}</span>}
          </button>
          {!!session?.remaining && panel !== 'session' && (
            <button className={primary} onClick={openSession}>Resume session</button>
          )}
        </div>
      </div>

      <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">Import method</legend>
        {importModes.map(mode => (
          <label key={mode.value} className="block">
            <input type="radio" name="vocabulary-import-mode" value={mode.value} checked={importMode === mode.value}
              onChange={() => changeImportMode(mode.value)} className="peer sr-only" />
            <span className="block cursor-pointer rounded-lg border border-gray-700 bg-gray-900/50 px-3 py-2.5 transition-colors hover:border-gray-500 peer-checked:border-gray-400 peer-checked:bg-gray-700 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-gray-300 peer-disabled:cursor-default">
              <span className="block text-sm font-semibold text-white">{mode.label}</span>
              <span className="mt-0.5 block text-xs leading-5 text-gray-300">{mode.description}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <form className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_14rem] lg:grid-cols-[minmax(0,1fr)_17rem]" onSubmit={event => { event.preventDefault(); void upload(); }}>
        <label className="flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border border-dashed border-gray-500 bg-gray-900/50 p-4 transition-colors hover:border-gray-400 hover:bg-gray-700/60 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-gray-300 sm:gap-4 sm:p-5">
          <input ref={fileInput} type="file" accept={directImport ? '.txt' : '.txt,.srt,.vtt'} disabled={busy}
            aria-labelledby="vocabulary-file-label" aria-describedby="vocabulary-file-details"
            onChange={event => setFile(event.target.files?.[0] ?? null)} className="sr-only" />
          <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-gray-700 text-xl font-medium text-gray-200">↑</span>
          <span className="min-w-0">
            <span id="vocabulary-file-label" className="block text-base font-semibold text-white">{file ? 'Change file' : 'Choose a file'}</span>
            <span id="vocabulary-file-details" className="mt-1 block break-words text-sm text-gray-400">
              {file ? file.name : directImport ? 'TXT · Up to 1 MB' : 'TXT, SRT or VTT · Up to 1 MB'}
            </span>
          </span>
        </label>
        <div className="flex flex-col justify-end gap-3 rounded-lg border border-gray-700 bg-gray-900/50 p-3">
          {directImport ? (
            <p className="text-xs leading-5 text-gray-300">Use one word or phrase per line. To include context, add a tab followed by the original sentence.</p>
          ) : <label className="block text-sm font-medium text-gray-200">
            Difficulty
            <select value={minimum} onChange={event => setMinimum(event.target.value)}
              className="mt-1.5 block w-full rounded-lg border border-gray-600 bg-gray-700 px-3 py-2 text-sm text-gray-100 [color-scheme:dark] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-300">
              <option value="B2">B2 and above</option>
              <option value="C1">C1–C2</option>
            </select>
          </label>}
          <button type="submit" disabled={!file || busy} className={`${primary} w-full`}>
            {directImport ? 'Add to queue' : 'Analyze file'}
          </button>
        </div>
      </form>
      <p className="text-xs leading-5 text-gray-400">
        {directImport
          ? 'AI generates details for selected words when you start a review session.'
          : 'Text from your file is sent to OpenAI in batches to identify vocabulary.'}
      </p>

      {importMessage && <p role="status" className="text-sm text-gray-200">{importMessage}</p>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {visibleImports.map(job => (
        <div key={job.id} className="space-y-3 rounded-lg border border-gray-700 bg-gray-900/50 p-3 sm:px-4">
          <p className="break-words text-sm font-medium text-gray-100">{job.name}</p>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400">
            <span>
              {job.status === 'done' ? `${job.added} words queued` : job.status === 'failed' ? 'Analysis paused' : 'Analyzing file'}
            </span>
            {job.status !== 'done' && <span className="tabular-nums">{job.completed} of {job.total} batches</span>}
          </div>
          {job.status !== 'done' && (
            <progress aria-label={`Analysis progress for ${job.name}`} value={job.completed} max={job.total} className={progressBar} />
          )}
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
            <ul className="max-h-96 space-y-2 overflow-auto">
              {view.words.map(word => (
                <li key={word.id} className="relative">
                  <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-gray-700 bg-gray-900/50 p-3 transition-colors hover:border-gray-500 hover:bg-gray-700/60 has-[:checked]:border-gray-400 has-[:checked]:bg-gray-700 has-[:disabled]:cursor-default has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-white">
                    <input type="checkbox" className="peer sr-only" aria-label={word.english} checked={selected.includes(word.id)}
                      disabled={!!session?.remaining || busy} onChange={event => {
                        const checked = event.target.checked;
                        setSelected(previous => checked ? [...previous, word.id] : previous.filter(id => id !== word.id));
                      }} />
                    <span aria-hidden="true" className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded border border-gray-500 bg-gray-900 text-transparent peer-checked:border-gray-100 peer-checked:bg-gray-100 peer-checked:text-gray-900">
                      <span className="-mt-0.5 text-sm font-bold">✓</span>
                    </span>
                    <span className="min-w-0 flex-1 break-words text-sm text-gray-300">
                      <span className="flex min-h-7 flex-wrap items-baseline gap-x-2 pr-[4.75rem]">
                        <strong className="max-w-full font-semibold text-white">{word.english}</strong>
                        {word.level && <span className="text-xs font-medium text-gray-300">{word.level}</span>}
                      </span>
                      <span className="block text-xs leading-5 text-gray-400">
                        {word.source}{word.timestamp && ` · ${word.timestamp}`}
                      </span>
                      {word.excerpt && <span className="mt-1 block">{word.excerpt}</span>}
                    </span>
                  </label>
                  <button className="absolute right-2 top-2 rounded-md px-2 py-1.5 text-xs text-gray-300 enabled:hover:bg-gray-600 enabled:hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-gray-300 disabled:opacity-50" aria-label={`Remove ${word.english}`} disabled={busy}
                    onClick={() => void mutate('/words/' + word.id, 'DELETE')}>Remove</button>
                </li>
              ))}
            </ul>
          </>}
        </div>
      )}

      {panel === 'session' && session && (
        <div className="space-y-3 border-t border-gray-700 pt-4">
          <p className="text-sm font-medium text-gray-200" id="vocabulary-session-progress">
            {session.completed} of {session.total} words added
          </p>
          <progress aria-labelledby="vocabulary-session-progress" className={progressBar} value={session.completed} max={session.total || 1} />
          {!current ? <p className="text-sm text-gray-200">Session complete.</p> : <>
            <p className="break-words text-sm text-gray-300">{current.source}{current.timestamp && ` · ${current.timestamp}`}{current.excerpt && ` · ${current.excerpt}`}</p>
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
