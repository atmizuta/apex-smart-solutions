import { assertEquals, assert } from "jsr:@std/assert@1";
import { aplicarVariaveis, montarTexto, nomeEmpresa, RODAPE } from "./texto.ts";

Deno.test("nomeEmpresa: tira sufixo societário e deixa só a primeira letra maiúscula", () => {
  assertEquals(nomeEmpresa("PADARIA BOM PAO LTDA"), "Padaria Bom Pao");
  assertEquals(nomeEmpresa("PADARIA BOM PAO LTDA - ME"), "Padaria Bom Pao");
  assertEquals(nomeEmpresa("MERCADO DO ZE EIRELI"), "Mercado do Ze");
  assertEquals(nomeEmpresa("CONSTRUTORA ALFA S/A"), "Construtora Alfa");
  assertEquals(nomeEmpresa("CONSTRUTORA ALFA S.A."), "Construtora Alfa");
  assertEquals(nomeEmpresa("TRANSPORTES BETA EPP"), "Transportes Beta");
});

Deno.test("nomeEmpresa: CNPJ no começo (MEI), siglas e conectivos", () => {
  assertEquals(nomeEmpresa("12.345.678 JOAO DA SILVA"), "Joao da Silva");
  assertEquals(nomeEmpresa("12345678000199 MARIA DE SOUZA"), "Maria de Souza");
  assertEquals(nomeEmpresa("XYZ COMERCIO E SERVICOS LTDA"), "XYZ Comercio e Servicos");
  assertEquals(nomeEmpresa("DE OLIVEIRA ADVOGADOS"), "De Oliveira Advogados");
});

Deno.test("nomeEmpresa: mantém nome já escrito à mão e trata vazio", () => {
  assertEquals(nomeEmpresa("Padaria Bom Pão"), "Padaria Bom Pão");
  assertEquals(nomeEmpresa("Padaria Bom Pão Ltda"), "Padaria Bom Pão");
  assertEquals(nomeEmpresa(""), "sua empresa");
  assertEquals(nomeEmpresa(null), "sua empresa");
  assertEquals(nomeEmpresa("LTDA"), "sua empresa");
});

const V = { cliente: "Padaria Bom Pao", consultor: "Ana Teste", telefone: "(11) 90000-0000" };

Deno.test("aplicarVariaveis: troca as três variáveis", () => {
  assertEquals(aplicarVariaveis("Oi {{cliente}}, aqui é {{ consultor }}: {{telefone}}", V),
    "Oi Padaria Bom Pao, aqui é Ana Teste: (11) 90000-0000");
});

Deno.test("aplicarVariaveis: sem telefone, some a frase que o cita", () => {
  const t = "Qual o melhor horário? Se preferir, me chame no {{telefone}}.\n\n{{consultor}}\n{{telefone}}";
  const s = aplicarVariaveis(t, { ...V, telefone: "" });
  assert(!s.includes("me chame"), s);
  assertEquals(s, "Qual o melhor horário?\n\nAna Teste");
});

Deno.test("montarTexto: texto puro, rodapé simples e nenhum link", () => {
  const s = montarTexto("Olá, tudo bem?\n\nAqui é {{consultor}}.", V);
  assertEquals(s, "Olá, tudo bem?\n\nAqui é Ana Teste.\n\n" + RODAPE + "\n");
  assert(!/https?:|<[a-z]/i.test(s), "não pode ter link nem HTML");
});
