import { createServer } from 'node:http';
import { loadEnvFile } from 'node:process';
import handler from '../api/audit.js';
try { loadEnvFile('.env'); } catch (err) { if (err.code !== 'ENOENT') throw err; }
const server = createServer(async (req, res) => {
  if (req.url !== '/api/audit') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Use POST /api/audit.' }));
  }
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > 100_000) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Request exceeds 100 KB.' }));
      return;
    }
    parts.push(part);
  }
  req.body = Buffer.concat(parts);
  await handler(req, res);
});
server.listen(8787, '127.0.0.1', () => console.log('Claim AI API: http://127.0.0.1:8787/api/audit'));
