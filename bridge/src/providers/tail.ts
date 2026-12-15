import { closeSync, openSync, readSync, statSync, type Stats } from "node:fs";

export interface TailChunk {
  lines: unknown[];
  /** O arquivo foi truncado ou recriado: `lines` traz o conteúdo inteiro e substitui o anterior. */
  reset: boolean;
}

/**
 * Acompanha um arquivo JSONL que outro processo vai anexando (a transcrição de
 * uma sessão do CLI/Desktop). Só lê: nunca abre o arquivo para escrita.
 *
 * Consulta o arquivo a cada `intervalMs` com um timer próprio (sem `fs.watch`,
 * que é inconsistente entre Windows, macOS e Linux, e sem `fs.watchFile`, que
 * pode perder uma escrita feita logo antes do registro e cujo `unwatchFile`
 * por caminho desligaria outros leitores do mesmo arquivo). Linhas incompletas
 * ficam no buffer até a quebra de linha chegar. Erros de leitura (arquivo
 * sumiu, sem permissão) não derrubam o processo: a próxima consulta tenta de novo.
 */
/** Teto de bytes lidos por consulta: um arquivo enorme é entregue aos poucos, sem travar o processo. */
export const MAX_BYTES_PER_POLL = 1024 * 1024;

export class JsonlTail {
  private offset = 0;
  private partial: Buffer = Buffer.alloc(0);
  private identity?: string;
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private path: string,
    private onChunk: (chunk: TailChunk) => void,
    private intervalMs = 1000,
  ) {}

  /** Lê o que já existe e devolve as linhas, sem chamar `onChunk`. */
  readExisting(): unknown[] {
    return this.readNew().lines;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.poll(), this.intervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Uma consulta: entrega o que chegou desde a anterior. Exposto para testes. */
  poll() {
    const chunk = this.readNew(MAX_BYTES_PER_POLL);
    if (chunk.lines.length || chunk.reset) {
      try {
        this.onChunk(chunk);
      } catch {
        /* erro de quem consome não deve parar o timer */
      }
    }
  }

  private readNew(maxBytes = Infinity): TailChunk {
    let st: Stats;
    try {
      st = statSync(this.path);
    } catch {
      return { lines: [], reset: false }; // arquivo sumiu (sessão apagada); fica esperando voltar
    }
    // Arquivo recriado (outro inode/criação) ou truncado: recomeça do início.
    const identity = `${st.dev}:${st.ino}:${st.birthtimeMs}`;
    let reset = false;
    if ((this.identity !== undefined && identity !== this.identity) || st.size < this.offset) {
      reset = this.offset > 0 || this.partial.length > 0;
      this.offset = 0;
      this.partial = Buffer.alloc(0);
    }
    this.identity = identity;
    if (st.size === this.offset) return { lines: [], reset };

    const chunks: Buffer[] = [];
    const stop = Math.min(st.size, this.offset + maxBytes);
    let pos = this.offset;
    let fd: number | undefined;
    try {
      fd = openSync(this.path, "r");
      const buf = Buffer.alloc(64 * 1024);
      while (pos < stop) {
        const n = readSync(fd, buf, 0, Math.min(buf.length, stop - pos), pos);
        if (n <= 0) break;
        chunks.push(Buffer.from(buf.subarray(0, n)));
        pos += n;
      }
    } catch {
      // Sem permissão, arquivo sumiu entre o stat e a abertura etc. Nada foi
      // consumido: o offset continua onde estava e a próxima consulta tenta de novo.
      return { lines: [], reset };
    } finally {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {
          /* já fechado */
        }
      }
    }
    this.offset = pos;

    // Corta em bytes, não em texto, para não quebrar um caractere UTF-8 no meio.
    const data = Buffer.concat([this.partial, ...chunks]);
    const end = data.lastIndexOf(0x0a);
    this.partial = Buffer.from(end === -1 ? data : data.subarray(end + 1));
    if (end === -1) return { lines: [], reset };
    const out: unknown[] = [];
    for (const line of data.subarray(0, end).toString("utf8").split("\n")) {
      const t = line.trim();
      if (!t) continue;
      try {
        out.push(JSON.parse(t));
      } catch {
        /* linha corrompida: ignora */
      }
    }
    return { lines: out, reset };
  }
}
