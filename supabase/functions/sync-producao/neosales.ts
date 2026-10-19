import type { NeoRow } from "./mapper.ts";

export interface ConfigNeo { url: string; tokenEstrutura: string; tokenUsuario: string; painelId: string }
export interface ConfigXeo { url: string; token: string; painelId: string }

// A API declara "ISO-8859-1" (e o corpo real é mesmo latin-1). Tentamos UTF-8 estrito primeiro só
// para não corromper caso o fornecedor passe a devolver UTF-8.
export function decodificar(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

// ATENÇÃO: a API devolve erros com HTTP 200 e corpo {"erro":"...","success":false}. Se só o status
// HTTP fosse checado, um token vencido pareceria "nenhum pedido novo" e a sincronização pararia calada.
export function parseRespostaNeo(bytes: Uint8Array): NeoRow[] {
  const texto = decodificar(bytes).replace(/^﻿/, "").trim();
  if (texto === "") throw new Error("Resposta vazia da NeoSales (esperava [] ou uma lista).");
  let dados: unknown;
  try {
    dados = JSON.parse(texto);
  } catch {
    throw new Error(`Resposta da NeoSales não é JSON: ${texto.slice(0, 200)}`);
  }
  if (Array.isArray(dados)) return dados as NeoRow[];
  if (dados && typeof dados === "object" && "erro" in dados) {
    throw new Error(`NeoSales recusou a consulta: ${String((dados as { erro: unknown }).erro)}`);
  }
  throw new Error(`Resposta inesperada da NeoSales: ${texto.slice(0, 200)}`);
}

// Sem retry, de propósito: a NeoSales só aceita 1 consulta a cada ~2 min. Repetir logo depois de um timeout
// ou 5xx bateria nesse intervalo, esconderia a causa real ("Aguarde N segundos" no lugar do timeout) e
// estouraria o tempo da função. Quem "repete" é o próximo job (janela com sobreposição de 15 min).
export function criarBuscarNeo(
  cfg: ConfigNeo,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): (ini: string, fim: string) => Promise<NeoRow[]> {
  const f = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 120_000; // abaixo do limite de 150 s da função

  return async (ini, fim) => {
    const res = await f(cfg.url, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({
        tokenEstrutura: cfg.tokenEstrutura, tokenUsuario: cfg.tokenUsuario, painelId: cfg.painelId,
        dataHoraInicioCarga: ini, dataHoraFimCarga: fim, outputFormat: "json",
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`NeoSales HTTP ${res.status}`);
    return parseRespostaNeo(new Uint8Array(await res.arrayBuffer()));
  };
}

// ---------- API nova: Carga da Produção Xeotech v1 (REGRAS_NEGOCIO.md §81) ----------
// POST {url}{token} com JSON; erros com HTTP de verdade (401/403/429 + Retry-After/504); resposta UTF-8 em
// {meta, dados, totalRegistros}. Mesmas regras de janela (90 min de dia) e de intervalo (~2 min): sem retry.
// Campos que mudaram de nome ganham o apelido antigo, porque o mapper, o gatilho producao_neo_raw_sync_usuario
// e a RPC vendas_perdidas leem o raw pelos nomes da API antiga. O original fica no raw também.
const APELIDOS: [antigo: string, novo: string][] = [["numeroLinha", "nomeLinha"], ["tagPedido", "tags"], ["solicitacao", "nomeSolicitacao"]];

export function compatV1(r: NeoRow): NeoRow {
  const out: NeoRow = { ...r };
  for (const [antigo, novo] of APELIDOS) if (out[antigo] === undefined && out[novo] !== undefined) out[antigo] = out[novo];
  return out;
}

function ocultar(msg: string, token: string): string {
  if (!token) return msg;
  return msg.split(token).join("***").split(encodeURIComponent(token)).join("***");
}

function erroHttpXeo(status: number, corpo: string, retryAfter: string | null): string {
  let msg = `HTTP ${status}`;
  try {
    const j = JSON.parse(corpo);
    if (j && (j.codigo || j.mensagem)) msg += ` ${j.codigo ?? ""}: ${j.mensagem ?? ""}`.replace(/\s+:/, ":").trimEnd();
  } catch {
    const t = corpo.replace(/\s+/g, " ").trim().slice(0, 200);
    if (t) msg += ` — ${t}`;
  }
  if (retryAfter) msg += ` (Retry-After ${retryAfter}s)`;
  return msg;
}

export function criarBuscarXeo(
  cfg: ConfigXeo,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): (ini: string, fim: string) => Promise<NeoRow[]> {
  const f = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 120_000;

  return async (ini, fim) => {
    let texto: string;
    try {
      const res = await f(cfg.url + encodeURIComponent(cfg.token), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ painelId: Number(cfg.painelId), dataHoraInicioCarga: ini, dataHoraFimCarga: fim, formato: "json" }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      texto = new TextDecoder("utf-8").decode(new Uint8Array(await res.arrayBuffer())).replace(/^﻿/, "").trim();
      if (!res.ok) throw new Error(erroHttpXeo(res.status, texto, res.headers.get("Retry-After")));
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      err.message = ocultar(err.message, cfg.token);
      throw err;
    }
    if (texto === "") throw new Error("Resposta vazia da API Xeotech (esperava {meta, dados}).");
    let j: unknown;
    try {
      j = JSON.parse(texto);
    } catch {
      throw new Error(`Resposta da API Xeotech não é JSON: ${ocultar(texto.slice(0, 200), cfg.token)}`);
    }
    const dados = (j && typeof j === "object" && !Array.isArray(j)) ? (j as { dados?: unknown }).dados : undefined;
    if (!Array.isArray(dados)) throw new Error(`Resposta inesperada da API Xeotech (sem 'dados'): ${ocultar(texto.slice(0, 200), cfg.token)}`);
    return (dados as NeoRow[]).map(compatV1);
  };
}
