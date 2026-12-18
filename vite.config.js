import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import auditHandler from './api/audit.js';

// Local Vite API middleware uses the same Web Request handler as Vercel.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  for (const key of ['GROQ_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY',
    'GROQ_FREE_TIER_CONFIRMED', 'GEMINI_FREE_TIER_CONFIRMED']) {
    if (env[key] && !process.env[key]) process.env[key] = env[key];
  }
  return {
    plugins: [
      react(),
      {
        name: 'claimledger-local-api',
        configureServer(server) {
          server.middlewares.use('/api/audit', async (req, res) => {
            try {
              const chunks = [];
              let size = 0;
              for await (const chunk of req) {
                size += chunk.length;
                if (size > 100_000) {
                  res.writeHead(413, { 'Content-Type': 'application/json' });
                  res.end(JSON.stringify({ error: 'Request exceeds 100 KB.' }));
                  return;
                }
                chunks.push(chunk);
              }
              const request = new Request('http://localhost/api/audit', {
                method: req.method,
                headers: req.headers,
                ...(req.method !== 'GET' && req.method !== 'HEAD'
                  ? { body: Buffer.concat(chunks) } : {}),
              });
              const result = await auditHandler(request);
              res.statusCode = result.status;
              result.headers.forEach((value, key) => res.setHeader(key, value));
              res.end(Buffer.from(await result.arrayBuffer()));
            } catch {
              if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'Local audit request failed.' }));
            }
          });
        },
      },
    ],
    server: { host: 'localhost', port: 5173 },
  };
});
