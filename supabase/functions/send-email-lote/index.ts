// ============================================================
// Edge Function: send-email-lote
// ------------------------------------------------------------
// Dispara e-mails (até 10 destinatários por chamada) com as credenciais SMTP que o
// PRÓPRIO consultor logado conectou em "Configurações" (tabela user_email_config).
// O envio acontece aqui, no servidor, para nunca expor a senha no navegador.
//
// 1. Confere o JWT de quem chamou e descobre o user_id.
// 2. Busca a linha desse user_id em user_email_config.
// 3. Para cada destinatário, troca {{cliente}} no assunto e no corpo e envia pelo SMTP
//    Hostinger (465, TLS).
// 4. Devolve o resultado (ok/erro) de cada destinatário.
//
// 29/09/2026: denomailer -> nodemailer (o encoder quoted-printable do denomailer deixava
// "=20" soltos no corpo).
// §214 (15/12/2026): campo opcional `textoPuro`. Quando vem, o e-mail sai só em texto puro
// (sem HTML), igual ao envio da fila de Renovação; é o "Enviar teste" da campanha. Sem ele,
// continua como antes (corpoHtml), para o e-mail em lote da aba de propostas.
// ============================================================

import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.9.14";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MAX_DESTINATARIOS = 10;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // ---- 1) confere quem está chamando ----
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Sessão inválida — faça login novamente." }, 401);
    const callerClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await callerClient.auth.getUser();
    if (userErr || !userData?.user) return json({ error: "Sessão inválida — faça login novamente." }, 401);
    const userId = userData.user.id;

    // ---- 2) valida o corpo da requisição ----
    const { destinatarios, assunto, corpoHtml, textoPuro, nomeConsultor } = await req.json();
    if (!Array.isArray(destinatarios) || destinatarios.length === 0) {
      return json({ error: "Nenhum destinatário informado." }, 400);
    }
    if (destinatarios.length > MAX_DESTINATARIOS) {
      return json({ error: `No máximo ${MAX_DESTINATARIOS} destinatários por envio.` }, 400);
    }
    if (!assunto || !(corpoHtml || textoPuro)) {
      return json({ error: "Assunto e corpo do e-mail são obrigatórios." }, 400);
    }
    for (const d of destinatarios) {
      if (!d || typeof d.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) {
        return json({ error: `E-mail inválido: ${d && d.email}` }, 400);
      }
    }

    // ---- 3) busca a config SMTP do usuário logado ----
    const { data: config, error: cfgErr } = await admin
      .from("user_email_config")
      .select("email, smtp_pass, smtp_host, smtp_port, nome_exibicao, ativo")
      .eq("user_id", userId)
      .maybeSingle();
    if (cfgErr) return json({ error: "Erro ao buscar sua configuração de e-mail: " + cfgErr.message }, 500);
    if (!config || config.ativo === false) {
      return json({ error: "Você ainda não conectou seu e-mail em Configurações." }, 400);
    }

    // ---- 4) envia um a um, substituindo {{cliente}} por destinatário ----
    const transporter = nodemailer.createTransport({
      host: config.smtp_host || "smtp.hostinger.com",
      port: config.smtp_port || 465,
      secure: true, // porta 465 = SSL/TLS direto
      auth: { user: config.email, pass: config.smtp_pass },
    });

    const nomeRemetente = config.nome_exibicao || nomeConsultor || "Apex Smart Solutions";
    const resultados: { email: string; ok: boolean; erro?: string }[] = [];
    for (const dest of destinatarios) {
      const nomeCliente = (dest.nome || "").trim() || "sua empresa";
      const assuntoFinal = assunto.replace(/\{\{cliente\}\}/g, nomeCliente);
      const conteudo = textoPuro
        ? { text: String(textoPuro).replace(/\{\{cliente\}\}/g, nomeCliente) }
        : { html: String(corpoHtml).replace(/\{\{cliente\}\}/g, nomeCliente) };
      try {
        await transporter.sendMail({
          from: `"${nomeRemetente}" <${config.email}>`,
          to: dest.email,
          subject: assuntoFinal,
          ...conteudo,
        });
        resultados.push({ email: dest.email, ok: true });
      } catch (e) {
        resultados.push({ email: dest.email, ok: false, erro: (e as Error).message });
      }
    }
    try { transporter.close(); } catch (_e) { /* sem problema se já fechou sozinho */ }

    return json({ resultados }, 200);
  } catch (e) {
    return json({ error: "Erro inesperado: " + (e as Error).message }, 500);
  }
});

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
