import { test } from "node:test";
import assert from "node:assert/strict";
import { processar, validarResultado } from "./ingest.ts";
import type { DepsReciclagem, Resultado } from "./ingest.ts";

// DADOS FICTÍCIOS (repo público)
function deps() {
  const reg: Resultado[] = [];
  const d: DepsReciclagem = {
    async estado() { return { pedidos: [{ id: 3, campanha: "apex" }], ativas: { apex: "CARGA-X (4)" } }; },
    async registrar(r) { reg.push(r); return r.pedidos.length; },
  };
  return { d, reg };
}
const base = { acao: "resultado", campanha: "apex", status: "gerado", carga_ativa: "CARGA-X (5)", carga_origem: "CARGA-X (4)", carga_nova: "CARGA-X (5)", contatos: 1200, pedidos: [3] };

test("estado: devolve o que o banco mandou", async () => {
  const r = await processar({ acao: "estado" }, deps().d);
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo, { pedidos: [{ id: 3, campanha: "apex" }], ativas: { apex: "CARGA-X (4)" } });
});

test("resultado: aceita o formato e repassa ao banco", async () => {
  const { d, reg } = deps();
  const r = await processar(base, d);
  assert.deepEqual([r.status, r.corpo], [200, { ok: true, pedidos_fechados: 1 }]);
  assert.equal(reg[0].carga_nova, "CARGA-X (5)");
  assert.equal(reg[0].erro, null);
});

test("resultado: campanha, status, contatos, pedidos e nome de carga fora do formato são recusados", () => {
  assert.equal(validarResultado({ ...base, campanha: "rio" }), null);
  assert.equal(validarResultado({ ...base, status: "pendente" }), null);
  assert.equal(validarResultado({ ...base, contatos: -1 }), null);
  assert.equal(validarResultado({ ...base, contatos: 1.5 }), null);
  assert.equal(validarResultado({ ...base, pedidos: ["3"] }), null);
  assert.equal(validarResultado({ ...base, carga_nova: "a\nb" }), null);
  assert.equal(validarResultado({ ...base, carga_ativa: "x".repeat(121) }), null);
});

test("resultado: campos vazios viram null; erro só no status erro, com texto padrão e corte em 300", () => {
  const sem = validarResultado({ acao: "resultado", campanha: "campinas", status: "nao_finalizada", carga_ativa: "", erro: "ignorado" });
  assert.deepEqual(sem, { campanha: "campinas", status: "nao_finalizada", carga_ativa: null, carga_origem: null, carga_nova: null, contatos: null, erro: null, pedidos: [] });
  assert.equal(validarResultado({ ...base, status: "erro", erro: "" })?.erro, "A reciclagem falhou.");
  assert.equal(validarResultado({ ...base, status: "erro", erro: "e".repeat(400) })?.erro?.length, 300);
});

test("ação desconhecida é 400; falha do banco vira 500 sem derrubar", async () => {
  assert.equal((await processar({ acao: "x" }, deps().d)).status, 400);
  const quebra: DepsReciclagem = { async estado() { throw new Error("ler estado (código 42501)"); }, async registrar() { return 0; } };
  const r = await processar({ acao: "estado" }, quebra);
  assert.deepEqual([r.status, r.corpo], [500, { error: "ler estado (código 42501)" }]);
});
