// Tipos compartilhados entre o hub, os providers e o protocolo WebSocket.
// O app Android só conhece estes formatos normalizados, então cada provider (Claude Code,
// Codex, opencode, Antigravity...) só precisa traduzir o que o CLI dele emite para cá.

export type ProviderKind = "claude" | "codex" | "opencode" | "antigravity" | (string & {});

export interface AccountConfig {
  /** Identificador curto e estável, ex.: "pessoal", "trabalho". */
  id: string;
  /** Nome exibido no app. */
  name: string;
  /** Qual CLI/agente esta conta usa. */
  provider: ProviderKind;
  /**
   * Pasta de perfil da conta (login e histórico). Claude: CLAUDE_CONFIG_DIR (padrão ~/.claude).
   * Codex: CODEX_HOME (padrão ~/.codex). opencode: XDG_DATA_HOME (padrão ~/.local/share).
   * Antigravity: não tem (o login fica no chaveiro do sistema, um por computador).
   */
  profileDir?: string;
  /** Executável do CLI, quando não está no PATH (ex.: caminho completo do agy.exe no Windows). */
  command?: string;
  /** Cor (hex) para identificar a conta no app. */
  color?: string;
  /** Modelo padrão para novas sessões desta conta. */
  defaultModel?: string;
  /**
   * Mantém as chaves de API do ambiente (cobrança por API): ANTHROPIC_API_KEY/ANTHROPIC_AUTH_TOKEN
   * e, para Codex/opencode/Antigravity, também OPENAI_API_KEY/CODEX_API_KEY/GEMINI_API_KEY/GOOGLE_API_KEY.
   * Padrão false: as variáveis são removidas para usar o login do próprio CLI.
   */
  useApiKey?: boolean;
  /**
   * Origens de sessões externas que pertencem a esta conta, como o CLI grava em
   * `entrypoint` na transcrição: "cli", "claude-desktop", "claude-vscode"...
   * Serve quando duas contas gravam o histórico na mesma pasta (ex.: Desktop numa conta
   * e CLI em outra, ambos em ~/.claude). Vazio = sessões da própria pasta.
   */
  sources?: string[];
}

export interface ProjectConfig {
  name: string;
  path: string;
}

export type SessionStatus =
  | "starting"
  | "running"
  | "waiting_input" // aguardando permissão/pergunta
  | "idle" // turno terminou, aguardando nova mensagem
  | "error"
  | "closed";

export type PermissionMode = "default" | "acceptEdits" | "plan" | "bypassPermissions" | "auto" | "dontAsk";

/** Evento de conversa já normalizado para exibição. */
export interface ChatEvent {
  id: string;
  ts: number;
  kind: "user" | "assistant" | "thinking" | "tool_use" | "tool_result" | "result" | "system" | "error";
  text?: string;
  toolName?: string;
  toolUseId?: string;
  /** Entrada da ferramenta em JSON (resumida). */
  input?: string;
  isError?: boolean;
  costUsd?: number;
  durationMs?: number;
  /** Quando a linha foi gravada na transcrição (ms). Só nos eventos lidos do .jsonl. */
  at?: number;
}

export interface Question {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: { label: string; description?: string }[];
}

export interface PermissionRequest {
  requestId: string;
  sessionId: string;
  toolName: string;
  /** Texto curto para notificação/lista. */
  summary: string;
  /** Entrada completa em JSON (pode ser grande). */
  input: string;
  /** Quando a ferramenta é uma pergunta ao usuário (AskUserQuestion). */
  questions?: Question[];
  canAlwaysAllow: boolean;
  createdAt: number;
}

export interface PermissionDecision {
  allow: boolean;
  /** Aplica a sugestão "sempre permitir" nesta sessão. */
  always?: boolean;
  /** Motivo da negação, enviado ao agente. */
  message?: string;
  /** Respostas para AskUserQuestion: pergunta -> resposta. */
  answers?: Record<string, string>;
}

export interface SessionInfo {
  id: string;
  accountId: string;
  provider: ProviderKind;
  /** ID nativo da sessão no CLI (ex.: UUID do Claude Code), quando conhecido. */
  nativeId?: string;
  title: string;
  cwd: string;
  model?: string;
  permissionMode?: PermissionMode;
  status: SessionStatus;
  createdAt: number;
  updatedAt: number;
  lastText?: string;
  pendingPermissions: PermissionRequest[];
  costUsd: number;
}

/** Sessão antiga encontrada no disco (CLI, Desktop, ou outra ferramenta). */
export interface HistoryItem {
  nativeId: string;
  accountId: string;
  title: string;
  cwd?: string;
  gitBranch?: string;
  updatedAt: number;
  /** Arquivo da sessão mudou há pouco: provavelmente ainda aberta no CLI/Desktop. */
  active?: boolean;
  /** De onde a sessão foi aberta (entrypoint da transcrição), ex.: "cli", "claude-desktop". */
  source?: string;
  /** Aberta no PC com `agentrelay claude`: aceita mensagens do celular sem parar o terminal. */
  linked?: boolean;
}

/** Acompanhamento ao vivo (somente leitura) de uma sessão aberta fora do AgentRelay. */
export interface TranscriptFollow {
  /** Eventos que já estavam no disco quando o acompanhamento começou. */
  initial: Omit<ChatEvent, "id" | "ts">[];
  stop(): void;
}

export interface StartParams {
  cwd: string;
  prompt?: string;
  resumeNativeId?: string;
  /**
   * Com `resumeNativeId`: continua numa cópia (ID novo), deixando a original intacta. Serve para
   * seguir pelo celular uma sessão que ainda está aberta no PC sem as duas escreverem no mesmo arquivo.
   */
  fork?: boolean;
  model?: string;
  permissionMode?: PermissionMode;
}

/** Para onde a execução de um provider manda o que acontece. */
export interface SessionSink {
  event(ev: Omit<ChatEvent, "id" | "ts"> & { ts?: number }): void;
  nativeId(id: string): void;
  model(model: string): void;
  status(status: SessionStatus): void;
  cost(totalUsd: number): void;
  requestPermission(
    req: Omit<PermissionRequest, "requestId" | "sessionId" | "createdAt">,
    signal: AbortSignal,
  ): Promise<PermissionDecision>;
}

/** Uma sessão viva controlada pelo provider. */
export interface LiveRun {
  send(text: string): void;
  interrupt(): Promise<void>;
  setPermissionMode?(mode: PermissionMode): Promise<void>;
  setModel?(model: string): Promise<void>;
  close(): void;
}

/** Contrato que cada CLI (Claude Code, Codex, opencode...) implementa. */
export interface AgentProvider {
  readonly kind: ProviderKind;
  /** Sessões existentes no disco da conta, mais recentes primeiro. */
  listHistory(account: AccountConfig, limit: number): Promise<HistoryItem[]>;
  /** Transcrição de uma sessão antiga, para mostrar antes de retomar. */
  loadTranscript(account: AccountConfig, nativeId: string): Promise<ChatEvent[]>;
  /**
   * Acompanha a transcrição no disco e chama `onEvents` a cada trecho novo,
   * sem interferir na sessão (que pode estar aberta num terminal ou no Desktop).
   */
  followTranscript?(
    account: AccountConfig,
    nativeId: string,
    /** `reset`: o arquivo foi truncado ou recriado e `events` substitui tudo o que veio antes. */
    onEvents: (events: Omit<ChatEvent, "id" | "ts">[], reset: boolean) => void,
  ): Promise<TranscriptFollow>;
  /** Inicia (ou retoma) uma sessão viva. */
  start(account: AccountConfig, params: StartParams, sink: SessionSink): LiveRun;
  /** Encerra processos auxiliares (leitores de histórico) ao desligar o bridge. */
  dispose?(): void | Promise<void>;
}
