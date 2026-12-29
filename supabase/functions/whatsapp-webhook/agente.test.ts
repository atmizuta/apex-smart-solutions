import { test } from "node:test";
import assert from "node:assert/strict";
import { atender, atrasadasNoFim, avisoRetomada, corpoMensagem, estadoTexto, FERRAMENTAS, montarMensagens, MODELO, seguir, semNotaInterna, soConfirmacao } from "./agente.ts";
import type { Contexto, DepsAgente, Msg, RespostaClaude, Salvar } from "./agente.ts";

const CNPJ = "11222333000181";
const msg = (id: string, autor: Msg["autor"], texto: string | null, o: Partial<Msg> = {}): Msg =>
  ({ id, autor, formato: "texto", texto, caminho: null, mime: null, ...o });
const texto = (t: string): RespostaClaude => ({ stop_reason: "end_turn", content: [{ type: "text", text: t }] });
const ferramenta = (name: string, input: unknown, id = "tu1"): RespostaClaude =>
  ({ stop_reason: "tool_use", content: [{ type: "text", text: "" }, { type: "tool_use", id, name, input }] });

function montar(o: { ctx?: Partial<Contexto>; conversa?: Partial<Contexto["conversa"]>; roteiro?: (RespostaClaude | Error)[];
  expedienteNoEnvio?: boolean; ultima?: string | null; travar?: boolean; falharEnvio?: boolean; falharBotoes?: boolean } = {}) {
  const log = { pedidos: [] as Record<string, unknown>[], salvos: [] as Salvar[], enviados: [] as { texto: string; formato: string; opcoes?: string[]; gravado?: string }[],
    avisos: [] as [string, unknown][], adiados: 0, avisouFalha: 0, liberou: 0, travou: 0 };
  const ctx: Contexto = {
    no_expediente: false, modo: "ligado", numeros_ensaio: [], max_respostas_noite: 40,
    agora_texto: "sábado, 22/11 22:40", proximo_expediente: "segunda-feira a partir das 14h",
    conversa: { id: "c1", telefone: "550000000001", estado: "em_andamento", ficha: {}, respostas_noite: 0, silenciosa: false, avisou_falha: false, ...o.conversa },
    lead: null,
    mensagens: [msg("w1", "cliente", "Oi, quero portar 2 linhas")],
    ...o.ctx,
  };
  const roteiro = [...(o.roteiro ?? [texto("Olá! Sou o assistente virtual da Apex.")])];
  const d: DepsAgente = {
    async contexto() { return ctx; },
    async enderecoCep() { return "Rua Zz, Centro, Cidade Zz/ZZ"; },
    async cepDoEndereco(uf, cidade, rua) { return [{ cep: "00000-001", endereco: `${rua}, Centro, ${cidade}/${uf}` }]; },
    async travar() { log.travou++; return o.travar ?? true; },
    async liberar() { log.liberou++; },
    async adiar() { log.adiados++; },
    async avisouFalha() { log.avisouFalha++; },
    async claude(p) {
      log.pedidos.push(structuredClone(p));
      const r = roteiro.shift();
      if (!r) throw new Error("roteiro acabou");
      if (r instanceof Error) throw r;
      return r;
    },
    async midiaBase64(caminho) { return "QUJD-" + caminho; },
    async salvar(_c, s) { log.salvos.push(structuredClone(s)); },
    async dadosCnpj() { return { situacao: "ATIVA", endereco: "Rua Receita, 10, Centro, Cidade Zz/ZZ, CEP 00000-000" }; },
    async noExpediente() { return o.expedienteNoEnvio ?? false; },
    async ultimaDoCliente() { return o.ultima === undefined ? ctx.mensagens.filter((m) => m.autor === "cliente").at(-1)?.id ?? null : o.ultima; },
    async enviar(_t, t, op) {
      if (o.falharEnvio || (op && o.falharBotoes)) throw new Error("graph HTTP 400");
      log.enviados.push({ texto: t, formato: "", ...(op ? { opcoes: op } : {}) }); return "wamid.out" + log.enviados.length;
    },
    async registrarEnvio(_c, _w, t, formato) { const e = log.enviados.find((x) => !x.formato); if (e) { e.formato = formato; if (t !== e.texto) e.gravado = t; } },
    async aviso(chave, valor) { log.avisos.push([chave, valor]); },
    async statusPedido() { return { cnpj_conhecido: true, pedidos: [{ etapa: "ENTREGA (NEOCRM)", produtos: "80GB x1" }], bko: [], portabilidade: null }; },
    async viabilidade() { return { tem: true }; },
    ms: () => 0,
    log: () => {},
  };
  return { d, log, ctx };
}

test("pedido: modelo, fallback, esforço, ferramentas e estado no fim", async () => {
  const { d, log } = montar();
  assert.equal(await atender("c1", d), "respondeu");
  const p = log.pedidos[0] as Record<string, any>;
  assert.equal(p.model, MODELO);
  assert.equal(MODELO, "claude-opus-5-5");
  assert.deepEqual(p.betas, ["server-side-fallback-2026-07-01"]);
  assert.equal(p.fallbacks, "default");
  assert.deepEqual(p.output_config, { effort: "medium" });
  assert.equal(p.thinking, undefined);
  assert.equal(p.tool_choice, undefined);
  assert.deepEqual(p.tools.map((t: { name: string }) => t.name), [...FERRAMENTAS.map((t) => t.name), "web_search"]);
  assert.equal(p.tools.at(-1).type, "web_search_20260209");
  assert.deepEqual(FERRAMENTAS.map((t) => t.name), ["salvar_ficha", "guardar_documento", "buscar_cep", "perguntar_opcoes", "pedir_humano", "ficha_completa", "consultar_pedido", "consultar_viabilidade", "encerrar", "nao_responder"]);
  assert.equal(p.messages[0].role, "user");
  assert.equal(p.messages.at(-1).role, "system");
  assert.match(p.messages.at(-1).content, /segunda-feira a partir das 14h/);
  assert.match(p.messages.at(-1).content, /primeira resposta da noite/);
  assert.deepEqual(log.enviados, [{ texto: "Olá! Sou o assistente virtual da Apex.", formato: "texto" }]);
  assert.equal(log.liberou, 1);
});

test("não responde: expediente, desligado, fora do ensaio, silêncio, última não é do cliente, travada", async () => {
  const casos: [Parameters<typeof montar>[0], string][] = [
    [{ ctx: { no_expediente: true } }, "expediente"],
    [{ ctx: { modo: "desligado" } }, "desligado"],
    [{ ctx: { modo: "ensaio", numeros_ensaio: ["5511999999999"] } }, "fora_do_ensaio"],
    [{ conversa: { silenciosa: true } }, "silencio"],
    [{ ctx: { mensagens: [msg("w1", "cliente", "Oi"), msg("w2", "consultor", "Já te respondo")] } }, "sem_mensagem_nova"],
    [{ travar: false }, "travada"],
  ];
  for (const [o, esperado] of casos) {
    const { d, log } = montar(o);
    assert.equal(await atender("c1", d), esperado, esperado);
    assert.equal(log.pedidos.length + log.enviados.length, 0, esperado);
  }
});

test("ensaio: número da lista responde mesmo sem o nono dígito", async () => {
  const { d } = montar({ ctx: { modo: "ensaio", numeros_ensaio: ["+55 (00) 90000-0001"] }, conversa: { telefone: "550000000001" } });
  assert.equal(await atender("c1", d), "respondeu");
});

test("rajada: se chegou mensagem mais nova, quem esperava a antiga não responde", async () => {
  const { d, log } = montar({ ctx: { mensagens: [msg("w1", "cliente", "Oi"), msg("w2", "cliente", "tudo bem?")] } });
  assert.equal(await atender("c1", d, "w1"), "nova_mensagem");
  assert.equal(log.travou, 0);
});

test("mensagem nova durante a resposta: não envia", async () => {
  const { d, log } = montar({ ultima: "w9" });
  assert.equal(await atender("c1", d), "nova_mensagem");
  assert.equal(log.enviados.length, 0);
});

test("expediente abriu enquanto pensava: não envia (consultor assume)", async () => {
  const { d, log } = montar({ expedienteNoEnvio: true });
  assert.equal(await atender("c1", d), "nao_enviou");
  assert.equal(log.enviados.length, 0);
});

test("salvar_ficha: grava, consulta CNPJ e devolve o que falta num único tool_result", async () => {
  const { d, log } = montar({ roteiro: [ferramenta("salvar_ficha", { campos: { nome: "Zz Teste Silva", cnpj: CNPJ } }), texto("Anotei! Qual o CPF?")] });
  assert.equal(await atender("c1", d), "respondeu");
  assert.equal(log.salvos[0].ficha?.cnpj, CNPJ);
  assert.equal(log.salvos[0].ficha?.cnpj_situacao, "ATIVA");
  const segundo = log.pedidos[1] as Record<string, any>;
  const ultimo = segundo.messages.at(-1);
  assert.equal(ultimo.role, "user");
  assert.equal(ultimo.content.length, 1);
  assert.equal(ultimo.content[0].type, "tool_result");
  assert.equal(ultimo.content[0].tool_use_id, "tu1");
  assert.match(ultimo.content[0].content, /Guardado\. Ainda falta: CPF; e-mail; telefone de contato \(confirme com o cliente\); tipo de serviço/);
  assert.equal(ultimo.content[0].is_error, undefined);
  assert.equal(segundo.messages.at(-2).role, "assistant");
});

test("salvar_ficha com CNPJ inválido: is_error e não grava o CNPJ", async () => {
  const { d, log } = montar({ roteiro: [ferramenta("salvar_ficha", { campos: { cnpj: "11222333000182" } }), texto("Pode conferir o CNPJ?")] });
  await atender("c1", d);
  const tr = (log.pedidos[1] as Record<string, any>).messages.at(-1).content[0];
  assert.equal(tr.is_error, true);
  assert.match(tr.content, /cnpj: inválido/);
  assert.equal(log.salvos[0].ficha?.cnpj, undefined);
});

test("ficha_completa: recusa se falta algo; marca pronto quando completa", async () => {
  const a = montar({ roteiro: [ferramenta("ficha_completa", {}), texto("Falta o CPF.")] });
  await atender("c1", a.d);
  assert.equal((a.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].is_error, true);
  assert.equal(a.log.salvos.length, 0);
  const completa = { nome: "Zz Teste", cpf: "52998224725", cnpj: CNPJ, email: "zz@exemplo.com.br", telefone_contato: "00900000009", servicos: ["outro" as const], outro: "Zz quer TV", endereco_receita: "Rua Zz, 1" };
  const b = montar({ conversa: { ficha: completa }, roteiro: [ferramenta("ficha_completa", {}), texto("Prontinho!")] });
  assert.equal(await atender("c1", b.d), "respondeu");
  assert.deepEqual(b.log.salvos, [{ ficha: completa, alertas: [], estado: "pronto" }]);
});

test("guardar_documento: só foto/PDF desta conversa", async () => {
  const mensagens = [msg("w1", "cliente", "segue"), msg("w2", "cliente", null, { formato: "imagem", caminho: "m/w2.jpg", mime: "image/jpeg" })];
  const a = montar({ ctx: { mensagens }, roteiro: [ferramenta("guardar_documento", { mensagem_id: "w1", tipo: "fatura" }), texto("Pode mandar a foto?")] });
  await atender("c1", a.d);
  assert.equal((a.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].is_error, true);
  const b = montar({ ctx: { mensagens }, roteiro: [ferramenta("guardar_documento", { mensagem_id: "w2", tipo: "fatura" }), texto("Recebi a fatura.")] });
  await atender("c1", b.d);
  assert.deepEqual(b.log.salvos[0].ficha?.documentos, [{ mensagem_id: "w2", tipo: "fatura" }]);
});

test("mídia do lote vai como imagem/PDF com o mensagem_id; áudio vira aviso em texto", async () => {
  const mensagens = [
    msg("w0", "cliente", "oi"), msg("w0b", "agente", "Olá!"),
    msg("w1", "cliente", "fatura", { formato: "imagem", caminho: "m/w1.jpg", mime: "image/jpeg" }),
    msg("w2", "cliente", null, { formato: "documento", caminho: "m/w2.pdf", mime: "application/pdf" }),
    msg("w3", "cliente", null, { formato: "audio", caminho: "m/w3.ogg", mime: "audio/ogg" }),
  ];
  const { d, log } = montar({ ctx: { mensagens } });
  await atender("c1", d);
  const conteudos = (log.pedidos[0] as Record<string, any>).messages.flatMap((m: { content: unknown }) => Array.isArray(m.content) ? m.content : []);
  assert.ok(conteudos.some((c: any) => c.type === "image" && c.source.data === "QUJD-m/w1.jpg" && c.source.media_type === "image/jpeg"));
  assert.ok(conteudos.some((c: any) => c.type === "document" && c.source.media_type === "application/pdf"));
  assert.ok(conteudos.some((c: any) => c.type === "text" && /mensagem_id=w1\]/.test(c.text) && /Legenda: fatura/.test(c.text)));
  assert.ok(conteudos.some((c: any) => c.type === "text" && /áudio/.test(c.text)));
});

test("pedir_humano: salva motivo e manda o aviso escrito pelo modelo", async () => {
  const { d, log } = montar({ roteiro: [ferramenta("pedir_humano", { motivo: "quer cancelar" }), texto("Anotei, um consultor fala com você segunda-feira a partir das 14h.")] });
  assert.equal(await atender("c1", d), "respondeu");
  assert.deepEqual(log.salvos, [{ estado: "precisa_humano", motivo: "quer cancelar" }]);
});

test("recusa: precisa de humano + mensagem fixa com o próximo atendimento", async () => {
  const { d, log } = montar({ roteiro: [{ stop_reason: "refusal", content: [] }] });
  assert.equal(await atender("c1", d), "recusa");
  assert.equal(log.salvos[0].estado, "precisa_humano");
  assert.match(log.enviados[0].texto, /segunda-feira a partir das 14h/);
});

test("Claude falha 2 vezes: aviso na Equipe, adia, avisa o cliente uma vez só por noite", async () => {
  const a = montar({ roteiro: [new Error("529"), new Error("529")] });
  assert.equal(await atender("c1", a.d), "falha");
  assert.deepEqual(a.log.avisos.map((x) => x[0]), ["wa_erro"]);
  assert.ok(a.log.adiados >= 1);
  assert.equal(a.log.enviados.length, 1);
  assert.equal(a.log.enviados[0].formato, "aviso");
  assert.equal(a.log.avisouFalha, 1);
  assert.equal(a.log.liberou, 1);
  const b = montar({ conversa: { avisou_falha: true }, roteiro: [new Error("529"), new Error("529")] });
  assert.equal(await atender("c1", b.d), "falha");
  assert.equal(b.log.enviados.length, 0);
});

test("Claude falha 1 vez e acerta na 2ª: responde normal", async () => {
  const { d, log } = montar({ roteiro: [new Error("timeout"), texto("Olá!")] });
  assert.equal(await atender("c1", d), "respondeu");
  assert.equal(log.avisos.length, 0);
});

test("envio da Meta falha: aviso de envio e adia", async () => {
  const { d, log } = montar({ falharEnvio: true });
  assert.equal(await atender("c1", d), "nao_enviou");
  assert.deepEqual(log.avisos.map((x) => (x[1] as { erro: string }).erro), ["envio"]);
  assert.equal(log.adiados, 1);
});

test("limite de respostas da noite: passa para humano sem chamar o Claude", async () => {
  const { d, log } = montar({ conversa: { respostas_noite: 40 } });
  assert.equal(await atender("c1", d), "limite");
  assert.equal(log.pedidos.length, 0);
  assert.equal(log.salvos[0].estado, "precisa_humano");
  assert.match(log.enviados[0].texto, /segunda-feira a partir das 14h/);
});

test("voltas demais: falha em vez de laço infinito", async () => {
  const roteiro = Array.from({ length: 10 }, (_, i) => ferramenta("ficha_completa", {}, "tu" + i));
  const { d, log } = montar({ roteiro });
  assert.equal(await atender("c1", d), "falha");
  assert.equal(log.pedidos.length, 5);
});

test("resposta só com ferramenta e sem texto: não envia e adia", async () => {
  const { d, log } = montar({ roteiro: [{ stop_reason: "end_turn", content: [{ type: "text", text: "  " }] }] });
  assert.equal(await atender("c1", d), "sem_texto");
  assert.equal(log.adiados, 1);
});

test("revisão I1: depois do aviso fixo de falha, o tick tenta de novo e o aviso não vai para o Claude", async () => {
  const { d, log } = montar({ ctx: { mensagens: [msg("w1", "cliente", "Oi"), msg("w2", "agente", "Tive um problema…", { formato: "aviso" })] } });
  assert.equal(await atender("c1", d), "respondeu");
  const p = log.pedidos[0] as { messages: { role: string }[] };
  assert.equal(p.messages.filter((m) => m.role === "assistant").length, 0);
});

test("revisão I4: aviso da Equipe que falha não impede o adiar", async () => {
  const { d, log } = montar({ roteiro: [new Error("529"), new Error("529")] });
  d.aviso = async () => { throw new Error("rpc fora"); };
  assert.equal(await atender("c1", d), "falha");
  assert.equal(log.adiados, 1);
});

test("revisão I4: erro inesperado no laço (banco) adia em vez de estourar", async () => {
  const { d, log } = montar({ roteiro: [ferramenta("salvar_ficha", { campos: { nome: "Zz Teste" } }), texto("ok")] });
  d.salvar = async () => { throw new Error("rpc wa_salvar caiu"); };
  assert.equal(await atender("c1", d), "erro");
  assert.equal(log.adiados, 1);
  assert.equal(log.liberou, 1);
});

test("estado traz o DDD do WhatsApp e marca a oferta regional 12 a 19 (§167.2)", async () => {
  const ctx = (telefone: string) => ({ agora_texto: "x", proximo_expediente: "y", lead: null,
    conversa: { id: "c", telefone, estado: "em_andamento", ficha: {}, respostas_noite: 1, silenciosa: false, avisou_falha: false } }) as unknown as Contexto;
  assert.match(estadoTexto(ctx("5519990000001"), {}), /DDD do WhatsApp do cliente: 19 \(tem oferta regional/);
  assert.match(estadoTexto(ctx("5511990000001"), {}), /DDD do WhatsApp do cliente: 11 \(sem oferta regional/);
  assert.match(estadoTexto(ctx("abc"), {}), /DDD do cliente: desconhecido/);
});

test("§225 CEP novo: busca o endereço, guarda na ficha e pede só o número", async () => {
  const a = montar({ roteiro: [ferramenta("salvar_ficha", { campos: { cep: "00000-000" } }), texto("É na Rua Zz, Centro? Qual o número?")] });
  await atender("c1", a.d);
  assert.equal(a.log.salvos[0].ficha?.endereco, "Rua Zz, Centro, Cidade Zz/ZZ");
  assert.match((a.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /Endereço do CEP: Rua Zz, Centro, Cidade Zz\/ZZ\. Confirme a rua/);
});

test("§225 CEP já na ficha sem endereço: busca antes de responder", async () => {
  const a = montar({ conversa: { ficha: { cep: "00000000" } }, roteiro: [texto("É na Rua Zz, Centro?")] });
  await atender("c1", a.d);
  assert.equal(a.log.salvos[0].ficha?.endereco, "Rua Zz, Centro, Cidade Zz/ZZ");
});

test("§225 atrasadasNoFim: mensagem do cliente gravada antes da resposta vai para depois dela", () => {
  const ms = [msg("w1", "cliente", "a"), msg("w2", "cliente", "b"), msg("a1", "agente", "r")];
  assert.deepEqual(atrasadasNoFim(ms, "w1").map((m) => m.id), ["w1", "a1", "w2"]);
  assert.deepEqual(atrasadasNoFim(ms, "x").map((m) => m.id), ["w1", "w2", "a1"]);
});

test("§225 cliente escreve enquanto a resposta sai: responde também a segunda, depois da primeira resposta", async () => {
  const { d, log, ctx } = montar({ roteiro: [texto("Anotei o 230."), texto("Vou buscar o CEP da fibra.")] });
  const enviar = d.enviar, registrar = d.registrarEnvio;
  d.enviar = async (t, x) => { if (!log.enviados.length) ctx.mensagens.push(msg("w2", "cliente", "a fibra é em outra rua")); return enviar(t, x); };
  d.registrarEnvio = async (c, w, x, f) => { ctx.mensagens.push(msg(w, "agente", x)); return registrar(c, w, x, f); };
  assert.equal(await atender("c1", d), "respondeu");
  assert.deepEqual(log.enviados.map((e) => e.texto), ["Anotei o 230.", "Vou buscar o CEP da fibra."]);
  const conv = (log.pedidos[1] as Record<string, any>).messages.filter((m: { role: string }) => m.role !== "system");
  assert.equal(conv.at(-2).content, "Anotei o 230.");
  assert.equal(conv.at(-1).content.at(-1).text, "a fibra é em outra rua");
  assert.equal(log.travou, 1);
  assert.equal(log.liberou, 1);
});

test("§225 mensagem nova enquanto pensava: não manda a resposta velha e responde a nova na sequência", async () => {
  const { d, log, ctx } = montar({ roteiro: [texto("resposta velha"), texto("resposta nova")] });
  const claude = d.claude;
  d.claude = async (p) => { if (!log.pedidos.length) ctx.mensagens.push(msg("w2", "cliente", "outra coisa")); return claude(p); };
  assert.equal(await atender("c1", d), "respondeu");
  assert.deepEqual(log.enviados.map((e) => e.texto), ["resposta nova"]);
});

test("§225 buscar_cep: devolve os CEPs da rua; entrada ruim é erro", async () => {
  const a = montar({ roteiro: [ferramenta("buscar_cep", { uf: "sp", cidade: "Cidade Zz", rua: "Rua Zz" }), texto("É no Centro?")] });
  await atender("c1", a.d);
  assert.match((a.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /CEPs encontrados: 00000-001 \(Rua Zz, Centro, Cidade Zz\/SP\)/);
  const b = montar({ roteiro: [ferramenta("buscar_cep", { uf: "São Paulo", cidade: "Zz", rua: "Zz" }), texto("Qual a cidade?")] });
  await atender("c1", b.d);
  assert.equal((b.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].is_error, true);
});

test("v19 perguntar_opcoes: botões saem como resposta inteira e o histórico grava as opções", async () => {
  const op = ["600 Mega", "800 Mega", "1 Giga"];
  const { d, log } = montar({ roteiro: [ferramenta("perguntar_opcoes", { texto: "Qual velocidade?", opcoes: op }), texto("")] });
  assert.equal(await atender("c1", d), "respondeu");
  assert.deepEqual(log.enviados, [{ texto: "Qual velocidade?", opcoes: op, formato: "texto", gravado: "Qual velocidade?\n[600 Mega] [800 Mega] [1 Giga]" }]);
});

test("v19 perguntar_opcoes: opção longa demais para botão volta como erro", async () => {
  const { d, log } = montar({ roteiro: [ferramenta("perguntar_opcoes", { texto: "Qual?", opcoes: ["Uma opção comprida demais aqui", "Outra"] }), texto("Qual velocidade?")] });
  assert.equal(await atender("c1", d), "respondeu");
  const r = (log.pedidos[1] as Record<string, any>).messages.at(-1).content[0];
  assert.equal(r.is_error, true);
  assert.match(r.content, /máximo 20 letras/);
  assert.deepEqual(log.enviados.map((e) => e.texto), ["Qual velocidade?"]);
});

test("v19 botões recusados pela Meta: manda as opções numeradas em texto", async () => {
  const { d, log } = montar({ falharBotoes: true, roteiro: [ferramenta("perguntar_opcoes", { texto: "Pode receber lá?", opcoes: ["Pode ser", "Outro endereço"] }), texto("")] });
  assert.equal(await atender("c1", d), "respondeu");
  assert.deepEqual(log.enviados, [{ texto: "Pode receber lá?\n\n1. Pode ser\n2. Outro endereço", formato: "texto" }]);
});

test("v19 salvar_ficha com CNPJ: guarda o endereço da Receita e mostra ao agente", async () => {
  const { d, log } = montar({ roteiro: [ferramenta("salvar_ficha", { campos: { cnpj: CNPJ } }), texto("ok")] });
  await atender("c1", d);
  assert.equal(log.salvos[0].ficha?.endereco_receita, "Rua Receita, 10, Centro, Cidade Zz/ZZ, CEP 00000-000");
  assert.match((log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /Endereço do CNPJ na Receita: Rua Receita, 10/);
});

test("v19 corpoMensagem: texto, botões (até 3) e lista (4 a 10)", () => {
  assert.deepEqual(corpoMensagem("55", "oi"), { messaging_product: "whatsapp", to: "55", type: "text", text: { body: "oi" } });
  const b = corpoMensagem("55", "Qual?", ["A", "B"]) as Record<string, any>;
  assert.equal(b.interactive.type, "button");
  assert.deepEqual(b.interactive.action.buttons[1], { type: "reply", reply: { id: "op2", title: "B" } });
  const l = corpoMensagem("55", "Qual?", ["A", "B", "C", "D"]) as Record<string, any>;
  assert.equal(l.interactive.type, "list");
  assert.equal(l.interactive.action.button, "Ver opções");
  assert.equal(l.interactive.action.sections[0].rows.length, 4);
});

test("v19 CNPJ salvo antes (sem endereco_receita): busca o endereço antes de responder", async () => {
  const { d, log } = montar({ conversa: { ficha: { cnpj: CNPJ, cnpj_situacao: "ATIVA" } } });
  assert.equal(await atender("c1", d), "respondeu");
  assert.equal(log.salvos[0].ficha?.endereco_receita, "Rua Receita, 10, Centro, Cidade Zz/ZZ, CEP 00000-000");
  assert.match((log.pedidos[0] as Record<string, any>).messages.at(-1).content, /endereco_receita/);
  const { d: d2, log: l2 } = montar({ conversa: { ficha: { cnpj: CNPJ, endereco_receita: "já tem" } } });
  await atender("c1", d2);
  assert.equal(l2.salvos.length, 0, "não busca de novo");
});

test("v21 Receita sem rua/número: marca na ficha, avisa o agente e grava o alerta", async () => {
  const { d, log } = montar({ roteiro: [ferramenta("salvar_ficha", { campos: { cnpj: CNPJ } }), texto("ok")] });
  d.dadosCnpj = async () => ({ situacao: "ATIVA", endereco: "ZZ BAIRRO, CIDADE ZZ/ZZ, CEP 00000-000", incompleto: true });
  await atender("c1", d);
  assert.equal(log.salvos[0].ficha?.receita_incompleta, true);
  assert.match((log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /rua_receita e numero_receita/);
  const { d: d2, log: l2 } = montar({ conversa: { ficha: { cnpj: CNPJ, entrega_receita: true, servicos: ["moveis"], moveis: { total: 1, partes: [{ modalidade: "nova", quantidade: 1 }] } } } });
  d2.dadosCnpj = async () => ({ situacao: "ATIVA", endereco: "ZZ BAIRRO, CIDADE ZZ/ZZ, CEP 00000-000", incompleto: true });
  await atender("c1", d2);
  assert.equal(l2.salvos[0].ficha?.receita_incompleta, true);
  assert.deepEqual(l2.salvos[0].alertas, ["Endereço da Receita sem rua/número: confirmar com o cliente"]);
});

// §228: follow-up
const parada = () => [msg("w1", "cliente", "Oi, quero portar 2 linhas"), msg("a1", "agente", "Qual o CNPJ da empresa?")];

test("retomada: pergunta pelo mesmo caminho, com o aviso no fim e o estado depois", async () => {
  const { d, log } = montar({ ctx: { mensagens: parada() }, roteiro: [texto("Conseguiu ver? Se quiser, seguimos com o CNPJ.")] });
  assert.equal(await seguir("c1", d, 1), "retomou");
  const m = (log.pedidos[0] as Record<string, any>).messages;
  assert.equal(m.at(-2).role, "user");
  assert.match(m.at(-2).content[0].text, /Aviso do sistema, não é mensagem do cliente/);
  assert.match(m.at(-2).content[0].text, /primeira retomada/);
  assert.equal(m.at(-1).role, "system");
  assert.deepEqual(log.enviados, [{ texto: "Conseguiu ver? Se quiser, seguimos com o CNPJ.", formato: "texto" }]);
  assert.equal(log.liberou, 1);
});

test("retomada: a segunda deixa a porta aberta", () => {
  assert.match(avisoRetomada(2), /última retomada/);
  assert.doesNotMatch(avisoRetomada(1), /última retomada/);
});

test("retomada: não manda quando o cliente, o consultor ou o estado mudaram", async () => {
  const casos: [Parameters<typeof montar>[0], string][] = [
    [{ ctx: { mensagens: [...parada(), msg("w2", "cliente", "oi")] } }, "nao_e_nossa"],
    [{ ctx: { mensagens: [...parada(), msg("k1", "consultor", "Oi, aqui é o Caio")] } }, "nao_e_nossa"],
    [{ ctx: { mensagens: parada() }, conversa: { estado: "precisa_humano" } }, "estado"],
    [{ ctx: { mensagens: parada() }, conversa: { estado: "pronto" } }, "estado"],
    [{ ctx: { mensagens: parada() }, conversa: { silenciosa: true } }, "silencio"],
    [{ ctx: { mensagens: parada(), no_expediente: true } }, "expediente"],
    [{ ctx: { mensagens: parada(), modo: "ensaio" } }, "nao_ligado"],
    [{ ctx: { mensagens: parada() }, travar: false }, "travada"],
  ];
  for (const [o, esperado] of casos) {
    const { d, log } = montar(o);
    assert.equal(await seguir("c1", d, 1), esperado, esperado);
    assert.equal(log.enviados.length, 0);
  }
});

test("retomada: cliente escreveu enquanto pensava → não manda (o tick responde)", async () => {
  const { d, log } = montar({ ctx: { mensagens: parada() }, ultima: "w9", roteiro: [texto("Conseguiu ver?")] });
  assert.equal(await seguir("c1", d, 1), "nova_mensagem");
  assert.equal(log.enviados.length, 0);
});

test("retomada: erro do modelo fica quieto (sem o aviso de falha ao cliente)", async () => {
  const { d, log } = montar({ ctx: { mensagens: parada() }, roteiro: [new Error("500"), new Error("500")] });
  assert.equal(await seguir("c1", d, 1), "falha");
  assert.equal(log.enviados.length, 0);
});

// v24: pronta com pendência, encerrar, não responder, botões sem segunda volta, ficha limpa, 2ª retomada só perto do pronto
const COMPLETA_PORT = { nome: "Zz Teste", cpf: "52998224725", cnpj: CNPJ, email: "zz@exemplo.com.br", telefone_contato: "00900000009",
  servicos: ["moveis" as const], moveis: { total: 1, partes: [{ modalidade: "portabilidade" as const, quantidade: 1, numeros: ["00900000001"], operadora: "Vivo" }] },
  entrega_receita: true, endereco_receita: "Rua Zz, 1, Centro, Cidade Zz/ZZ" };

test("v24 ficha_completa: só falta a fatura → pede primeiro; com_pendencia → pronta com alerta de pendência", async () => {
  const a = montar({ conversa: { ficha: COMPLETA_PORT }, roteiro: [ferramenta("ficha_completa", {}), texto("Consegue mandar a fatura?")] });
  await atender("c1", a.d);
  assert.match((a.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /com_pendencia/);
  assert.equal(a.log.salvos.length, 0);
  const b = montar({ conversa: { ficha: COMPLETA_PORT }, roteiro: [ferramenta("ficha_completa", { com_pendencia: true }), texto("Pronto!")] });
  assert.equal(await atender("c1", b.d), "respondeu");
  assert.equal(b.log.salvos[0].estado, "pronto");
  assert.equal(b.log.salvos[0].ficha?.com_pendencia, true);
  assert.deepEqual(b.log.salvos[0].alertas, ["Pendência: fatura das linhas da portabilidade"]);
  const c = montar({ conversa: { ficha: { ...COMPLETA_PORT, cpf: undefined } }, roteiro: [ferramenta("ficha_completa", { com_pendencia: true }), texto("Falta o CPF.")] });
  await atender("c1", c.d);
  assert.equal(c.log.salvos.length, 0, "com_pendencia não libera o que não é documento");
});

test("v24 ficha_completa limpa o que sobrou (fibra cancelada, CEP de endereço desistido)", async () => {
  const ficha = { ...COMPLETA_PORT, servicos: ["moveis" as const], velocidade: "600" as const, cep_fibra: "00000001", cep: "00000002", numero_endereco: "9",
    documentos: [{ mensagem_id: "d1", tipo: "fatura" as const }] };
  const b = montar({ conversa: { ficha }, roteiro: [ferramenta("ficha_completa", {}), texto("Pronto!")] });
  await atender("c1", b.d);
  const f = b.log.salvos.find((s) => s.estado === "pronto")!.ficha!;   // antes, o CEP sem endereço é completado e gravado
  assert.equal(f.velocidade, undefined); assert.equal(f.cep_fibra, undefined); assert.equal(f.cep, undefined); assert.equal(f.numero_endereco, undefined);
});

test("v24 encerrar: estado encerrada; cliente volta a escrever → em_andamento", async () => {
  const a = montar({ roteiro: [ferramenta("encerrar", { motivo: "não tem interesse" }), texto("Tudo bem, obrigado!")] });
  await atender("c1", a.d);
  assert.deepEqual(a.log.salvos[0], { estado: "encerrada" });
  const b = montar({ conversa: { estado: "encerrada" } });
  await atender("c1", b.d);
  assert.deepEqual(b.log.salvos[0], { estado: "em_andamento" });
});

test("v24 nao_responder: nada sai, grava o silêncio e não chama o modelo de novo", async () => {
  const { d, log } = montar({ roteiro: [ferramenta("nao_responder", { motivo: "resposta automática?" })] });
  const gravados: [string, string][] = [];
  d.registrarEnvio = async (_c, _w, t, formato) => { gravados.push([t, formato]); };
  assert.equal(await atender("c1", d), "silencio");
  assert.equal(log.pedidos.length, 1);
  assert.equal(log.enviados.length, 0);
  assert.deepEqual(gravados, [["(sem resposta: resposta automática)", "silencio"]]);
});

test("v24 botões: a mensagem sai sem uma segunda chamada ao modelo", async () => {
  const { d, log } = montar({ roteiro: [ferramenta("perguntar_opcoes", { texto: "Vai trazer seu número?", opcoes: ["Trazer meu número", "Linha nova"] })] });
  assert.equal(await atender("c1", d), "respondeu");
  assert.equal(log.pedidos.length, 1);
  assert.equal(log.enviados[0].texto, "Vai trazer seu número?");
});

test("v24 silêncio gravado não vai para o modelo como fala do assistente", () => {
  const ctx = { mensagens: [msg("w1", "cliente", "oi"), msg("s1", "agente", "(sem resposta: x)", { formato: "silencio" }), msg("w2", "cliente", "voltei")] } as unknown as Contexto;
  const m = montarMensagens(ctx, new Map());
  assert.equal(m.filter((x) => x.role === "assistant").length, 0);
});

test("v24 2ª retomada só para ficha a 1 ou 2 itens do pronto", async () => {
  const longe = montar({ ctx: { mensagens: parada() } });
  assert.equal(await seguir("c1", longe.d, 2), "longe_do_pronto");
  const perto = montar({ ctx: { mensagens: parada() }, conversa: { ficha: { ...COMPLETA_PORT, cpf: undefined } }, roteiro: [texto("Falta só o CPF e a fatura.")] });
  assert.equal(await seguir("c1", perto.d, 2), "retomou");
  assert.match((perto.log.pedidos[0] as Record<string, any>).messages.at(-2).content[0].text, /última retomada/);
});

test("§232 consultar_pedido: devolve a situação; sem CNPJ pede o CNPJ; sem pedido manda confirmar", async () => {
  const a = montar({ roteiro: [ferramenta("consultar_pedido", {}), texto("Seus chips estão a caminho.")] });
  assert.equal(await atender("c1", a.d), "respondeu");
  assert.match((a.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /ENTREGA/);
  const b = montar({ roteiro: [ferramenta("consultar_pedido", {}), texto("Qual o CNPJ?")] });
  b.d.statusPedido = async () => ({ cnpj_conhecido: false });
  await atender("c1", b.d);
  assert.match((b.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /Peça o CNPJ/);
  const c = montar({ roteiro: [ferramenta("consultar_pedido", {}), texto("ok")] });
  c.d.statusPedido = async () => ({ cnpj_conhecido: true, pedidos: [] });
  await atender("c1", c.d);
  assert.match((c.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /Nenhum pedido/);
  const e = montar({ roteiro: [ferramenta("consultar_pedido", {}), texto("ok")] });
  e.d.statusPedido = async () => { throw new Error("rpc"); };
  await atender("c1", e.d);
  assert.equal((e.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].is_error, true);
});

test("§237 eSIM: quem decide é a UF da Receita, não o DDD do WhatsApp", () => {
  const c = (telefone: string) => ({ agora_texto: "x", proximo_expediente: "y", lead: null, mensagens: [],
    conversa: { telefone, estado: "em_andamento", respostas_noite: 0 } }) as unknown as Contexto;
  const rj = { endereco_receita: "Rua Zz, 1, Centro, Cidade Zz/RJ, CEP 00000-000" }, sp = { endereco_receita: "Rua Zz, 1, Centro, Cidade Zz/SP" };
  assert.match(estadoTexto(c("5511900000001"), rj), /chip físico só com confirmação do consultor/);
  assert.doesNotMatch(estadoTexto(c("5521900000001"), sp), /chip físico só com confirmação do consultor/);
  assert.doesNotMatch(estadoTexto(c("5521900000001"), {}), /chip físico só com confirmação do consultor/);
});

test("§237 CNPJ de fora de SP: avisa que é eSIM e não fala de entrega", async () => {
  const { d, log } = montar({ roteiro: [ferramenta("salvar_ficha", { campos: { cnpj: CNPJ } }), texto("Qual o modelo do aparelho?")] });
  d.dadosCnpj = async () => ({ situacao: "ATIVA", endereco: "ZZ BAIRRO, CIDADE ZZ/MG, CEP 00000-000", incompleto: true });
  await atender("c1", d);
  const r = (log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content;
  assert.match(r, /chip físico, só com confirmação do consultor/);
  assert.doesNotMatch(r, /rua_receita/);
});

test("§237 apresentação: conversa nova diz quem é a Apex; quem já conversou só recebe o cumprimento", () => {
  const c = (mensagens: Msg[], anteriores: Contexto["anteriores"] = []) => estadoTexto({ agora_texto: "x", proximo_expediente: "y", lead: null, mensagens, anteriores,
    conversa: { telefone: "5511900000001", estado: "em_andamento", respostas_noite: 0 } } as unknown as Contexto, {});
  const oi = msg("w1", "cliente", "oi");
  assert.match(c([oi]), /diga numa frase curta que é a Apex/);
  assert.match(c([msg("s", "consultor", "Saudação automática", { formato: "aviso" }), oi]), /diga numa frase curta que é a Apex/);
  assert.match(c([msg("k", "consultor", "Bom dia"), oi]), /sem se apresentar/);
  assert.match(c([oi], [{ autor: "agente", quando: "ontem", texto: "Olá", formato: "texto" }]), /sem se apresentar/);
});

test("§237 nao_responder com foto sem resposta: recusa uma vez; insistiu, aceita", async () => {
  const mensagens = [msg("a1", "agente", "Pode mandar a fatura?"), msg("w2", "cliente", null, { formato: "imagem", caminho: "m/w2.jpg", mime: "image/jpeg" }), msg("w3", "cliente", "ok")];
  const a = montar({ ctx: { mensagens }, roteiro: [ferramenta("nao_responder", { motivo: "ok" }), texto("Recebi a fatura.")] });
  assert.equal(await atender("c1", a.d), "respondeu");
  assert.equal((a.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].is_error, true);
  const b = montar({ ctx: { mensagens }, roteiro: [ferramenta("nao_responder", { motivo: "ok" }), ferramenta("nao_responder", { motivo: "automática" })] });
  assert.equal(await atender("c1", b.d), "silencio");
});

test("§237 só confirmação: não chama o modelo nem reabre a conversa", async () => {
  const consultor = msg("k1", "consultor", "Te mando a proposta amanhã."), agente = msg("a1", "agente", "Ficou anotado. O atendimento volta amanhã.");
  for (const [nossa, estado, falas] of [[consultor, "em_andamento", ["Ok, obrigado!"]], [agente, "pronto", ["👍🏽"]], [agente, "encerrada", ["Tá bom", "muito obrigada, boa noite"]]] as const) {
    const { d, log } = montar({ conversa: { estado }, ctx: { mensagens: [nossa, ...falas.map((x, i) => msg("w" + i, "cliente", x))] } });
    assert.equal(await atender("c1", d), "silencio", falas[0]);
    assert.equal(log.pedidos.length + log.salvos.length + log.enviados.length, 0);
    assert.equal(log.liberou, 1);
  }
});

test("§237 só confirmação: na dúvida, o modelo responde", () => {
  const c = (nossas: Msg[], fala: Partial<Msg>, estado = "em_andamento") => soConfirmacao({ conversa: { estado }, mensagens: [...nossas, msg("w1", "cliente", "ok", fala)] } as unknown as Contexto);
  const k = (t: string | null, o: Partial<Msg> = {}) => [msg("k1", "consultor", t, o)];
  assert.equal(c(k("Já te chamo."), {}), true);
  assert.equal(c([msg("a1", "agente", "O 80GB sai R$ 59,99.")], {}), false, "venda do agente em andamento");
  assert.equal(c(k("Posso subir o pedido?"), {}), false, "pergunta em aberto");
  assert.equal(c([...k("Posso subir o pedido?"), msg("k2", "consultor", "Me avisa.")], {}), false, "pergunta antes, no mesmo bloco");
  assert.equal(c(k(null, { formato: "audio" }), {}), false, "áudio do consultor: não se sabe o que disse");
  for (const texto of ["ok?", "sim", "ok, e o chip?", "boa noite", "ok quero 2 linhas"]) assert.equal(c(k("Já te chamo."), { texto }), false, texto);
  assert.equal(c(k("Já te chamo."), { formato: "imagem", caminho: "m/x.jpg" }), false, "foto");
  assert.equal(c([], {}, "pronto"), false, "sem mensagem nossa");
});

test("§238 áudio: com transcrição vai como fala do cliente; sem, pede para escrever", () => {
  const fala = (texto: string | null) => JSON.stringify(montarMensagens({ mensagens: [msg("w1", "cliente", texto, { formato: "audio", caminho: "m/a.ogg", mime: "audio/ogg" })] } as unknown as Contexto, new Map()));
  assert.match(fala("Quero duas linhas"), /transcrito automaticamente, pode ter erro\] Quero duas linhas/);
  assert.match(fala(null), /não deu para ouvir/);
});

test("§237 nada promete que o consultor vai chamar", async () => {
  const a = montar({ ctx: { lead: { nome: "Zz", dono_nome: "Zzcon Teste" } }, roteiro: [ferramenta("pedir_humano", { motivo: "x" }), texto("ok")] });
  await atender("c1", a.d);
  const r = (a.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content;
  assert.match(r, /anotado para Zzcon e que o atendimento volta segunda-feira a partir das 14h/);
  const b = montar({ conversa: { respostas_noite: 40 } });
  await atender("c1", b.d);
  assert.doesNotMatch(b.log.enviados[0].texto, /fala com você/);
});

test("§233 pause_turn da busca na internet: reenvia e responde", async () => {
  const pausa: RespostaClaude = { stop_reason: "pause_turn", content: [{ type: "server_tool_use", id: "s1", name: "web_search", input: { query: "Zz eSIM" } }] };
  const { d, log } = montar({ roteiro: [pausa, texto("Esse aparelho aceita eSIM.")] });
  assert.equal(await atender("c1", d), "respondeu");
  assert.equal(log.pedidos.length, 2);
  assert.equal(log.enviados[0].texto, "Esse aparelho aceita eSIM.");
});

test("§235 consultar_viabilidade: tem, não tem, erro e sem CEP", async () => {
  const FIBRA = { servicos: ["fibra"], cep: "00000000" };
  const a = montar({ conversa: { ficha: FIBRA }, roteiro: [ferramenta("consultar_viabilidade", {}), texto("Tem fibra aí!")] });
  assert.equal(await atender("c1", a.d), "respondeu");
  assert.match((a.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /Tem fibra Claro/);
  assert.equal(a.log.salvos.at(-1)?.ficha?.viab_resultado, "tem");
  assert.equal(a.log.salvos.at(-1)?.ficha?.viab_cep, "00000000");
  const b = montar({ conversa: { ficha: FIBRA }, roteiro: [ferramenta("consultar_viabilidade", {}), texto("ok")] });
  b.d.viabilidade = async () => ({ tem: false });
  await atender("c1", b.d);
  assert.match((b.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /Não tem fibra/);
  assert.equal(b.log.salvos.at(-1)?.ficha?.viab_resultado, "nao_tem");
  const c = montar({ conversa: { ficha: FIBRA }, roteiro: [ferramenta("consultar_viabilidade", {}), texto("ok")] });
  c.d.viabilidade = async () => { throw new Error("rede"); };
  await atender("c1", c.d);
  assert.match((c.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /consultor confirma/);
  assert.equal(c.log.salvos.at(-1)?.ficha?.viab_resultado, "nao_consultado");
  const e = montar({ conversa: { ficha: { servicos: ["fibra"] } }, roteiro: [ferramenta("consultar_viabilidade", {}), texto("Qual o CEP?")] });
  let chamou = false; e.d.viabilidade = async () => { chamou = true; return { tem: true }; };
  await atender("c1", e.d);
  assert.equal(chamou, false, "sem CEP não consulta");
  assert.match((e.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /Peça o CEP/);
});

test("§235 revisão: sem CEP diz o que falta; trocar CEP ou tirar fibra apaga a viabilidade velha", async () => {
  const CHIP = { servicos: ["moveis", "fibra"], moveis: { total: 1, partes: [{ modalidade: "nova", quantidade: 1 }] }, cep_fibra: "11111111" };
  const a = montar({ conversa: { ficha: CHIP }, roteiro: [ferramenta("consultar_viabilidade", {}), texto("ok")] });
  await atender("c1", a.d);
  assert.match((a.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /mesmo endereço da entrega/);
  const b = montar({ conversa: { ficha: { ...CHIP, fibra_mesmo_endereco: true, entrega_receita: true, endereco_receita: "Rua Zz, 10" } }, roteiro: [ferramenta("consultar_viabilidade", {}), texto("ok")] });
  await atender("c1", b.d);
  assert.match((b.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /consultor confirma/);
  const c = montar({ conversa: { ficha: { servicos: ["fibra"], cep: "00000000", viab_resultado: "tem", viab_cep: "00000000" } }, roteiro: [ferramenta("salvar_ficha", { campos: { cep: "22222222" } }), texto("ok")] });
  await atender("c1", c.d);
  assert.equal(c.log.salvos.at(-1)?.ficha?.viab_resultado, undefined, "CEP novo: resultado velho sai");
  assert.equal(c.log.salvos.at(-1)?.ficha?.viab_cep, undefined);
});

test("§235.1 resultado guardado por CEP: voltar a um CEP já consultado repõe o resultado sem nova consulta", async () => {
  const a = montar({ conversa: { ficha: { servicos: ["fibra"], cep: "00000000" } }, roteiro: [
    ferramenta("consultar_viabilidade", {}), ferramenta("salvar_ficha", { campos: { cep: "22222222" } }), ferramenta("consultar_viabilidade", {}),
    ferramenta("salvar_ficha", { campos: { cep: "00000000" } }), texto("ok")] });
  const consultas: string[] = [];
  a.d.viabilidade = async (cep) => { consultas.push(cep); return { tem: cep === "00000000" }; };
  await atender("c1", a.d);
  assert.deepEqual(consultas, ["00000000", "22222222"]);
  const f = a.log.salvos.at(-1)?.ficha;
  assert.deepEqual([f?.viab_cep, f?.viab_resultado], ["00000000", "tem"]);
  assert.deepEqual(f?.viab_por_cep, { "00000000": "tem", "22222222": "nao_tem" });
  const b = montar({ conversa: { ficha: f }, roteiro: [ferramenta("consultar_viabilidade", {}), texto("ok")] });
  b.d.viabilidade = async (cep) => { consultas.push(cep); return { tem: false }; };
  await atender("c1", b.d);
  assert.equal(consultas.length, 2, "CEP já conferido não vai de novo ao portal");
  assert.match((b.log.pedidos[1] as Record<string, any>).messages.at(-1).content[0].content, /Tem fibra Claro/);
});

test("§241 CNPJ inapto: manda avisar que não segue; reenviado depois de regularizar, consulta de novo e libera", async () => {
  const { d, log } = montar({ conversa: { ficha: { cnpj: CNPJ, cnpj_situacao: "INAPTA", endereco_receita: "Rua Zz, 1, Cidade Zz/SP" } },
    roteiro: [ferramenta("salvar_ficha", { campos: { nome: "Zz Teste" } }), ferramenta("salvar_ficha", { campos: { cnpj: CNPJ } }), texto("Seguimos.")] });
  let consultas = 0;
  d.dadosCnpj = async () => { consultas++; return { situacao: "ATIVA", endereco: "Rua Zz, 1, Cidade Zz/SP" }; };
  await atender("c1", d);
  const r = (i: number) => (log.pedidos[i] as Record<string, any>).messages.at(-1).content[0].content;
  assert.match(r(1), /INAPTA: diga ao cliente que não dá para seguir/);
  assert.doesNotMatch(r(2), /INAPTA/);
  assert.equal(consultas, 1, "só consulta de novo quando o CNPJ é reenviado");
});

test("§243 recesso: avisa ao fechar a venda e, uma vez só, ao passar para uma pessoa; situação do pedido não leva o aviso", async () => {
  const volta = "segunda-feira, 04/01, a partir das 8h30";
  const jaDito = [msg("a1", "agente", "Anotado. Estamos de recesso."), msg("m1", "cliente", "e agora?")];
  const roda = async (recesso: boolean, f: ReturnType<typeof ferramenta>, resposta: string, ficha = {}, mensagens?: Msg[]) => {
    const m = montar({ ctx: { recesso, proximo_expediente: volta, ...(mensagens ? { mensagens } : {}) }, conversa: { ficha }, roteiro: [f, texto(resposta)] });
    await atender("c1", m.d);
    return m.log.enviados.map((e) => JSON.stringify(e)).join();
  };
  const frase = /Estamos de recesso e voltamos segunda-feira, 04\/01, a partir das 8h30\./;
  assert.doesNotMatch(await roda(true, ferramenta("consultar_pedido", {}), "Seu chip está a caminho."), /recesso/);
  const repetido = await roda(true, ferramenta("pedir_humano", { motivo: "x" }), "Anotei a urgência.", {}, jaDito);
  assert.match(repetido, /Anotei a urgência/);
  assert.doesNotMatch(repetido, /recesso/);
  assert.match(await roda(true, ferramenta("ficha_completa", { com_pendencia: true }), "Pedido pronto!", COMPLETA_PORT, jaDito), frase);
  assert.match(await roda(true, ferramenta("pedir_humano", { motivo: "x" }), "Ficou anotado."), frase);
  assert.match(await roda(true, ferramenta("ficha_completa", { com_pendencia: true }), "Pedido pronto!", COMPLETA_PORT), frase);
  assert.equal((await roda(true, ferramenta("pedir_humano", { motivo: "x" }), "Anotado. Estamos de recesso até 04/01.")).match(/recesso/g)?.length, 1, "não repete");
  assert.doesNotMatch(await roda(false, ferramenta("pedir_humano", { motivo: "x" }), "Ficou anotado."), /recesso/);
  const c = (recesso: boolean, mensagens: Msg[] = []) => estadoTexto({ agora_texto: "x", proximo_expediente: volta, recesso, lead: null, mensagens, conversa: { telefone: "5511900000001", estado: "em_andamento", respostas_noite: 1 } } as unknown as Contexto, {});
  assert.match(c(true), /EQUIPE ESTÁ DE RECESSO e só volta segunda-feira, 04\/01/);
  assert.doesNotMatch(c(true), /JÁ FOI AVISADO/);
  assert.match(c(true, jaDito), /JÁ FOI AVISADO/);
  assert.doesNotMatch(c(false), /RECESSO/);
});

test("§244 nota interna em inglês não sai para o cliente; português com nome de produto sai inteiro", async () => {
  const nota = 'Cliente tapped "Outra" without text. Ask what the doubt is, short, no options needed (open question).';
  const a = montar({ roteiro: [texto(`${nota}\n\nSem problema. Pode escrever sua dúvida aqui.`)] });
  assert.equal(await atender("c1", a.d), "respondeu");
  assert.equal(a.log.enviados[0].texto, "Sem problema. Pode escrever sua dúvida aqui.");
  const b = montar({ roteiro: [texto(nota)] });
  assert.equal(await atender("c1", b.d), "sem_texto");
  assert.equal(b.log.enviados.length, 0);
  const pt = "Temos o Apps for Business por R$ 51,55.\n\nE o Mesh Wi-Fi 7.\nQuer incluir?";
  assert.equal(semNotaInterna(pt), pt);
});

test("§244 cliente tocou numa opção: o silêncio é recusado uma vez", async () => {
  const mensagens = [msg("w1", "cliente", "Tenho uma dúvida"), msg("a1", "agente", "Sobre o quê?\n[Valor] [Outra]"), msg("w2", "cliente", "Outra")];
  const a = montar({ ctx: { mensagens }, roteiro: [ferramenta("nao_responder", { motivo: "placeholder" }), texto("Pode escrever sua dúvida.")] });
  assert.equal(await atender("c1", a.d), "respondeu");
  const auto = [...mensagens.slice(0, 2), msg("w2", "cliente", "No momento não estou disponível")];
  const b = montar({ ctx: { mensagens: auto }, roteiro: [ferramenta("nao_responder", { motivo: "automática" })] });
  assert.equal(await atender("c1", b.d), "silencio");
});

test("§244 encerrar não tira a venda pronta nem o 'precisa de humano'", async () => {
  for (const estado of ["pronto", "precisa_humano"] as const) {
    const a = montar({ conversa: { estado }, roteiro: [ferramenta("encerrar", { motivo: "despedida" }), texto("Até logo!")] });
    assert.equal(await atender("c1", a.d), "respondeu");
    assert.equal(a.log.salvos.some((s) => s.estado), false);
  }
  const b = montar({ roteiro: [ferramenta("pedir_humano", { motivo: "x" }), ferramenta("encerrar", { motivo: "despedida" }), texto("Ficou anotado.")] });
  await atender("c1", b.d);
  assert.deepEqual(b.log.salvos.map((s) => s.estado).filter(Boolean), ["precisa_humano"]);
});
