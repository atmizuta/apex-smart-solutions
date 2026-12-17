import { test } from "node:test";
import assert from "node:assert/strict";
import { corpoModelo, ehDoChip, enviarTodos, lerResposta, MODELO } from "./validacao.ts";

const textos = (c: ReturnType<typeof corpoModelo>) => c.template.components[0].parameters.map((p) => p.text);

test("corpo do modelo: empresa, consultor e CNPJ no botão", () => {
  const c = corpoModelo({ id: 1, telefone: "5511900000000", empresa: "Padaria  Zz\nTeste", consultor: "Mariana", cnpj: "00000000000191" });
  assert.equal(c.to, "5511900000000");
  assert.equal(c.template.name, MODELO);
  assert.equal(c.template.language.code, "pt_BR");
  assert.deepEqual(textos(c), ["Padaria Zz Teste", "Mariana"]);
  assert.deepEqual(c.template.components[1], { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "00000000000191" }] });
});

test("sem empresa/consultor usa texto neutro; nome longo é cortado", () => {
  assert.deepEqual(textos(corpoModelo({ id: 2, telefone: "5511900000000", empresa: null, consultor: " ", cnpj: "00000000000191" })), ["cliente", "a Apex"]);
  assert.equal(textos(corpoModelo({ id: 3, telefone: "x", empresa: "A".repeat(200), consultor: "B", cnpj: "1" }))[0].length, 60);
});

test("resposta da Meta: id = enviado; erro traz o código", () => {
  assert.deepEqual(lerResposta(200, { messages: [{ id: "wamid.ok" }] }), { wamid: "wamid.ok", erro: null });
  assert.deepEqual(lerResposta(400, { error: { code: 132001 } }), { wamid: null, erro: "132001" });
  assert.deepEqual(lerResposta(500, null), { wamid: null, erro: "http 500" });
  assert.deepEqual(lerResposta(200, {}), { wamid: null, erro: "http 200" });
});

test("ehDoChip: só o chip configurado e diferente do número principal", () => {
  assert.equal(ehDoChip("zz-chip", "zz-chip", "zz-principal"), true);
  assert.equal(ehDoChip("zz-principal", "zz-chip", "zz-principal"), false);
  assert.equal(ehDoChip("zz-chip", "", "zz-principal"), false);
  assert.equal(ehDoChip("zz-x", "zz-x", "zz-x"), false);   // configurado igual ao principal: nunca engole o 97617
  assert.equal(ehDoChip(null, "zz-chip", ""), false);
});

test("enviarTodos: falha ao gravar um não derruba os outros; tenta gravar 2 vezes", async () => {
  const itens = [1, 2, 3].map((id) => ({ id, telefone: "x", empresa: null, consultor: null, cnpj: "1" }));
  const marcados: number[] = [], logs: string[] = [];
  let falhas3 = 0;
  await enviarTodos(itens,
    async (it) => it.id === 1 ? { wamid: "wamid.1", erro: null } : { wamid: null, erro: "131026" },
    async (id) => {
      if (id === 2) throw new Error("banco fora");
      if (id === 3 && falhas3++ === 0) throw new Error("instável");
      marcados.push(id);
    },
    (m) => logs.push(m));
  assert.deepEqual(marcados.sort(), [1, 3]);
  assert.ok(logs.some((l) => /validação 2: não gravou/.test(l)), logs.join(" | "));
  assert.ok(logs.some((l) => /validação 1: enviada/.test(l)));
});
