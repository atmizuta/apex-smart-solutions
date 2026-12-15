// Edge Function: bko-planilha (§211). Chamada pelo pg_cron a cada 2 min com x-cron-secret (o mesmo SYNC_CRON_SECRET).
// Lê a planilha do BKO (só leitura) e manda tudo para bko_planilha_sync, que só grava quando algo mudou (hash).
// O ID da planilha fica em config.bko_planilha ({"sheet_id": "..."}), nunca no repositório. Logs sem dado de cliente.
// Publicar: deploy_edge_function (index.ts, ler.ts, ../planilha-espelho/google.ts, ../planilha-espelho/planilha.ts), verify_jwt=false.
import { createClient } from "npm:@supabase/supabase-js@2";
import { criarSheets, obterToken } from "../planilha-espelho/google.ts";
import { montar } from "./ler.ts";

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
function iguais(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const agoraSP = () => new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
const mesSP = () => Number(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo", month: "numeric" })) - 1;

async function sha256(txt: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt)));
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  const segredo = Deno.env.get("SYNC_CRON_SECRET") ?? "";
  if (!segredo || !iguais(req.headers.get("x-cron-secret") ?? "", segredo)) return json({ error: "não autorizado" }, 401);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  try {
    const cfgRow = await sb.from("config").select("valor").eq("chave", "bko_planilha").maybeSingle();
    if (cfgRow.error) throw new Error(`ler config (código ${cfgRow.error.code ?? "?"})`);
    const sheetId = JSON.parse(cfgRow.data?.valor || "{}").sheet_id;
    if (!sheetId) throw new Error("config.bko_planilha sem sheet_id");
    const sa = JSON.parse(Deno.env.get("GOOGLE_SA_JSON") || "{}");
    if (!sa.client_email || !sa.private_key) throw new Error("secret GOOGLE_SA_JSON ausente ou inválido");
    const sheets = criarSheets(await obterToken(sa, Math.floor(Date.now() / 1000), fetch), sheetId, fetch);
    const titulos = (await sheets.guias()).map((g) => g.titulo);
    const dados = await montar(titulos, mesSP(), (t) => sheets.ler(t));
    const r = await sb.rpc("bko_planilha_sync", { p_dados: dados, p_hash: await sha256(JSON.stringify(dados)) });
    // a mensagem do Postgres diz o que falhou sem trazer valores (o detalhe com a linha fica de fora)
    if (r.error) throw new Error(`gravar (código ${r.error.code ?? "?"}): ${(r.error.message ?? "").slice(0, 160)}`);
    return json(r.data, 200);
  } catch (e) {
    // sem isto o painel ficaria parado em silêncio: o aviso aparece no BKO para admin/supervisor
    console.error("bko-planilha:", (e as Error).message);
    await sb.from("config").upsert({ chave: "bko_planilha_erro", valor: `${agoraSP()} — ${(e as Error).message}`, atualizado_em: new Date().toISOString() }, { onConflict: "chave" })
      .then(() => null, () => null);
    return json({ error: (e as Error).message }, 500);
  }
});
