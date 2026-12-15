import { closeSync, openSync, readSync, statSync, unwatchFile, watchFile } from "node:fs";

/**
 * Acompanha um arquivo JSONL que outro processo vai anexando (a transcrição de
 * uma sessão do CLI/Desktop). Só lê: nunca abre o arquivo para escrita.
 *
 * Usa `fs.watchFile` (polling) porque `fs.watch` é inconsistente entre Windows,
 * macOS e Linux, e o arquivo pode ser recriado. Linhas incompletas ficam no
 * buffer até a quebra de linha chegar.
 */
export class JsonlTail {
  private offset = 0;
  private partial: Buffer = Buffer.alloc(0);
  private stopped = false;

  constructor(
    private path: string,
    private onLines: (lines: unknown[]) => void,
    private intervalMs = 1000,
  ) {}

  /** Lê o que já existe e devolve as linhas, sem chamar `onLines`. */
  readExisting(): unknown[] {
    return this.readNew();
  }

  start() {
    watchFile(this.path, { interval: this.intervalMs, persistent: false }, () => {
      if (this.stopped) return;
      const lines = this.readNew();
      if (lines.length) this.onLines(lines);
    });
  }

  stop() {
    this.stopped = true;
    unwatchFile(this.path);
  }

  private readNew(): unknown[] {
    let size: number;
    try {
      size = statSync(this.path).size;
    } catch {
      return []; // arquivo sumiu (sessão apagada); fica esperando voltar
    }
    if (size < this.offset) {
      // Arquivo truncado ou recriado: recomeça do início.
      this.offset = 0;
      this.partial = Buffer.alloc(0);
    }
    if (size === this.offset) return [];

    const fd = openSync(this.path, "r");
    const chunks: Buffer[] = [];
    try {
      let pos = this.offset;
      const buf = Buffer.alloc(64 * 1024);
      while (pos < size) {
        const n = readSync(fd, buf, 0, Math.min(buf.length, size - pos), pos);
        if (n <= 0) break;
        chunks.push(Buffer.from(buf.subarray(0, n)));
        pos += n;
      }
      this.offset = pos;
    } finally {
      closeSync(fd);
    }

    // Corta em bytes, não em texto, para não quebrar um caractere UTF-8 no meio.
    const data = Buffer.concat([this.partial, ...chunks]);
    const end = data.lastIndexOf(0x0a);
    this.partial = Buffer.from(end === -1 ? data : data.subarray(end + 1));
    if (end === -1) return [];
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
    return out;
  }
}
