// §235: viabilidade de fibra pela API do portal de parceiros da Claro. Puro: a rede chega por `buscar`.
// Spec: docs/superpowers/specs/2026-12-21-viabilidade-portal-claro-design.md. O login é humano (captcha): aqui só se usa a chave.
const API = "https://api.conexaoclarobrasil.com.br";

export type Viab = { tem: boolean } | { erro: "sem_chave" | "expirou" | "captcha" | "fora_do_ar" | "cidade" };
export type Buscar = (url: string, headers: Record<string, string>) => Promise<{ status: number; corpo: unknown }>;

export const normalizarCidade = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();

const cidades = new Map<string, { codigo: string; nome: string }[]>();   // por UF; a lista do portal muda raramente

export async function consultarViabilidade(buscar: Buscar, chave: string | null, uf: string, cidade: string, cep8: string): Promise<Viab> {
  if (!chave) return { erro: "sem_chave" };
  const h = { Authorization: `Bearer ${chave}`, "X-Usuario-Canal": "AGENTE_AUTORIZADO", "g-recaptcha-response": "null",
    "x-flag-captcha": "false", Origin: "https://app.conexaoclarobrasil.com.br", Accept: "application/json" };
  const erroHttp = (r: { status: number; corpo: unknown }): Viab =>
    r.status === 401 || r.status === 403 ? { erro: "expirou" }
      : /captcha/i.test(JSON.stringify(r.corpo ?? "")) ? { erro: "captcha" } : { erro: "fora_do_ar" };
  try {
    let lista = cidades.get(uf);
    if (!lista) {
      const r = await buscar(`${API}/localizacao/api/viabilidade/cidades?uf=${uf}`, h);
      if (r.status !== 200 || !Array.isArray(r.corpo)) return erroHttp(r);
      lista = r.corpo as { codigo: string; nome: string }[];
      cidades.set(uf, lista);
    }
    const alvo = normalizarCidade(cidade);
    const c = lista.find((x) => normalizarCidade(String(x.nome)) === alvo);
    if (!c) return { erro: "cidade" };
    const r = await buscar(`${API}/vendas/api/viabilidade/endereco/net?cep=${cep8.slice(0, 5)}-${cep8.slice(5)}&cidade=${c.codigo}`, h);
    if (r.status !== 200) return erroHttp(r);
    const e = (r.corpo as { enderecos?: unknown[] } | null)?.enderecos;
    return Array.isArray(e) ? { tem: e.length > 0 } : { erro: "fora_do_ar" };
  } catch {
    return { erro: "fora_do_ar" };
  }
}
