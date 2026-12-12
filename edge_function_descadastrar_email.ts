// ============================================================
// Edge Function: descadastrar-email  (§201)  — PÚBLICA (verify_jwt = false)
// Link do rodapé dos e-mails em fila: ?t=<token>. Registra o e-mail em email_optout e cancela o que
// estiver pendente para ele. O token é um UUID aleatório por envio; não expõe dados do cliente.
// O Supabase serve HTML de Edge Function como texto puro; por isso a resposta é um redirecionamento
// para a página estática https://apexsmart.com.br/descadastro.html?r=ok|invalido|erro.
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGINA = "https://apexsmart.com.br/descadastro.html";

const ir = (r: string) => new Response(null, { status: 303, headers: { Location: `${PAGINA}?r=${r}` } });

Deno.serve(async (req) => {
  const token = new URL(req.url).searchParams.get("t") || "";
  if (!UUID.test(token)) return ir("invalido");
  const { data, error } = await admin.rpc("email_descadastrar", { p_token: token });
  if (error) return ir("erro");
  return ir(data ? "ok" : "invalido");
});
