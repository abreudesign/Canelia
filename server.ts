import express from 'express';
import { createServer as createViteServer } from 'vite';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { initServerTelegramEngine } from './src/utils/serverTelegram.js';
import { mountApiRoutes } from './src/server/apiApp.js';

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '50mb' }));
mountApiRoutes(app);

async function startServer() {
  const isDev = process.env.NODE_ENV !== 'production';

  if (isDev) {
    const vite = await createViteServer({
      server: { 
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    // Explicit fallback to serve transformed index.html only for HTML navigation requests
    app.use('*', async (req, res, next) => {
      const url = req.originalUrl;
      const cleanPath = url.split('?')[0];
      if (
        req.method !== 'GET' ||
        cleanPath.startsWith('/api/') ||
        /\.[a-z0-9]+$/i.test(cleanPath) ||
        !(req.headers.accept || '').includes('text/html')
      ) {
        return next();
      }
      try {
        let template = fs.readFileSync(path.resolve('.', 'index.html'), 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    app.use(express.static('dist'));
    app.get('*', (req, res) => {
      res.sendFile('dist/index.html', { root: '.' });
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
    initServerTelegramEngine().catch((err) => {
      console.warn('[ServerTelegram] Startup init error:', err?.message || err);
    });
  });

  server.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`Port ${PORT} in use, existing server process is active.`);
    } else {
      console.error('Server error:', err);
    }
  });
}

startServer();
