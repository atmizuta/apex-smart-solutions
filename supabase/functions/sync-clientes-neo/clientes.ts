// Funções puras da sync-clientes-neo (§181). Sem rede, testadas em clientes.test.ts.
// shortcut: ocultarToken/erroSeguro copiados de ../consulta-pedido-neo/consulta.ts porque o deploy pelo conector
// envia só esta pasta; juntar num _shared/ se o deploy passar a ser pela CLI.
export function ocultarToken(msg: string, token: string): string {
  if (!token) return String(msg);
  let out = String(msg).split(token).join("***");
  const cod = encodeURIComponent(token);
  if (cod !== token) out = out.split(cod).join("***");
  return out;
}
// Erro de rede (fetch) carrega a URL com o token: registra só o nome.
export function erroSeguro(e: unknown, token: string): string {
  const nome = (e as Error)?.name;
  if (nome === "TypeError" || nome === "TimeoutError" || nome === "AbortError") return `Falha de rede: ${nome}`;
  return ocultarToken(String((e as Error)?.message ?? e), token).slice(0, 500);
}

type Obj = Record<string, unknown>;
const o = (v: unknown): Obj => (v && typeof v === "object" ? v as Obj : {});
const txt = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v));
const dig = (v: unknown): string => String(v ?? "").replace(/\D/g, "");

export type Cliente = {
  cnpj: string; neo_cliente_id: number | null; nome: string | null; cidade: string | null; uf: string | null;
  tags: string | null; classificacao: string | null; atualizado_neo_em: string | null;
  responsaveis: { estrutura_usuario_id: number | null; nome: string | null; equipe: string | null; ativo: boolean }[];
  telefones: Telefone[];
};
export type Telefone = {
  telefone: string; origem: "contato" | "pessoa"; tipo: string | null; nome: string | null; papel: string | null;
  whats: boolean | null; verificado: string | null;
};
// Só número de telefone (10 a 13 dígitos, sem e-mail); repetido no mesmo cliente entra uma vez (o 1º ganha).
function telefones(c: Obj): Telefone[] {
  const out: Telefone[] = [], vistos = new Set<string>();
  const add = (v: unknown, t: Omit<Telefone, "telefone">) => {
    const s = String(v ?? ""), d = dig(s);
    if (s.includes("@") || d.length < 10 || d.length > 13 || vistos.has(d)) return;
    vistos.add(d); out.push({ telefone: d, ...t });
  };
  for (const x0 of Array.isArray(c.contatos) ? c.contatos : []) {
    const x = o(x0);
    add(x.valor, { origem: "contato", tipo: txt(x.tipo), nome: null, papel: null,
      whats: typeof x.temWhats === "boolean" ? x.temWhats : null, verificado: txt(x.verificado) });
  }
  for (const x0 of Array.isArray(c.pessoas) ? c.pessoas : []) {
    const x = o(x0), base = { origem: "pessoa" as const, nome: txt(x.nome), papel: txt(x.papel), whats: null, verificado: null };
    add(x.celular, { ...base, tipo: "celular" });
    add(x.telefone2, { ...base, tipo: "telefone2" });
  }
  return out;
}
// Recorte: das pessoas só nome/papel/telefones; CPF, RG, e-mail, nascimento, endereço, IE, observação,
// vencimentos e login NUNCA passam daqui.
export function recortar(j: unknown): { dados: Cliente[]; nao_encontrados: string[] } | null {
  const r = o(j);
  if (!Array.isArray(r.dados)) return null;
  return {
    dados: r.dados.map((c0) => {
      const c = o(c0);
      return {
        cnpj: dig(c.cpfCnpj), neo_cliente_id: num(c.id), nome: txt(c.nome), cidade: txt(c.cidade), uf: txt(c.estado),
        tags: txt(c.tags), classificacao: txt(c.classificacao), atualizado_neo_em: txt(c.dataHoraAtualizacao),
        responsaveis: (Array.isArray(c.responsaveis) ? c.responsaveis : []).map((x0) => {
          const x = o(x0);
          return { estrutura_usuario_id: num(x.estruturaUsuarioId), nome: txt(x.nome), equipe: txt(x.equipeNome), ativo: x.ativo !== false };
        }),
        telefones: telefones(c),
      };
    }),
    nao_encontrados: (Array.isArray(r.cnpjsNaoEncontradosOuNaoAutorizados) ? r.cnpjsNaoEncontradosOuNaoAutorizados : []).map(dig),
  };
}
// Só código em caixa alta (ex.: LIMITE_API): o corpo pode trazer dado do cliente.
export function codigoErro(corpo: string): string | null {
  try {
    const c = txt(o(JSON.parse(corpo)).codigo);
    return c && /^[A-Z0-9_]{1,60}$/.test(c) ? c : null;
  } catch { return null; }
}
export function segundos(h: string | null): number | null {
  if (h === null || h.trim() === "") return null;
  const n = Number(h);
  return Number.isFinite(n) && n >= 0 ? Math.ceil(n) : null;
}
// O log leva só status e código: o corpo pode ter dado do cliente.
export function textoErro(status: number, codigo: string | null, retry: string | null): string {
  const s = segundos(retry);
  return `HTTP ${status}${codigo ? " " + codigo : ""}${s !== null ? ` (Retry-After ${s}s)` : ""}`;
}
