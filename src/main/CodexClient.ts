import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import readline from 'node:readline';
import type { ApprovalDecision, AuraApp, AuraEvent, ElicitationAction, ElicitationField, ElicitationValue } from './types';

type RpcError = { code?: number; message?: string; data?: unknown };
type RpcMessage = { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: RpcError };
type Pending = { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };
type StoredState = { threadId?: string; threadIds?: Record<string, string> };
export type ThreadInstructionSettings = { disposition: string; behavior: string; commonPhrases: string };

function parseElicitationFields(schema: unknown): ElicitationField[] {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return [];
  const root = schema as Record<string, unknown>;
  const properties = root.properties;
  if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return [];
  const required = new Set(Array.isArray(root.required) ? root.required.filter((name): name is string => typeof name === 'string') : []);
  return Object.entries(properties as Record<string, unknown>).flatMap(([name, value]): ElicitationField[] => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
    const property = value as Record<string, unknown>;
    const title = typeof property.title === 'string' ? property.title : name;
    const description = typeof property.description === 'string' ? property.description : undefined;
    const enumValues = Array.isArray(property.enum) ? property.enum.filter((item): item is string => typeof item === 'string') : undefined;
    const oneOf = Array.isArray(property.oneOf) ? property.oneOf.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const option = item as Record<string, unknown>;
      return typeof option.const === 'string' ? [{ value: option.const, label: typeof option.title === 'string' ? option.title : option.const }] : [];
    }) : undefined;
    const options = enumValues?.map((item) => ({ value: item, label: item })) ?? oneOf;
    const isMulti = property.type === 'array';
    const type: ElicitationField['type'] = options?.length ? isMulti ? 'multiselect' : 'select' : property.type === 'boolean' ? 'boolean' : property.type === 'number' || property.type === 'integer' ? 'number' : 'text';
    const rawDefault = property.default;
    let defaultValue: ElicitationValue | undefined;
    if (typeof rawDefault === 'string' || typeof rawDefault === 'number' || typeof rawDefault === 'boolean') defaultValue = rawDefault;
    else if (Array.isArray(rawDefault) && rawDefault.every((item) => typeof item === 'string')) defaultValue = rawDefault;
    return [{ name, label: title, description, required: required.has(name), type, options, defaultValue }];
  });
}

export class CodexClient extends EventEmitter {
  private child: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<number, Pending>();
  private pendingApprovals = new Map<string | number, { method: string; allowed: Set<string> }>();
  private pendingElicitations = new Set<string | number>();
  private nextId = 1;
  private threadId: string | null = null;
  private modelId: string | null = null;
  private reasoningEffort: string | null = null;
  private collaborationMode: 'default' | 'plan' = 'default';
  private activeTurnId: string | null = null;
  private outputText = '';
  private ready = false;
  private stopping = false;
  private activeCharacter: string;

  constructor(private readonly state: StoredState, private readonly saveState: (state: StoredState) => void, private readonly workingDirectory: string, private getDeveloperInstructions: () => string, activeCharacter: string) {
    super();
    this.activeCharacter = activeCharacter;
    this.state.threadIds ??= {};
    if (state.threadId && !this.state.threadIds[activeCharacter]) this.state.threadIds[activeCharacter] = state.threadId;
    this.threadId = this.state.threadIds[activeCharacter] ?? null;
    this.state.threadId = this.threadId ?? undefined;
    this.saveState(this.state);
  }

  async start(): Promise<void> {
    if (this.ready) return;
    const codexBin = this.findCodexBinary();
    this.stopping = false;
    this.child = spawn(codexBin, ['app-server', '--stdio'], { cwd: this.workingDirectory, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const child = this.child;
    readline.createInterface({ input: child.stdout }).on('line', (line) => this.onLine(line));
    child.stderr.on('data', (data: Buffer) => {
      const text = data.toString().trim();
      if (text) this.emit('diagnostic', text.slice(-2000));
    });
    child.on('error', (error) => this.failAll(error));
    child.on('exit', (code, signal) => {
      this.ready = false;
      this.child = null;
      this.failAll(new Error(`Codex App Server exited (${code ?? signal ?? 'unknown'}).`));
      if (!this.stopping) this.emit('event', { type: 'state', state: 'error' });
    });

    await this.request('initialize', {
      clientInfo: { name: 'aura_agent', title: 'Aura Agent', version: '0.1.0' },
      capabilities: { experimentalApi: true, requestAttestation: false },
    });
    this.notify('initialized', {});
    this.ready = true;

    if (this.threadId) {
      try {
        const resumed = await this.request('thread/resume', { threadId: this.threadId, cwd: this.workingDirectory, approvalPolicy: 'on-request', sandbox: 'read-only', developerInstructions: this.getDeveloperInstructions() || undefined });
        this.captureThreadSettings(resumed);
        this.emit('event', { type: 'state', state: 'waiting' });
        return;
      } catch (error) {
        this.emit('diagnostic', `Saved thread could not be resumed; creating a new Aura thread: ${String(error)}`);
        this.threadId = null;
        this.persistActiveThread();
      }
    }

    this.emit('event', { type: 'state', state: 'waiting' });
  }

  async listApps(): Promise<AuraApp[]> {
    if (!this.ready) await this.start();
    const apps: AuraApp[] = [];
    let cursor: string | null = null;
    const seen = new Set<string>();
    do {
      const page = await this.request('app/list', { threadId: this.threadId, cursor, limit: 100 }) as { data?: AuraApp[]; nextCursor?: string | null };
      if (Array.isArray(page.data)) apps.push(...page.data.filter((app) => typeof app.id === 'string' && typeof app.name === 'string'));
      cursor = page.nextCursor ?? null;
      if (cursor && seen.has(cursor)) break;
      if (cursor) seen.add(cursor);
    } while (cursor && seen.size < 30);
    return apps;
  }

  async useApp(appId: string): Promise<void> {
    const app = (await this.listApps()).find((item) => item.id === appId);
    if (!app || !app.isAccessible || !app.isEnabled) throw new Error('This app is not connected and enabled for this Codex thread yet.');
    await this.sendPrompt(`Use ${app.name} to continue my previous request.`, app);
  }

  async sendPrompt(text: string, app?: AuraApp): Promise<void> {
    if (!this.ready) await this.start();
    if (!this.threadId) await this.createThread();
    if (this.activeTurnId) throw new Error('A Codex turn is already running.');
    this.outputText = '';
    this.emit('event', { type: 'state', state: 'thinking' });
    await this.request('turn/start', {
      threadId: this.threadId,
      input: [{ type: 'text', text, text_elements: [] }, ...(app ? [{ type: 'mention', name: app.name, path: `app://${app.id}` }] : [])],
      cwd: this.workingDirectory,
      collaborationMode: this.modelId ? {
        mode: this.collaborationMode,
        settings: { model: this.modelId, reasoning_effort: this.reasoningEffort, developer_instructions: this.getDeveloperInstructions() || null },
      } : undefined,
    });
    if (!app && /\b(connect|authorize|enable|link|install)\b/i.test(text)) {
      const thread = this.threadId;
      void this.listApps().then((apps) => {
        if (this.threadId !== thread) return;
        const normalized = text.toLowerCase();
        const matches = apps.filter((item) => normalized.includes(item.name.toLowerCase()));
        if (matches.length) this.emit('event', { type: 'app-suggestion', apps: matches.slice(0, 5) });
      }).catch((error: unknown) => this.emit('diagnostic', `Could not load Codex apps: ${String(error)}`));
    }
  }

  async interrupt(): Promise<void> {
    if (!this.threadId || !this.activeTurnId) return;
    await this.request('turn/interrupt', { threadId: this.threadId, turnId: this.activeTurnId });
  }

  async startNewThread(): Promise<void> {
    if (!this.ready) await this.start();
    for (const [requestId, pending] of this.pendingApprovals) {
      if (pending.allowed.has('decline')) this.resolveApproval(requestId, 'decline');
    }
    for (const requestId of this.pendingElicitations) this.respondToElicitation(requestId, 'cancel');
    if (this.threadId && this.activeTurnId) {
      try { await this.interrupt(); } catch { /* a fresh thread can still be started */ }
    }
    this.activeTurnId = null;
    this.threadId = null;
    this.modelId = null;
    this.reasoningEffort = null;
    this.collaborationMode = 'default';
    this.persistActiveThread();
    this.outputText = '';
    await this.createThread();
    this.emit('event', { type: 'thread-reset' });
    this.emit('event', { type: 'state', state: 'waiting' });
  }

  async switchCharacter(character: string): Promise<void> {
    if (character === this.activeCharacter) return;
    if (!this.ready) await this.start();
    for (const [requestId, pending] of this.pendingApprovals) {
      if (pending.allowed.has('decline')) this.resolveApproval(requestId, 'decline');
    }
    for (const requestId of this.pendingElicitations) this.respondToElicitation(requestId, 'cancel');
    if (this.threadId && this.activeTurnId) {
      try { await this.interrupt(); } catch { /* the other character's thread can still be selected */ }
    }
    this.activeTurnId = null;
    this.activeCharacter = character;
    this.threadId = this.state.threadIds?.[character] ?? null;
    this.modelId = null;
    this.reasoningEffort = null;
    this.collaborationMode = 'default';
    this.state.threadId = this.threadId ?? undefined;
    this.saveState(this.state);
    this.outputText = '';
    if (this.threadId) {
      try {
        const resumed = await this.request('thread/resume', { threadId: this.threadId, cwd: this.workingDirectory, approvalPolicy: 'on-request', sandbox: 'read-only', developerInstructions: this.getDeveloperInstructions() || undefined });
        this.captureThreadSettings(resumed);
      } catch (error) {
        this.emit('diagnostic', `Saved ${character} thread could not be resumed; creating a new one: ${String(error)}`);
        this.threadId = null;
        this.persistActiveThread();
      }
    }
    if (!this.threadId) await this.createThread();
    this.emit('event', { type: 'thread-reset' });
    this.emit('event', { type: 'state', state: 'waiting' });
  }

  async applyDeveloperInstructions(): Promise<void> {
    if (!this.ready || !this.threadId) return;
    if (!this.modelId) {
      const resumed = await this.request('thread/resume', { threadId: this.threadId, cwd: this.workingDirectory, approvalPolicy: 'on-request', sandbox: 'read-only' });
      this.captureThreadSettings(resumed);
    }
    if (!this.modelId) throw new Error('Codex did not report the active model for this thread.');
    await this.request('thread/settings/update', {
      threadId: this.threadId,
      collaborationMode: {
        mode: this.collaborationMode,
        settings: { model: this.modelId, reasoning_effort: this.reasoningEffort, developer_instructions: this.getDeveloperInstructions() || null },
      },
    });
  }

  resolveApproval(requestId: string | number, decision: ApprovalDecision): void {
    const pending = this.pendingApprovals.get(requestId);
    if (!pending) throw new Error('That permission request is no longer waiting.');
    if (!pending.allowed.has(decision)) throw new Error('Codex did not offer that approval choice.');
    const child = this.child;
    if (!child || child.killed) throw new Error('Codex App Server is not running.');
    this.pendingApprovals.delete(requestId);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: requestId, result: { decision } })}\n`);
  }

  respondToElicitation(requestId: string | number, action: ElicitationAction, content?: Record<string, ElicitationValue>): void {
    if (!this.pendingElicitations.has(requestId)) throw new Error('That input request is no longer waiting.');
    const child = this.child;
    if (!child || child.killed) throw new Error('Codex App Server is not running.');
    this.pendingElicitations.delete(requestId);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: requestId, result: { action, content: action === 'accept' && content && Object.keys(content).length ? content : null, _meta: null } })}\n`);
  }

  async stop(): Promise<void> {
    this.stopping = true;
    const child = this.child;
    if (child && this.threadId && this.activeTurnId) {
      try { await this.request('turn/interrupt', { threadId: this.threadId, turnId: this.activeTurnId }, 5000); } catch { /* shutdown continues */ }
    }
    this.ready = false;
    this.child = null;
    this.failAll(new Error('Aura Agent is closing.'));
    if (!child || child.killed) return;
    child.stdin.end();
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    const timeout = setTimeout(() => child.kill(), 1200);
    await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, 1500))]);
    clearTimeout(timeout);
    if (!child.killed) child.kill();
  }

  private findCodexBinary(): string {
    if (process.env.CODEX_PATH && existsSync(process.env.CODEX_PATH)) return process.env.CODEX_PATH;
    const fromPath = (process.env.PATH ?? '').split(delimiter).map((directory) => join(directory, process.platform === 'win32' ? 'codex.exe' : 'codex')).find(existsSync);
    if (fromPath) return fromPath;
    const lookup = process.platform === 'win32'
      ? `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\where.exe`
      : 'which';
    const result = spawnSync(lookup, [process.platform === 'win32' ? 'codex.exe' : 'codex'], { encoding: 'utf8', windowsHide: true });
    const found = result.status === 0 ? result.stdout.split(/\r?\n/).find((value) => value.trim())?.trim() : undefined;
    return found || (process.platform === 'win32' ? 'codex.exe' : 'codex');
  }

  private async createThread(): Promise<void> {
    const started = await this.request('thread/start', {
      cwd: this.workingDirectory,
      approvalPolicy: 'on-request',
      sandbox: 'read-only',
      ephemeral: false,
      threadSource: 'appServer',
      developerInstructions: this.getDeveloperInstructions() || undefined,
    });
    const response = started as { thread?: { id?: string }; model?: string; reasoningEffort?: string | null };
    const thread = response.thread;
    if (!thread?.id) throw new Error('Codex App Server did not return a thread ID.');
    this.captureThreadSettings(response);
    this.threadId = thread.id;
    this.persistActiveThread();
  }

  private captureThreadSettings(result: unknown): void {
    if (!result || typeof result !== 'object') return;
    const response = result as { model?: unknown; reasoningEffort?: unknown; collaborationMode?: { mode?: unknown; settings?: { model?: unknown; reasoning_effort?: unknown } } | null };
    const model = typeof response.model === 'string' ? response.model : response.collaborationMode?.settings?.model;
    if (typeof model === 'string') this.modelId = model;
    if (typeof response.reasoningEffort === 'string' || response.reasoningEffort === null) this.reasoningEffort = response.reasoningEffort;
    else {
      const effort = response.collaborationMode?.settings?.reasoning_effort;
      if (typeof effort === 'string' || effort === null) this.reasoningEffort = effort;
    }
    const mode = response.collaborationMode?.mode;
    if (mode === 'default' || mode === 'plan') this.collaborationMode = mode;
  }

  private persistActiveThread(): void {
    this.state.threadIds ??= {};
    if (this.threadId) this.state.threadIds[this.activeCharacter] = this.threadId;
    else delete this.state.threadIds[this.activeCharacter];
    this.state.threadId = this.threadId ?? undefined;
    this.saveState(this.state);
  }

  private request(method: string, params: Record<string, unknown>, timeoutMs = 30_000): Promise<unknown> {
    const child = this.child;
    if (!child || child.killed) return Promise.reject(new Error('Codex App Server is not running.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Codex request timed out: ${method}`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`, (error) => {
        if (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
      });
    });
  }

  private notify(method: string, params: Record<string, unknown>): void {
    this.child?.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  private onLine(line: string): void {
    let message: RpcMessage;
    try { message = JSON.parse(line) as RpcMessage; } catch {
      this.emit('diagnostic', `Non-JSON App Server output: ${line.slice(0, 500)}`);
      return;
    }
    if (message.id !== undefined && this.pending.has(Number(message.id))) {
      const pending = this.pending.get(Number(message.id))!;
      clearTimeout(pending.timer);
      this.pending.delete(Number(message.id));
      if (message.error) pending.reject(new Error(message.error.message ?? 'Codex request failed.'));
      else pending.resolve(message.result);
      return;
    }
    if (message.id !== undefined && message.method === 'item/commandExecution/requestApproval') {
      const params = message.params ?? {};
      const available = Array.isArray(params.availableDecisions) ? params.availableDecisions.map(String) : ['accept', 'acceptForSession', 'decline'];
      this.pendingApprovals.set(message.id, { method: message.method, allowed: new Set(available) });
      const event: AuraEvent = {
        type: 'approval-request', requestId: message.id, kind: 'command',
        command: typeof params.command === 'string' ? params.command : undefined,
        cwd: typeof params.cwd === 'string' ? params.cwd : undefined,
        reason: typeof params.reason === 'string' ? params.reason : undefined,
        canAcceptForSession: available.includes('acceptForSession'),
      };
      this.emit('event', event);
      return;
    }
    if (message.id !== undefined && message.method === 'item/fileChange/requestApproval') {
      const params = message.params ?? {};
      const available = ['accept', 'acceptForSession', 'decline'];
      this.pendingApprovals.set(message.id, { method: message.method, allowed: new Set(available) });
      this.emit('event', {
        type: 'approval-request', requestId: message.id, kind: 'file-change',
        reason: typeof params.reason === 'string' ? params.reason : undefined,
        grantRoot: typeof params.grantRoot === 'string' ? params.grantRoot : undefined,
        canAcceptForSession: true,
      });
      return;
    }
    if (message.id !== undefined && message.method === 'mcpServer/elicitation/request') {
      const params = message.params ?? {};
      const mode = String(params.mode ?? '');
      if (!['form', 'openai/form', 'openaiForm', 'url'].includes(mode)) {
        this.child?.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { action: 'decline', content: null, _meta: null } })}\n`);
        this.emit('diagnostic', `Declined unsupported MCP elicitation mode: ${mode || 'unknown'}`);
        return;
      }
      this.pendingElicitations.add(message.id);
      this.emit('event', {
        type: 'elicitation-request',
        requestId: message.id,
        serverName: typeof params.serverName === 'string' ? params.serverName : 'MCP server',
        message: typeof params.message === 'string' ? params.message : 'This MCP server is requesting information.',
        fields: parseElicitationFields(params.requestedSchema),
        url: mode === 'url' && typeof params.url === 'string' ? params.url : undefined,
      });
      return;
    }
    if (message.id !== undefined && message.method) {
      this.child?.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Aura Agent does not support server request: ${message.method}` } })}\n`);
      return;
    }
    this.onNotification(message.method, message.params ?? {});
  }

  private onNotification(method: string | undefined, params: Record<string, unknown>): void {
    const notificationThreadId = params.threadId;
    if (typeof notificationThreadId === 'string' && this.threadId && notificationThreadId !== this.threadId) return;
    if (method === 'turn/started') {
      const turn = params.turn as { id?: string } | undefined;
      this.activeTurnId = turn?.id ?? null;
      this.emit('event', { type: 'state', state: 'thinking' });
    } else if (method === 'item/started') {
      const item = params.item as { type?: string } | undefined;
      if (item?.type === 'commandExecution' || item?.type === 'mcpToolCall' || item?.type === 'dynamicToolCall') this.emit('event', { type: 'state', state: 'executing' });
    } else if (method === 'item/agentMessage/delta') {
      const delta = String(params.delta ?? '');
      if (delta) {
        this.outputText += delta;
        this.emit('event', { type: 'state', state: 'answering' });
        this.emit('event', { type: 'delta', text: delta });
      }
    } else if (method === 'item/completed') {
      const item = params.item as { type?: string; text?: string } | undefined;
      if (item?.type === 'agentMessage' && item.text) {
        this.outputText = item.text;
        this.emit('event', { type: 'message', text: item.text });
      }
    } else if (method === 'turn/completed') {
      const turn = params.turn as { id?: string; status?: string; error?: { message?: string } | null } | undefined;
      const status = turn?.status === 'failed' ? 'failed' : turn?.status === 'interrupted' ? 'interrupted' : 'completed';
      this.activeTurnId = null;
      this.emit('event', { type: 'turn-finished', status, error: turn?.error?.message });
      this.emit('event', { type: 'state', state: status === 'failed' ? 'error' : 'waiting' });
    }
  }

  private failAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
  }
}
