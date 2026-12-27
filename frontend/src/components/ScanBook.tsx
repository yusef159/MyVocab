import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import BookCamera from './BookCamera';
import { saveReadingBatch, type ReadingCapture } from '../lib/readingInbox';

const BATCH_LIMIT = 100;
const WORD_LIMIT = 100;
const normalizeEnglish = (text: string) => text.trim().replace(/\s+/g, ' ');
const isValid = (text: string) => text.length <= WORD_LIMIT && /\p{L}/u.test(text);

interface TrayEntry extends ReadingCapture {
  localId: number;
}

export default function ScanBook() {
  const [entries, setEntries] = useState<TrayEntry[]>([]);
  const [pasted, setPasted] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(true);
  const nextId = useRef(0);
  const savingRef = useRef(false);
  const navigate = useNavigate();

  function addEntry(entry: ReadingCapture) {
    if (savingRef.current) return;
    const english = normalizeEnglish(entry.english);
    setError('');
    if (!isValid(english)) {
      setFeedback('Select a word or phrase of up to 100 characters.');
      return;
    }
    if (entries.some(item => normalizeEnglish(item.english).toLowerCase() === english.toLowerCase())) {
      setFeedback(`“${english}” is already in this batch.`);
      return;
    }
    if (entries.length === BATCH_LIMIT) {
      setFeedback('Save this batch before adding more words.');
      return;
    }
    const localId = nextId.current++;
    setEntries(previous => [...previous, { ...entry, english, localId }]);
    setFeedback(`Added “${english}”.`);
    setPasted('');
  }

  function addPasted(event: FormEvent) {
    event.preventDefault();
    addEntry({ english: pasted });
  }

  async function save() {
    if (!entries.length || savingRef.current) return;
    const captures = entries.map(({ english, context }) => ({ english: normalizeEnglish(english), context }));
    if (captures.some(entry => !isValid(entry.english))) {
      setError('Each entry needs a word or phrase of up to 100 characters.');
      return;
    }
    setError('');
    setSaving(true);
    savingRef.current = true;
    setCameraOpen(false);
    try {
      const { added, skipped } = await saveReadingBatch(captures);
      const savedMessage = `Saved ${added} ${added === 1 ? 'entry' : 'entries'} to the Reading Inbox.`;
      const skippedMessage = skipped.length ? ` Skipped ${skipped.length} ${skipped.length === 1 ? 'duplicate' : 'duplicates'}.` : '';
      navigate('/reading-inbox', { replace: true, state: { captureNotice: savedMessage + skippedMessage } });
    } catch {
      setError('Could not save the batch. Your selected words are still here. Try again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-bold text-white">Scan Book</h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {entries.length > 0 && (
            <button type="button" onClick={() => document.getElementById('scan-word-tray')?.scrollIntoView({ block: 'nearest' })}
              className="text-sm font-semibold text-gray-200 hover:underline lg:hidden">
              {entries.length} selected
            </button>
          )}
          <Link to="/reading-inbox" className="text-sm font-semibold text-emerald-300 hover:underline" onClick={event => {
            if (savingRef.current || (entries.length && !window.confirm('Leave without saving this batch?'))) event.preventDefault();
          }}>
            Reading Inbox
          </Link>
        </div>
      </header>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]">
        <div className="min-w-0 space-y-3">
          {cameraOpen ? (
            <>
              <BookCamera onSelect={addEntry} />
              <button type="button" onClick={() => setCameraOpen(false)} className="text-sm text-gray-300 hover:underline">
                Close camera
              </button>
            </>
          ) : (
            <button type="button" disabled={saving} onClick={() => setCameraOpen(true)}
              className="rounded-lg border border-gray-600 px-4 py-2 text-sm text-gray-200 hover:bg-gray-700 disabled:opacity-40">
              Open camera
            </button>
          )}
        </div>
        <aside id="scan-word-tray" className="space-y-3 rounded-xl border border-gray-700 bg-gray-800 p-4">
          <h3 className="font-semibold text-white">Selected words <span className="text-gray-400">({entries.length})</span></h3>
          <form onSubmit={addPasted} className="flex items-end gap-2">
            <label className="min-w-0 flex-1 text-sm text-gray-300">
              Paste a word or phrase
              <input value={pasted} onChange={event => setPasted(event.target.value)} maxLength={WORD_LIMIT} disabled={saving}
                className="mt-1 w-full rounded-lg border border-gray-600 bg-gray-800 px-3 py-2 text-base text-white" />
            </label>
            <button type="submit" disabled={!pasted.trim() || saving}
              className="rounded-lg border border-gray-600 px-4 py-2 text-sm text-gray-200 hover:bg-gray-700 disabled:opacity-40">
              Add
            </button>
          </form>
          <p role="status" className="min-h-5 text-sm text-emerald-200">{feedback}</p>
          {entries.length > 0 && (
            <ol className="max-h-[48dvh] space-y-2 overflow-y-auto">
              {entries.map((entry, index) => (
                <li key={entry.localId} className="flex items-center gap-2">
                  <input aria-label={`Selected word ${index + 1}`} value={entry.english} maxLength={WORD_LIMIT} disabled={saving}
                    onChange={event => {
                      const english = event.target.value;
                      setEntries(previous => previous.map(item => item.localId === entry.localId ? { ...item, english } : item));
                    }}
                    className="min-w-0 flex-1 rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 text-base text-white" />
                  <button type="button" disabled={saving} aria-label={`Remove selected word ${index + 1}`}
                    className="shrink-0 rounded-lg px-2 py-2 text-sm text-gray-300 hover:bg-gray-700 hover:text-white"
                    onClick={() => {
                      setEntries(previous => previous.filter(item => item.localId !== entry.localId));
                      setFeedback('Selection removed.');
                    }}>
                    Remove
                  </button>
                </li>
              ))}
            </ol>
          )}
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          <button type="button" onClick={() => void save()} disabled={!entries.length || saving}
            className="w-full rounded-lg bg-emerald-600 px-4 py-3 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50">
            {saving ? 'Saving batch…' : 'Save to Reading Inbox'}
          </button>
        </aside>
      </div>
    </section>
  );
}
