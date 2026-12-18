import type { RiskWord, Word } from '../types';
import { selectRiskReviewWords } from './riskReview';

export function selectQuickQuizWords(words: Word[], riskWords: RiskWord[], dailyGoal: number) {
  const goal = Number.isFinite(dailyGoal) ? Math.max(1, Math.floor(dailyGoal)) : 20;
  return { risk: selectRiskReviewWords(riskWords, goal), problem: words.filter(word => word.status === 'problem') };
}

