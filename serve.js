// Simple static server for Velocity Rush, reachable from your local network.
// Usage: node serve.js [port]
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');

const root = __dirname;
const port = parseInt(process.argv[2], 10) || 8765;
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json',
};

http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(root, p));
  if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}).listen(port, '0.0.0.0', () => {
  console.log('\nVelocity Rush is running!\n');
  console.log('  This device:   http://localhost:' + port);
  for (const list of Object.values(os.networkInterfaces()))
    for (const n of list || [])
      if (n.family === 'IPv4' && !n.internal) console.log('  Local network: http://' + n.address + ':' + port);
  console.log('\nOpen a "Local network" address on any phone/PC on the same Wi-Fi.');
  console.log('Press Ctrl+C to stop.\n');
});
