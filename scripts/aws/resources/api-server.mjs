// Nginx serves the production assets. Keep Vite available on demand for the existing
// SSR and fallback routes without starting file watchers for ordinary API requests.
import { createServer } from 'node:http';

export function createApiServer(plugin, gateway, createFallback) {
  let fallback;
  const getFallback = () => {
    fallback ??= createFallback().catch(error => { fallback = undefined; throw error; });
    return fallback;
  };
  let handler;
  plugin.configureServer({
    middlewares: { use(fn) { handler = fn; } },
    ssrLoadModule: async (...args) => (await getFallback()).ssrLoadModule(...args)
  });
  const api = createServer(async (req, res) => {
    try {
      if (/^\/(storage|auth|rest)\/v1\//.test(req.url ?? '')) {
        gateway(req, res);
        return;
      }
      await handler(req, res, async () => (await getFallback()).middlewares(req, res));
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  return {
    listen: (port, host) => new Promise((resolve,reject) => {
      api.once('error',reject);
      api.listen(port,host,() => { api.off('error',reject); resolve(); });
    }),
    async close() {
      await new Promise(resolve => api.close(resolve));
      if (fallback) await (await fallback).close();
    }
  };
}
