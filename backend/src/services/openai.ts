import OpenAI from 'openai';
import {
  autoScheduleWordsPrompt,
  explainWordPrompt,
  generateWordsPrompt,
  suggestMeaningsPrompt,
  type WordLevel,
} from '../prompts/wordGeneration.js';

let openaiClient: OpenAI | null = null;

function getOpenAIClient(): OpenAI {
  if (!openaiClient) {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error('OPENAI_API_KEY environment variable is not set. Please add it to your .env file.');
    }
    openaiClient = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
    });
  }
  return openaiClient;
}

export interface WordSuggestion {
  english: string;
  arabicMeanings: string[];
  exampleSentences: string[];
  englishMeaningOptions?: string[];
}

export interface EnglishExplanationResult {
  options: string[];
}

function parseWordSuggestions(content: string): WordSuggestion[] {
  const raw = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const parsed = JSON.parse(raw);
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  return arr.map((suggestion) => ({
    ...suggestion,
    englishMeaningOptions: Array.isArray(suggestion.englishMeaningOptions)
      ? [...new Set<string>(suggestion.englishMeaningOptions
          .filter((value: unknown): value is string => typeof value === 'string')
          .map((value: string) => value.trim())
          .filter(Boolean))].slice(0, 3)
      : [],
  })) as WordSuggestion[];
}

export async function generateWords(
  count: number,
  topic?: string,
  level?: WordLevel
): Promise<WordSuggestion[]> {
  const prompt = generateWordsPrompt(count, topic, level ?? 'B2');
  return generateWordsByPrompt(prompt, Math.max(2000, count * 450));
}

export async function generateAutoScheduledWords(
  count: number,
  userPrompt: string,
  excludedWords: string[] = []
): Promise<WordSuggestion[]> {
  const prompt = autoScheduleWordsPrompt(count, userPrompt, excludedWords);
  return generateWordsByPrompt(prompt, 2500);
}

async function generateWordsByPrompt(prompt: string, maxTokens: number): Promise<WordSuggestion[]> {
  const openai = getOpenAIClient();

  const response = await openai.chat.completions.create({
    model: 'gpt-6-luna',
    messages: [
      {
        role: 'user',
        content: prompt,
      },
    ],
    max_completion_tokens: maxTokens,
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error('No response from OpenAI');
  }

  try {
    return parseWordSuggestions(content);
  } catch (error) {
    console.error('Failed to parse OpenAI response:', content);
    throw new Error('Failed to parse AI response');
  }
}

export async function suggestMeanings(word: string, context?: string): Promise<WordSuggestion> {
  const prompt = suggestMeaningsPrompt(word, context);
  const openai = getOpenAIClient();

  const response = await openai.chat.completions.create({
    model: 'gpt-6-luna',
    messages: [
      {
        role: 'user',
        content: prompt,
      },
    ],
    max_completion_tokens: 800,
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error('No response from OpenAI');
  }

  try {
    const suggestions = parseWordSuggestions(content);
    if (!suggestions[0]) {
      throw new Error('No suggestion found');
    }
    return suggestions[0];
  } catch (error) {
    console.error('Failed to parse OpenAI response:', content);
    throw new Error('Failed to parse AI response');
  }
}

export async function suggestEnglishExplanation(word: string): Promise<EnglishExplanationResult> {
  const prompt = explainWordPrompt(word);
  const openai = getOpenAIClient();

  const response = await openai.chat.completions.create({
    model: 'gpt-6-luna',
    messages: [{ role: 'user', content: prompt }],
    max_completion_tokens: 300,
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error('No response from OpenAI');
  }

  try {
    const raw = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = JSON.parse(raw) as { options?: unknown };
    const options = (Array.isArray(parsed.options) ? parsed.options : [])
      .map((value) => String(value).trim())
      .filter(Boolean)
      .slice(0, 3);

    if (options.length === 0) {
      throw new Error('No explanation options found');
    }

    return { options };
  } catch (error) {
    console.error('Failed to parse OpenAI explanation response:', content);
    throw new Error('Failed to parse AI response');
  }
}

export async function analyzeSubtitleVocabulary(instructions: string, input: unknown): Promise<unknown> {
  const completion = await getOpenAIClient().chat.completions.create({
    model: 'gpt-6-luna',
    messages: [
      { role: 'system', content: instructions },
      { role: 'user', content: JSON.stringify(input) },
    ],
    response_format: { type: 'json_object' },
    max_completion_tokens: 6000,
  }, { timeout: 90_000, maxRetries: 1 });
  const choice = completion.choices[0];
  if (!choice?.message.content || choice.finish_reason !== 'stop') {
    throw new Error('Incomplete vocabulary analysis');
  }
  return JSON.parse(choice.message.content);
}
