import { Express } from 'express';
import { GoogleGenAI } from '@google/genai';
import {
  ensureServerTelegramLoaded,
  transcribeTelegramVoiceFile,
  updateServerTelegramConfig,
  getServerTelegramStatus,
  checkTelegramUpdatesOnServer,
  handleTelegramWebhookUpdate,
  enableTelegramWebhookOnServer,
  disableTelegramWebhookOnServer,
  getRecentServerProcessedSales,
} from '../utils/serverTelegram.js';
import { mountAssistantRoutes } from './assistantRoutes.js';

const getAI = () => {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY || '',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
};

const getTranscribeAI = () => {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY || '',
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
};

const VENEZUELAN_TRANSCRIBE_PROMPT = `Transcribe este audio con máxima exactitud en español venezolano.
El audio es una nota de voz de un pedido para una pastelería y repostería artesanal llamada Canelia.
El usuario dicta pedidos indicando el producto (por ejemplo: torta vainilla grande, torta piña pequeña, torta de chocolate, marmoleada, tres leches, quesillo), el cliente (por ejemplo: Cliente 1, Cliente 2, Cliente 3) y el monto, casi siempre en Bolívares (Bs.) o miles de bolívares (por ejemplo: "21.625 bolívares", "21625 bolívares", "10.380 Bs", "10380", "12.975 bolívares", "15.570 Bs", "25 mil bolívares", "veinticinco mil bolívares", "veintiún mil seiscientos veinticinco bolívares") o en dólares.
Conserva fielmente las cifras numéricas, palabras monetarias y nombres propios tal como fueron pronunciados.
Devuelve exclusivamente el texto transcrito sin comillas, sin encabezados y sin explicaciones adicionales.`;

export function mountApiRoutes(app: Express): void {
  /**
   * API Route: Transcribe Telegram audio/voice note
   */
  app.post('/api/telegram/transcribe-voice', async (req, res) => {
    try {
      const { token, fileId } = req.body || {};
      if (typeof token !== 'string' || typeof fileId !== 'string' || !token.trim() || !fileId.trim()) {
        return res.status(400).json({ ok: false, error: 'Faltan parámetros token o fileId' });
      }
      const cleanToken = token.trim();
      const cleanFileId = fileId.trim();
      if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(cleanToken) || !/^[A-Za-z0-9_-]{8,200}$/.test(cleanFileId)) {
        return res.status(400).json({ ok: false, error: 'Formato inválido de token o fileId' });
      }
      const transcript = await transcribeTelegramVoiceFile(cleanToken, cleanFileId);
      return res.json({ ok: true, transcript });
    } catch (err: any) {
      console.error('Error in /api/telegram/transcribe-voice:', err);
      return res.status(500).json({ ok: false, error: err?.message || 'Error al transcribir nota de voz' });
    }
  });

  /**
   * API Route: Telegram Bot Webhook (receives updates 24/7 from Telegram when deployed publicly)
   */
  app.post('/api/telegram/webhook', async (req, res) => {
    try {
      if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
        await ensureServerTelegramLoaded();
        await handleTelegramWebhookUpdate(req.body);
      }
    } catch (err) {
      console.error('Error handling Telegram webhook update:', err);
    }
    res.status(200).json({ ok: true });
  });

  /**
   * API Route: Get Server-Side Telegram Status
   */
  app.get('/api/telegram/status', async (_req, res) => {
    try {
      await ensureServerTelegramLoaded();
    } catch {
      // Non-fatal
    }
    res.json({ ok: true, ...getServerTelegramStatus() });
  });

  /**
   * API Route: Sync Telegram Config, Catalog & Rates to Backend Server + Firestore
   */
  app.post('/api/telegram/config', async (req, res) => {
    try {
      await ensureServerTelegramLoaded();
      const status = await updateServerTelegramConfig(req.body || {});
      res.json({ ok: true, ...status });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Error actualizando configuración de Telegram' });
    }
  });

  /**
   * API Route: Trigger immediate server-side Telegram update check
   */
  app.post('/api/telegram/sync-now', async (_req, res) => {
    try {
      await ensureServerTelegramLoaded();
      const newSales = await checkTelegramUpdatesOnServer();
      res.json({ ok: true, newSales, status: getServerTelegramStatus() });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'Error consultando Telegram' });
    }
  });

  /**
   * API Route: Recent sales processed by server-side Telegram engine
   */
  app.get('/api/telegram/recent-sales', async (_req, res) => {
    try {
      await ensureServerTelegramLoaded();
    } catch {
      // Non-fatal
    }
    res.json({ ok: true, sales: getRecentServerProcessedSales() });
  });

  /**
   * API Route: Enable Public Webhook (24/7 wake-up)
   */
  app.post('/api/telegram/enable-webhook', async (req, res) => {
    await ensureServerTelegramLoaded();
    const { baseUrl } = req.body || {};
    const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
    const inferredOrigin = vercelHost ? `https://${vercelHost}` : '';
    const targetBase = baseUrl || process.env.APP_URL || inferredOrigin || '';
    const result = await enableTelegramWebhookOnServer(targetBase);
    res.status(result.ok ? 200 : 400).json(result);
  });

  /**
   * API Route: Disable Webhook and return to Server Background Polling
   */
  app.post('/api/telegram/disable-webhook', async (_req, res) => {
    await ensureServerTelegramLoaded();
    const result = await disableTelegramWebhookOnServer();
    res.status(result.ok ? 200 : 400).json(result);
  });

  /**
   * Health check endpoint
   */
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      status: 'online',
      runtime: process.env.VERCEL ? 'vercel' : 'node',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * API Route: Generic audio transcription for browser/in-app audio recording
   */
  app.post('/api/transcribe', async (req, res) => {
    try {
      const { base64Audio, mimeType } = req.body || {};
      if (typeof base64Audio !== 'string' || !base64Audio.trim()) {
        return res.status(400).json({ ok: false, error: 'base64Audio es requerido' });
      }
      if (base64Audio.length > 20 * 1024 * 1024) {
        return res.status(413).json({ ok: false, error: 'Archivo de audio demasiado grande' });
      }
      const safeMimeType = typeof mimeType === 'string' && /^audio\/[a-zA-Z0-9.+-]+$/.test(mimeType)
        ? mimeType
        : 'audio/ogg';

      const extractTranscript = (resp: any): string => {
        const partsText: string[] = [];
        const candidates = resp?.candidates || [];
        for (const candidate of candidates) {
          const parts = candidate.content?.parts || [];
          for (const part of parts) {
            if (part.audioTranscription?.text && typeof part.audioTranscription.text === 'string') {
              const t = part.audioTranscription.text.trim();
              if (t) partsText.push(t);
            } else if (part.text && typeof part.text === 'string') {
              const t = part.text.trim();
              if (t) partsText.push(t);
            }
          }
        }
        if (partsText.length > 0) {
          return partsText.join(' ').trim();
        }
        if (typeof resp?.text === 'string' && resp.text.trim()) {
          return resp.text.trim();
        }
        return '';
      };

      let transcript = '';
      try {
        const ai = getTranscribeAI();
        const response = await ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: safeMimeType,
                  data: base64Audio,
                },
              },
              {
                text: VENEZUELAN_TRANSCRIBE_PROMPT,
              },
            ],
          },
        });
        transcript = extractTranscript(response);
      } catch (e: any) {
        console.warn('gemini-3.5-transcribe failed, using fallback:', e?.message);
      }

      if (!transcript) {
        for (const fallbackModel of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']) {
          try {
            const ai = getAI();
            const fallbackRes = await ai.models.generateContent({
              model: fallbackModel,
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType: safeMimeType,
                      data: base64Audio,
                    },
                  },
                  {
                    text: VENEZUELAN_TRANSCRIBE_PROMPT,
                  },
                ],
              },
            });
            transcript = extractTranscript(fallbackRes);
            if (transcript) break;
          } catch (fallbackErr: any) {
            console.error(`Fallback transcribe (${fallbackModel}) failed:`, fallbackErr?.message);
          }
        }
      }

      return res.json({ ok: true, transcript });
    } catch (err: any) {
      console.error('Error in /api/transcribe:', err);
      return res.status(500).json({ ok: false, error: err?.message || 'Error al transcribir' });
    }
  });

  // Assistant Intelligent Mini App routes
  mountAssistantRoutes(app);

  // JSON 404 for unhandled /api/* routes
  app.all('/api/*', (req, res) => {
    res.status(404).json({ ok: false, error: `Ruta API no encontrada: ${req.method} ${req.path}` });
  });
}
