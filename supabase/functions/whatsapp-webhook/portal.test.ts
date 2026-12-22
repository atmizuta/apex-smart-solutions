import { test } from "node:test";
import assert from "node:assert/strict";
import { consultarViabilidade, normalizarCidade } from "./portal.ts";
import type { Buscar } from "./portal.ts";

const CIDADES = [{ codigo: "9001", nome: "CIDADE ZZ", uf: "ZZ" }, { codigo: "9002", nome: "SAO ZZ", uf: "ZZ" }];
function falso(resp: (url: string) => { status: number; corpo: unknown }) {
  const urls: string[] = []; const heads: Record<string, string>[] = [];
  const b: Buscar = async (url, h) => { urls.push(url); heads.push(h); return resp(url); };
  return { b, urls, heads };
}
const ok = (enderecos: unknown[]) => (url: string) => url.includes("/cidades") ? { status: 200, corpo: CIDADES } : { status: 200, corpo: { cep: null, enderecos } };

test("normalizarCidade: sem acento, maiúsculo, espaços", () => {
  assert.equal(normalizarCidade("  São Zz "), "SAO ZZ");
});

test("tem / não tem; CEP com traço; código da cidade; headers", async () => {
  const a = falso(ok([{ logradouro: "RUA ZZ" }]));
  assert.deepEqual(await consultarViabilidade(a.b, "k", "ZZ", "São Zz", "00000000"), { tem: true });
  assert.match(a.urls[0], /\/localizacao\/api\/viabilidade\/cidades\?uf=ZZ$/);
  assert.match(a.urls[1], /\/vendas\/api\/viabilidade\/endereco\/net\?cep=00000-000&cidade=9002$/);
  assert.equal(a.heads[1].Authorization, "Bearer k");
  assert.equal(a.heads[1]["X-Usuario-Canal"], "AGENTE_AUTORIZADO");
  assert.equal(a.heads[1]["x-flag-captcha"], "false");
  const n = falso(ok([]));
  assert.deepEqual(await consultarViabilidade(n.b, "k", "ZZ", "Cidade Zz", "11111111"), { tem: false });
});

test("erros: sem chave, 401, captcha, 500, rede, cidade", async () => {
  const nada = falso(ok([]));
  assert.deepEqual(await consultarViabilidade(nada.b, null, "ZZ", "Cidade Zz", "00000000"), { erro: "sem_chave" });
  assert.equal(nada.urls.length, 0, "sem chave não chama o portal");
  assert.deepEqual(await consultarViabilidade(falso(() => ({ status: 401, corpo: null })).b, "k", "ZY", "Cidade Zz", "00000000"), { erro: "expirou" });
  const cap = (url: string) => url.includes("/cidades") ? { status: 200, corpo: CIDADES } : { status: 400, corpo: { message: "Captcha inválido" } };
  assert.deepEqual(await consultarViabilidade(falso(cap).b, "k", "ZZ", "Cidade Zz", "00000000"), { erro: "captcha" });
  const e500 = (url: string) => url.includes("/cidades") ? { status: 200, corpo: CIDADES } : { status: 500, corpo: null };
  assert.deepEqual(await consultarViabilidade(falso(e500).b, "k", "ZZ", "Cidade Zz", "00000000"), { erro: "fora_do_ar" });
  const rede: Buscar = async () => { throw new Error("timeout"); };
  assert.deepEqual(await consultarViabilidade(rede, "k", "ZX", "Cidade Zz", "00000000"), { erro: "fora_do_ar" });
  assert.deepEqual(await consultarViabilidade(falso(ok([])).b, "k", "ZZ", "Outra", "00000000"), { erro: "cidade" });
});
