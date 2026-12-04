// Testes da sync-clientes-neo (§181). Rodar: node --experimental-strip-types --test supabase/functions/sync-clientes-neo/clientes.test.ts
// DADOS FICTÍCIOS (repo público).
import { test } from "node:test";
import assert from "node:assert/strict";
import { codigoErro, erroSeguro, ocultarToken, recortar, segundos, textoErro } from "./clientes.ts";

const RESP = {
  requestId: "zz-req", totalRegistros: 1,
  dados: [{
    id: 1001, cpfCnpj: "99000000000159", nome: "Zz Empresa", cep: "12345678", logradouro: "Rua Zz Secreta", numero: "1", complemento: null,
    bairro: "Bairro Zz", cidade: "Zz Cidade", estado: "SP", inscricaoEstadual: "IE-ZZ", tags: "#CLIENTE", observacao: "obs secreta zz",
    dataHoraAtualizacao: "2026-10-05T08:00:00", classificacao: "Cliente", enriquecido: true,
    pessoas: [{ id: 1, nome: "Zz Pessoa", cpf: "CPF-ZZ", rg: "RG-ZZ", email: "zz@teste.invalid", celular: "(11) 90000-0099", telefone2: "1130000097", nascimento: "2000-01-01", papel: "Sócio" }],
    responsaveis: [{ id: 5, funcao: "Dono", usuarioId: 7, nome: "Zz Resp", login: "zz.login", estruturaUsuarioId: 990000001, ativo: true, equipeId: 3, equipeNome: "Zz Eq" }],
    contatos: [{ id: 1, tipo: "Celular", valor: "11900000098", verificado: "Válido", temWhats: true }, { id: 2, tipo: "E-mail", valor: "contato@teste.invalid" },
      { id: 3, tipo: "Celular", valor: "(11) 90000-0099" }, { id: 4, tipo: "Fixo", valor: "123" }],
    vencimentos: [{ id: 1, dia: 10, apartir: "2026-01-01", ate: null }],
  }],
  cnpjsNaoEncontradosOuNaoAutorizados: ["99000000000230"],
};

test("recortar guarda o básico, os responsáveis e os telefones (§181 parte C)", () => {
  const r = recortar(RESP)!;
  assert.deepEqual(r.nao_encontrados, ["99000000000230"]);
  assert.deepEqual(r.dados, [{
    cnpj: "99000000000159", neo_cliente_id: 1001, nome: "Zz Empresa", cidade: "Zz Cidade", uf: "SP", tags: "#CLIENTE",
    classificacao: "Cliente", atualizado_neo_em: "2026-10-05T08:00:00",
    responsaveis: [{ estrutura_usuario_id: 990000001, nome: "Zz Resp", equipe: "Zz Eq", ativo: true }],
    telefones: [
      { telefone: "11900000098", origem: "contato", tipo: "Celular", nome: null, papel: null, whats: true, verificado: "Válido" },
      { telefone: "11900000099", origem: "contato", tipo: "Celular", nome: null, papel: null, whats: null, verificado: null },
      { telefone: "1130000097", origem: "pessoa", tipo: "telefone2", nome: "Zz Pessoa", papel: "Sócio", whats: null, verificado: null },
    ],
  }]);
  const s = JSON.stringify(r);
  for (const proibido of ["CPF-ZZ", "RG-ZZ", "zz@teste.invalid", "contato@teste.invalid", "12345678", "Rua Zz Secreta",
    "Bairro Zz", "IE-ZZ", "obs secreta zz", "zz.login", "2000-01-01", "apartir"]) assert.ok(!s.includes(proibido), `não guarda ${proibido}`);
});

test("recortar: máscara, responsável vazio e lista de não encontrados ausente", () => {
  const r = recortar({ dados: [{ cpfCnpj: "99.000.000/0001-59", responsaveis: [{}] }] })!;
  assert.equal(r.dados[0].cnpj, "99000000000159");
  assert.deepEqual(r.dados[0].responsaveis, [{ estrutura_usuario_id: null, nome: null, equipe: null, ativo: true }]);
  assert.deepEqual(r.dados[0].telefones, []);
  assert.deepEqual(r.nao_encontrados, []);
});

test("recortar: sem lista dados é resposta inválida", () => {
  assert.equal(recortar({ codigo: "ERRO_INTERNO" }), null);
  assert.equal(recortar(null), null);
  assert.equal(recortar({ dados: "x" }), null);
});

test("erros: código, Retry-After e texto sem token nem corpo", () => {
  assert.equal(codigoErro('{"codigo":"LIMITE_ITENS","mensagem":"Uma coleção excedeu 5.000 itens."}'), "LIMITE_ITENS");
  assert.equal(codigoErro("<html>erro com dado</html>"), null);
  assert.equal(codigoErro('{"codigo":"x y<script>"}'), null);
  assert.equal(segundos("120"), 120);
  assert.equal(segundos(null), null);
  assert.equal(segundos("abc"), null);
  assert.equal(textoErro(429, "LIMITE_API", "120"), "HTTP 429 LIMITE_API (Retry-After 120s)");
  assert.equal(textoErro(429, "LIMITE_API", "abc"), "HTTP 429 LIMITE_API");
  assert.equal(textoErro(500, null, null), "HTTP 500");
  assert.equal(ocultarToken("falhou em /consulta/tok123", "tok123"), "falhou em /consulta/***");
  const e = new TypeError("error sending request for url (https://api.xeotech.com.br/api/v1/clientes/consulta/tok123)");
  assert.equal(erroSeguro(e, "tok123"), "Falha de rede: TypeError");
});
