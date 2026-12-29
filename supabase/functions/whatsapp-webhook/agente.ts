// §167: o laço do agente (Claude + ferramentas). Módulo puro: banco, Meta e Claude chegam por deps.
// Spec: docs/superpowers/specs/2026-11-24-whatsapp-agente-noturno-design.md (seções 4 e 6).
// Claude Opus 5.5: thinking sempre adaptativo (não mandar "thinking"), tool_choice forçado dá 400 (fica auto),
// sem prefill; conferir stop_reason antes de usar content. Fallback do servidor para recusa: fallbacks "default".
import { adicionarDocumento, alertas, aplicar, cepDaFibra, ePendenciaDoc, cnpjInativo, faltando, limpar, receitaForaDeSp, temEntregaChip } from "./ficha.ts";
import type { Ficha, TipoDoc } from "./ficha.ts";
import { chaveTelefone } from "./telefone.ts";
import { SISTEMA } from "./prompt.ts";
import type { Viab } from "./portal.ts";

export const MODELO = "claude-opus-5-5";
export const MAX_VOLTAS = 5;
export const PRAZO_MS = 120_000;   // a Edge Function tem limite de tempo; o tick tenta de novo depois
export const RODADAS_EXTRAS = 2;         // §225: mensagens que chegaram enquanto o agente pensava
const PRAZO_EXTRA_MS = 40_000;          // rodada extra só se sobrar tempo da Edge Function
const MIDIA_OK = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];
const MAX_MIDIAS = 4;

export type Estado = "em_andamento" | "pronto" | "precisa_humano" | "encerrada";
export type Msg = { id: string; autor: "cliente" | "agente" | "consultor"; formato: string; texto: string | null; caminho: string | null; mime: string | null };
export type Contexto = {
  no_expediente: boolean; modo: "desligado" | "ensaio" | "ligado"; numeros_ensaio: string[]; max_respostas_noite: number;
  agora_texto: string; proximo_expediente: string; recesso?: boolean;   // §243
  conversa: { id: string; telefone: string; estado: Estado; ficha: Ficha; respostas_noite: number; silenciosa: boolean; avisou_falha: boolean };
  lead: { nome: string | null; dono_nome: string | null } | null;
  mensagens: Msg[];
  // §225: conversa de antes desta (histórico do celular + conversas encerradas), mais antigas primeiro; só contexto
  anteriores?: { autor: "cliente" | "agente" | "consultor"; quando: string; texto: string | null; formato: string }[];
};
export type Bloco = { type: string; text?: string; id?: string; name?: string; input?: unknown; [k: string]: unknown };
export type RespostaClaude = { stop_reason: string | null; content: Bloco[] };
export type Salvar = { ficha?: Ficha; alertas?: string[]; estado?: Estado; motivo?: string };
export type DepsAgente = {
  contexto(conversa: string): Promise<Contexto>;
  travar(conversa: string): Promise<boolean>;
  liberar(conversa: string): Promise<void>;
  adiar(conversa: string): Promise<void>;          // falhou_em = agora: o tick espera 10 min
  avisouFalha(conversa: string): Promise<void>;    // a mensagem fixa de falha já saiu nesta noite
  claude(pedido: Record<string, unknown>): Promise<RespostaClaude>;
  midiaBase64(caminho: string): Promise<string>;
  salvar(conversa: string, s: Salvar): Promise<void>;
  dadosCnpj(cnpj: string): Promise<{ situacao: string; endereco: string | null; incompleto?: boolean } | null>;   // v19: situação + endereço da Receita (v21: incompleto = sem rua/número)
  enderecoCep(cep: string): Promise<string | null>;   // §225: rua, bairro, cidade/UF; null se não achar
  cepDoEndereco(uf: string, cidade: string, rua: string): Promise<{ cep: string; endereco: string }[]>;   // §225: rejeita se a busca falhar
  noExpediente(): Promise<boolean>;
  ultimaDoCliente(conversa: string): Promise<string | null>;
  enviar(telefone: string, texto: string, opcoes?: string[]): Promise<string>;   // v19: opcoes = botões (até 3) ou lista (até 10)
  registrarEnvio(conversa: string, wamid: string, texto: string, formato: "texto" | "aviso" | "silencio"): Promise<void>;   // v24: silencio = decidiu não responder (não sai nada)
  aviso(chave: string, valor: unknown): Promise<void>;
  statusPedido(conversa: string): Promise<unknown>;   // §232: andamento do pedido pelo CNPJ da conversa (só leitura)
  viabilidade(cep: string): Promise<Viab>;   // §235: fibra no portal Claro pelo CEP (8 dígitos)
  ms(): number;
  log(msg: string): void;
};

const CAMPOS_FICHA = {
  type: "object",
  properties: {
    nome: { type: "string", description: "Nome completo" },
    cpf: { type: "string" }, cnpj: { type: "string" },
    servicos: { type: "array", items: { type: "string", enum: ["moveis", "fibra", "outro"] } },
    moveis_total: { type: "integer", description: "Total de linhas móveis" },
    partes: {
      type: "array", description: "Divisão das linhas móveis por modalidade",
      items: { type: "object", properties: {
        modalidade: { type: "string", enum: ["portabilidade", "migracao", "nova"], description: "portabilidade = linha de outra operadora; migracao = linha que já é Claro, do CPF para o CNPJ" },
        quantidade: { type: "integer" },
        numeros: { type: "array", items: { type: "string" }, description: "Telefones com DDD; só portabilidade e migração" },
        operadora: { type: "string", description: "Operadora atual das linhas, obrigatória na portabilidade (ex.: Vivo; Vivo e Tim). Nunca Claro: linha Claro é migracao" },
      }, required: ["modalidade", "quantidade"] },
    },
    velocidade: { type: "string", enum: ["600", "800", "1000", "mais"] },
    entrega_receita: { type: "boolean", description: "true se o cliente pode receber os chips no endereço do CNPJ na Receita; false se pediu outro endereço (exige comprovante de residência)" },
    rua_receita: { type: "string", description: "Rua da empresa, só quando a Receita não tem a rua (o cliente informa)" },
    numero_receita: { type: "string", description: "Número da empresa, só quando a Receita não tem o número (o cliente informa)" },
    cep: { type: "string", description: "CEP do outro endereço de entrega dos chips (só com entrega_receita false) ou da instalação, se só tiver fibra" },
    numero_endereco: { type: "string", description: "Número do outro endereço de entrega dos chips ou da instalação, se só tiver fibra" },
    email: { type: "string", description: "E-mail do cliente" },
    telefone_contato: { type: "string", description: "Telefone de contato com DDD, confirmado com o cliente" },
    fibra_mesmo_endereco: { type: "boolean", description: "true se a fibra é instalada no mesmo endereço da entrega dos chips" },
    cep_fibra: { type: "string", description: "CEP da instalação da fibra, só quando é outro endereço" },
    numero_fibra: { type: "string", description: "Número do endereço da instalação da fibra, só quando é outro endereço" },
    outro: { type: "string", description: "Descrição do outro interesse" },
    plano: { type: "string", description: "Plano ou combo que o cliente escolheu, com quantidade e valor" },
    sem_comprovante: { type: "boolean", description: "true quando o cliente da migração não tem fatura nem comprovante de recarga" },
    chip_fisico: { type: "boolean", description: "true quando a empresa é de fora de SP e o cliente precisa de chip físico em alguma linha (aparelho sem eSIM ou preferência); depende de confirmação do consultor. Diga em outro quais linhas e aparelhos" },
    esim: { type: "boolean", description: "true quando todas as linhas serão eSIM (chip virtual): não há entrega de chip, nem endereço nem comprovante" },
  },
};

const AVISO_RECEITA_INCOMPLETA = " A Receita não tem a rua e/ou o número desse endereço: mostre o que tem, e depois que o cliente aceitar receber lá, peça a rua e o número da empresa e salve em rua_receita e numero_receita (continua sendo o endereço da Receita, sem comprovante).";
const AVISO_FORA_DE_SP = " A empresa é de fora de SP: linha nova e portabilidade são eSIM. Não pergunte sobre entrega de chip; pergunte o modelo do aparelho. Se precisar de chip físico, só com confirmação do consultor: salve chip_fisico = true e siga.";
const TIPOS_DOC: TipoDoc[] = ["fatura", "comprovante_recarga", "cnh", "comprovante_residencia"];
const MAX_TITULO_BOTAO = 20, MAX_TITULO_LISTA = 24;   // limites do WhatsApp

export const FERRAMENTAS = [
  { name: "salvar_ficha", description: "Guarda na ficha as informações que o cliente deu. Mande só os campos novos ou corrigidos. Devolve o que ainda falta ou os erros.",
    input_schema: { type: "object", properties: { campos: CAMPOS_FICHA }, required: ["campos"] } },
  { name: "guardar_documento", description: "Anexa à ficha uma foto ou PDF que o cliente mandou, depois de você conferir que é o documento certo e que dá para ler.",
    input_schema: { type: "object", properties: { mensagem_id: { type: "string" }, tipo: { type: "string", enum: [...TIPOS_DOC] } }, required: ["mensagem_id", "tipo"] } },
  { name: "buscar_cep", description: "Procura o CEP pela rua quando o cliente não sabe o CEP. Precisa da UF, da cidade e do nome da rua (sem o número). Devolve os CEPs encontrados; confirme com o cliente antes de salvar.",
    input_schema: { type: "object", properties: { uf: { type: "string", description: "Sigla do estado, 2 letras" }, cidade: { type: "string" }, rua: { type: "string", description: "Nome da rua, sem número" } }, required: ["uf", "cidade", "rua"] } },
  { name: "perguntar_opcoes", description: "Envia sua resposta com opções para o cliente tocar, em vez de digitar: 2 ou 3 opções viram botões (até 20 letras cada), de 4 a 10 viram uma lista (até 24 letras cada). O texto é a sua mensagem inteira desta vez; depois de chamar, não escreva mais nada.",
    input_schema: { type: "object", properties: { texto: { type: "string", description: "A mensagem inteira, terminando na pergunta" }, opcoes: { type: "array", items: { type: "string" }, description: "De 2 a 10 opções curtas" } }, required: ["texto", "opcoes"] } },
  { name: "pedir_humano", description: "Passa a conversa para um consultor no próximo atendimento (reclamação, cancelamento, problema técnico, irritação, pedido de pessoa ou assunto fora de vendas).",
    input_schema: { type: "object", properties: { motivo: { type: "string", description: "Uma frase curta, sem dados pessoais" } }, required: ["motivo"] } },
  { name: "ficha_completa", description: "Marca a ficha como pronta depois que o cliente confirmou o resumo. Recusa se faltar algo. Se só faltar a fatura ou o comprovante de residência e o cliente não conseguir mandar agora, use com_pendencia: true (fica pronta com pendência para o consultor).",
    input_schema: { type: "object", properties: { com_pendencia: { type: "boolean", description: "true só quando falta apenas fatura ou comprovante de residência e o cliente não consegue mandar agora" } } } },
  { name: "consultar_pedido", description: "Consulta o andamento do pedido que o cliente JÁ fez (etapa no sistema, produtos, datas, portabilidade, devolução). Use quando o cliente perguntar do pedido, do chip, da portabilidade, da instalação ou da validação. Usa o CNPJ da ficha ou do cadastro.",
    input_schema: { type: "object", properties: {} } },
  { name: "consultar_viabilidade", description: "Confere no sistema da Claro se tem fibra no endereço da instalação. Use quando o cliente quer fibra e o CEP desse endereço já está salvo na ficha. Uma vez por endereço.",
    input_schema: { type: "object", properties: {} } },
  { name: "encerrar", description: "Encerra a conversa de venda: o cliente recusou ('agora não', 'não tenho interesse'), não é venda (pessoa física sem CNPJ, CNPJ baixado, mensagem por engano) ou se despediu. Depois, despeça-se numa frase curta, sem pergunta. Não haverá retomada automática.",
    input_schema: { type: "object", properties: { motivo: { type: "string", description: "Uma frase curta, sem dados pessoais" } }, required: ["motivo"] } },
  { name: "nao_responder", description: "Não manda mensagem nenhuma desta vez: resposta automática do cliente ('no momento não estou disponível'), ou só 'ok', 'obrigado', 'blz' depois que a ficha ficou pronta ou depois que você já se despediu. Depois de chamar, não escreva nada.",
    input_schema: { type: "object", properties: { motivo: { type: "string", description: "Uma frase curta" } }, required: ["motivo"] } },
];

// §233: busca na internet do próprio servidor da Anthropic (Opus 5.5: web_search_20260209), para conferir se o aparelho do
// cliente aceita eSIM. No máximo 2 buscas por resposta.
export const BUSCA_WEB = { type: "web_search_20260209", name: "web_search", max_uses: 2 };

export function pedido(mensagens: unknown[]): Record<string, unknown> {
  return {
    model: MODELO, max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    output_config: { effort: "medium" },
    system: [{ type: "text", text: SISTEMA, cache_control: { type: "ephemeral" } }],
    tools: [...FERRAMENTAS, BUSCA_WEB], messages: mensagens,
  };
}

// §225: as mensagens do cliente gravadas depois da que foi respondida (chegaram enquanto o agente pensava) vão para o fim,
// depois da resposta, para o modelo ver que ainda não foram respondidas.
export function atrasadasNoFim(ms: Msg[], respondida: string): Msg[] {
  const i = ms.findIndex((m) => m.id === respondida);
  if (i < 0) return ms;
  const depois = ms.slice(i + 1);
  return [...ms.slice(0, i + 1), ...depois.filter((m) => m.autor !== "cliente"), ...depois.filter((m) => m.autor === "cliente")];
}

// §237: o que o cliente mandou desde a nossa última mensagem (lote) e as nossas mensagens logo antes (nossas)
function fimDaConversa(ctx: Contexto): { lote: Msg[]; nossas: Msg[] } {
  const ms = ctx.mensagens.filter((m) => m.formato !== "aviso" && m.formato !== "silencio");
  let i = ms.length;
  while (i > 0 && ms[i - 1].autor === "cliente") i--;
  let j = i;
  while (j > 0 && ms[j - 1].autor !== "cliente") j--;
  return { lote: ms.slice(i), nossas: ms.slice(j, i) };
}

// "sim" fica de fora (pode ser resposta); "boa noite" só vale depois de um "ok"/"obrigado"
const CONFIRMA = /^(?:(?:ok|okay|okey|blz|beleza|(?:muito )?obrigad[oa]|obg|valeu|vlw|ta bom|ta certo|ta ok|certo|combinado|perfeito|entendi|joia)\s*)+(?:boa noite|bom dia|boa tarde|bom descanso)?$/;

// §237 (custo): "ok"/"obrigado" depois do consultor, ou com a conversa já resolvida, não precisa do modelo. Com pergunta
// nossa em aberto, ou no meio da venda do agente, o modelo decide.
export function soConfirmacao(ctx: Contexto): boolean {
  const { lote, nossas } = fimDaConversa(ctx);
  if (!lote.length || !nossas.length) return false;
  if (ctx.conversa.estado === "em_andamento" && nossas.at(-1)!.autor !== "consultor") return false;
  if (nossas.some((m) => m.formato !== "texto" || !m.texto?.trim() || /\?|\n\[/.test(m.texto))) return false;
  return lote.every((m) => m.formato === "texto" && CONFIRMA.test((m.texto ?? "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f\ufe0f\p{Emoji_Modifier}]/gu, "").replace(/[👍👌🙏🤝✅]/gu, " ok ").replace(/[.,!;\s]+/g, " ").trim()));
}

// §244: o cliente tocou numa opção que nós mandamos ("Outra", "Concordo"): é resposta de verdade, nunca automática
function tocouOpcao(ctx: Contexto): boolean {
  const { lote, nossas } = fimDaConversa(ctx);
  return lote.some((m) => !!m.texto?.trim() && nossas.some((n) => n.texto?.includes(`[${m.texto!.trim()}]`)));
}

// §244: anotação interna que o modelo escreveu em inglês junto da resposta não sai para o cliente.
// shortcut: só reconhece inglês (3 palavras diferentes na mesma linha); nota interna em português depende do prompt.
const INGLES = /\b(?:the|is|are|was|with|without|should|needs?|ask|asked|asking|tapped|customer|client|user|they|this|that|what|let|will|have|has|already|and|for|not|then|now|respond|reply|send|says?|said|wants?)\b/gi;
export function semNotaInterna(texto: string): string {
  return texto.split("\n").filter((l) => new Set(l.toLowerCase().match(INGLES)).size < 3).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function midiasDoLote(ctx: Contexto): Msg[] {
  let i = ctx.mensagens.length;
  while (i > 0 && ctx.mensagens[i - 1].autor === "cliente") i--;
  return ctx.mensagens.slice(i).filter((m) => m.caminho && MIDIA_OK.includes(m.mime ?? "")).slice(-MAX_MIDIAS);
}

function textoCliente(m: Msg, anexada: boolean): string {
  const leg = m.texto?.trim() ? ` Legenda: ${m.texto.trim()}` : "";
  if (m.formato === "texto") return m.texto?.trim() || "(mensagem vazia)";
  if (m.formato === "imagem" || m.formato === "documento") {
    if (anexada) return `[${m.formato} anexada, mensagem_id=${m.id}]${leg}`;
    if (!m.caminho) return `[${m.formato} que não consegui baixar (grande demais ou falhou), mensagem_id=${m.id}]${leg}`;
    if (!MIDIA_OK.includes(m.mime ?? "")) return `[documento em formato que você não abre, mensagem_id=${m.id}: peça foto ou PDF]${leg}`;
    return `[${m.formato} recebida antes, mensagem_id=${m.id}]${leg}`;
  }
  if (m.formato === "audio") return m.texto?.trim() ? `[áudio transcrito automaticamente, pode ter erro] ${m.texto.trim()}` : "[áudio que não deu para ouvir: peça para escrever]";
  return "[mensagem de um tipo que você não lê: você só lê texto, foto e PDF]";
}

export function montarMensagens(ctx: Contexto, midias: Map<string, string>): { role: string; content: unknown }[] {
  const out: { role: string; content: unknown }[] = [];
  for (const m of ctx.mensagens) {
    if (m.formato === "aviso" || m.formato === "silencio") continue;   // aviso fixo de falha e "não respondi": não são conversa
    if (m.autor === "cliente") {
      const partes: unknown[] = [];
      const b64 = midias.get(m.id);
      if (b64 && m.mime) {
        partes.push(m.mime === "application/pdf"
          ? { type: "document", source: { type: "base64", media_type: m.mime, data: b64 } }
          : { type: "image", source: { type: "base64", media_type: m.mime, data: b64 } });
      }
      partes.push({ type: "text", text: textoCliente(m, !!b64) });
      out.push({ role: "user", content: partes });
    } else {
      const t = (m.texto ?? "").trim();
      if (!t || !out.length) continue;   // a conversa na API começa pelo cliente
      out.push({ role: "assistant", content: m.autor === "consultor" ? `(mensagem do consultor) ${t}` : t });
    }
  }
  return out;
}

// §243: frase do recesso. Sai só ao concluir a venda e ao passar para uma pessoa (aqui, uma vez por conversa); se o modelo não disser, o servidor completa.
const avisoRecesso = (ctx: Contexto) => `Estamos de recesso e voltamos ${ctx.proximo_expediente}.`;
const jaAvisouRecesso = (ctx: Contexto) => ctx.mensagens.some((m) => m.autor !== "cliente" && /recesso/i.test(m.texto ?? ""));

const nomeDono = (ctx: Contexto) => String(ctx.lead?.dono_nome ?? "").trim().split(/\s+/)[0] || null;

// §237: alguém da Apex já falou com este cliente (nesta conversa ou antes)? Então não se apresenta de novo.
const jaConversou = (ctx: Contexto) => [...ctx.mensagens, ...(ctx.anteriores ?? [])]
  .some((m) => m.autor !== "cliente" && m.formato !== "aviso" && m.formato !== "silencio");

export function estadoTexto(ctx: Contexto, ficha: Ficha): string {
  const l = ctx.lead;
  const dono = nomeDono(ctx);
  const f = faltando(ficha);
  const ddd = chaveTelefone(ctx.conversa.telefone)?.slice(0, 2) ?? null;
  const ant = ctx.anteriores ?? [];
  const historico = ant.length ? [
    "Conversa anterior deste cliente com a Apex neste WhatsApp (já passou; use só para entender o que ele precisa, não responda a ela):",
    ...ant.map((m) => `- ${m.quando} ${m.autor === "cliente" ? "Cliente" : "Apex"}: ${m.texto?.trim() || `[${m.formato}]`}`),
  ] : [];
  return [
    `Estado da conversa (sistema). Agora: ${ctx.agora_texto}.`,
    ddd ? `DDD do WhatsApp do cliente: ${ddd}${Number(ddd) >= 12 && Number(ddd) <= 19 ? " (tem oferta regional, DDD 12 a 19)" : " (sem oferta regional)"}.` : "DDD do cliente: desconhecido.",
    receitaForaDeSp(ficha) ? "A empresa fica fora de SP na Receita: linha nova e portabilidade são eSIM (confira se o aparelho é compatível); chip físico só com confirmação do consultor (chip_fisico = true, sem parar a ficha)." : "",
    `Próximo atendimento dos consultores: ${ctx.proximo_expediente}.`,
    ctx.recesso ? `A EQUIPE ESTÁ DE RECESSO e só volta ${ctx.proximo_expediente}. Você continua atendendo e vendendo normalmente. Só fale do recesso em dois momentos: quando a venda for concluída (ficha_completa) e quando o cliente pedir atendimento da equipe ou você passar a conversa para uma pessoa (pedir_humano). Nesses casos diga uma vez: "${avisoRecesso(ctx)}" No meio da venda e ao informar a situação de um pedido, não fale do recesso nem de quando o atendimento volta. ${jaAvisouRecesso(ctx) ? "O cliente JÁ FOI AVISADO do recesso nesta conversa: não repita, a não ser que a venda seja concluída agora ou que ele pergunte quando a equipe volta. " : ""}Não prometa ninguém antes dessa data, mesmo que uma mensagem anterior diga outra.` : "",
    l ? `O cliente já está no nosso cadastro${dono ? `; consultor responsável: ${dono}` : "; ainda sem consultor responsável"}.`
      : ant.length ? "Cliente sem cadastro no painel, mas já conversou com a Apex por este WhatsApp." : "Cliente novo.",
    ...historico,
    ctx.conversa.respostas_noite === 0
      ? `Esta é a primeira resposta da noite: ${jaConversou(ctx) ? "o cliente já conversou com a Apex; cumprimente e responda direto, sem se apresentar." : "cumprimente e diga numa frase curta que é a Apex, parceira autorizada Claro Empresas."}`
      : "Você já cumprimentou o cliente nesta noite.",
    `Ficha até agora: ${JSON.stringify(ficha)}.`,
    `Falta: ${f.length ? f.join("; ") : "nada"}.`,
    `Situação da ficha: ${ctx.conversa.estado}.`,
  ].filter(Boolean).join("\n");
}

export type Pergunta = { texto: string; opcoes: string[] };

// v19: corpo do POST /messages — texto simples, botões de resposta (até 3) ou lista (até 10)
export function corpoMensagem(telefone: string, texto: string, opcoes?: string[]): Record<string, unknown> {
  const base = { messaging_product: "whatsapp", to: telefone };
  if (!opcoes?.length) return { ...base, type: "text", text: { body: texto } };
  const ids = opcoes.map((title, i) => ({ id: `op${i + 1}`, title }));
  const action = opcoes.length <= 3
    ? { buttons: ids.map((reply) => ({ type: "reply", reply })) }
    : { button: "Ver opções", sections: [{ title: "Opções", rows: ids }] };
  return { ...base, type: "interactive", interactive: { type: opcoes.length <= 3 ? "button" : "list", body: { text: texto }, action } };
}

async function enviarTexto(ctx: Contexto, d: DepsAgente, texto: string, formato: "texto" | "aviso" | "silencio", opcoes?: string[]): Promise<boolean> {
  if (await d.noExpediente()) return false;   // abriu o expediente enquanto pensava: o consultor assume
  try {
    let wamid: string, gravado = texto;
    if (opcoes?.length) {
      try {
        wamid = await d.enviar(ctx.conversa.telefone, texto, opcoes);
        gravado = `${texto}\n${opcoes.map((o) => `[${o}]`).join(" ")}`;   // o histórico mostra o que foi oferecido
      } catch (e) {   // v19: botão recusado pela Meta → manda as opções numeradas em texto
        d.log(`botões falharam: ${(e as Error).message}`);
        gravado = `${texto}\n\n${opcoes.map((o, i) => `${i + 1}. ${o}`).join("\n")}`;
        wamid = await d.enviar(ctx.conversa.telefone, gravado);
      }
    } else wamid = await d.enviar(ctx.conversa.telefone, texto);
    await d.registrarEnvio(ctx.conversa.id, wamid, gravado, formato);
    return true;
  } catch (e) {
    d.log(`envio falhou: ${(e as Error).message}`);
    await d.adiar(ctx.conversa.id);
    await avisar(d, "envio");
    return false;
  }
}

// adiar vem antes do aviso: se o aviso falhar, o tick não pode voltar a cada minuto
async function avisar(d: DepsAgente, erro: string): Promise<void> {
  try { await d.aviso("wa_erro", { em: new Date(d.ms()).toISOString(), erro }); } catch (e) { d.log(`aviso falhou: ${(e as Error).message}`); }
}

async function falhar(ctx: Contexto, d: DepsAgente, motivo: string): Promise<string> {
  await d.adiar(ctx.conversa.id);
  await avisar(d, motivo);
  if (!ctx.conversa.avisou_falha) {
    const saiu = await enviarTexto(ctx, d, `Tive um problema para responder agora, mas sua mensagem está anotada. O atendimento volta ${ctx.proximo_expediente}.`, "aviso");
    if (saiu) await d.avisouFalha(ctx.conversa.id);
  }
  return "falha";
}

type Saida = { ficha: Ficha; conteudo: string; erro?: boolean; pergunta?: Pergunta; silencio?: string; recesso?: boolean };

async function executar(u: Bloco, ctx: Contexto, d: DepsAgente, ficha: Ficha): Promise<Saida> {
  const conversa = ctx.conversa.id;
  const inp = (u.input && typeof u.input === "object" ? u.input : {}) as Record<string, unknown>;
  const falta = (f: Ficha) => {
    const l = faltando(f);
    return l.length ? `Ainda falta: ${l.join("; ")}.` : "A ficha tem tudo. Mande o resumo para o cliente confirmar.";
  };
  switch (u.name) {
    case "salvar_ficha": {
      const r = aplicar(ficha, inp.campos);
      let receitaTxt = "";
      // §241: CNPJ não ativo mandado de novo (cliente diz que regularizou) consulta a Receita outra vez
      const cnpjReenviado = !!(inp.campos as Record<string, unknown> | undefined)?.cnpj && cnpjInativo(ficha);
      if (r.ficha.cnpj && (r.ficha.cnpj !== ficha.cnpj || cnpjReenviado)) {
        delete r.ficha.endereco_receita;
        const c = await d.dadosCnpj(r.ficha.cnpj).catch(() => null);
        if (c) r.ficha.cnpj_situacao = c.situacao;
        delete r.ficha.receita_incompleta;
        if (c?.endereco) {
          r.ficha.endereco_receita = c.endereco;
          if (c.incompleto) r.ficha.receita_incompleta = true;
          receitaTxt = ` Endereço do CNPJ na Receita: ${c.endereco}.` + (receitaForaDeSp(r.ficha) ? AVISO_FORA_DE_SP : c.incompleto ? AVISO_RECEITA_INCOMPLETA : "");
        }
        else receitaTxt = " Não consegui o endereço do CNPJ na Receita agora: pergunte se os chips podem ir para o endereço da empresa que está na Receita. Se a empresa for de fora de SP, é só eSIM: salve esim = true.";
      }
      // §225: CEP novo → busca o endereço para o agente só confirmar com o cliente e pedir o número
      let cepTxt = "";
      for (const [campoCep, campoEnd, rotulo] of [["cep", "endereco", "do CEP"], ["cep_fibra", "endereco_fibra", "do CEP da fibra"]] as const) {
        const cep = r.ficha[campoCep];
        if (!cep || (cep === ficha[campoCep] && r.ficha[campoEnd])) continue;
        const e = await d.enderecoCep(cep).catch(() => null);
        if (e) { r.ficha[campoEnd] = e; cepTxt += ` Endereço ${rotulo}: ${e}. Confirme a rua e o bairro com o cliente e peça só o número.`; }
        else { delete r.ficha[campoEnd]; cepTxt += ` Não achei o endereço ${rotulo}; confirme o CEP com o cliente.`; }
      }
      const cf = cepDaFibra(r.ficha), ja = cf ? r.ficha.viab_por_cep?.[cf] : undefined;
      if (r.ficha.viab_cep && cf !== r.ficha.viab_cep) { delete r.ficha.viab_resultado; delete r.ficha.viab_cep; }   // §235: endereço mudou
      if (cf && ja) { r.ficha.viab_cep = cf; r.ficha.viab_resultado = ja; }   // §235.1: voltou a um CEP já conferido
      await d.salvar(conversa, { ficha: r.ficha, alertas: alertas(r.ficha) });
      const sit = cnpjInativo(r.ficha)
        ? ` Na Receita esse CNPJ está ${r.ficha.cnpj_situacao}: diga ao cliente que não dá para seguir com ele, porque a Claro só aprova CNPJ ativo, e pergunte se tem outro CNPJ ativo. Não peça mais nada da ficha até ter um CNPJ ativo.`
        : r.ficha.cnpj_situacao === "NAO_ENCONTRADO" && ficha.cnpj_situacao !== "NAO_ENCONTRADO" ? " Não achei esse CNPJ na Receita: siga com o pedido, o consultor confere." : "";
      const ini = r.erros.length ? `Não guardei: ${r.erros.join("; ")}. ` : "Guardado. ";
      return { ficha: r.ficha, conteudo: ini + falta(r.ficha) + receitaTxt + cepTxt + sit, ...(r.erros.length ? { erro: true } : {}) };
    }
    case "guardar_documento": {
      const id = String(inp.mensagem_id ?? ""), tipo = String(inp.tipo ?? "");
      const m = ctx.mensagens.find((x) => x.id === id && x.autor === "cliente");
      if (!m || !m.caminho || (m.formato !== "imagem" && m.formato !== "documento")) return { ficha, conteudo: "Essa mensagem não é uma foto ou PDF desta conversa.", erro: true };
      if (!TIPOS_DOC.includes(tipo as TipoDoc)) return { ficha, conteudo: `tipo deve ser ${TIPOS_DOC.join(", ")}.`, erro: true };
      const f = adicionarDocumento(ficha, { mensagem_id: id, tipo: tipo as TipoDoc });
      await d.salvar(conversa, { ficha: f, alertas: alertas(f) });
      return { ficha: f, conteudo: "Documento anexado. " + falta(f) };
    }
    case "buscar_cep": {
      const uf = String(inp.uf ?? "").trim().toUpperCase(), cidade = String(inp.cidade ?? "").trim(), rua = String(inp.rua ?? "").trim();
      if (!/^[A-Z]{2}$/.test(uf) || cidade.length < 3 || rua.length < 3) return { ficha, conteudo: "Preciso da UF (2 letras), da cidade e do nome da rua (3 letras ou mais).", erro: true };
      const l = await d.cepDoEndereco(uf, cidade, rua).catch(() => null);
      if (!l) return { ficha, conteudo: "A busca de CEP não respondeu agora. Peça o CEP ao cliente (está na conta de luz ou de água).", erro: true };
      if (!l.length) return { ficha, conteudo: "Não achei CEP para essa rua nessa cidade. Confirme com o cliente o nome da rua e a cidade." };
      const mais = l.length > 6 ? ` Há ${l.length} resultados: pergunte o bairro para achar o certo.` : "";
      return { ficha, conteudo: `CEPs encontrados: ${l.slice(0, 6).map((x) => `${x.cep} (${x.endereco})`).join("; ")}.${mais} Escolha pelo bairro e pela faixa de número, confirme a rua e o bairro com o cliente e salve o CEP com salvar_ficha.` };
    }
    case "perguntar_opcoes": {
      const texto = String(inp.texto ?? "").trim();
      const opcoes = Array.isArray(inp.opcoes) ? [...new Set(inp.opcoes.map((o) => String(o ?? "").trim()).filter(Boolean))] : [];
      const max = opcoes.length <= 3 ? MAX_TITULO_BOTAO : MAX_TITULO_LISTA;
      if (!texto || texto.length > 1000) return { ficha, conteudo: "texto: de 1 a 1000 caracteres.", erro: true };
      if (opcoes.length < 2 || opcoes.length > 10) return { ficha, conteudo: "opcoes: de 2 a 10 opções diferentes.", erro: true };
      const longas = opcoes.filter((o) => o.length > max);
      if (longas.length) return { ficha, conteudo: `Opções longas demais (máximo ${max} letras com ${opcoes.length} opções): ${longas.join("; ")}. Encurte.`, erro: true };
      return { ficha, conteudo: "Pronto: a mensagem com as opções sai quando você terminar. Não escreva mais nada.", pergunta: { texto, opcoes } };
    }
    case "pedir_humano": {
      const motivo = String(inp.motivo ?? "").trim().slice(0, 200) || "pedido do cliente";
      await d.salvar(conversa, { estado: "precisa_humano", motivo });
      ctx.conversa.estado = "precisa_humano";
      const avisado = !!ctx.recesso && jaAvisouRecesso(ctx);   // repetir a data irrita o cliente
      return { ficha, recesso: !avisado, conteudo: `Anotado. Diga ao cliente, numa mensagem curta, que ficou anotado para ${nomeDono(ctx) ?? "a equipe"}${avisado ? ". Ele já sabe do recesso: não repita a data" : ctx.recesso ? `. Diga também: "${avisoRecesso(ctx)}"` : ` e que o atendimento volta ${ctx.proximo_expediente}`}. Não prometa que vão chamar nem a hora do retorno, e não pergunte mais nada.` };
    }
    case "ficha_completa": {
      const l = faltando(ficha);
      const duro = l.filter((x) => !ePendenciaDoc(x)), docs = l.filter(ePendenciaDoc);
      if (duro.length) return { ficha, conteudo: `Ainda não: falta ${l.join("; ")}.`, erro: true };
      // v24: falta só documento (fatura/comprovante): pede primeiro; se o cliente não conseguir, fica pronta com pendência
      if (docs.length && inp.com_pendencia !== true) return { ficha, conteudo: `Falta ${docs.join("; ")}. Peça ao cliente; se ele não conseguir mandar agora, chame ficha_completa com com_pendencia: true.`, erro: true };
      const f = limpar(docs.length ? { ...ficha, com_pendencia: true } : ficha);
      await d.salvar(conversa, { ficha: f, alertas: alertas(f), estado: "pronto" });
      ctx.conversa.estado = "pronto";
      const pend = docs.length ? ` Diga também que o consultor vai pedir ${docs.join(" e ")} para subir o pedido.` : "";
      return { ficha: f, recesso: true, conteudo: `Ficha pronta. Diga numa frase que o pedido ficou com ${nomeDono(ctx) ?? "a equipe"} para confirmar os valores e finalizar${ctx.recesso ? `. Diga também: "${avisoRecesso(ctx)}"` : `, e que o atendimento volta ${ctx.proximo_expediente}`}. Não prometa a hora do retorno.${pend} Não repita isso depois.` };
    }
    case "consultar_pedido": {
      const s = await d.statusPedido(conversa).catch(() => null) as { cnpj_conhecido?: boolean; pedidos?: unknown[] } | null;
      if (!s) return { ficha, conteudo: "A consulta do pedido não respondeu agora. Diga que vai deixar anotado para o consultor e chame pedir_humano.", erro: true };
      if (!s.cnpj_conhecido) return { ficha, conteudo: "Não sei o CNPJ deste cliente. Peça o CNPJ da empresa, salve com salvar_ficha e consulte de novo." };
      if (!s.pedidos?.length) return { ficha, conteudo: "Nenhum pedido encontrado para esse CNPJ nos últimos 6 meses. Confirme o CNPJ com o cliente; se estiver certo, chame pedir_humano." };
      return { ficha, conteudo: `Situação (dados internos, explique em palavras simples, sem citar nomes de sistema): ${JSON.stringify(s)}` };
    }
    case "consultar_viabilidade": {
      const cep = cepDaFibra(ficha);
      if (!cep) {   // revisão §235: diz o que falta em vez de pedir de novo um CEP que a ficha já tem
        const chip = temEntregaChip(ficha), mesmo = ficha.fibra_mesmo_endereco === true;
        const msg = chip && ficha.fibra_mesmo_endereco === undefined ? "Primeiro confirme se a fibra é no mesmo endereço da entrega dos chips (fibra_mesmo_endereco)."
          : chip && mesmo && ficha.entrega_receita === undefined ? "Primeiro defina o endereço de entrega dos chips; a fibra vai no mesmo."
          : chip && mesmo && ficha.entrega_receita === true ? "O endereço da Receita não tem CEP: não dá para conferir. Diga que o consultor confirma a cobertura da fibra e siga."
          : "Ainda não sei o CEP do endereço da fibra. Peça o CEP e o número e salve com salvar_ficha antes de consultar.";
        return { ficha, conteudo: msg, erro: true };
      }
      const ja = ficha.viab_por_cep?.[cep];   // §235.1: CEP já conferido nesta conversa não vai de novo ao portal
      const r: Viab = ja ? { tem: ja === "tem" } : await d.viabilidade(cep).catch((): Viab => ({ erro: "fora_do_ar" }));
      const res = "tem" in r ? (r.tem ? "tem" : "nao_tem") : "nao_consultado";
      const f: Ficha = { ...ficha, viab_cep: cep, viab_resultado: res };
      if (res !== "nao_consultado") f.viab_por_cep = { ...ficha.viab_por_cep, [cep]: res };
      await d.salvar(conversa, { ficha: f, alertas: alertas(f) });
      if (!("tem" in r)) return { ficha: f, conteudo: "Não deu para conferir agora. Diga que o consultor confirma a cobertura da fibra e siga a conversa normalmente." };
      return { ficha: f, conteudo: r.tem
        ? "Tem fibra Claro nesse endereço. Diga isso ao cliente e siga a venda da fibra."
        : "Não tem fibra nesse endereço. Diga com cuidado e, se fizer sentido, ofereça as linhas móveis." };
    }
    case "encerrar": {
      // §244: venda pronta ou conversa que espera uma pessoa não vira "encerrada" (sumia o selo do painel)
      if (ctx.conversa.estado === "pronto" || ctx.conversa.estado === "precisa_humano") {
        return { ficha, conteudo: "O atendimento já está com a equipe e continua assim. Se o cliente desistiu do pedido, chame pedir_humano com esse motivo. Se só se despediu, despeça-se numa frase curta, sem pergunta; se você já se despediu, chame nao_responder." };
      }
      await d.salvar(conversa, { estado: "encerrada" });
      return { ficha, conteudo: "Encerrada. Se ainda não se despediu, despeça-se numa frase curta, sem pergunta; se já se despediu, chame nao_responder." };
    }
    case "nao_responder": {
      const motivo = String(inp.motivo ?? "").replace(/[?[\]]/g, "").trim().slice(0, 120) || "nada a responder";
      return { ficha, conteudo: "Ok, nada sai desta vez.", silencio: motivo };
    }
    default:
      return { ficha, conteudo: `ferramenta desconhecida: ${u.name}`, erro: true };
  }
}

// v24: nada sai; grava o "não respondi" para o tick não voltar à mesma mensagem
async function calar(conversa: string, d: DepsAgente, ultimaId: string, motivo: string): Promise<string> {
  if ((await d.ultimaDoCliente(conversa)) !== ultimaId) return "nova_mensagem";
  await d.registrarEnvio(conversa, `sem-envio-${conversa}-${d.ms()}`, `(sem resposta: ${motivo})`, "silencio");
  return "silencio";
}

async function rodar(ctx: Contexto, d: DepsAgente, ultimaId: string, extra?: string): Promise<string> {
  const conversa = ctx.conversa.id;
  let ficha: Ficha = ctx.conversa.ficha ?? {};
  const midias = new Map<string, string>();
  for (const m of midiasDoLote(ctx)) {
    try { midias.set(m.id, await d.midiaBase64(m.caminho!)); } catch { d.log(`mídia ${m.id} não abriu`); }
  }
  // §225: CEP na ficha sem endereço (ex.: gravado antes da busca existir) → busca antes de responder
  for (const [campoCep, campoEnd] of [["cep", "endereco"], ["cep_fibra", "endereco_fibra"]] as const) {
    const cep = ficha[campoCep];
    if (!cep || ficha[campoEnd]) continue;
    const e = await d.enderecoCep(cep).catch(() => null);
    if (e) { ficha = { ...ficha, [campoEnd]: e }; await d.salvar(conversa, { ficha }); }
  }
  // v19: CNPJ salvo antes da busca do endereço da Receita existir → busca antes de responder (falhou: tenta na próxima)
  if (ficha.cnpj && ficha.endereco_receita === undefined) {
    const c = await d.dadosCnpj(ficha.cnpj).catch(() => null);
    if (c?.endereco) {
      ficha = { ...ficha, endereco_receita: c.endereco, ...(c.incompleto ? { receita_incompleta: true } : {}) };
      await d.salvar(conversa, { ficha, alertas: alertas(ficha) });
    }
  }
  const msgs: unknown[] = montarMensagens(ctx, midias);
  if (extra) msgs.push({ role: "user", content: [{ type: "text", text: extra }] });   // §228: retomada (o histórico não pode fechar com assistant)
  msgs.push({ role: "system", content: estadoTexto(ctx, ficha) });
  const inicio = d.ms();
  let texto = "";
  let pergunta: Pergunta | undefined;
  let silencio: string | undefined;
  let recesso = false;
  let semResposta = fimDaConversa(ctx).lote.some((m) => m.formato === "imagem" || m.formato === "documento")
    ? "O cliente mandou foto ou PDF e ainda não teve resposta: diga que recebeu e o próximo passo."
    : tocouOpcao(ctx) ? "O cliente tocou numa opção que você mandou e espera resposta: responda agora. Se a opção não diz o que ele precisa (ex.: Outra), peça para ele escrever." : "";
  for (let volta = 0; ; volta++) {
    if (volta >= MAX_VOLTAS || d.ms() - inicio > PRAZO_MS) return await falhar(ctx, d, "voltas");
    let r: RespostaClaude;
    try {
      r = await d.claude(pedido(msgs));
    } catch (e1) {
      d.log(`claude falhou: ${(e1 as Error).message}`);
      try { r = await d.claude(pedido(msgs)); } catch (e2) { d.log(`claude falhou de novo: ${(e2 as Error).message}`); return await falhar(ctx, d, "claude"); }
    }
    if (r.stop_reason === "refusal") {
      await d.salvar(conversa, { estado: "precisa_humano", motivo: "o modelo não respondeu (recusa)" });
      await enviarTexto(ctx, d, `Sua mensagem está anotada. O atendimento volta ${ctx.proximo_expediente}.`, "texto");
      return "recusa";
    }
    if (r.stop_reason === "max_tokens") return await falhar(ctx, d, "max_tokens");
    msgs.push({ role: "assistant", content: r.content });   // conteúdo inteiro, sem editar (thinking preservado)
    if (r.stop_reason === "pause_turn") continue;   // §233: a busca na internet do servidor pausou; reenviar continua de onde parou
    const usos = r.content.filter((b) => b.type === "tool_use");
    if (!usos.length) {
      texto = r.content.filter((b) => b.type === "text").map((b) => String(b.text ?? "").trim()).filter(Boolean).join("\n\n");
      break;
    }
    const resultados: unknown[] = [];
    let erroNaVolta = false;
    for (const u of usos) {
      let s = await executar(u, ctx, d, ficha);
      if (s.silencio && semResposta) {   // §237/§244: foto, PDF e opção tocada não ficam sem resposta; recusa uma vez só, para não virar laço
        s = { ficha, erro: true, conteudo: `${semResposta} Se for mesmo resposta automática, chame nao_responder de novo.` };
        semResposta = "";
      }
      ficha = s.ficha;
      if (s.pergunta) pergunta = s.pergunta;
      if (s.silencio) silencio = s.silencio;
      if (s.recesso) recesso = true;
      if (s.erro) erroNaVolta = true;
      resultados.push({ type: "tool_result", tool_use_id: u.id, content: s.conteudo, ...(s.erro ? { is_error: true } : {}) });
    }
    // v24 (custo): a mensagem com botões ou o silêncio já decidem a resposta; outra volta do modelo só serviria para ele
    // "não escrever mais nada". Com erro em alguma ferramenta, o modelo precisa ver o erro: segue o laço.
    if ((pergunta || silencio) && !erroNaVolta) break;
    msgs.push({ role: "user", content: resultados });   // todos os resultados numa mensagem só
  }
  if (silencio && !pergunta) return await calar(conversa, d, ultimaId, silencio);
  if (pergunta) texto = pergunta.texto;   // v19: a mensagem com opções é a resposta inteira
  const limpo = semNotaInterna(texto);
  if (limpo !== texto) { d.log("nota interna tirada da resposta"); texto = limpo; }
  if (!texto) { await d.adiar(conversa); return "sem_texto"; }
  if (recesso && ctx.recesso && !/recesso/i.test(texto)) texto += `\n\n${avisoRecesso(ctx)}`;
  if ((await d.ultimaDoCliente(conversa)) !== ultimaId) return "nova_mensagem";   // o tick responde a mais nova
  return (await enviarTexto(ctx, d, texto, "texto", pergunta?.opcoes)) ? "respondeu" : "nao_enviou";
}

export async function atender(conversa: string, d: DepsAgente, esperado?: string): Promise<string> {
  const ctx = await d.contexto(conversa);
  const c = ctx.conversa;
  if (ctx.no_expediente) return "expediente";
  if (ctx.modo === "desligado") return "desligado";
  if (ctx.modo === "ensaio") {
    const lista = ctx.numeros_ensaio.map(chaveTelefone).filter(Boolean);
    if (!lista.includes(chaveTelefone(c.telefone))) return "fora_do_ensaio";
  }
  if (c.silenciosa) return "silencio";
  const ultima = ctx.mensagens.filter((m) => m.formato !== "aviso").at(-1);   // mesma regra do wa_tick
  if (!ultima || ultima.autor !== "cliente") return "sem_mensagem_nova";
  if (esperado && ultima.id !== esperado) return "nova_mensagem";
  if (!(await d.travar(conversa))) return "travada";
  try {
    if (soConfirmacao(ctx)) return await calar(conversa, d, ultima.id, "só confirmação do cliente");
    if (c.estado === "encerrada") { await d.salvar(conversa, { estado: "em_andamento" }); c.estado = "em_andamento"; }   // v24: o cliente voltou
    if (c.respostas_noite >= ctx.max_respostas_noite) {
      await d.salvar(conversa, { estado: "precisa_humano", motivo: "limite de respostas da noite" });
      await enviarTexto(ctx, d, `Anotei tudo por aqui. O atendimento volta ${ctx.proximo_expediente}.`, "texto");
      return "limite";
    }
    const inicio = d.ms();
    let alvo = ultima.id;
    let r = await rodar(ctx, d, alvo);
    // §225: o cliente escreveu enquanto o agente pensava. A mensagem dele foi gravada antes da resposta, então o wa_tick
    // (que olha a última da conversa) não a veria: responde aqui, ainda com a conversa travada.
    for (let i = 0; i < RODADAS_EXTRAS && (r === "respondeu" || r === "nova_mensagem") && d.ms() - inicio < PRAZO_EXTRA_MS; i++) {
      const nova = await d.ultimaDoCliente(conversa);
      if (!nova || nova === alvo) break;
      const c2 = await d.contexto(conversa);
      if (c2.no_expediente || c2.modo === "desligado" || c2.conversa.silenciosa || c2.conversa.respostas_noite >= c2.max_respostas_noite) break;
      c2.mensagens = atrasadasNoFim(c2.mensagens, alvo);
      if (c2.mensagens.filter((m) => m.formato !== "aviso").at(-1)?.id !== nova) break;
      alvo = nova;
      r = await rodar(c2, d, alvo);
    }
    return r;
  } catch (e) {
    d.log(`erro no atendimento: ${(e as Error).message}`);
    await d.adiar(conversa).catch(() => null);
    return "erro";
  } finally {
    await d.liberar(conversa);
  }
}

// §228 (19/12, pedido do Rafael): follow-up. O cliente parou de responder no meio: o agente retoma perguntando, sem cobrar.
// O banco escolhe quem (wa_followup_pendentes: em andamento, última mensagem nossa, dentro da janela de 24 h da Meta, de dia)
// e já conta a retomada; aqui só confere de novo e responde pelo mesmo caminho do atendimento.
export const MAX_RETOMADAS = 2;
export const MAX_FALTA_2A_RETOMADA = 2;   // v24: a 2ª retomada (manhã seguinte) só sai para ficha a 1 ou 2 itens do pronto
export function avisoRetomada(n: number): string {
  return [
    "[Aviso do sistema, não é mensagem do cliente] O cliente não respondeu à sua última pergunta faz algumas horas.",
    "Mande UMA mensagem curta (1 a 2 frases) que repita a pergunta que ficou sem resposta, com as mesmas opções em perguntar_opcoes se havia opções, e traga um dado concreto que ajude a decidir (o valor do plano em conversa, ou o que falta para a ficha ficar pronta).",
    "Não use 'Conseguiu ver?' nem 'Vamos continuar' sozinhos. Não cobre, não pressione, não diga que ele sumiu ou demorou.",
    "Se o cliente já tinha recusado, se despedido, ou a última mensagem dele foi resposta automática, chame nao_responder.",
    n >= MAX_RETOMADAS
      ? "Esta é a última retomada: diga o que falta para a ficha ficar pronta e deixe a porta aberta."
      : "Esta é a primeira retomada.",
  ].join(" ");
}

export async function seguir(conversa: string, d: DepsAgente, n: number): Promise<string> {
  const ctx = await d.contexto(conversa);
  const c = ctx.conversa;
  if (ctx.no_expediente) return "expediente";
  if (ctx.modo !== "ligado") return "nao_ligado";
  if (c.silenciosa) return "silencio";
  if (c.estado !== "em_andamento") return "estado";
  if (c.respostas_noite >= ctx.max_respostas_noite) return "limite";
  if (n >= MAX_RETOMADAS && faltando(c.ficha ?? {}).length > MAX_FALTA_2A_RETOMADA) return "longe_do_pronto";
  const conversaReal = ctx.mensagens.filter((m) => m.formato !== "aviso" && m.formato !== "silencio");
  if (conversaReal.at(-1)?.autor !== "agente") return "nao_e_nossa";   // o cliente ou o consultor falou: não é retomada
  const doCliente = conversaReal.filter((m) => m.autor === "cliente").at(-1);
  if (!doCliente) return "sem_cliente";
  if (!(await d.travar(conversa))) return "travada";
  try {
    c.avisou_falha = true;   // se der erro, fica quieto: o aviso de falha ("sua mensagem está anotada") não serve para retomada
    const r = await rodar(ctx, d, doCliente.id, avisoRetomada(n));
    return r === "respondeu" ? "retomou" : r;
  } catch (e) {
    d.log(`erro na retomada: ${(e as Error).message}`);
    return "erro";
  } finally {
    await d.liberar(conversa);
  }
}
