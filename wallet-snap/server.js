const http = require('http');
const fs = require('fs');
const path = require('path');

const port = Number(process.env.PORT || 9000);
const root = __dirname;
const siteRoot = path.join(root, 'site');

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function sendFile(res, file) {
  fs.readFile(file, (err, data) => {
    if (err) {
      send(res, err.code === 'ENOENT' ? 404 : 500, err.code === 'ENOENT' ? 'Not found' : 'Server error');
      return;
    }
    send(res, 200, data, types[path.extname(file)] || 'application/octet-stream');
  });
}

function safeJoin(base, urlPath) {
  const normalized = path.normalize(urlPath).replace(/^([/\\])+/, '');
  const file = path.join(base, normalized);
  return file.startsWith(base) ? file : null;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  if (pathname === '/' || pathname === '/index.html') {
    sendFile(res, path.join(siteRoot, 'index.html'));
    return;
  }

  if (pathname === '/health') {
    send(res, 200, JSON.stringify({ status: 'healthy' }), 'application/json; charset=utf-8');
    return;
  }

  if (pathname === '/snap.manifest.json') {
    sendFile(res, path.join(root, 'snap.manifest.json'));
    return;
  }

  if (pathname.startsWith('/dist/')) {
    const file = safeJoin(root, pathname);
    if (!file) {
      send(res, 400, 'Bad path');
      return;
    }
    sendFile(res, file);
    return;
  }

  const sitePath = pathname.startsWith('/site/') ? pathname.slice('/site/'.length) : pathname.slice(1);
  const file = safeJoin(siteRoot, sitePath);
  if (!file) {
    send(res, 400, 'Bad path');
    return;
  }
  sendFile(res, file);
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Zekko Snap server listening on http://0.0.0.0:${port}`);
});
