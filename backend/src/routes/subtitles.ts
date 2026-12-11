import { Router } from 'express';
import { z } from 'zod';
import { addSubtitleImport, importWordList, queueView, removeQueuedWord, saveQueuedWord, startSubtitleSession, updateQueue } from '../services/subtitleQueue.js';

const router = Router();
const id = z.string().uuid();
const tags = z.array(z.string().trim().min(1).max(80)).max(50);
const indices = z.array(z.number().int().min(0).max(10)).max(10);
const draft = z.object({
  meanings: indices,
  sentences: indices,
  explanations: indices,
  english: z.string().max(4000),
  arabicEdit: z.string().max(1000).optional(),
  sentenceEdit: z.string().max(2000).optional(),
});

router.get('/', (_req, res) => res.json(queueView()));

const importFile = z.object({
  name: z.string().trim().max(255),
  content: z.string().min(1).max(1_000_000),
});

router.post('/imports', (req, res) => {
  const input = importFile.extend({
    name: z.string().trim().max(255).regex(/\.(txt|srt|vtt)$/i),
    minimum: z.enum(['B2', 'C1']),
  }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Choose a TXT, SRT or VTT file up to 1 MB.' });
  if (!process.env.OPENAI_API_KEY) return res.status(503).json({ error: 'Configure OPENAI_API_KEY on the server to analyze files.' });
  const { name, minimum, content } = input.data;
  if (!addSubtitleImport(name, minimum, content)) return res.status(400).json({ error: 'No readable text was found in the file.' });
  res.status(202).json(queueView());
});

router.post('/word-lists', (req, res) => {
  const input = importFile.refine(({ name }) => /\.txt$/i.test(name)).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Choose a TXT word list up to 1 MB.' });
  const { name, content } = input.data;
  const result = importWordList(name, content);
  if (result.error) return res.status(400).json({ error: result.error });
  res.status(201).json({ ...queueView(), importedCount: result.added });
});

router.post('/imports/:id/retry', (req, res) => {
  updateQueue(queue => {
    const job = queue.imports.find(item => item.id === req.params.id);
    if (job?.status === 'failed') job.status = 'pending';
  });
  res.json(queueView());
});

router.post('/session', (req, res) => {
  const input = z.object({ ids: z.array(id).min(1) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Select at least one queued word.' });
  if (!startSubtitleSession(input.data.ids)) return res.status(409).json({ error: 'The queue changed or a session is already active. Refresh the queue and try again.' });
  res.json(queueView());
});

router.patch('/session/:id', (req, res) => {
  const input = z.object({
    tags: tags.optional(),
    wordId: id.optional(),
    draft: draft.optional(),
    action: z.enum(['retry', 'later']).optional(),
  }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Invalid session update.' });
  const updated = updateQueue(queue => {
    const session = queue.session;
    if (!session || session.id !== req.params.id || !session.ids.length) return false;
    const { tags, wordId, draft, action } = input.data;
    if (draft || action) {
      const word = queue.words.find(item => item.id === wordId);
      if (!word || session.ids[0] !== word.id) return false;
      if (draft) word.draft = draft;
      if (action === 'retry') delete word.error;
      if (action === 'later' && session.ids.length > 1) session.ids.push(session.ids.shift()!);
    }
    if (tags) session.tags = tags;
    return true;
  });
  if (!updated) return res.status(409).json({ error: 'This review session has changed.' });
  res.json(queueView());
});

router.post('/session/:id/save/:wordId', (req, res) => {
  const input = z.object({
    arabicMeanings: z.array(z.string().trim().min(1).max(1000)).min(1).max(6),
    exampleSentences: z.array(z.string().trim().min(1).max(2000)).min(1).max(3),
    englishMeaning: z.string().trim().max(7000).optional(),
  }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: 'Choose a meaning and an example sentence.' });
  if (!saveQueuedWord(req.params.id, req.params.wordId, input.data)) {
    return res.status(409).json({ error: 'This word is no longer the current session word.' });
  }
  res.json(queueView());
});

router.delete('/words/:id', (req, res) => {
  updateQueue(queue => removeQueuedWord(queue, req.params.id));
  res.json(queueView());
});

router.delete('/words', (_req, res) => {
  updateQueue(queue => {
    queue.words = [];
    queue.session = null;
  });
  res.json(queueView());
});

export default router;
