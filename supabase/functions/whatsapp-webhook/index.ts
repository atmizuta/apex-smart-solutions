// Edge Function: whatsapp-webhook (§167). Recebe o webhook da Meta (Cloud API, coexistência), grava as mensagens e,
// fora do expediente, chama o agente depois de ~8 s (junta rajadas). Também atende o cron (x-cron-secret): tick de
// 1 min e limpeza diária. Spec: docs/superpowers/specs/2026-11-24-whatsapp-agente-noturno-design.md.
// Secrets: WA_TOKEN, WA_APP_SECRET, WA_VERIFY_TOKEN, WA_PHONE_ID, ANTHROPIC_API_KEY,
// WA_CHIP_PHONE_ID (§220: chip do link de validação; vazio = desligado), GROQ_API_KEY (§238: transcreve os áudios do
// cliente; vazio = desligado). Publicar com verify_jwt=false,
// levando junto ../verificar-cnpj/verificar.ts. Logs: só ids e códigos (repo e logs públicos).
import { createClient } from "npm:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk@1.8.0";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { assinaturaValida, lerHistorico, lerPayload, lerStatus, verificacao } from "./recebimento.ts";
import { corpoModelo, ehDoChip, enviarTodos, lerResposta } from "./validacao.ts";
import type { ItemValidacao } from "./validacao.ts";
import type { Evento } from "./recebimento.ts";
import { atender, corpoMensagem, seguir } from "./agente.ts";
import { enderecoDaReceita, receitaIncompleta } from "./ficha.ts";
import type { DepsAgente, RespostaClaude } from "./agente.ts";
import { transcrever } from "./transcricao.ts";
import { consultarFora } from "../verificar-cnpj/verificar.ts";
import { consultarViabilidade } from "./portal.ts";
import type { Buscar } from "./portal.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
const GRAPH = "https://graph.facebook.com/v23.0";   // confirmar a versão na etapa 0
const BUCKET = "wa-documentos";
const MAX_MIDIA = 10 * 1024 * 1024;
const ESPERA_RAJADA_MS = 15000;   // v24: era 8 s; quem manda 2 mensagens seguidas recebia 2 respostas
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "application/pdf": "pdf", "audio/ogg": "ogg" };

const env = (k: string) => Deno.env.get(k) ?? "";
const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const anthropic = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY"), timeout: 60_000, maxRetries: 1 })   // o agente já tenta de novo uma vez;
const log = (m: string) => console.log(`whatsapp-webhook: ${m}`);
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rpc<T>(nome: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await sb.rpc(nome, args);
  if (r.error) throw new Error(`${nome} (código ${r.error.code ?? "?"})`);
  return r.data as T;
}

async function graph(alvo: string, init: RequestInit = {}): Promise<Response> {
  const r = await fetch(alvo.startsWith("https://") ? alvo : `${GRAPH}/${alvo}`, {
    ...init, headers: { Authorization: `Bearer ${env("WA_TOKEN")}`, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`graph HTTP ${r.status}`);
  return r;
}

// O link da mídia da Meta expira em ~5 min: baixa já, no próprio webhook. Acima de 10 MB não baixa.
async function baixarMidia(ev: Evento): Promise<{ caminho: string | null; mime: string | null; texto?: string | null }> {
  const info = await (await graph(ev.midia!.id)).json() as { url?: string; mime_type?: string; file_size?: number };
  const mime = String(info.mime_type ?? ev.midia!.mime).split(";")[0].trim();
  if (!info.url || Number(info.file_size ?? 0) > MAX_MIDIA) return { caminho: null, mime };
  const bytes = new Uint8Array(await (await graph(info.url)).arrayBuffer());
  if (bytes.length > MAX_MIDIA) return { caminho: null, mime };
  const caminho = `m/${ev.wamid.replace(/[^A-Za-z0-9._-]/g, "_")}.${EXT[mime] ?? "bin"}`;
  const up = await sb.storage.from(BUCKET).upload(caminho, bytes, { contentType: mime, upsert: true });
  if (up.error) throw new Error("subir mídia no bucket");
  return { caminho, mime, texto: ev.formato === "audio" ? await transcrever(bytes, env("GROQ_API_KEY"), log) : null };
}

async function buscarJson(url: string, ms: number) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  let corpo: unknown = null;
  try { corpo = await r.json(); } catch { /* sem corpo */ }
  return { status: r.status, corpo };
}

const buscarPortal: Buscar = async (url, headers) => {   // §235: 8 s; erro de rede/tempo vira "fora_do_ar" em portal.ts
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  return { status: r.status, corpo: await r.json().catch(() => null) };
};

function depsAgente(conversa: string): DepsAgente {
  return {
    contexto: (c) => rpc("wa_contexto", { p_conversa: c }),
    travar: (c) => rpc("wa_travar", { p_conversa: c }),
    liberar: async (c) => { await rpc("wa_liberar", { p_conversa: c }); },
    adiar: async (c) => { await rpc("wa_adiar", { p_conversa: c }); },
    avisouFalha: async (c) => { await rpc("wa_avisou_falha", { p_conversa: c }); },
    claude: async (pedido) => {
      const r = await anthropic.beta.messages.create(pedido as never) as unknown as RespostaClaude & { usage?: Record<string, number | null> };
      const u = r.usage ?? {};   // §237: custo por conversa, só números
      log(`uso ${conversa}: entrada=${u.input_tokens ?? 0} cache_grava=${u.cache_creation_input_tokens ?? 0} cache_le=${u.cache_read_input_tokens ?? 0} saida=${u.output_tokens ?? 0}`);
      return r;
    },
    midiaBase64: async (caminho) => {
      const r = await sb.storage.from(BUCKET).download(caminho);
      if (r.error || !r.data) throw new Error("baixar mídia do bucket");
      return encodeBase64(new Uint8Array(await r.data.arrayBuffer()));
    },
    salvar: async (c, s) => {
      await rpc("wa_salvar", { p_conversa: c, p_ficha: s.ficha ?? null, p_alertas: s.alertas ?? null, p_estado: s.estado ?? null, p_motivo: s.motivo ?? null });
    },
    dadosCnpj: async (cnpj) => {   // v19: guarda a resposta que deu certo para ler o endereço (verificar.ts segue igual)
      let ultimo: unknown = null;
      const buscar = async (url: string, ms: number) => { const r = await buscarJson(url, ms); if (r.status === 200) ultimo = r.corpo; return r; };
      const r = await consultarFora(cnpj, { buscar, log: (m) => log(`cnpj: ${m}`) });
      return r && r !== "invalido" ? { situacao: r.situacao, endereco: enderecoDaReceita(ultimo), incompleto: receitaIncompleta(ultimo) } : null;
    },
    enderecoCep: async (cep) => {   // §225: BrasilAPI e, se falhar, ViaCEP
      const b = await buscarJson(`https://brasilapi.com.br/api/cep/v2/${cep}`, 6000).catch(() => null);
      const o = (b?.status === 200 ? b.corpo : null) as Record<string, string> | null;
      if (o?.street || o?.city) return [o.street, o.neighborhood, o.city && `${o.city}/${o.state}`].filter(Boolean).join(", ");
      const v = await buscarJson(`https://viacep.com.br/ws/${cep}/json/`, 6000).catch(() => null);
      const w = (v?.status === 200 ? v.corpo : null) as Record<string, string> | null;
      if (!w || w.erro) return null;
      return [w.logradouro, w.bairro, w.localidade && `${w.localidade}/${w.uf}`].filter(Boolean).join(", ") || null;
    },
    cepDoEndereco: async (uf, cidade, rua) => {   // §225: busca por endereço do ViaCEP; a rua vai sem o tipo (Rua, Av.)
      const nome = rua.replace(/^(rua|r\.|avenida|av\.?|travessa|tv\.?|alameda|al\.?|estrada|rodovia|praça|praca)\s+/i, "");
      const v = await buscarJson(`https://viacep.com.br/ws/${uf}/${encodeURIComponent(cidade)}/${encodeURIComponent(nome)}/json/`, 6000);
      if (v.status !== 200 || !Array.isArray(v.corpo)) throw new Error(`viacep HTTP ${v.status}`);
      return (v.corpo as Record<string, string>[]).map((w) => ({
        cep: w.cep, endereco: [w.logradouro, w.complemento, w.bairro, w.localidade && `${w.localidade}/${w.uf}`].filter(Boolean).join(", "),
      }));
    },
    noExpediente: () => rpc("wa_no_expediente"),
    ultimaDoCliente: (c) => rpc("wa_ultima_do_cliente", { p_conversa: c }),
    enviar: async (telefone, texto, opcoes) => {
      const r = await graph(`${env("WA_PHONE_ID")}/messages`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(corpoMensagem(telefone, texto, opcoes)),
      });
      const j = await r.json() as { messages?: { id?: string }[] };
      const id = j.messages?.[0]?.id;
      if (!id) throw new Error("envio sem id");
      return id;
    },
    registrarEnvio: async (c, wamid, texto, formato) => { await rpc("wa_registrar_envio", { p_conversa: c, p_wamid: wamid, p_texto: texto, p_formato: formato }); },
    aviso: async (chave, valor) => { await rpc("wa_aviso", { p_chave: chave, p_valor: valor }); },
    statusPedido: (c) => rpc("wa_status_pedido", { p_conversa: c }),   // §232
    viabilidade: async (cep) => {   // §235: ViaCEP dá UF/cidade; a chave vem do banco; chave morta → marca a queda
      const v = await buscarJson(`https://viacep.com.br/ws/${cep}/json/`, 6000).catch(() => null);
      const w = (v?.status === 200 ? v.corpo : null) as Record<string, string> | null;
      const chave = await rpc<string | null>("portal_claro_chave").catch(() => null);
      const r = !w || w.erro ? { erro: "cidade" as const } : await consultarViabilidade(buscarPortal, chave, w.uf, w.localidade, cep);
      if ("erro" in r && (r.erro === "expirou" || r.erro === "captcha")) await rpc("portal_claro_caiu", { p_motivo: r.erro }).catch(() => {});
      log(`viabilidade: ${"tem" in r ? (r.tem ? "tem" : "nao_tem") : r.erro}`);   // sem CEP nem chave no log (repo público)
      return r;
    },
    ms: () => Date.now(),
    log,
  };
}

async function atenderSeguro(conversa: string, esperado?: string) {
  try { log(`conversa ${conversa}: ${await atender(conversa, depsAgente(conversa), esperado)}`); }
  catch (e) { log(`conversa ${conversa} falhou: ${(e as Error).message}`); }   // a trava expira em 5 min; o tick tenta de novo
}

// §220: link de validação pelo chip. Erro de um envio não derruba os outros; o banco limita a 20 por tick.
async function enviarValidacoes() {
  const chip = env("WA_CHIP_PHONE_ID");
  if (!chip) return;
  const itens = await rpc<ItemValidacao[]>("validacao_pendentes");
  await enviarTodos(itens, async (it) => {
    const r = await fetch(`${GRAPH}/${chip}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${env("WA_TOKEN")}`, "Content-Type": "application/json" },
      body: JSON.stringify(corpoModelo(it)), signal: AbortSignal.timeout(15000),
    });
    return lerResposta(r.status, await r.json().catch(() => null));
  }, async (id, res) => { await rpc("validacao_marcar", { p_id: id, p_wamid: res.wamid, p_erro: res.erro }); }, log);
}

async function tick() {
  const agente = (async () => {
    const t = await rpc<{ pendentes: string[] }>("wa_tick");
    await Promise.all((t.pendentes ?? []).map((c) => atenderSeguro(c)));   // em paralelo: 5 em série estourariam o limite de tempo da função
  })().catch((e) => log(`tick agente: ${(e as Error).message}`));
  const validacao = enviarValidacoes().catch((e) => log(`tick validação: ${(e as Error).message}`));
  const retomadas = (async () => {   // §228: follow-up de quem parou de responder (o banco limita a 3 por tick)
    const itens = await rpc<{ id: string; n: number }[]>("wa_followup_pendentes");
    await Promise.all((itens ?? []).map(async (it) => {
      try { log(`retomada ${it.id} (${it.n}): ${await seguir(it.id, depsAgente(it.id), it.n)}`); }
      catch (e) { log(`retomada ${it.id} falhou: ${(e as Error).message}`); }
    }));
  })().catch((e) => log(`tick retomada: ${(e as Error).message}`));
  await Promise.all([agente, validacao, retomadas]);
}

async function limpar() {
  const caminhos = await rpc<string[]>("wa_limpar_lista");
  for (let i = 0; i < caminhos.length; i += 100) {
    const r = await sb.storage.from(BUCKET).remove(caminhos.slice(i, i + 100));
    if (r.error) throw new Error("apagar mídias antigas");
  }
  log(`limpeza: ${caminhos.length} arquivos, ${await rpc<number>("wa_limpar")} mensagens`);
}

Deno.serve(async (req) => {
  try {
    if (req.method === "GET") {
      const ch = verificacao(new URL(req.url).searchParams, env("WA_VERIFY_TOKEN"));
      return ch === null ? new Response("proibido", { status: 403 }) : new Response(ch, { status: 200 });
    }
    if (req.method !== "POST") return new Response("use POST", { status: 405 });

    const segredoCron = req.headers.get("x-cron-secret");
    if (segredoCron !== null) {
      if (!(await rpc<boolean>("wa_cron_confere", { p_token: segredoCron }))) return new Response("não autorizado", { status: 401 });
      const { acao } = await req.json().catch(() => ({})) as { acao?: string };
      const fazer = (p: Promise<unknown>) => typeof EdgeRuntime !== "undefined" ? EdgeRuntime.waitUntil(p) : p;
      if (acao === "tick") await fazer(tick());   // responde 200 na hora; o pg_net desiste em 5 s
      else if (acao === "limpar") await limpar();
      else return new Response("ação desconhecida", { status: 400 });
      return new Response("ok");
    }

    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!(await assinaturaValida(bytes, req.headers.get("x-hub-signature-256"), env("WA_APP_SECRET")))) {
      log("assinatura inválida (401)");
      return new Response("assinatura inválida", { status: 401 });
    }
    let corpo: unknown = null;
    try { corpo = JSON.parse(new TextDecoder().decode(bytes)); } catch { /* corpo inválido: nenhum evento */ }
    const linhas: Record<string, unknown>[] = [];
    // §220: o que chega no chip nunca vai para o agente — só status e resposta do cliente ao link de validação
    const chip = env("WA_CHIP_PHONE_ID");
    const doChip = (x: { numero_id: string | null }) => ehDoChip(x.numero_id, chip, env("WA_PHONE_ID"));
    const eventos = lerPayload(corpo);
    const status = lerStatus(corpo), sts = status.filter(doChip);
    if (sts.length) await rpc("validacao_status", { p_eventos: sts });
    const falhas = status.filter((x) => x.status === "failed" && !doChip(x));   // §239: a Meta aceitou o envio e depois não entregou
    if (falhas.length) {
      log(`não entregue: ${falhas.map((x) => x.erro ?? "sem código").join(", ")}`);
      const marcar = () => rpc<number>("wa_falha_envio", { p_eventos: falhas });
      try { if (await marcar() < falhas.length) { await esperar(5000); await marcar(); } }   // o aviso pode chegar antes de o envio ser gravado
      catch (e) { log(`marcar não entregue: ${(e as Error).message}`); }   // nunca impede de receber a mensagem do cliente
    }
    for (const ev of eventos.filter((x) => doChip(x) && x.tipo === "cliente")) {
      await rpc("validacao_resposta", { p_telefone: ev.telefone, p_texto: ev.texto ?? `(${ev.formato})`, p_em: ev.em });
    }
    for (const ev of eventos.filter((x) => !doChip(x))) {
      let caminho: string | null = null, mime: string | null = ev.midia?.mime ?? null, texto: string | null | undefined = null;
      if (ev.tipo === "cliente" && ev.midia) {
        try { ({ caminho, mime, texto } = await baixarMidia(ev)); } catch (e) { log(`mídia ${ev.wamid}: ${(e as Error).message}`); }
      }
      linhas.push({ tipo: ev.tipo, wamid: ev.wamid, telefone: ev.telefone, nome_perfil: ev.nome_perfil, em: ev.em,
        formato: ev.formato, texto: ev.texto ?? texto, caminho, mime, nome_arquivo: ev.midia?.nome ?? null });
    }
    const hist = lerHistorico(corpo);   // §225
    for (const er of hist.erros) log(`histórico recusado: ${er}`);
    if (hist.linhas.length) log(`histórico: ${await rpc<number>("wa_historico_receber", { p_linhas: hist.linhas })} de ${hist.linhas.length} gravadas`);
    const novas = linhas.length ? await rpc<{ conversa_id: string; wamid: string }[]>("wa_receber", { p_eventos: linhas }) : [];
    if (novas.length) {
      const trabalho = (async () => {
        await esperar(ESPERA_RAJADA_MS);
        for (const n of novas) await atenderSeguro(n.conversa_id, n.wamid);
      })();
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(trabalho); else await trabalho;
    }
    return new Response("ok");   // 200 só depois de gravar: falha antes disso = a Meta reenvia
  } catch (e) {
    log(`falha (500): ${(e as Error).message}`);
    return new Response("falha temporária", { status: 500 });
  }
});
