import express from 'express';
import { serve } from 'inngest/express';
import { inngest } from './inngest/client.js';
import { runCancellationScript } from './jobs/run-cancellation-script.js';
import { verifyCancellation } from './jobs/verify-cancellation.js';

const app = express();
app.use(express.json());

app.use(
  '/api/inngest',
  serve({ client: inngest, functions: [runCancellationScript, verifyCancellation] }),
);

app.get('/health', (_req, res) => res.json({ ok: true }));

const PORT = process.env.PORT ?? 3001;
app.listen(PORT, () => console.log(`Worker running on :${PORT}`));
