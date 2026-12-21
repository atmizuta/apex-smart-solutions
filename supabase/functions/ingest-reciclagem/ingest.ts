// Regras da Edge Function ingest-reciclagem (§231). Puro: sem Supabase, testável com node --test.
export type Resultado = {
  campanha: "apex" | "campinas"; status: string; carga_ativa: string | null; carga_origem: string | null;
  carga_nova: string | null; contatos: number | null; erro: string | null; pedidos: number[];
};
export type DepsReciclagem = {
  estado(): Promise<unknown>;
  registrar(r: Resultado): Promise<number>;
};
export type Resposta = { status: number; corpo: Record<string, unknown> };

const CAMPANHAS = ["apex", "campinas"];
const STATUS = ["nao_finalizada", "ja_ativa", "parada", "sem_origem", "gerado", "retomado", "ensaio", "erro"];

// nome de carga como aparece no ProContact: texto curto de uma linha
function nomeCarga(v: unknown): string | null | undefined {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  return s.length >= 1 && s.length <= 120 && !/[\r\n\t]/.test(s) ? s : undefined;
}

export function validarResultado(c: Record<string, unknown>): Resultado | null {
  if (typeof c.campanha !== "string" || !CAMPANHAS.includes(c.campanha)) return null;
  if (typeof c.status !== "string" || !STATUS.includes(c.status)) return null;
  const ativa = nomeCarga(c.carga_ativa), origem = nomeCarga(c.carga_origem), nova = nomeCarga(c.carga_nova);
  if (ativa === undefined || origem === undefined || nova === undefined) return null;
  const contatos = c.contatos === null || c.contatos === undefined ? null : c.contatos;
  if (contatos !== null && !(typeof contatos === "number" && Number.isInteger(contatos) && contatos >= 0 && contatos <= 10_000_000)) return null;
  const pedidos = c.pedidos ?? [];
  if (!Array.isArray(pedidos) || pedidos.length > 50 || !pedidos.every((p) => typeof p === "number" && Number.isInteger(p) && p > 0)) return null;
  const erro = c.status === "erro"
    ? (typeof c.erro === "string" && c.erro.trim() ? c.erro.trim().slice(0, 300) : "A reciclagem falhou.")
    : null;
  return {
    campanha: c.campanha as Resultado["campanha"], status: c.status, carga_ativa: ativa, carga_origem: origem,
    carga_nova: nova, contatos: contatos as number | null, erro, pedidos: pedidos as number[],
  };
}

export async function processar(corpo: unknown, deps: DepsReciclagem): Promise<Resposta> {
  const c = (corpo && typeof corpo === "object" ? corpo : {}) as Record<string, unknown>;
  try {
    if (c.acao === "estado") return { status: 200, corpo: (await deps.estado()) as Record<string, unknown> };
    if (c.acao === "resultado") {
      const r = validarResultado(c);
      if (!r) return { status: 400, corpo: { error: "resultado fora do formato" } };
      return { status: 200, corpo: { ok: true, pedidos_fechados: await deps.registrar(r) } };
    }
    return { status: 400, corpo: { error: "ação desconhecida" } };
  } catch (e) {
    return { status: 500, corpo: { error: String((e as Error)?.message ?? e).slice(0, 200) } };
  }
}
