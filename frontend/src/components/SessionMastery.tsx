import { summarizeSessionMastery, type MasteryReview } from '../lib/wordMastery';
import type { Word } from '../types';
import { COLORS } from './WordMastery';

export default function SessionMastery({ reviews, total, words }: {
  reviews: MasteryReview[];
  total: number;
  words: Word[];
}) {
  const { levels, advanced, unchanged, dropped } = summarizeSessionMastery(reviews, words);
  const changedLevels = levels.filter(({ gained, lost }) => gained > 0 || lost > 0);
  if (changedLevels.length === 0) return null;

  return (
    <section className="mx-auto mb-6 max-w-xl rounded-2xl bg-gray-900/60 px-2 py-5 text-center">
      <h3 className="text-lg font-semibold text-white">Word mastery</h3>
      <p className="mt-1 text-sm text-gray-300">
        <strong className="text-emerald-300">{advanced} moved up</strong> · {unchanged} stayed ·{' '}
        <span className={dropped ? 'text-red-300' : ''}>{dropped} moved down</span>
      </p>
      {reviews.length < total && <p className="mt-1 text-xs text-gray-400">Changes available for {reviews.length} of {total} words.</p>}
      <div className="mt-5 flex flex-wrap justify-center gap-y-4">
        {changedLevels.map(({ id, label, gained, lost, count }, index) => (
          <div key={id} className={`w-1/3 sm:w-1/5 ${COLORS[id].text}`}>
            <div className="relative mx-auto flex aspect-square w-11/12 max-w-[84px] flex-col items-center justify-center rounded-full bg-gray-900 font-bold tabular-nums">
              <svg aria-hidden="true" viewBox="0 0 80 80" className="absolute inset-0 -rotate-90 fill-none stroke-current" strokeWidth="3">
                <circle cx="40" cy="40" r="37" opacity=".15" />
                <circle className="mastery-ring" cx="40" cy="40" r="37" pathLength="1" strokeDasharray="1"
                  strokeLinecap="round" style={{ animationDelay: `${index * 90}ms` }} />
              </svg>
              <div className={`mastery-change leading-tight ${gained && lost || Math.max(gained, lost) >= 100 ? 'text-base' : 'text-xl'}`}
                style={{ animationDelay: `${120 + index * 90}ms` }}>
                {gained > 0 && <div className="text-emerald-300">+{gained}<span className="sr-only"> moved into {label}</span></div>}
                {lost > 0 && <div className="text-red-400">−{lost}<span className="sr-only"> dropped from {label}</span></div>}
              </div>
            </div>
            <p className="mt-2 text-sm font-semibold">{label}</p>
            <p className="text-xs text-gray-400">{count} {count === 1 ? 'word' : 'words'} total</p>
          </div>
        ))}
      </div>
    </section>
  );
}
