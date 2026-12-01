import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { WebSocketServer } from 'ws';
import { DevPulseHub } from './hub';

export interface StartServerOptions {
  port: number;
  host: string;
  dashboardDir?: string;
}

export interface RunningDevPulseServer {
  port: number;
  host: string;
  hub: DevPulseHub;
  close(): Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export function resolveDashboardDirectory(customDir?: string): string {
  if (customDir && existsSync(customDir)) {
    return customDir;
  }
  const distCandidate = resolve(__dirname, '../dashboard');
  if (existsSync(distCandidate)) {
    return distCandidate;
  }
  const srcCandidate = resolve(process.cwd(), 'src/dashboard');
  if (existsSync(srcCandidate)) {
    return srcCandidate;
  }
  return distCandidate;
}

function serveStaticFile(
  req: IncomingMessage,
  res: ServerResponse,
  dashboardDir: string,
  hub: DevPulseHub,
): void {
  const urlPath = (req.url ?? '/').split('?')[0] ?? '/';

  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        ok: true,
        sessions: hub.getSessions().length,
        dashboards: hub.getDashboardCount(),
      }),
    );
    return;
  }

  const relativePath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const safeRelative = normalize(relativePath).replace(/^(\.\.[/\\])+/, '');
  let targetFile = join(dashboardDir, safeRelative);

  if (!existsSync(targetFile)) {
    targetFile = join(dashboardDir, 'index.html');
  }

  if (!existsSync(targetFile)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('DevPulse dashboard assets not found.');
    return;
  }

  const ext = extname(targetFile).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const body = readFileSync(targetFile);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export async function startDevPulseServer(
  options: StartServerOptions,
): Promise<RunningDevPulseServer> {
  const hub = new DevPulseHub();
  const dashboardDir = resolveDashboardDirectory(options.dashboardDir);

  const httpServer = createServer((req, res) => {
    serveStaticFile(req, res, dashboardDir, hub);
  });

  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (socket) => {
    socket.on('message', (data) => {
      hub.handleMessage(socket, data.toString());
    });
    socket.on('close', () => {
      hub.handleDisconnect(socket);
    });
    socket.on('error', () => {
      hub.handleDisconnect(socket);
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    httpServer.once('error', rejectListen);
    httpServer.listen(options.port, options.host, () => {
      httpServer.removeListener('error', rejectListen);
      resolveListen();
    });
  });

  const address = httpServer.address();
  const actualPort =
    typeof address === 'object' && address !== null ? address.port : options.port;

  return {
    port: actualPort,
    host: options.host,
    hub,
    close: () =>
      new Promise<void>((resolveClose) => {
        wss.close(() => {
          httpServer.close(() => resolveClose());
        });
      }),
  };
}
