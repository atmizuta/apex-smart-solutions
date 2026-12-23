import { test } from "node:test";
import assert from "node:assert/strict";
import { adicionarDocumento, alertas, aplicar, cepDaFibra, cnpjValido, cpfValido, enderecoDaReceita, ePendenciaDoc, faltando, limpar, receitaIncompleta, temEntregaChip, receitaForaDeSp } from "./ficha.ts";
import type { Ficha } from "./ficha.ts";

const CNPJ = "11222333000181", CPF = "52998224725";

test("DV de CPF e CNPJ", () => {
  assert.deepEqual([CPF, "529.982.247-25", "52998224724", "11111111111", "123"].map(cpfValido), [true, true, false, false, false]);
  assert.deepEqual([CNPJ, "11.222.333/0001-81", "11444777000161", "11222333000182", "00000000000000", ""].map(cnpjValido), [true, true, true, false, false, false]);
});

test("aplicar guarda o válido, recusa o inválido e o campo desconhecido", () => {
  const r = aplicar({}, { nome: "  Zz   Teste ", cpf: "529.982.247-25", cnpj: "11222333000182", senha: "x" });
  assert.equal(r.ficha.nome, "Zz Teste");
  assert.equal(r.ficha.cpf, CPF);
  assert.equal(r.ficha.cnpj, undefined);
  assert.equal(r.erros.length, 2);
  assert.match(r.erros.join(" "), /cnpj/);
  assert.match(r.erros.join(" "), /desconhecido: senha/);
  assert.match(aplicar({}, { nome: "Zz" }).erros[0], /sobrenome/);
  assert.deepEqual(aplicar({}, "texto").erros, ["campos deve ser um objeto"]);
});

test("trocar o CNPJ apaga a situação antiga", () => {
  const r = aplicar({ cnpj: CNPJ, cnpj_situacao: "BAIXADA" }, { cnpj: "11444777000161" });
  assert.equal(r.ficha.cnpj_situacao, undefined);
});

test("linhas móveis: total, partes e números", () => {
  const r = aplicar({}, { servicos: ["moveis"], moveis_total: 3, partes: [{ modalidade: "portabilidade", quantidade: 2, numeros: ["(00) 90000-0001", "0090000002"] }, { modalidade: "nova", quantidade: 1 }] });
  assert.deepEqual(r.erros, []);
  assert.deepEqual(r.ficha.moveis, { total: 3, partes: [{ modalidade: "portabilidade", quantidade: 2, numeros: ["00900000001", "0090000002"] }, { modalidade: "nova", quantidade: 1 }] });
  assert.equal(aplicar({}, { moveis_total: 0 }).erros.length, 1);
  assert.equal(aplicar({}, { moveis_total: 101 }).erros.length, 1);
  assert.equal(aplicar({}, { partes: [{ modalidade: "pre-pago", quantidade: 1 }] }).erros.length, 1);
  assert.equal(aplicar({}, { partes: [{ modalidade: "portabilidade", quantidade: 1, numeros: ["123"] }] }).erros.length, 1);
  assert.equal(aplicar({}, { servicos: ["tv"] }).erros.length, 1);
});

test("faltando: base", () => {
  assert.deepEqual(faltando({}), ["nome completo", "CNPJ", "CPF", "e-mail", "telefone de contato (confirme com o cliente)", "tipo de serviço"]);
});

const base: Ficha = { nome: "Zz Teste", cpf: CPF, cnpj: CNPJ, email: "zz@exemplo.com.br", telefone_contato: "00900000009", endereco_receita: "Rua Zz, 1, Centro, Cidade Zz/ZZ" };

test("faltando: portabilidade pede números e fatura; linha nova pede endereço", () => {
  const f = aplicar(base, { servicos: ["moveis"], moveis_total: 3, partes: [{ modalidade: "portabilidade", quantidade: 2, numeros: ["00900000001"] }, { modalidade: "nova", quantidade: 1 }] }).ficha;
  assert.deepEqual(faltando(f), ["números das linhas de portabilidade", "operadora atual das linhas da portabilidade", "fatura das linhas da portabilidade", "confirmar se os chips podem ir para o endereço do CNPJ na Receita"]);
  const g = adicionarDocumento(aplicar(f, { partes: [{ modalidade: "portabilidade", quantidade: 2, numeros: ["00900000001", "00900000002"], operadora: "Vivo" }, { modalidade: "nova", quantidade: 1 }], entrega_receita: true }).ficha, { mensagem_id: "w1", tipo: "fatura" });
  assert.deepEqual(faltando(g), []);
});

test("faltando: soma das partes diferente do total", () => {
  const f = aplicar(base, { servicos: ["moveis"], moveis_total: 5, partes: [{ modalidade: "nova", quantidade: 2 }], entrega_receita: true }).ficha;
  assert.deepEqual(faltando(f), ["modalidade de todas as linhas (informado 2 de 5)"]);
});

test("migração: sem comprovante segue com alerta", () => {
  const f = aplicar(base, { servicos: ["moveis"], moveis_total: 1, partes: [{ modalidade: "migracao", quantidade: 1, numeros: ["00900000001"] }] }).ficha;
  assert.deepEqual(faltando(f), ["fatura ou comprovante de recarga da migração"]);
  const g = aplicar(f, { sem_comprovante: true }).ficha;
  assert.deepEqual(faltando(g), []);
  assert.deepEqual(alertas(g), ["Migração sem fatura nem comprovante de recarga"]);
});

test("fibra: velocidade, endereço e CNH obrigatória", () => {
  const f = aplicar(base, { servicos: ["fibra"], velocidade: "800" }).ficha;
  assert.deepEqual(faltando(f), ["CEP e número do endereço da instalação da fibra", "CNH (foto ou digital)"]);
  const g = adicionarDocumento(aplicar(f, { cep: "00000000", numero_endereco: "10A" }).ficha, { mensagem_id: "w9", tipo: "cnh" });
  assert.deepEqual(faltando(g), []);
  assert.equal(aplicar(f, { velocidade: "500" }).erros.length, 1);
  assert.equal(aplicar(f, { cep: "1234" }).erros.length, 1);
});

test("outro interesse pede descrição; alertas de CNPJ", () => {
  assert.deepEqual(faltando({ ...base, servicos: ["outro"] }), ["descrição do interesse"]);
  assert.deepEqual(alertas({ ...base, cnpj_situacao: "BAIXADA" }), ["CNPJ BAIXADA na Receita: regularizar antes de subir"]);
  assert.deepEqual(alertas({ ...base, cnpj_situacao: "NAO_ENCONTRADO" }), ["CNPJ não encontrado na Receita"]);
  assert.deepEqual(alertas({ ...base, cnpj_situacao: "ATIVA" }), []);
});

test("adicionarDocumento troca o mesmo id e não muda a ficha original", () => {
  const f = adicionarDocumento(base, { mensagem_id: "w1", tipo: "fatura" });
  const g = adicionarDocumento(f, { mensagem_id: "w1", tipo: "cnh" });
  assert.deepEqual(g.documentos, [{ mensagem_id: "w1", tipo: "cnh" }]);
  assert.equal(base.documentos, undefined);
});

test("plano escolhido (§167.2)", () => {
  assert.equal(aplicar({}, { plano: "  3 linhas 80GB   Black Friday R$ 59,99 " }).ficha.plano, "3 linhas 80GB Black Friday R$ 59,99");
  assert.equal(aplicar({}, { plano: "x" }).erros.length, 1);
});

test("§225 e-mail e telefone: validam e entram na ficha", () => {
  const r = aplicar({}, { email: " Zz@Exemplo.COM.br ", telefone_contato: "(00) 90000-0009" });
  assert.deepEqual([r.ficha.email, r.ficha.telefone_contato, r.erros], ["zz@exemplo.com.br", "00900000009", []]);
  assert.equal(aplicar({}, { email: "zz@" }).erros.length, 1);
  assert.equal(aplicar({}, { telefone_contato: "123" }).erros.length, 1);
});

test("§225 portabilidade pede endereço de entrega; migração não", () => {
  const p = adicionarDocumento(aplicar(base, { servicos: ["moveis"], moveis_total: 1, partes: [{ modalidade: "portabilidade", quantidade: 1, numeros: ["00900000001"], operadora: "Tim" }] }).ficha, { mensagem_id: "w1", tipo: "fatura" });
  assert.deepEqual(faltando(p), ["confirmar se os chips podem ir para o endereço do CNPJ na Receita"]);
  const m = aplicar(base, { servicos: ["moveis"], moveis_total: 1, partes: [{ modalidade: "migracao", quantidade: 1, numeros: ["00900000001"] }], sem_comprovante: true }).ficha;
  assert.deepEqual(faltando(m), []);
});

test("§225 fibra + chips: confirma mesmo endereço; se outro, pede o da instalação", () => {
  const f = adicionarDocumento(adicionarDocumento(aplicar(base, { servicos: ["moveis", "fibra"], velocidade: "600", moveis_total: 1,
    partes: [{ modalidade: "nova", quantidade: 1 }], entrega_receita: true }).ficha, { mensagem_id: "w1", tipo: "cnh" }), { mensagem_id: "w2", tipo: "fatura" });
  assert.deepEqual(faltando(f), ["confirmar se a fibra é no mesmo endereço da entrega dos chips"]);
  assert.deepEqual(faltando(aplicar(f, { fibra_mesmo_endereco: true }).ficha), []);
  const outro = aplicar(f, { fibra_mesmo_endereco: false }).ficha;
  assert.deepEqual(faltando(outro), ["CEP e número do endereço da instalação da fibra"]);
  assert.deepEqual(faltando(aplicar(outro, { cep_fibra: "00000-001", numero_fibra: "20" }).ficha), []);
});

test("v19 entrega: endereço da Receita basta; outro endereço pede CEP, número e comprovante de residência", () => {
  const p = adicionarDocumento(aplicar(base, { servicos: ["moveis"], moveis_total: 1, partes: [{ modalidade: "nova", quantidade: 1 }] }).ficha, { mensagem_id: "w1", tipo: "fatura" });
  assert.deepEqual(faltando(aplicar(p, { entrega_receita: true }).ficha), []);
  const outro = aplicar(p, { entrega_receita: false }).ficha;
  assert.deepEqual(faltando(outro), ["CEP e número do outro endereço de entrega dos chips", "comprovante de residência do outro endereço de entrega (conta de luz, água, telefone)"]);
  const ok = adicionarDocumento(aplicar(outro, { cep: "00000000", numero_endereco: "5" }).ficha, { mensagem_id: "w2", tipo: "comprovante_residencia" });
  assert.deepEqual(faltando(ok), []);
  assert.equal(aplicar({}, { entrega_receita: "sim" }).erros.length, 1);
});

test("v19 enderecoDaReceita: BrasilAPI, CNPJ.ws e resposta sem rua", () => {
  assert.equal(enderecoDaReceita({ descricao_tipo_de_logradouro: "RUA", logradouro: "ZZ TESTE", numero: "10", complemento: "SALA 2",
    bairro: "CENTRO", municipio: "CIDADE ZZ", uf: "ZZ", cep: "00000000" }), "RUA ZZ TESTE, 10, SALA 2, CENTRO, CIDADE ZZ/ZZ, CEP 00000-000");
  assert.equal(enderecoDaReceita({ estabelecimento: { tipo_logradouro: "Avenida", logradouro: "Zz", numero: "5", bairro: "Bairro Zz",
    cep: "00000001", cidade: { nome: "Cidade Zz" }, estado: { sigla: "ZZ" } } }), "Avenida Zz, 5, Bairro Zz, Cidade Zz/ZZ, CEP 00000-001");
  assert.equal(enderecoDaReceita({ municipio: "X" }), null);
  assert.equal(enderecoDaReceita(null), null);
});

test("v21 Receita sem rua/número: endereço parcial, falta rua e número, alerta para o consultor", () => {
  const mei = { descricao_tipo_de_logradouro: "", logradouro: "", numero: "", bairro: "ZZ BAIRRO", municipio: "CIDADE ZZ", uf: "ZZ", cep: "00000000" };
  assert.equal(enderecoDaReceita(mei), "ZZ BAIRRO, CIDADE ZZ/ZZ, CEP 00000-000");
  assert.equal(receitaIncompleta(mei), true);
  assert.equal(receitaIncompleta({ logradouro: "ZZ", numero: "S/N", cep: "00000000" }), true);
  assert.equal(receitaIncompleta({ logradouro: "ZZ", numero: "10", cep: "00000000" }), false);
  assert.equal(receitaIncompleta({ municipio: "X" }), false);
  const p = adicionarDocumento(aplicar(base, { servicos: ["moveis"], moveis_total: 1, partes: [{ modalidade: "nova", quantidade: 1 }], entrega_receita: true }).ficha, { mensagem_id: "w1", tipo: "fatura" });
  const inc = { ...p, receita_incompleta: true };
  assert.deepEqual(faltando(inc), ["rua e número do endereço da empresa (a Receita não tem ou não respondeu)"]);
  assert.deepEqual(alertas(inc), ["Endereço da Receita sem rua/número: confirmar com o cliente"]);
  const ok = aplicar(inc, { rua_receita: "Rua Zz", numero_receita: "230" }).ficha;
  assert.deepEqual(faltando(ok), []);
  assert.deepEqual(alertas(ok), []);
  assert.equal(aplicar({}, { rua_receita: "x" }).erros.length, 1);
});

test("v22 entrega na Receita sem endereço conhecido: pede rua e número", () => {
  const p = adicionarDocumento(aplicar({ ...base, endereco_receita: undefined }, { servicos: ["moveis"], moveis_total: 1, partes: [{ modalidade: "nova", quantidade: 1 }], entrega_receita: true }).ficha, { mensagem_id: "w1", tipo: "fatura" });
  assert.deepEqual(faltando(p), ["rua e número do endereço da empresa (a Receita não tem ou não respondeu)"]);
  assert.deepEqual(alertas(p), ["Endereço da Receita sem rua/número: confirmar com o cliente"]);
  assert.deepEqual(faltando({ ...p, endereco_receita: "Rua Zz, 10, Centro, Cidade Zz/ZZ" }), []);
});

test("v24 eSIM: sem entrega de chip nem endereço; alerta para conferir o aparelho", () => {
  const f: Ficha = { servicos: ["moveis"], moveis: { total: 1, partes: [{ modalidade: "nova", quantidade: 1 }] }, esim: true };
  assert.equal(temEntregaChip(f), false);
  assert.ok(!faltando(f).some((x) => /endereço|Receita/.test(x)));
  assert.ok(alertas(f).includes("eSIM: conferir se o aparelho aceita (modelo em outro)"));
  assert.equal(aplicar({}, { esim: "sim" }).erros.length, 1);
});

test("v24 alertas: migração não avisa endereço; Receita não consultada avisa; titular de outra pessoa", () => {
  const mig: Ficha = { servicos: ["moveis"], moveis: { total: 1, partes: [{ modalidade: "migracao", quantidade: 1 }] }, receita_incompleta: true };
  assert.deepEqual(alertas(mig), []);
  const nova: Ficha = { servicos: ["moveis"], moveis: { total: 1, partes: [{ modalidade: "nova", quantidade: 1 }] }, entrega_receita: true, rua_receita: "Rua Zz", numero_receita: "1" };
  assert.ok(alertas(nova).includes("A Receita não respondeu: conferir o endereço de entrega no CNPJ antes de subir"));
  assert.ok(alertas({ outro: "linha no CPF do titular, a mãe" }).some((x) => /titularidade/.test(x)));
});

test("v24 limpar: tira fibra cancelada e CEP de entrega quando vai para a Receita", () => {
  const f = limpar({ servicos: ["moveis"], moveis: { total: 1, partes: [{ modalidade: "nova", quantidade: 1 }] }, entrega_receita: true, velocidade: "800", cep: "00000001", numero_endereco: "1", cep_fibra: "00000002" });
  assert.equal(f.velocidade, undefined); assert.equal(f.cep, undefined); assert.equal(f.cep_fibra, undefined); assert.equal(f.entrega_receita, true);
  const g = limpar({ servicos: ["fibra"], velocidade: "800", cep: "00000001", numero_endereco: "1" });
  assert.equal(g.cep, "00000001");
});

test("§237 Receita fora de SP: eSIM obrigatório, sem entrega; SP e UF desconhecida seguem com chip", () => {
  const f = (uf: string): Ficha => ({ servicos: ["moveis"], moveis: { total: 1, partes: [{ modalidade: "nova", quantidade: 1 }] }, endereco_receita: `Rua A/B, 10, Centro, Cidade Zz/${uf}, CEP 00000-000` });
  assert.deepEqual(["RJ", "SP", "ZZ"].map((uf) => temEntregaChip(f(uf))), [false, true, true]);
  assert.equal(receitaForaDeSp({ endereco_receita: "Rua Zz, 1, Cidade Zz/BA" }), true, "sem CEP no fim");
  assert.equal(receitaForaDeSp({}), false);
  assert.ok(!faltando(f("RJ")).some((x) => /chips|endereço/.test(x)));
  assert.deepEqual(alertas(f("RJ")), ["eSIM obrigatório (Receita fora de SP): conferir se o aparelho aceita (modelo em outro)"]);
  const l = limpar({ ...f("RJ"), entrega_receita: true });
  assert.deepEqual([l.esim, l.entrega_receita], [true, undefined]);
  const mig: Ficha = { ...f("RJ"), moveis: { total: 1, partes: [{ modalidade: "migracao", quantidade: 1 }] } };
  assert.deepEqual([alertas(mig), limpar(mig).esim], [[], undefined], "migração não tem chip novo");
});

test("§235 cepDaFibra: qual CEP consultar", () => {
  const chip = { servicos: ["moveis", "fibra"], moveis: { total: 1, partes: [{ modalidade: "nova", quantidade: 1 }] } } as Ficha;
  assert.equal(cepDaFibra({ servicos: ["moveis"] } as Ficha), null, "sem fibra");
  assert.equal(cepDaFibra({ servicos: ["fibra"], cep: "00000000" } as Ficha), "00000000", "só fibra: CEP da instalação");
  assert.equal(cepDaFibra({ ...chip, cep_fibra: "11111111" }), null, "chips sem saber se é o mesmo endereço: ainda não");
  assert.equal(cepDaFibra({ ...chip, fibra_mesmo_endereco: false, cep_fibra: "11111111" }), "11111111", "outro endereço");
  assert.equal(cepDaFibra({ ...chip, fibra_mesmo_endereco: true, entrega_receita: false, cep: "22222222" }), "22222222", "mesmo endereço, entrega em outro endereço");
  assert.equal(cepDaFibra({ ...chip, fibra_mesmo_endereco: true, entrega_receita: true, endereco_receita: "Rua Zz, 10, Centro, Cidade Zz/ZZ, CEP 33333-333" }), "33333333", "mesmo endereço da Receita");
  assert.equal(cepDaFibra({ ...chip, fibra_mesmo_endereco: true, entrega_receita: true, endereco_receita: "Rua Zz, 10" }), null, "Receita sem CEP");
});

test("§235 limpar: sem fibra, sai a viabilidade", () => {
  const g = limpar({ servicos: ["moveis"], viab_resultado: "tem", viab_cep: "00000000" } as Ficha);
  assert.equal(g.viab_resultado, undefined);
  assert.equal(g.viab_cep, undefined);
});

test("§241 portabilidade exige a operadora atual e nunca aceita Claro", () => {
  const parte = (operadora?: string) => ({ servicos: ["moveis"], moveis_total: 1, partes: [{ modalidade: "portabilidade", quantidade: 1, numeros: ["00900000001"], ...(operadora ? { operadora } : {}) }] });
  const item = "operadora atual das linhas da portabilidade";
  assert.ok(faltando(aplicar({}, parte()).ficha).includes(item));
  assert.ok(!faltando(aplicar({}, parte("Vivo e Tim")).ficha).includes(item));
  assert.ok(!ePendenciaDoc(item), "operadora não pode virar pendência");
  const r = aplicar({}, parte("claro"));
  assert.match(r.erros.join(), /migração/);
  assert.deepEqual(r.ficha.moveis?.partes, []);
});

test("§241 CNPJ não ativo trava a ficha; ativo, não encontrado e sem consulta seguem", () => {
  const trava = (cnpj_situacao?: string) => faltando({ cnpj: CNPJ, cnpj_situacao }).some((x) => /CNPJ ativo/.test(x));
  assert.deepEqual(["INAPTA", "BAIXADA", "SUSPENSA", "NULA", "ATIVA", "NAO_ENCONTRADO", undefined].map(trava), [true, true, true, true, false, false, false]);
});

test("§241 chip físico fora de SP: vira alerta para o consultor e não vira eSIM no pronto", () => {
  const f: Ficha = { servicos: ["moveis"], chip_fisico: true, moveis: { total: 1, partes: [{ modalidade: "nova", quantidade: 1 }] }, endereco_receita: "Rua Zz, 1, Cidade Zz/PR, CEP 00000-000" };
  assert.match(alertas(f).join(), /consultor precisa confirmar/);
  assert.equal(limpar(f).esim, undefined);
  assert.ok(!faltando(f).some((x) => /chips|endereço/.test(x)));
});
