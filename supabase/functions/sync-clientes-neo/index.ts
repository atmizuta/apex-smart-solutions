// Edge Function: sync-clientes-neo — §181. Consulta Cliente da Xeotech em lote, só de madrugada (pg_cron */5 2-9 UTC).
// Spec: docs/superpowers/specs/2026-11-30-consulta-cliente-neo-design.md. Publicar com verify_jwt = false (chamada pelo cron).
// Vaga, fila e lote: RPC cliente_neo_preparar (mesma trava e mesma vaga da §170).
// Token: secret NEO_EXPORT_TOKEN (Proprietário); vai na URL, então nunca entra em log nem resposta.
import { createClient } from "npm:@supabase/supabase-js@2";
import { codigoErro, erroSeguro, recortar, segundos, textoErro } from "./clientes.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
function iguais(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
type Prep = { ok?: boolean; motivo?: string; espera_s?: number; log_id?: number; cnpjs?: string[] };

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false, erro: "Método não permitido." }, 405);
  const cronSecret = Deno.env.get("SYNC_CRON_SECRET") ?? "";
  if (!cronSecret || !iguais(req.headers.get("x-cron-secret") ?? "", cronSecret)) return json({ ok: false, erro: "Não autorizado." }, 401);

  // Sem token não se abre log nem vaga: confere antes de preparar o lote.
  const token = Deno.env.get("NEO_EXPORT_TOKEN") ?? "";
  if (!token) return json({ ok: false, erro: "Secret NEO_EXPORT_TOKEN ausente." }, 500);

  const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", { auth: { persistSession: false } });
  const { data, error } = await admin.rpc("cliente_neo_preparar");
  if (error) return json({ ok: false, erro: "preparar: " + error.message }, 500);
  const p = (data ?? {}) as Prep;
  if (!p.ok) return json({ ok: false, motivo: p.motivo, espera_s: p.espera_s });

  const cnpjs = p.cnpjs ?? [];
  // Nunca lança: se o registro da falha não couber, a vaga trata o log aberto como 100 s.
  const falhou = async (http: number | null, codigo: string | null, retry: number | null, erro: string) => {
    try {
      await admin.rpc("cliente_neo_falhou", { p_log_id: p.log_id, p_cnpjs: cnpjs, p_http: http, p_codigo: codigo, p_retry_after_s: retry, p_erro: erro });
    } catch { /* log já fica com terminou_em nulo */ }
  };
  try {
    const resp = await fetch(`https://api.xeotech.com.br/api/v1/clientes/consulta/${encodeURIComponent(token)}`, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ cnpjs }), signal: AbortSignal.timeout(30_000),
    });
    const texto = await resp.text();
    const retry = resp.headers.get("Retry-After");
    if (!resp.ok) {
      const codigo = codigoErro(texto);
      await falhou(resp.status, codigo, segundos(retry), textoErro(resp.status, codigo, retry));
      return json({ ok: false, http: resp.status, codigo });
    }
    let j: unknown;
    try { j = JSON.parse(texto); } catch {
      await falhou(resp.status, null, null, textoErro(resp.status, null, null) + " resposta não é JSON");
      return json({ ok: false, http: resp.status, erro: "Resposta não é JSON." });
    }
    const r = recortar(j);
    if (!r) {
      const codigo = codigoErro(texto);
      await falhou(resp.status, codigo, null, textoErro(resp.status, codigo, null) + " sem a lista dados");
      return json({ ok: false, http: resp.status, erro: "Resposta sem a lista dados." });
    }
    const { data: salvo, error: eSalvar } = await admin.rpc("cliente_neo_salvar", {
      p_log_id: p.log_id, p_cnpjs: cnpjs, p_dados: r.dados, p_nao_encontrados: r.nao_encontrados,
    });
    if (eSalvar) throw new Error("Erro ao gravar: " + eSalvar.message);
    return json({ ok: true, lote: cnpjs.length, ...(salvo as Record<string, unknown>) });
  } catch (e) {
    await falhou(null, null, null, erroSeguro(e, token));
    return json({ ok: false, erro: erroSeguro(e, token) });
  }
});
