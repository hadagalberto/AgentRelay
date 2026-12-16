import assert from "node:assert/strict";
import { test } from "node:test";
import { localBridgeUrl } from "./channel.js";
import { ChannelLinks, PERMISSION_TTL_MS, type ToChannel } from "./links.js";

const ID = "0e58e4dd-5594-41eb-8e7c-de06ae74347e";

function setup() {
  const links = new ChannelLinks();
  const sent: ToChannel[] = [];
  const changes: boolean[] = [];
  links.on("change", (_id, info) => changes.push(info.linked));
  const ch = links.attach((m) => sent.push(m));
  return { links, sent, changes, ch };
}

test("canal se identifica, recebe mensagens e some ao desconectar", () => {
  const { links, sent, changes, ch } = setup();
  assert.equal(links.info(ID).linked, false);
  assert.throws(() => links.send(ID, "oi"), /agentrelay claude/);
  ch.receive({ type: "hello", sessionId: ID });
  assert.equal(links.isLinked(ID), true);
  links.send(ID, "  roda os testes  ");
  assert.deepEqual(sent, [{ type: "message", text: "roda os testes" }]);
  assert.throws(() => links.send(ID, "   "), /vazia/);
  ch.close();
  assert.equal(links.isLinked(ID), false);
  assert.deepEqual(changes, [true, false]);
});

test("recusa hello sem ID de sessão válido e pedidos antes do hello", () => {
  const { ch } = setup();
  assert.throws(() => ch.receive({ type: "hello" }), /ID de sessão/);
  assert.throws(() => ch.receive({ type: "hello", sessionId: "../../etc" }), /ID de sessão/);
  assert.throws(
    () =>
      ch.receive({ type: "permission_request", request_id: "abcde", tool_name: "Bash", description: "x", input_preview: "{}" }),
    /identificou/,
  );
});

test("pedido de permissão vai para o celular e a resposta volta ao canal", () => {
  const { links, sent, ch } = setup();
  const seen: string[] = [];
  links.on("permission", (_id, r) => seen.push(r.requestId));
  ch.receive({ type: "hello", sessionId: ID });
  ch.receive({
    type: "permission_request",
    request_id: "abcde",
    tool_name: "Bash",
    description: "Roda os testes",
    input_preview: '{"command":"npm test"}',
  });
  // ID fora do formato do Claude Code (5 letras, sem "l") é ignorado.
  ch.receive({ type: "permission_request", request_id: "abcdl", tool_name: "Bash", description: "x", input_preview: "{}" });
  assert.deepEqual(seen, ["abcde"]);
  const p = links.info(ID).permissions;
  assert.equal(p.length, 1);
  assert.equal(p[0].toolName, "Bash");
  assert.equal(p[0].summary, "Roda os testes");
  assert.equal(p[0].sessionId, `pc:${ID}`);
  links.respond(ID, "abcde", true);
  assert.deepEqual(sent.at(-1), { type: "verdict", request_id: "abcde", behavior: "allow" });
  assert.equal(links.info(ID).permissions.length, 0);
  assert.throws(() => links.respond(ID, "abcde", false), /já respondido/);
});

test("settle limpa pedidos respondidos no terminal, mas não por uma linha gravada antes do pedido", () => {
  const { links, ch } = setup();
  ch.receive({ type: "hello", sessionId: ID });
  ch.receive({ type: "permission_request", request_id: "abcde", tool_name: "Bash", description: "x", input_preview: "{}" });
  const createdAt = links.info(ID).permissions[0].createdAt;
  links.settle(ID, createdAt - 5_000); // linha antiga entregue com atraso
  assert.equal(links.info(ID).permissions.length, 1);
  links.settle(ID, createdAt + 1);
  assert.equal(links.info(ID).permissions.length, 0);
});

test("um canal novo para a mesma sessão substitui o antigo sem ser derrubado por ele", () => {
  const links = new ChannelLinks();
  const a: ToChannel[] = [];
  const b: ToChannel[] = [];
  const ca = links.attach((m) => a.push(m));
  const cb = links.attach((m) => b.push(m));
  ca.receive({ type: "hello", sessionId: ID });
  cb.receive({ type: "hello", sessionId: ID });
  ca.close();
  assert.equal(links.isLinked(ID), true);
  links.send(ID, "oi");
  assert.equal(a.length, 0);
  assert.equal(b.length, 1);
});

test("localBridgeUrl usa o loopback quando o bridge escuta em todas as interfaces", () => {
  assert.equal(localBridgeUrl({ host: "0.0.0.0", port: 8787 }), "ws://127.0.0.1:8787/channel");
  assert.equal(localBridgeUrl({ host: "::", port: 1 }), "ws://127.0.0.1:1/channel");
  assert.equal(localBridgeUrl({ host: "100.64.0.1", port: 2 }), "ws://100.64.0.1:2/channel");
  assert.equal(localBridgeUrl({ host: "::1", port: 3 }), "ws://[::1]:3/channel");
});

test("resposta que o canal não aceitou mantém o pedido aberto", () => {
  const links = new ChannelLinks();
  let open = true;
  const ch = links.attach(() => {
    if (!open) throw new Error("fechando");
  });
  ch.receive({ type: "hello", sessionId: ID });
  ch.receive({ type: "permission_request", request_id: "abcde", tool_name: "Bash", description: "x", input_preview: "{}" });
  open = false;
  assert.throws(() => links.respond(ID, "abcde", true), /fechando/);
  assert.equal(links.info(ID).permissions.length, 1);
  assert.throws(() => links.send(ID, "oi"), /fechando/);
});

test("ações com o linkId de um terminal substituído são recusadas, e ele não publica pedidos", () => {
  const links = new ChannelLinks();
  const a: ToChannel[] = [];
  const b: ToChannel[] = [];
  const ca = links.attach((m) => a.push(m));
  ca.receive({ type: "hello", sessionId: ID });
  const old = links.info(ID).linkId;
  const cb = links.attach((m) => b.push(m));
  cb.receive({ type: "hello", sessionId: ID });
  const cur = links.info(ID).linkId;
  assert.notEqual(old, cur);
  assert.throws(() => links.send(ID, "oi", old), /Outro terminal/);
  links.send(ID, "oi", cur);
  assert.equal(b.length, 1);
  assert.equal(a.length, 0);
  ca.receive({ type: "permission_request", request_id: "abcde", tool_name: "Bash", description: "x", input_preview: "{}" });
  assert.equal(links.info(ID).permissions.length, 0);
});

test("respond recusa um pedido vencido mesmo sem consulta antes", () => {
  const { links, ch } = setup();
  ch.receive({ type: "hello", sessionId: ID });
  ch.receive({ type: "permission_request", request_id: "abcde", tool_name: "Bash", description: "x", input_preview: "{}" });
  links.info(ID).permissions[0].createdAt -= PERMISSION_TTL_MS + 1;
  assert.throws(() => links.respond(ID, "abcde", true), /expirado/);
});
