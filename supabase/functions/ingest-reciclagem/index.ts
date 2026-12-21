// Edge Function: ingest-reciclagem — reciclagem do mailing do discador (§231). Chamada só pelo robô
// (header x-robo-token = o MESMO secret INGEST_DISCADOR_TOKEN do ingest-discador); por isso roda sem JWT.
// Publicar: npx supabase functions deploy ingest-reciclagem --project-ref mdgfboijyqfkggcrhptn --no-verify-jwt --use-api
import { createClient } from "npm:@supabase/supabase-js@2";
import { processar } from "./ingest.ts";
import type { DepsReciclagem } from "./ingest.ts";

const MAX_BYTES = 20_000;

function env(k: string): string {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`Variável de ambiente ausente: ${k}`);
  return v;
}
function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
function iguais(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function criarDeps(): DepsReciclagem {
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const falha = (ctx: string, error: { code?: string } | null) => { if (error) throw new Error(`${ctx} (código ${error.code ?? "?"})`); };
  return {
    async estado() {
      const { data, error } = await sb.rpc("discador_reciclagem_estado");
      falha("ler estado", error);
      return data;
    },
    async registrar(r) {
      const { data, error } = await sb.rpc("discador_reciclagem_registrar", {
        p_campanha: r.campanha, p_status: r.status, p_carga_ativa: r.carga_ativa, p_carga_origem: r.carga_origem,
        p_carga_nova: r.carga_nova, p_contatos: r.contatos, p_erro: r.erro, p_pedidos: r.pedidos,
      });
      falha("gravar resultado", error);
      return Number(data ?? 0);
    },
  };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);
  let esperado: string;
  try { esperado = env("INGEST_DISCADOR_TOKEN"); } catch { return json({ error: "Não autorizado" }, 401); }
  const recebido = req.headers.get("x-robo-token") ?? "";
  if (!recebido || !iguais(recebido, esperado)) return json({ error: "Não autorizado" }, 401);

  const declarado = Number(req.headers.get("content-length") ?? 0);
  if (declarado > MAX_BYTES) return json({ error: "corpo grande demais" }, 413);
  const texto = await req.text();
  if (texto.length > MAX_BYTES) return json({ error: "corpo grande demais" }, 413);
  let corpo: unknown;
  try { corpo = JSON.parse(texto); } catch { return json({ error: "JSON inválido" }, 400); }

  const r = await processar(corpo, criarDeps());
  return json(r.corpo, r.status);
});
