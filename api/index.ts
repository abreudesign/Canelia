import express from 'express';
import { mountApiRoutes } from '../src/server/apiApp.js';

const app = express();
const jsonParser = express.json({ limit: '50mb' });

app.use((req, res, next) => {
  if (req.body !== undefined && typeof req.body === 'object') {
    return next();
  }
  return jsonParser(req, res, next);
});

mountApiRoutes(app);

export default app;
