// Edge Function: processar-fila-email (cron a cada 5 min).
// Reserva itens da email_fila (limites na RPC email_fila_reservar) e envia pela caixa
// Hostinger de cada consultor (user_email_config).
// §214 (15/12/2026): e-mail em TEXTO PURO, sem HTML, sem link e sem List-Unsubscribe, para
// parecer mensagem pessoal e sair da aba Promoções do Gmail. Descadastro = "responder avisando"
// (a consultora clica em Bloquear no painel). A função descadastrar-email continua no ar para
// os links dos e-mails antigos.
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.9.14";
import { aplicarVariaveis, montarTexto, nomeEmpresa } from "./texto.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
const PAUSA_ENTRE_ENVIOS_MS = 4000;

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async () => {
  const { data: itens, error } = await admin.rpc("email_fila_reservar", { p_max_por_usuario: 3 });
  if (error) return new Response(JSON.stringify({ erro: error.message }), { status: 500 });
  const lista = (itens || []) as any[];
  const porUsuario = new Map<string, any[]>();
  for (const it of lista) porUsuario.set(it.user_id, [...(porUsuario.get(it.user_id) || []), it]);

  let enviados = 0, erros = 0, pausados = 0;
  for (const [userId, itensUser] of porUsuario) {
    const { data: cfg } = await admin.from("user_email_config")
      .select("email, smtp_pass, smtp_host, smtp_port, nome_exibicao, telefone, ativo").eq("user_id", userId).maybeSingle();
    if (!cfg || cfg.ativo === false) {
      await admin.from("email_fila").update({ status: "pendente", reservado_em: null }).in("id", itensUser.map((i) => i.fila_id));
      await admin.from("email_campanha").update({ status: "pausada", motivo_pausa: "e-mail Hostinger nao conectado" })
        .eq("user_id", userId).eq("status", "ativa");
      pausados++;
      continue;
    }
    const transporter = nodemailer.createTransport({
      host: cfg.smtp_host || "smtp.hostinger.com", port: cfg.smtp_port || 465, secure: true,
      auth: { user: cfg.email, pass: cfg.smtp_pass },
    });
    const nomeRemetente = cfg.nome_exibicao || "Apex Smart Solutions";
    let parar = false;
    for (const it of itensUser) {
      if (parar) {
        await admin.from("email_fila").update({ status: "pendente", reservado_em: null }).eq("id", it.fila_id);
        continue;
      }
      const vars = { cliente: nomeEmpresa(it.cliente), consultor: nomeRemetente, telefone: cfg.telefone || "" };
      const assunto = aplicarVariaveis(it.assunto, vars).replace(/\s+/g, " ");
      try {
        await transporter.sendMail({
          from: `"${nomeRemetente}" <${cfg.email}>`,
          to: it.email,
          subject: assunto,
          text: montarTexto(it.corpo, vars),
        });
        await admin.from("email_fila").update({ status: "enviado", enviado_em: new Date().toISOString() }).eq("id", it.fila_id);
        if (it.carteira_id) {
          await admin.from("renovacao_historico").insert({
            carteira_id: it.carteira_id, user_id: userId, campo: "atendimento", para: "e-mail enviado", nota: assunto,
          }).then(() => {}, () => {});
        }
        enviados++;
      } catch (e) {
        const msg = (e as Error).message || "erro";
        const code = (e as any).code || "";
        const auth = code === "EAUTH" || /535|auth/i.test(msg);
        if (auth) {
          await admin.from("email_fila").update({ status: "pendente", reservado_em: null }).eq("id", it.fila_id);
          await admin.from("email_campanha").update({ status: "pausada", motivo_pausa: "senha do e-mail recusada pelo Hostinger: atualize em Configuracoes e retome" })
            .eq("user_id", userId).eq("status", "ativa");
          pausados++; parar = true;
        } else {
          await admin.from("email_fila").update({ status: "erro", erro: msg.slice(0, 300) }).eq("id", it.fila_id);
          erros++;
        }
      }
      await espera(PAUSA_ENTRE_ENVIOS_MS);
    }
    try { transporter.close(); } catch (_e) { /* ok */ }
  }
  return new Response(JSON.stringify({ reservados: lista.length, enviados, erros, pausados }), { headers: { "Content-Type": "application/json" } });
});
