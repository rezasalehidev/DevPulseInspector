import { spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { DEFAULT_DEVPULSE_PORT } from '../core/host';
import { startDevPulseServer } from './server';

interface CliArgs {
  port: number;
  host: string;
  openBrowser: boolean;
  help: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  let port = DEFAULT_DEVPULSE_PORT;
  let host = '0.0.0.0';
  let openBrowser = true;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--no-open') {
      openBrowser = false;
    } else if (arg === '--port' || arg === '-p') {
      const next = argv[i + 1];
      const parsed = next ? Number(next) : Number.NaN;
      if (Number.isInteger(parsed) && parsed > 0 && parsed < 65536) {
        port = parsed;
        i += 1;
      }
    } else if (arg === '--host') {
      const next = argv[i + 1];
      if (next) {
        host = next;
        i += 1;
      }
    }
  }

  return { port, host, openBrowser, help };
}

function getLanIpAddress(): string | undefined {
  const nets = networkInterfaces();
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        return entry.address;
      }
    }
  }
  return undefined;
}

function openUrlInBrowser(url: string): void {
  const platform = process.platform;
  try {
    if (platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else if (platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // Browser launch is best-effort.
  }
}

function printHelp(): void {
  console.log(`
react-native-devpulse CLI

Usage:
  devpulse [options]

Options:
  -p, --port <number>   Port to listen on (default: ${DEFAULT_DEVPULSE_PORT})
      --host <address>  Host interface to bind (default: 0.0.0.0)
      --no-open         Do not automatically open the dashboard in browser
  -h, --help            Show this help message
`);
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const server = await startDevPulseServer({
    port: args.port,
    host: args.host,
  });

  const localUrl = `http://localhost:${server.port}`;
  const lanIp = getLanIpAddress();

  console.log('');
  console.log('  ⚡ DevPulse React Native DevTools');
  console.log(`  Dashboard : ${localUrl}`);
  if (lanIp) {
    console.log(`  Network   : http://${lanIp}:${server.port}`);
  }
  console.log(`  WebSocket : ws://localhost:${server.port}/ws`);
  console.log('');
  console.log('  Waiting for React Native app connections… (Ctrl+C to stop)');
  console.log('');

  if (args.openBrowser) {
    openUrlInBrowser(localUrl);
  }

  const shutdown = async () => {
    await server.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void main().catch((err) => {
  console.error('Failed to start DevPulse server:', err);
  process.exit(1);
});
