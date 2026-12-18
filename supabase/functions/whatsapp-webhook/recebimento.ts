// §167: entrada do webhook da Meta (Cloud API, coexistência). Confere X-Hub-Signature-256 (HMAC-SHA256 do corpo cru
// com a chave do app) e transforma o payload em eventos simples. Sem rede: testado com node --test.
import { soDigitos } from "./telefone.ts";

export type Formato = "texto" | "imagem" | "documento" | "audio" | "outro";
export type Evento = {
  tipo: "cliente" | "eco"; wamid: string; telefone: string; nome_perfil: string | null; em: string;
  formato: Formato; texto: string | null; midia: { id: string; mime: string; nome: string | null } | null;
  numero_id: string | null;   // §218: phone_number_id que recebeu (separa o chip do 97617)
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
// v19: interactive = cliente tocou num botão ou item de lista; button = botão de modelo. Os dois viram texto (o título).
const FORMATOS: Record<string, Formato> = { text: "texto", interactive: "texto", button: "texto", image: "imagem", document: "documento", audio: "audio" };
const IGNORAR = ["reaction", "system", "unsupported", "request_welcome"];

export async function assinaturaValida(corpo: Uint8Array, cabecalho: string | null, segredo: string): Promise<boolean> {
  const m = /^sha256=([0-9a-f]{64})$/.exec((cabecalho ?? "").trim().toLowerCase());
  if (!m || !segredo) return false;
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const esperado = hex(await crypto.subtle.sign("HMAC", chave, corpo));
  let dif = 0;
  for (let i = 0; i < 64; i++) dif |= esperado.charCodeAt(i) ^ m[1].charCodeAt(i);   // comparação em tempo constante
  return dif === 0;
}

export function verificacao(q: URLSearchParams, token: string): string | null {
  return token && q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === token ? q.get("hub.challenge") : null;
}

function evento(m: Record<string, unknown>, tipo: Evento["tipo"], telefone: unknown, nome: string | null, numero: string | null): Evento | null {
  const t = String(m.type ?? "");
  if (!m.id || IGNORAR.includes(t) || !soDigitos(telefone)) return null;
  const formato = FORMATOS[t] ?? "outro";
  const md = obj(m[t]);
  const midia = formato !== "texto" && formato !== "outro" && md.id
    ? { id: String(md.id), mime: String(md.mime_type ?? ""), nome: md.filename ? String(md.filename) : null } : null;
  const it = obj(m.interactive);
  const texto = t === "interactive" ? String(obj(it.button_reply).title ?? obj(it.list_reply).title ?? "")
    : t === "button" ? String(obj(m.button).text ?? "")
    : formato === "texto" ? String(obj(m.text).body ?? "") : (md.caption ? String(md.caption) : null);
  const ts = Number(m.timestamp);
  return {
    tipo, wamid: String(m.id), telefone: soDigitos(telefone), nome_perfil: nome,
    em: new Date((Number.isFinite(ts) && ts > 0 ? ts * 1000 : Date.now())).toISOString(), formato, texto, midia, numero_id: numero,
  };
}

export function lerPayload(corpo: unknown): Evento[] {
  const out: Evento[] = [];
  for (const e of arr(obj(corpo).entry)) {
    for (const c of arr(obj(e).changes)) {
      const ch = obj(c), v = obj(ch.value);
      const numero = String(obj(v.metadata).phone_number_id ?? "") || null;
      if (ch.field === "messages") {
        const nomes = new Map(arr(v.contacts).map((x) => [soDigitos(obj(x).wa_id), String(obj(obj(x).profile).name ?? "") || null]));
        for (const m of arr(v.messages)) {
          const o = obj(m);
          const ev = evento(o, "cliente", o.from, nomes.get(soDigitos(o.from)) ?? null, numero);
          if (ev) out.push(ev);
        }
      } else if (ch.field === "smb_message_echoes") {
        for (const m of arr(v.message_echoes)) {
          const o = obj(m);
          const ev = evento(o, "eco", o.to, null, numero);
          if (ev) out.push(ev);
        }
      }
    }
  }
  return out;
}

// §225: histórico da coexistência (webhook `history`, até 180 dias do app do celular, chega UMA vez após o cadastro).
// Vai para wa_historico, só como contexto: não abre conversa nem acorda o agente. Mídia antiga fica só com a legenda.
export type Historico = { wamid: string; telefone: string; autor: "cliente" | "consultor"; formato: Formato; texto: string | null; em: string };
export function lerHistorico(corpo: unknown): { linhas: Historico[]; erros: string[] } {
  const linhas: Historico[] = [], erros: string[] = [];
  for (const e of arr(obj(corpo).entry)) {
    for (const c of arr(obj(e).changes)) {
      const ch = obj(c), v = obj(ch.value);
      if (ch.field !== "history") continue;
      const negocio = soDigitos(obj(v.metadata).display_phone_number);
      for (const h of arr(v.history)) {
        for (const er of arr(obj(h).errors)) erros.push(`${obj(er).code ?? "?"} ${obj(er).title ?? obj(er).message ?? ""}`.trim());
        for (const t of arr(obj(h).threads)) {
          const th = obj(t), cliente = soDigitos(th.id ?? obj(th.context).wa_id);
          for (const m of arr(th.messages)) {
            const o = obj(m), doNegocio = !!negocio && soDigitos(o.from) === negocio;
            const ev = evento(o, doNegocio ? "eco" : "cliente", doNegocio ? (cliente || o.to) : (soDigitos(o.from) || cliente), null, null);
            if (ev) linhas.push({ wamid: ev.wamid, telefone: ev.telefone, autor: doNegocio ? "consultor" : "cliente", formato: ev.formato, texto: ev.texto, em: ev.em });
          }
        }
      }
    }
  }
  return { linhas, erros };
}

export type Status = { wamid: string; status: string; em: string; erro: string | null; numero_id: string | null };

// §218: retornos de envio (sent/delivered/read/failed) — usados só para o chip
export function lerStatus(corpo: unknown): Status[] {
  const out: Status[] = [];
  for (const e of arr(obj(corpo).entry)) {
    for (const c of arr(obj(e).changes)) {
      const ch = obj(c), v = obj(ch.value);
      if (ch.field !== "messages") continue;
      const numero = String(obj(v.metadata).phone_number_id ?? "") || null;
      for (const s of arr(v.statuses)) {
        const o = obj(s), ts = Number(o.timestamp), er = obj(arr(o.errors)[0]);
        if (!o.id || !o.status) continue;
        out.push({ wamid: String(o.id), status: String(o.status),
          em: new Date(Number.isFinite(ts) && ts > 0 ? ts * 1000 : Date.now()).toISOString(),
          erro: er.code != null ? String(er.code) : null, numero_id: numero });
      }
    }
  }
  return out;
}
