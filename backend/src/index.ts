import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import wordsRouter from './routes/words.js';
import grammarRouter from './routes/grammar.js';
import dataRouter from './routes/data.js';
import subtitlesRouter from './routes/subtitles.js';
import { startSubtitleWorker } from './services/subtitleQueue.js';
import telegramRouter from './routes/telegram.js';
import { startTelegramReminderScheduler } from './services/telegramReminder.js';
import { initDatabase } from './db/index.js';
import { startAutoWordScheduler } from './services/autoWordScheduler.js';
import { startAutoBackupScheduler } from './services/autoBackupScheduler.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 4000;

initDatabase();
startAutoWordScheduler();
startAutoBackupScheduler();
startTelegramReminderScheduler();
startSubtitleWorker();

app.use(cors());
app.use(express.json({ limit: '5mb' }));

// API routes
app.use('/api/words', wordsRouter);
app.use('/api/grammar', grammarRouter);
app.use('/api/data', dataRouter);
app.use('/api/telegram', telegramRouter);
app.use('/api/subtitles', subtitlesRouter);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Serve static frontend files
const frontendPath = path.join(__dirname, '../../frontend/dist');
app.use(express.static(frontendPath));

// Handle client-side routing - serve index.html for all non-API routes
app.get('*', (req, res) => {
  res.sendFile(path.join(frontendPath, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
