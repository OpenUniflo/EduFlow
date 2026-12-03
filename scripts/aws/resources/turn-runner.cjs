const { createServer } = require('node:http');
const { handleTurn } = require('./assistant-bundle.cjs');

process.umask(0o077);
let busy = false;
let cold = true;
const server = createServer(async (req, res) => {
  if (busy || req.method !== 'POST' || req.url !== '/api/assistant') {
    res.writeHead(409).end();
    return;
  }
  busy = true;
  const usage = process.cpuUsage();
  process.env.EDUFLOW_TURN_BASE_CPU = String(cold ? 0 : usage.user + usage.system);
  process.env.EDUFLOW_RECEIVED_AT = String(req.headers['x-eduflow-received-at']);
  delete req.headers['x-eduflow-received-at'];
  cold = false;
  try {
    await handleTurn(req, res);
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  } finally {
    busy = false;
    if (process.connected) process.send('done');
  }
});
process.once('disconnect', () => process.exit(0));
server.listen(process.argv[2], () => process.send('ready'));
