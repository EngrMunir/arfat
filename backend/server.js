const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const mysql = require('mysql2/promise');

const PORT = process.env.PORT || 4000;
const BASE_DIR = path.join(__dirname, 'generated');
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 30;
const cache = new Map();

const DB_HOST = process.env.DB_HOST;
const DB_USER = process.env.DB_USER;
const DB_PASSWORD = process.env.DB_PASSWORD;
const DB_NAME = process.env.DB_NAME;
const DB_PORT = process.env.DB_PORT ? Number(process.env.DB_PORT) : 3306;
let dbPool = null;

if (!fs.existsSync(BASE_DIR)) {
  fs.mkdirSync(BASE_DIR, { recursive: true });
}

function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
}

function applyRateLimit(req, res) {
  const ip = getClientIp(req);
  const now = Date.now();
  const entry = cache.get(ip) || [];
  const windowed = entry.filter((timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS);
  windowed.push(now);
  cache.set(ip, windowed);
  if (windowed.length > RATE_LIMIT_MAX) {
    res.writeHead(429, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end(JSON.stringify({ error: 'Too many requests. Please try again later.' }));
    return false;
  }
  return true;
}

function sendJson(res, payload, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 5_000_000) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function normalizeFileName(name) {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, '-');
  const safeName = path.basename(cleaned);
  return safeName || `generated-${Date.now()}`;
}

async function initDatabase() {
  if (!DB_HOST || !DB_USER || !DB_PASSWORD || !DB_NAME) {
    console.log('MySQL config not provided. Backend will use disk storage only.');
    return;
  }

  dbPool = mysql.createPool({
    host: DB_HOST,
    user: DB_USER,
    password: DB_PASSWORD,
    database: DB_NAME,
    port: DB_PORT,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
  });

  await dbPool.query(`
    CREATE TABLE IF NOT EXISTS generated_files (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      name VARCHAR(255) NOT NULL,
      file_type VARCHAR(50) NOT NULL,
      size BIGINT NOT NULL,
      created_at DATETIME NOT NULL,
      disk_path VARCHAR(1024) NOT NULL
    )
  `);
}

async function saveFileMetadata(metadata) {
  if (!dbPool) return;
  const { name, fileType, size, createdAt, diskPath } = metadata;
  await dbPool.execute(
    'INSERT INTO generated_files (name, file_type, size, created_at, disk_path) VALUES (?, ?, ?, ?, ?)',
    [name, fileType, size, createdAt, diskPath]
  );
}

async function queryFiles() {
  if (!dbPool) {
    return null;
  }

  const [rows] = await dbPool.query(
    'SELECT name, file_type AS fileType, size, created_at AS createdAt, disk_path AS diskPath FROM generated_files ORDER BY created_at DESC'
  );
  return rows.map((row) => ({
    name: row.name,
    size: row.size,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
    fileType: row.fileType,
    diskPath: row.diskPath,
  }));
}

function handleSaveFile(req, res) {
  parseBody(req)
    .then((data) => {
      const { fileName, content, isBase64 = false, fileType } = data;
      if (!fileName || !content) {
        sendJson(res, { error: 'fileName and content are required' }, 400);
        return;
      }

      const safeName = normalizeFileName(fileName);
      const outputPath = path.join(BASE_DIR, safeName);
      const buffer = isBase64 ? Buffer.from(content, 'base64') : Buffer.from(content, 'utf8');

      fs.writeFile(outputPath, buffer, async (err) => {
        if (err) {
          sendJson(res, { error: 'Unable to save file' }, 500);
          return;
        }
        const stats = fs.statSync(outputPath);
        const createdAt = new Date().toISOString();
        const responsePayload = {
          success: true,
          file: {
            name: safeName,
            size: stats.size,
            createdAt,
            fileType: fileType || path.extname(safeName).slice(1),
          },
        };

        try {
          await saveFileMetadata({
            name: safeName,
            fileType: responsePayload.file.fileType,
            size: stats.size,
            createdAt,
            diskPath: outputPath,
          });
        } catch (saveError) {
          console.warn('Could not save metadata to MySQL:', saveError.message || saveError);
        }

        sendJson(res, responsePayload);
      });
    })
    .catch(() => {
      sendJson(res, { error: 'Invalid request payload' }, 400);
    });
}

async function handleListFiles(req, res) {
  if (dbPool) {
    try {
      const rows = await queryFiles();
      sendJson(res, { files: rows });
      return;
    } catch (err) {
      console.warn('MySQL query failed, falling back to disk listing:', err.message || err);
    }
  }

  fs.readdir(BASE_DIR, (err, fileNames) => {
    if (err) {
      sendJson(res, { error: 'Unable to list files' }, 500);
      return;
    }
    const files = fileNames.map((name) => {
      const stats = fs.statSync(path.join(BASE_DIR, name));
      return {
        name,
        size: stats.size,
        createdAt: stats.birthtime.toISOString(),
        fileType: path.extname(name).slice(1),
        diskPath: path.join(BASE_DIR, name),
      };
    });
    sendJson(res, { files });
  });
}

const server = http.createServer((req, res) => {
  const parsedUrl = url.parse(req.url, true);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  if (!applyRateLimit(req, res)) {
    return;
  }

  if (req.method === 'POST' && parsedUrl.pathname === '/save-file') {
    handleSaveFile(req, res);
    return;
  }

  if (req.method === 'GET' && parsedUrl.pathname === '/files') {
    handleListFiles(req, res);
    return;
  }

  res.writeHead(404, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify({ error: 'Not found' }));
});

server.listen(PORT, async () => {
  try {
    await initDatabase();
  } catch (err) {
    console.warn('Database initialization failed:', err.message || err);
  }
  console.log(`Backend server listening on http://localhost:${PORT}`);
});
