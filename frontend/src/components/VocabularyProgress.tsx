import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useDashboardSelection } from '../hooks/useDashboardSelection';
import { getNewWordsLearned, type DailyReviewCount } from '../db';

import type { Word } from '../types';
import { countWordAdditions } from '../lib/wordAdditions';

import { allTimeProgress } from '../lib/allTimeProgress';

const PERIODS = ['Week', 'Month', 'Year', 'All time'] as const;
type Period = typeof PERIODS[number];

const DAY_MS = 86_400_000;
const countFormat = new Intl.NumberFormat();
const averageFormat = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const percentFormat = new Intl.NumberFormat(undefined, { style: 'percent' });
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' });
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const monthYearFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });

function dateKey(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function getLearningSummary(activity: DailyReviewCount[], period: Period, today: string) {
  if (period === 'All time') return allTimeProgress(activity, today);
  const current = new Date(today);
  const year = current.getUTCFullYear();
  const month = current.getUTCMonth();
  const todayTime = current.getTime();

  const sunday = todayTime - current.getUTCDay() * DAY_MS;
  const windows = {
    Week: { start: sunday, end: sunday + 7 * DAY_MS, previous: sunday - 7 * DAY_MS },
    Month: {
      start: Date.UTC(year, month, 1),
      end: Date.UTC(year, month + 1, 1),
      previous: Date.UTC(year, month - 1, 1),
    },
    Year: {
      start: Date.UTC(year, 0, 1),
      end: Date.UTC(year + 1, 0, 1),
      previous: Date.UTC(year - 1, 0, 1),
    },
  };
  const { start, end, previous } = windows[period];
  const elapsedDays = (todayTime - start) / DAY_MS + 1;
  const previousEnd = dateKey(Math.min(start, previous + elapsedDays * DAY_MS));
  const previousStart = dateKey(previous);
  const previousTotal = activity.reduce((sum, { date, count }) => (
    date >= previousStart && date < previousEnd ? sum + count : sum
  ), 0);
  const counts = new Map(activity.map(({ date, count }) => [date, count]));

  const bucketDays = period === 'Week' ? 1 : 7;
  const points = [];
  for (let index = 0, bucketStart = start; bucketStart < end; index += 1) {
    const nextStart = period === 'Year'
      ? Date.UTC(year, index + 1, 1)
      : Math.min(end, bucketStart + bucketDays * DAY_MS);
    let count = 0;
    for (let day = bucketStart; day < nextStart && day <= todayTime; day += DAY_MS) {
      count += counts.get(dateKey(day)) ?? 0;
    }

    const label = period === 'Year'
      ? monthFormat.format(bucketStart)
      : period === 'Month' ? `Week ${index + 1}` : weekdayFormat.format(bucketStart);
    points.push({ label, count });
    bucketStart = nextStart;
  }

  const total = points.reduce((sum, point) => sum + point.count, 0);
  const mostProductive = points.reduce((best, point) => point.count > best.count ? point : best);
  const periodLabel = period === 'Year'
    ? String(year)
    : period === 'Month' ? monthYearFormat.format(start) : `${dateFormat.format(start)} – ${dateFormat.format(end - DAY_MS)}`;

  return {
    points,
    total,
    average: total / elapsedDays,
    percentChange: previousTotal > 0 ? (total - previousTotal) / previousTotal : null,
    bestLabel: mostProductive.count > 0 ? mostProductive.label : '—',
    bucketName: { Week: 'day', Month: 'week', Year: 'month' }[period],
    periodLabel,
  };
}

export default function VocabularyProgress({ today }: { today: string }) {
  const [result, setResult] = useState<{ date: string; counts: DailyReviewCount[] | 'error' }>();

  useEffect(() => {
    const controller = new AbortController();
    // The API requires a lower bound even for full history.
    getNewWordsLearned('0001-01-01', today, controller.signal)
      .then((counts) => {
        if (!controller.signal.aborted) setResult({ date: today, counts });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ date: today, counts: 'error' });
      });
    return () => controller.abort();
  }, [today]);

  const counts = result?.date === today ? result.counts : undefined;
  return <ProgressChart today={today} counts={counts} metric="learned" />;
}

export function WordsAdded({ today, words }: { today: string; words: Word[] }) {
  const counts = useMemo(() => countWordAdditions(words), [words]);
  return <ProgressChart today={today} counts={counts} metric="added" />;
}

function ProgressChart({ today, counts, metric }: {
  today: string;
  counts: DailyReviewCount[] | 'error' | undefined;
  metric: 'learned' | 'added';
}) {
  const [period, setPeriod] = useDashboardSelection(`words-${metric}-period`, PERIODS, 'Week');
  const title = `New words ${metric}`;
  const titleId = `new-words-${metric}-title`;
  const summary = getLearningSummary(Array.isArray(counts) ? counts : [], period, today);
  const { percentChange } = summary;
  const trendColor = percentChange === null || percentChange === 0
    ? 'text-gray-100'
    : percentChange > 0 ? 'text-emerald-400' : 'text-red-400';

  return (
    <section aria-labelledby={titleId} className="min-w-0 rounded-xl border border-gray-700 bg-gray-800 p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id={titleId} className="text-lg font-semibold text-white">{title}</h3>
        <p className="text-sm text-gray-400">{summary.periodLabel}</p>
      </div>
      <div role="group" aria-label={`${title} period`} className="mt-4 flex flex-wrap gap-1 sm:gap-2">
        {PERIODS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={period === option}
            onClick={() => setPeriod(option)}
            className={`rounded-full px-2 py-1.5 text-sm font-semibold sm:px-4 motion-safe:transition-colors ${
              period === option ? 'bg-gray-900 text-white' : 'text-gray-400 hover:bg-gray-700 hover:text-gray-100'
            }`}
          >
            {option}
          </button>
        ))}
      </div>

      {Array.isArray(counts) ? (
        <>
          <dl className="mt-5 flex justify-between gap-4" aria-live="polite">
            <div className="flex flex-col-reverse">
              <dt className="mt-1 text-sm text-gray-400">{metric === 'added' ? 'Words added' : title}</dt>
              <dd className="text-3xl font-semibold tabular-nums text-gray-100">{countFormat.format(summary.total)}</dd>
            </div>
            {period !== 'All time' && (
              <div className="flex flex-col-reverse text-right">
                <dt className="mt-1 text-sm text-gray-400">
                  {percentChange === null ? 'No activity in previous period' : 'vs. previous period'}
                </dt>
                <dd className={`text-2xl font-semibold tabular-nums ${trendColor}`}>
                  {percentChange === null
                    ? '—'
                    : `${percentChange > 0 ? '↑ ' : percentChange < 0 ? '↓ ' : ''}${percentFormat.format(Math.abs(percentChange))}`}
                </dd>
              </div>
            )}
          </dl>

          <div className="mt-6 h-52 min-w-0 sm:h-72">
            <ResponsiveContainer key={period} className="dashboard-chart-reveal" width="100%" height="100%">
              <BarChart data={summary.points} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="#4b5563" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#9ca3af', fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  interval={period === 'Year' || period === 'All time' ? 'preserveStartEnd' : 0}
                />
                <YAxis
                  allowDecimals={false}
                  domain={[0, (max: number) => Math.max(max, 4)]}
                  tick={{ fill: '#9ca3af', fontSize: 11 }}
                  tickFormatter={(value: number) => countFormat.format(value)}
                  tickLine={false}
                  axisLine={false}
                  width="auto"
                />
                <Tooltip
                  isAnimationActive={false}
                  contentStyle={{ backgroundColor: '#111827', border: '1px solid #4b5563', borderRadius: 8 }}
                  labelStyle={{ color: '#e5e7eb' }}
                  itemStyle={{ color: '#e5e7eb' }}
                  cursor={{ fill: 'rgba(156, 163, 175, 0.12)' }}
                />
                <Bar
                  dataKey="count"
                  name={title}
                  fill={metric === 'added' ? '#38bdf8' : '#6863f2'}
                  radius={5}
                  maxBarSize={112}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-gray-700 pt-4">
            <div>
              <dt className="text-sm text-gray-400">Average per day</dt>
              <dd className="mt-1 text-lg font-semibold text-gray-100">{averageFormat.format(summary.average)} words</dd>
            </div>
            <div>
              <dt className="text-sm text-gray-400">Most productive {summary.bucketName}</dt>
              <dd className="mt-1 text-lg font-semibold text-gray-100">{summary.bestLabel}</dd>
            </div>
          </dl>
        </>
      ) : (
        <p role="status" className="py-10 text-center text-sm text-gray-300">
          {counts === 'error' ? 'Could not load new words learned.' : 'Loading new words learned…'}
        </p>
      )}
    </section>
  );
}
