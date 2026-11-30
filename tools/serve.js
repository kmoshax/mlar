// Serves web/ on the LAN so a phone on the same Wi-Fi can open it.
import { networkInterfaces } from 'node:os';

const root = new URL('../web/', import.meta.url);
const port = Number(process.env.PORT ?? 8000);

Bun.serve({
  port,
  hostname: '0.0.0.0',
  async fetch(req) {
    const path = new URL(req.url).pathname.replace(/\/$/, '/index.html');
    const file = Bun.file(new URL('.' + path, root));
    return (await file.exists()) && !path.includes('..') ? new Response(file) : new Response('Not found', { status: 404 });
  },
});

const lan = Object.values(networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal && /^(192\.168|10\.)/.test(i.address));
console.log(`http://localhost:${port}` + (lan ? `   phone: http://${lan.address}:${port}` : ''));
