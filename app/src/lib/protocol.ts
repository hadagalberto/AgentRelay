// Espelho dos tipos do bridge (bridge/src/types.ts). Mantenha os dois em sincronia.

export type SessionStatus = "starting" | "running" | "waiting_input" | "idle" | "error" | "closed";
export type PermissionMode = "default" | "acceptEdits" | "plan" | "bypassPermissions" | "auto" | "dontAsk";

export interface Account {
  id: string;
  name: string;
  provider: string;
  color?: string;
  available: boolean;
}

export interface Project {
  name: string;
  path: string;
}

export interface ChatEvent {
  id: string;
  ts: number;
  kind: "user" | "assistant" | "thinking" | "tool_use" | "tool_result" | "result" | "system" | "error";
  text?: string;
  toolName?: string;
  toolUseId?: string;
  input?: string;
  isError?: boolean;
  costUsd?: number;
  durationMs?: number;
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
  summary: string;
  input: string;
  questions?: Question[];
  canAlwaysAllow: boolean;
  createdAt: number;
}

export interface SessionInfo {
  id: string;
  accountId: string;
  provider: string;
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

export interface HistoryItem {
  nativeId: string;
  accountId: string;
  title: string;
  cwd?: string;
  gitBranch?: string;
  updatedAt: number;
  /** Arquivo alterado nos últimos minutos: provavelmente aberta no terminal ou no Desktop. */
  active?: boolean;
  /** App que gravou a sessão (entrypoint do Claude: "cli", "claude-desktop"...). */
  source?: string;
  /** Aberta no PC com `agentrelay claude`: o celular conversa nela sem parar o terminal. */
  linked?: boolean;
}

/** Sessão aberta no PC com o canal do AgentRelay (`agentrelay claude`). */
export interface PcLink {
  linked: boolean;
  /** Pedidos de permissão abertos no terminal que o celular também pode responder. */
  permissions: PermissionRequest[];
  /** Terminal ligado agora; volta nas ações para não irem a outro que abriu a mesma sessão. */
  linkId?: string;
  /**
   * O terminal ligado grava em outra cópia desta sessão (outra pasta de perfil) que não a mostrada
   * aqui: a tela não conversa com ele, mas pode continuar numa cópia.
   */
  otherCopy?: boolean;
}

export interface HelloData {
  /** `features`: o que o bridge sabe fazer ("fork", "pc_link"). Bridges antigos não mandam. */
  server: { name: string; version: string; platform: string; features?: string[] };
  accounts: Account[];
  projects: Project[];
  sessions: SessionInfo[];
}

export interface DirListing {
  path: string;
  parent: string | null;
  root: string;
  dirs: string[];
}

export type ServerPush =
  | { type: "session"; session: SessionInfo }
  | { type: "removed"; sessionId: string }
  | { type: "event"; sessionId: string; event: ChatEvent }
  | { type: "permission"; request: PermissionRequest; session: SessionInfo }
  /** `reset`: a transcrição foi recriada no PC e `events` substitui tudo o que veio antes. */
  | { type: "follow_event"; accountId: string; nativeId: string; events: ChatEvent[]; reset?: boolean }
  /** Ligação de uma sessão do PC com o canal mudou (ou a lista de pedidos dela). */
  /** `accountId`: só para o follow desta conta (vínculo já ajustado à cópia que ele lê). */
  | ({ type: "pc_link"; nativeId: string; accountId?: string } & PcLink)
  /**
   * Pedido de permissão novo numa sessão do PC ligada pelo canal. `accountId` e `cwd` (bridge novo)
   * deixam o toque na notificação abrir a conversa.
   */
  | { type: "pc_permission"; nativeId: string; request: PermissionRequest; accountId?: string; cwd?: string };

export const PERMISSION_MODES: { mode: PermissionMode; label: string; hint: string }[] = [
  { mode: "default", label: "Perguntar", hint: "Pede aprovação para editar e rodar comandos" },
  { mode: "acceptEdits", label: "Aceitar edições", hint: "Edita arquivos sem perguntar; comandos ainda pedem" },
  { mode: "plan", label: "Planejar", hint: "Só lê e planeja, não altera nada" },
  { mode: "auto", label: "Auto", hint: "Classificador decide o que é seguro" },
  { mode: "bypassPermissions", label: "Sem perguntas", hint: "Faz tudo sem pedir. Use com cuidado" },
];
