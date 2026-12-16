import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ClaudeProvider, findTranscriptFile, isInternalMarkup, normalizeTranscriptLines, unwrapAppMessage } from "./claude.js";
import { JsonlTail, MAX_BYTES_PER_POLL } from "./tail.js";

const dir = mkdtempSync(join(tmpdir(), "agentrelay-follow-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const ID = "0e58e4dd-5594-41eb-8e7c-de06ae74347e";
const line = (o: unknown) => JSON.stringify(o) + "\n";
const user = (text: string, extra: object = {}) => line({ type: "user", message: { role: "user", content: text }, ...extra });
const assistant = (text: string, extra: object = {}) =>
  line({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] }, ...extra });

const waitFor = async (cond: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("tempo esgotado");
    await new Promise((r) => setTimeout(r, 50));
  }
};

test("findTranscriptFile acha o arquivo e recusa ids perigosos", () => {
  const proj = join(dir, "p1", "projects", "-home-user-repo");
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, `${ID}.jsonl`), "");
  assert.equal(findTranscriptFile(join(dir, "p1"), ID), join(proj, `${ID}.jsonl`));
  assert.equal(findTranscriptFile(join(dir, "p1"), "11111111-0000-0000-0000-000000000000"), undefined);
  assert.throws(() => findTranscriptFile(join(dir, "p1"), "../../etc/passwd"));
  assert.equal(findTranscriptFile(join(dir, "nao-existe"), ID), undefined);
});

test("normalizeTranscriptLines ignora subagentes, metadados e linhas de outros tipos", () => {
  const evs = normalizeTranscriptLines(
    [
      { type: "pr-link", prNumber: 4 },
      JSON.parse(user("oi")),
      JSON.parse(user("caveat", { isMeta: true })),
      JSON.parse(assistant("dentro do subagente", { isSidechain: true })),
      JSON.parse(assistant("olá")),
    ].filter(Boolean),
  );
  assert.deepEqual(
    evs.map((e) => [e.kind, e.text]),
    [
      ["user", "oi"],
      ["assistant", "olá"],
    ],
  );
});

test("normalizeTranscriptLines esconde marcações do CLI, mas não prompts que começam com <", () => {
  const blocks = (text: string) =>
    JSON.parse(line({ type: "user", message: { role: "user", content: [{ type: "text", text }] } }));
  const evs = normalizeTranscriptLines([
    JSON.parse(user("<command-name>/model</command-name>\n<command-args></command-args>")),
    JSON.parse(user("<local-command-stdout>Set model to opus</local-command-stdout>")),
    JSON.parse(user("<bash-input>ls</bash-input>\n")),
    blocks("<ide_opened_file>The user opened foo.ts</ide_opened_file>"),
    JSON.parse(user("<div> não centraliza no Safari, corrige?")),
    blocks("<T> genérico não infere aqui"),
    JSON.parse(user("<b>negrito</b> some na tela pequena")),
  ]);
  assert.deepEqual(
    evs.map((e) => e.text),
    ["<div> não centraliza no Safari, corrige?", "<T> genérico não infere aqui", "<b>negrito</b> some na tela pequena"],
  );
  assert.equal(isInternalMarkup("  <system-reminder>x</system-reminder>  "), true);
  assert.equal(isInternalMarkup("a < b"), false);
});

test("JsonlTail entrega só linhas completas, inclusive com UTF-8 cortado no meio", async () => {
  const f = join(dir, "tail.jsonl");
  writeFileSync(f, user("primeira"));
  const got: unknown[] = [];
  const resets: number[] = [];
  const tail = new JsonlTail(
    f,
    ({ lines, reset }) => {
      if (reset) resets.push(got.length);
      got.push(...lines);
    },
    50,
  );
  assert.equal(tail.readExisting().length, 1);
  tail.start();
  try {
    const full = Buffer.from(assistant("ação concluída ✓"));
    const cut = full.indexOf(Buffer.from("ç")) + 1; // metade do "ç"
    appendFileSync(f, full.subarray(0, cut));
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(got.length, 0, "linha incompleta não deve ser entregue");
    appendFileSync(f, full.subarray(cut));
    await waitFor(() => got.length === 1);
    assert.equal((got[0] as any).message.content[0].text, "ação concluída ✓");

    writeFileSync(f, user("recriado")); // arquivo truncado/recriado
    await waitFor(() => got.length === 2);
    assert.equal((got[1] as any).message.content, "recriado");
    assert.deepEqual(resets, [1], "truncar avisa que o conteúdo foi substituído");
  } finally {
    tail.stop();
  }
});

test("JsonlTail percebe arquivo recriado do mesmo tamanho e o que chega antes do start", async () => {
  const f = join(dir, "recriado.jsonl");
  writeFileSync(f, line({ a: 1 }));
  const chunks: { lines: unknown[]; reset: boolean }[] = [];
  const tail = new JsonlTail(f, (c) => chunks.push(c), 50);
  assert.equal(tail.readExisting().length, 1);
  appendFileSync(f, line({ b: 2 })); // antes do start: não pode se perder
  tail.start();
  try {
    await waitFor(() => chunks.length === 1);
    assert.deepEqual(chunks[0], { lines: [{ b: 2 }], reset: false });

    const tmp = f + ".tmp";
    writeFileSync(tmp, line({ c: 3 }) + line({ d: 4 })); // mesmo tamanho, outro arquivo
    rmSync(f);
    renameSync(tmp, f);
    await waitFor(() => chunks.length === 2);
    assert.deepEqual(chunks[1], { lines: [{ c: 3 }, { d: 4 }], reset: true });
  } finally {
    tail.stop();
  }
});

test("JsonlTail não derruba o processo quando o arquivo some e volta", async () => {
  const f = join(dir, "some.jsonl");
  writeFileSync(f, line({ a: 1 }));
  const chunks: { lines: unknown[]; reset: boolean }[] = [];
  const tail = new JsonlTail(f, (c) => chunks.push(c), 30);
  tail.readExisting();
  tail.start();
  try {
    rmSync(f);
    await new Promise((r) => setTimeout(r, 120));
    writeFileSync(f, line({ z: 9 }));
    await waitFor(() => chunks.length === 1);
    assert.equal(chunks[0].reset, true);
    assert.deepEqual(chunks[0].lines, [{ z: 9 }]);
  } finally {
    tail.stop();
  }
});

test("ClaudeProvider.followTranscript devolve o histórico e acompanha o que chega", async () => {
  const profile = join(dir, "p2");
  const proj = join(profile, "projects", "-repo");
  mkdirSync(proj, { recursive: true });
  const f = join(proj, `${ID}.jsonl`);
  writeFileSync(f, user("pergunta") + assistant("resposta"));

  const live: string[] = [];
  const follow = await new ClaudeProvider().followTranscript(
    { id: "a", name: "A", provider: "claude", profileDir: profile },
    ID,
    (evs) => live.push(...evs.map((e) => `${e.kind}:${e.text}`)),
  );
  try {
    assert.deepEqual(
      follow.initial.map((e) => `${e.kind}:${e.text}`),
      ["user:pergunta", "assistant:resposta"],
    );
    appendFileSync(f, user("mais uma") + assistant("feito"));
    await waitFor(() => live.length === 2);
    assert.deepEqual(live, ["user:mais uma", "assistant:feito"]);
  } finally {
    follow.stop();
  }
});

test("JsonlTail entrega um arquivo grande aos poucos, sem perder linhas", () => {
  const file = join(dir, "big.jsonl");
  writeFileSync(file, "");
  const got: unknown[] = [];
  const tail = new JsonlTail(file, ({ lines }) => got.push(...lines));
  tail.readExisting();
  const pad = "x".repeat(1000);
  const total = Math.ceil((MAX_BYTES_PER_POLL * 2.5) / 1020);
  let text = "";
  for (let i = 0; i < total; i++) text += JSON.stringify({ i, pad }) + "\n";
  appendFileSync(file, text);
  tail.poll();
  assert.ok(got.length > 0 && got.length < total, "primeira consulta deve trazer só uma parte");
  for (let k = 0; k < 5; k++) tail.poll();
  assert.equal(got.length, total);
  assert.deepEqual(
    got.map((l: any) => l.i),
    Array.from({ length: total }, (_, i) => i),
  );
});

test("mensagens do celular pelo canal aparecem como do usuário, sem a tag", () => {
  assert.equal(unwrapAppMessage('<channel source="agentrelay" sender="phone">\nroda os testes\n</channel>'), "roda os testes");
  assert.equal(unwrapAppMessage('<channel source="webhook">x</channel>'), undefined);
  assert.equal(unwrapAppMessage("texto normal"), undefined);
  const evs = normalizeTranscriptLines([
    JSON.parse(user('<channel source="agentrelay" sender="phone">oi do celular</channel>')),
    JSON.parse(user('<channel source="agentrelay" sender="phone">gravada como meta</channel>', { isMeta: true })),
    { type: "user", message: { role: "user", content: [{ type: "text", text: '<channel source="agentrelay">em bloco</channel>' }] } },
    JSON.parse(user("<command-name>/clear</command-name>", { isMeta: true })),
  ]);
  assert.deepEqual(
    evs.map((e) => [e.kind, e.text]),
    [
      ["user", "oi do celular"],
      ["user", "gravada como meta"],
      ["user", "em bloco"],
    ],
  );
});
