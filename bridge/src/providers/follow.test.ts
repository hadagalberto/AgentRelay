import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ClaudeProvider, findTranscriptFile, normalizeTranscriptLines } from "./claude.js";
import { JsonlTail } from "./tail.js";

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

test("JsonlTail entrega só linhas completas, inclusive com UTF-8 cortado no meio", async () => {
  const f = join(dir, "tail.jsonl");
  writeFileSync(f, user("primeira"));
  const got: unknown[] = [];
  const tail = new JsonlTail(f, (l) => got.push(...l), 50);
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
