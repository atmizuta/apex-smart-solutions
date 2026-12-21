// Edge Function wa-enviar (§226.2): o gestor responde o cliente pela aba WhatsApp do painel.
// A permissão (só admin/supervisor) e a janela de 24 h da Meta ficam no banco (wa_painel_preparar_envio), chamado com o
// JWT de quem está no painel. O token do WhatsApp fica só aqui (secret WA_TOKEN). Publicar com verify_jwt=true.
// Logs: só códigos, nunca telefone nem texto (repo e logs públicos).
import { createClient } from "npm:@supabase/supabase-js@2";

const GRAPH = "https://graph.facebook.com/v23.0";
const env = (k: string) => Deno.env.get(k) ?? "";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (status: number, corpo: Record<string, unknown>) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { ok: false, erro: "use_post" });
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth) return json(401, { ok: false, erro: "nao_autenticado" });
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: auth } }, auth: { persistSession: false },
  });
  const { conversa, texto } = await req.json().catch(() => ({})) as { conversa?: string; texto?: string };
  const t = String(texto ?? "").trim();
  if (!conversa || !t || t.length > 4000) return json(400, { ok: false, erro: "entrada_invalida" });

  const p = await sb.rpc("wa_painel_preparar_envio", { p_conversa: conversa });
  if (p.error) return json(p.error.code === "42501" ? 403 : 404, { ok: false, erro: p.error.code === "42501" ? "sem_permissao" : "conversa" });
  const d = p.data as { telefone: string; janela_ok: boolean };
  if (!d.janela_ok) return json(409, { ok: false, erro: "janela_fechada" });

  const r = await fetch(`${GRAPH}/${env("WA_PHONE_ID")}/messages`, {
    method: "POST", headers: { Authorization: `Bearer ${env("WA_TOKEN")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: d.telefone, type: "text", text: { body: t } }),
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  const j = r ? await r.json().catch(() => null) as { messages?: { id?: string }[]; error?: { code?: unknown } } | null : null;
  const wamid = j?.messages?.[0]?.id;
  if (!r || !r.ok || !wamid) {
    console.log(`wa-enviar: graph ${r?.status ?? "rede"} ${j?.error?.code ?? ""}`);
    return json(502, { ok: false, erro: "envio", codigo: j?.error?.code ?? r?.status ?? "rede" });
  }
  const g = await sb.rpc("wa_painel_registrar_envio", { p_conversa: conversa, p_wamid: wamid, p_texto: t });
  if (g.error) console.log(`wa-enviar: registrar ${g.error.code}`);   // a mensagem saiu; só o registro falhou
  return json(200, { ok: true, wamid, registrado: !g.error });
});
