import { useEffect, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getVocabularyProgress, type VocabularyActivityDay } from '../db';

const RANGES = [
  { label: '1 week', days: 7 },
  { label: '2 weeks', days: 14 },
  { label: '1 month', months: 1 },
  { label: '3 months', months: 3 },
  { label: '6 months', months: 6 },
  { label: '1 year', months: 12 },
  { label: 'All time' },
] as const;

const SERIES = [
  { key: 'reviewed', label: 'New words reviewed', color: '#34d399', dash: undefined },
  { key: 'added', label: 'Words added', color: '#fbbf24', dash: '6 4' },
] as const;

type Range = typeof RANGES[number];
type LineSelection = 'both' | typeof SERIES[number]['key'];

const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const monthDate = new Intl.DateTimeFormat(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const countFormat = new Intl.NumberFormat();
const dayMs = 86_400_000;

function toDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getStartDate(range: Range, today: string): string | undefined {
  const date = new Date(today);
  if ('days' in range) {
    date.setUTCDate(date.getUTCDate() - range.days + 1);
  } else if ('months' in range) {
    const day = date.getUTCDate();
    date.setUTCMonth(date.getUTCMonth() - range.months + 1, 0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
  } else {
    return undefined;
  }
  return toDateKey(date);
}

function buildProgressPoints(activity: VocabularyActivityDay[], startDate: string | undefined, endDate: string) {
  if (activity.length === 0) return { points: [], monthly: false };
  const start = new Date(startDate ?? activity[0].date);
  const end = new Date(endDate);
  const span = (end.getTime() - start.getTime()) / dayMs;
  const monthly = span > 183;
  const step = span > 31 ? 7 : 1;
  const points: VocabularyActivityDay[] = [];
  let added = 0;
  let reviewed = 0;
  let activityIndex = 0;
  let bucketStart = start;

  while (bucketStart <= end) {
    const bucketEnd = new Date(bucketStart);
    if (monthly) {
      bucketEnd.setUTCMonth(bucketEnd.getUTCMonth() + 1, 0);
    } else {
      bucketEnd.setUTCDate(bucketEnd.getUTCDate() + step - 1);
    }
    const date = toDateKey(bucketEnd > end ? end : bucketEnd);
    while (activityIndex < activity.length && activity[activityIndex].date <= date) {
      added += activity[activityIndex].added;
      reviewed += activity[activityIndex].reviewed;
      activityIndex += 1;
    }
    points.push({ date, added, reviewed });
    bucketEnd.setUTCDate(bucketEnd.getUTCDate() + 1);
    bucketStart = bucketEnd;
  }

  return { points, monthly };
}

export default function VocabularyProgress({ today }: { today: string }) {
  const [range, setRange] = useState<Range>(RANGES[2]);
  const [selection, setSelection] = useState<LineSelection>('both');
  const [result, setResult] = useState<{
    startDate: string | undefined;
    endDate: string;
    activity: VocabularyActivityDay[] | 'error';
  }>();
  const startDate = getStartDate(range, today);

  useEffect(() => {
    const controller = new AbortController();
    getVocabularyProgress(startDate, today, controller.signal)
      .then((activity) => {
        if (!controller.signal.aborted) setResult({ startDate, endDate: today, activity });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ startDate, endDate: today, activity: 'error' });
      });
    return () => controller.abort();
  }, [startDate, today]);

  const activity = result?.endDate === today && result.startDate === startDate ? result.activity : undefined;
  const { points, monthly } = buildProgressPoints(Array.isArray(activity) ? activity : [], startDate, today);
  const totals = points[points.length - 1];
  const summary = [
    { label: 'Added', value: totals?.added ?? 0, color: 'text-amber-300' },
    { label: 'Reviewed', value: totals?.reviewed ?? 0, color: 'text-emerald-300' },
    { label: 'Awaiting first review', value: totals ? totals.added - totals.reviewed : 0, color: 'text-gray-200' },
  ];

  return (
    <section aria-labelledby="vocabulary-progress-title" className="rounded-xl border border-gray-700 bg-gray-800 p-4 sm:p-6">
      <h3 id="vocabulary-progress-title" className="text-lg font-semibold text-white">Vocabulary Progress</h3>
      <div role="group" aria-label="Vocabulary progress date range" className="mt-4 flex flex-wrap gap-2">
        {RANGES.map((option) => (
          <button
            key={option.label}
            type="button"
            aria-pressed={range === option}
            onClick={() => setRange(option)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              range === option ? 'bg-emerald-700 text-white' : 'bg-gray-700 text-gray-200 hover:bg-gray-600'
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      {totals ? (
        <>
          <p aria-live="polite" className="mb-3 mt-5 text-sm text-gray-300">
            <span className="block text-3xl font-bold tabular-nums text-emerald-300 sm:text-4xl">
              {countFormat.format(totals.reviewed)} of {countFormat.format(totals.added)}
            </span>
            new words reviewed
          </p>
          <div className="h-56 min-w-0 sm:h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="#374151" strokeDasharray="4 4" vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={(date: string) => (monthly ? monthDate : shortDate).format(new Date(date))}
                  tick={{ fill: '#9ca3af', fontSize: 12 }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                />
                <YAxis
                  allowDecimals={false}
                  domain={[0, totals.added]}
                  tick={{ fill: '#9ca3af', fontSize: 12 }}
                  tickLine={false}
                  axisLine={false}
                  width="auto"
                />
                <Tooltip
                  isAnimationActive={false}
                  labelFormatter={(date) => `Through ${fullDate.format(new Date(String(date)))}`}
                  contentStyle={{ backgroundColor: '#111827', border: '1px solid #4b5563', borderRadius: 8 }}
                  labelStyle={{ color: '#e5e7eb' }}
                  cursor={{ stroke: '#6b7280', strokeDasharray: '4 4' }}
                />
                {SERIES.map(({ key, label, color, dash }) => (
                  <Line
                    key={key}
                    dataKey={key}
                    name={label}
                    stroke={color}
                    strokeDasharray={dash}
                    strokeWidth={2.5}
                    hide={selection !== 'both' && selection !== key}
                    dot={points.length <= 14 ? { r: 3, fill: '#1f2937' } : false}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div role="group" aria-label="Visible vocabulary progress lines" className="mt-2 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              aria-pressed={selection === 'both'}
              onClick={() => setSelection('both')}
              className={`rounded-lg border px-3 py-1.5 text-sm ${selection === 'both' ? 'border-gray-500 bg-gray-700 text-white' : 'border-transparent text-gray-300 hover:bg-gray-700'}`}
            >
              Both lines
            </button>
            {[...SERIES].reverse().map(({ key, label, color, dash }) => (
              <button
                key={key}
                type="button"
                aria-pressed={selection === key}
                onClick={() => setSelection(key)}
                className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm ${selection === key ? 'border-gray-500 bg-gray-700 text-white' : 'border-transparent text-gray-300 hover:bg-gray-700'}`}
              >
                <span aria-hidden="true" className={`w-4 border-t-2 ${dash ? 'border-dashed' : ''}`} style={{ borderColor: color }} />
                {label}
              </button>
            ))}
          </div>
          <dl className="mt-5 grid grid-cols-3 gap-2 sm:gap-3">
            {summary.map(({ label, value, color }) => (
              <div key={label} className="rounded-lg bg-gray-900/60 p-2.5 sm:p-4">
                <dt className="text-xs text-gray-300 sm:text-sm">{label}</dt>
                <dd className={`mt-1 text-xl font-semibold tabular-nums sm:text-2xl ${color}`}>{countFormat.format(value)}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p role="status" className="py-10 text-center text-sm text-gray-300">
          {activity === 'error' ? 'Could not load vocabulary progress.' : activity ? 'No new words were added in this period.' : 'Loading vocabulary progress…'}
        </p>
      )}
    </section>
  );
}
