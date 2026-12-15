import { Router } from 'express';
import express from 'express';
import { createRequire } from 'node:module';
import { buildOpenApi } from '../services/openapi.service.js';

const require = createRequire(import.meta.url);
const r = Router();
r.get('/docs/openapi.json', (_req, res) => res.json(buildOpenApi()));
// The page and its init script are served from this origin so helmet's default CSP (no inline scripts) stays in force.
r.get('/docs/init.js', (_req, res) => res.type('js').send("window.ui = SwaggerUIBundle({ url: '/api/docs/openapi.json', dom_id: '#swagger-ui', persistAuthorization: true });"));
r.get('/docs', (_req, res) => res.type('html').send('<!doctype html><html><head><meta charset="utf-8"><title>Smart Restaurant API</title><link rel="stylesheet" href="/api/docs/assets/swagger-ui.css"></head><body><div id="swagger-ui"></div><script src="/api/docs/assets/swagger-ui-bundle.js"></script><script src="/api/docs/init.js"></script></body></html>'));
r.use('/docs/assets', (req, res, next) => (/^\/[\w.-]+\.(css|js|png)$/.test(req.path) ? next() : res.status(404).end()), express.static(require('swagger-ui-dist').getAbsoluteFSPath(), { index: false, dotfiles: 'deny', maxAge: '1d' }));
export default r;
