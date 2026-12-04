
import { spawn, ChildProcess } from 'child_process';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import { gzip } from 'zlib';

const gzipAsync = promisify(gzip);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

let firebaseConfig: FirebaseConfig | null = null;

try {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');

  if (fs.existsSync(cfgPath)) {
    firebaseConfig = JSON.parse(
      fs.readFileSync(cfgPath, 'utf-8')
    ) as FirebaseConfig;
  }
} catch (err) {
  console.error('Failed to read Firebase configuration:', err);
}

const BOOTSTRAPPED_ADMIN_EMAIL = '23-04272@g.batstate-u.edu.ph';

const PORT = Number(process.env.PORT || 3000);
const PYTHON_PORT = Number(process.env.PYTHON_PORT || 8765);

const PYTHON_HOST = '127.0.0.1';

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error('Invalid server PORT configuration.');
}

if (!Number.isInteger(PYTHON_PORT) || PYTHON_PORT < 1 || PYTHON_PORT > 65535) {
  throw new Error('Invalid Python backend PORT configuration.');
}

// --------------------------------------------------
// PYTHON EXECUTABLE DETECTION
// --------------------------------------------------

function resolvePythonExecutable(): string {
  const configured = process.env.PYTHON_BIN?.trim();

  if (configured) {
    return configured;
  }

  // Windows virtual environment
  if (process.platform === 'win32') {
    const windowsPython = path.join(
      __dirname,
      '.venv',
      'Scripts',
      'python.exe'
    );

    if (fs.existsSync(windowsPython)) {
      return windowsPython;
    }
  }

  // Linux / Render virtual environment
  const linuxPython = path.join(
    __dirname,
    '.venv',
    'bin',
    'python3'
  );

  if (fs.existsSync(linuxPython)) {
    return linuxPython;
  }

  // System Python fallback
  return process.platform === 'win32' ? 'python' : 'python3';
}

// --------------------------------------------------
// BACKEND CONFIGURATION
// --------------------------------------------------

function resolveBackendConfiguration(): {
  url: string;
  useLocalPython: boolean;
} {
  const configured = process.env.PYTHON_BACKEND_URL?.trim();

  if (configured) {
    try {
      const parsed = new URL(configured);

      if (
        parsed.protocol === 'http:' ||
        parsed.protocol === 'https:'
      ) {
        return {
          url: parsed.origin,
          useLocalPython: false,
        };
      }
    } catch {
      console.warn(
        'Invalid PYTHON_BACKEND_URL. Using local Python backend.'
      );
    }
  }

  return {
    url: `http://${PYTHON_HOST}:${PYTHON_PORT}`,
    useLocalPython: true,
  };
}

const backendConfig = resolveBackendConfiguration();

const BACKEND_BASE_URL = backendConfig.url;
const USE_LOCAL_PYTHON = backendConfig.useLocalPython;

let pythonProc: ChildProcess | null = null;

// --------------------------------------------------
// START PYTHON FASTAPI BACKEND
// --------------------------------------------------

function startPythonBackend(): void {
  if (!USE_LOCAL_PYTHON) {
    console.log(
      `Using external Python backend: ${BACKEND_BASE_URL}`
    );
    return;
  }

  if (pythonProc && !pythonProc.killed) {
    console.log('Python backend is already running.');
    return;
  }

  const pythonBin = resolvePythonExecutable();

  console.log(
    `Starting Python FastAPI backend using: ${pythonBin}`
  );

  console.log(
    `Python backend address: ${BACKEND_BASE_URL}`
  );

  const child = spawn(
    pythonBin,
    [
      '-m',
      'uvicorn',
      'backend.main:app',
      '--host',
      PYTHON_HOST,
      '--port',
      String(PYTHON_PORT),
    ],
    {
      cwd: __dirname,
      env: {
        ...process.env,
        PYTHONPATH: __dirname,
        OMP_NUM_THREADS: '1',
        MKL_NUM_THREADS: '1',
        TOKENIZERS_PARALLELISM: 'false',
        HF_HUB_DISABLE_TELEMETRY: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    }
  );

  pythonProc = child;

  child.stdout?.on('data', (chunk: Buffer) => {
    process.stdout.write(`[fastapi] ${chunk.toString()}`);
  });

  child.stderr?.on('data', (chunk: Buffer) => {
    process.stderr.write(`[fastapi] ${chunk.toString()}`);
  });

  child.on('error', (err) => {
    console.error(
      '[fastapi] Failed to start Python backend:',
      err
    );

    if (pythonProc === child) {
      pythonProc = null;
    }
  });

  child.on('exit', (code, signal) => {
    console.error(
      `[fastapi] Process exited. Code: ${code}, Signal: ${signal}`
    );

    if (pythonProc === child) {
      pythonProc = null;
    }
  });
}

// --------------------------------------------------
// BACKEND CONNECTION WITH RETRIES
// --------------------------------------------------

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchBackend(
  targetUrl: string,
  options: RequestInit
): Promise<Response> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await fetch(targetUrl, {
        ...options,
        signal: AbortSignal.timeout(120000),
      });
    } catch (err) {
      lastError = err;

      console.warn(
        `[backend] Connection attempt ${attempt}/3 failed.`
      );

      if (attempt < 3) {
        await delay(500);
      }
    }
  }

  throw lastError;
}

// --------------------------------------------------
// FIREBASE ADMIN AUTHENTICATION
// --------------------------------------------------

async function verifyAdminBearerToken(
  authHeader?: string
): Promise<{ ok: boolean; error?: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      error: 'Missing Bearer authorization token',
    };
  }

  if (!firebaseConfig?.apiKey || !firebaseConfig?.projectId) {
    return {
      ok: false,
      error: 'Firebase configuration unavailable on server',
    };
  }

  const idToken = authHeader.slice('Bearer '.length).trim();

  if (!idToken) {
    return {
      ok: false,
      error: 'Empty authorization token',
    };
  }

  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        firebaseConfig.apiKey
      )}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(15000),
      }
    );

    if (!lookupRes.ok) {
      return {
        ok: false,
        error: 'Invalid or expired Firebase token',
      };
    }

    const lookupJson = (await lookupRes.json()) as {
      users?: Array<{
        localId: string;
        email?: string;
        emailVerified?: boolean;
      }>;
    };

    const user = lookupJson.users?.[0];

    if (!user || !user.emailVerified) {
      return {
        ok: false,
        error: 'Verified Firebase account required',
      };
    }

    if (user.email === BOOTSTRAPPED_ADMIN_EMAIL) {
      return { ok: true };
    }

    const dbId = firebaseConfig.firestoreDatabaseId || '(default)';

    const adminDocUrl =
      `https://firestore.googleapis.com/v1/projects/` +
      `${encodeURIComponent(firebaseConfig.projectId)}/databases/` +
      `${encodeURIComponent(dbId)}/documents/admins/` +
      `${encodeURIComponent(user.localId)}`;

    const adminRes = await fetch(adminDocUrl, {
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      signal: AbortSignal.timeout(15000),
    });

    if (adminRes.ok) {
      return { ok: true };
    }

    return {
      ok: false,
      error: 'Admin privileges required',
    };
  } catch (err) {
    console.error('[firebase] Admin verification failed:', err);

    return {
      ok: false,
      error: 'Token verification error',
    };
  }
}

// --------------------------------------------------
// COLLECT REQUEST BODY
// --------------------------------------------------

async function collectRawBody(
  req: express.Request
): Promise<Buffer | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') {
    return undefined;
  }

  const chunks: Buffer[] = [];

  for await (const chunk of req) {
    chunks.push(
      Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    );
  }

  return chunks.length > 0
    ? Buffer.concat(chunks)
    : undefined;
}

// --------------------------------------------------
// EXPRESS SERVER
// --------------------------------------------------

async function startServer(): Promise<void> {
  const app = express();

  // Start Python backend
  startPythonBackend();

  // ------------------------------------------------
  // ADMIN ROUTE PROTECTION
  // ------------------------------------------------

  app.use(
    [
      '/api/admin/reload-dataset',
      '/api/admin/upload-dataset',
    ],
    async (req, res, next) => {
      if (req.method !== 'POST') {
        return next();
      }

      const authCheck = await verifyAdminBearerToken(
        req.headers.authorization
      );

      if (!authCheck.ok) {
        return res.status(403).json({
          detail: authCheck.error || 'Forbidden',
        });
      }

      return next();
    }
  );

  // ------------------------------------------------
  // FASTAPI PROXY
  // ------------------------------------------------

  app.use('/api', async (req, res) => {
    const targetUrl = `${BACKEND_BASE_URL}/api${req.url}`;

    try {
      const bodyBuffer = await collectRawBody(req);

      const forwardHeaders: Record<string, string> = {};

      if (req.headers['content-type']) {
        forwardHeaders['content-type'] = String(
          req.headers['content-type']
        );
      }

      if (req.headers['accept']) {
        forwardHeaders['accept'] = String(
          req.headers['accept']
        );
      }

      const upstream = await fetchBackend(targetUrl, {
        method: req.method,
        headers: forwardHeaders,
        body: bodyBuffer
          ? new Uint8Array(bodyBuffer)
          : undefined,
      });

      res.status(upstream.status);

      upstream.headers.forEach((value, key) => {
        const lower = key.toLowerCase();

        if (
          lower !== 'transfer-encoding' &&
          lower !== 'content-encoding' &&
          lower !== 'content-length'
        ) {
          res.setHeader(key, value);
        }
      });

      const arrayBuf = await upstream.arrayBuffer();
      const rawBuf = Buffer.from(arrayBuf);

      const acceptEncoding = String(
        req.headers['accept-encoding'] || ''
      );

      const contentType = (
        upstream.headers.get('content-type') || ''
      ).toLowerCase();

      // Compress large JSON and text responses
      if (
        rawBuf.length > 1024 &&
        acceptEncoding.includes('gzip') &&
        (
          contentType.includes('json') ||
          contentType.includes('text')
        )
      ) {
        const compressed = await gzipAsync(rawBuf, {
          level: 4,
        });

        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader(
          'Content-Length',
          String(compressed.length)
        );

        return res.send(compressed);
      }

      return res.send(rawBuf);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Backend unavailable';

      console.error('[proxy] FastAPI connection failed:', message);

      if (!res.headersSent) {
        return res.status(503).json({
          detail:
            'ABSA backend is starting up or temporarily unreachable. Please retry in a moment.',
          cause: message,
        });
      }
    }
  });

  // ------------------------------------------------
  // VITE DEVELOPMENT SERVER
  // ------------------------------------------------

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } =
      await import('vite');

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
      },
      appType: 'spa',
    });

    app.use(vite.middlewares);
  } else {
    // ------------------------------------------------
    // PRODUCTION STATIC FILES
    // ------------------------------------------------

    const distDir = path.resolve(__dirname, 'dist');

    app.use(express.static(distDir));

    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // ------------------------------------------------
  // START HTTP SERVER
  // ------------------------------------------------

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log('------------------------------------');
    console.log('LaptopLens ABSA Server Started');
    console.log(`Frontend: http://localhost:${PORT}`);
    console.log(`Backend: ${BACKEND_BASE_URL}`);
    console.log(`Local Python: ${USE_LOCAL_PYTHON}`);
    console.log('------------------------------------');
  });

  // ------------------------------------------------
  // CLEANUP
  // ------------------------------------------------

  let shuttingDown = false;

  const cleanup = () => {
    if (shuttingDown) return;

    shuttingDown = true;

    console.log('Shutting down LaptopLens servers...');

    if (pythonProc && pythonProc.exitCode === null) {
      pythonProc.kill(
        process.platform === 'win32' ? undefined : 'SIGTERM'
      );
    }

    server.close(() => {
      process.exit(0);
    });

    setTimeout(() => {
      process.exit(1);
    }, 5000).unref();
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

// --------------------------------------------------
// APPLICATION ENTRY POINT
// --------------------------------------------------

startServer().catch((err) => {
  console.error('Failed to start LaptopLens server:', err);
  process.exit(1);
});
