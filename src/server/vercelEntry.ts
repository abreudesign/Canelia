import express from 'express';
import { mountApiRoutes } from './apiApp';

const app = express();
const jsonParser = express.json({ limit: '50mb' });

app.use((req, res, next) => {
  if (req.body !== undefined && typeof req.body === 'object') {
    return next();
  }
  return jsonParser(req, res, next);
});

mountApiRoutes(app);

export default function handler(req: express.Request, res: express.Response) {
  return app(req, res);
}
