// A tiny headless-Chrome driver over the DevTools protocol (Node 24's global WebSocket), plus a static server for
// dist/. It exists so keyboard and DOM behaviour can be tested in a real browser without adding a dependency.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
};

export function findChrome(): string | null {
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    const found = spawnSync('which', [name], { encoding: 'utf8' });
    if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
  }
  return null;
}

export async function serveDirectory(root: string): Promise<{ url: string; server: Server }> {
  const server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)).replace(/^(\.\.[/\\])+/, '');
    let file = join(root, path);
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) {
      response.writeHead(404).end('not found');
      return;
    }
    response.writeHead(200, { 'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('static server has no port');
  return { url: `http://127.0.0.1:${address.port}`, server };
}

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void };

export class Tab {
  private nextId = 1;
  private pending = new Map<number, Pending>();
  readonly consoleErrors: string[] = [];

  constructor(private socket: WebSocket) {
    socket.addEventListener('message', (event) => this.onMessage(JSON.parse(String(event.data))));
  }

  private onMessage(message: any) {
    if (message.id !== undefined) {
      const waiting = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) waiting?.reject(new Error(`${message.error.message}`));
      else waiting?.resolve(message.result);
      return;
    }
    if (message.method === 'Page.javascriptDialogOpening') void this.send('Page.handleJavaScriptDialog', { accept: true });
    if (message.method === 'Runtime.exceptionThrown') this.consoleErrors.push(message.params.exceptionDetails.text + ' ' + (message.params.exceptionDetails.exception?.description ?? ''));
    if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) {
      this.consoleErrors.push(message.params.args.map((arg: any) => arg.value ?? arg.description).join(' '));
    }
  }

  send(method: string, params: object = {}): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async open(url: string, { width = 1440, height = 900, scheme = 'light' } = {}) {
    await Promise.all([this.send('Page.enable'), this.send('Runtime.enable')]);
    await this.viewport(width, height);
    await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await this.send('Page.navigate', { url });
    await this.waitFor('document.readyState === "complete"');
  }

  viewport(width: number, height: number) {
    return this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  }

  async eval<T = unknown>(expression: string): Promise<T> {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(`${result.exceptionDetails.text}: ${result.exceptionDetails.exception?.description ?? ''}`);
    return result.result.value as T;
  }

  async waitFor(condition: string, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await this.eval<boolean>(`Boolean(${condition})`)) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`timed out waiting for: ${condition}`);
  }

  async key(key: 'Enter' | 'Tab' | 'Escape' | ' ', { shift = false } = {}) {
    const codes = { Enter: 13, Tab: 9, Escape: 27, ' ': 32 } as const;
    const text = key === 'Enter' ? '\r' : key === ' ' ? ' ' : undefined;
    const base = { key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode: codes[key], modifiers: shift ? 8 : 0 };
    await this.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, text });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }

  async type(text: string) {
    await this.send('Input.insertText', { text });
  }

  async screenshot(file: string, fullPage = true) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: fullPage });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(file, Buffer.from(data, 'base64'));
  }
}

export class Browser {
  private constructor(private process: ChildProcess, private port: number, private profile: string) {}

  static async launch(chrome: string): Promise<Browser> {
    const profile = mkdtempSync(join(tmpdir(), 'taxfold-chrome-'));
    const flags = ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', `--user-data-dir=${profile}`, '--remote-debugging-port=0'];
    if (process.env.CI) flags.push('--no-sandbox');
    const child = spawn(chrome, [...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const port = await new Promise<number>((resolve, reject) => {
      let seen = '';
      const timer = setTimeout(() => reject(new Error(`chrome never announced a debugging port: ${seen}`)), 15_000);
      child.stderr!.on('data', (chunk) => {
        seen += String(chunk);
        const match = seen.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
        if (match) {
          clearTimeout(timer);
          resolve(Number(match[1]));
        }
      });
      child.on('exit', () => reject(new Error(`chrome exited early: ${seen}`)));
    });
    return new Browser(child, port, profile);
  }

  async newTab(): Promise<Tab> {
    const response = await fetch(`http://127.0.0.1:${this.port}/json/new?about:blank`, { method: 'PUT' });
    const target = (await response.json()) as { webSocketDebuggerUrl: string };
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve());
      socket.addEventListener('error', () => reject(new Error('devtools socket failed')));
    });
    return new Tab(socket);
  }

  close() {
    this.process.kill('SIGKILL');
    rmSync(this.profile, { recursive: true, force: true });
  }
}
