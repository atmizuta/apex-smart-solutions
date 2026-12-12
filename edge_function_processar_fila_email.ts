// ============================================================
// Edge Function: processar-fila-email  (§201)
// Chamada pelo pg_cron a cada 5 min. Pega da fila (RPC email_fila_reservar) só o que pode sair agora:
// seg-sex, 8h às 18h (São Paulo), até 20/h e 100/dia por consultor. Envia pelo SMTP Hostinger de cada
// consultor (user_email_config). Se a senha do e-mail falhar, pausa as campanhas daquele consultor.
// Nenhum segredo neste arquivo: usa SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY injetadas pelo Supabase.
// Mesmo que alguém chame a função sem ser o cron, os limites vêm do banco: só adianta a próxima rodada.
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.9.14";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
const PAUSA_ENTRE_ENVIOS_MS = 4000;

const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

function aplicarVariaveis(t: string, v: Record<string, string>, escapar: boolean) {
  return t.replace(/\{\{\s*(cliente|consultor|telefone)\s*\}\}/g, (_m, k) => (escapar ? esc(v[k] || "") : (v[k] || "")));
}

function montarHtml(texto: string, v: Record<string, string>, token: string) {
  // escapa o texto e, em seguida, troca as variáveis por valores também escapados
  const comVars = aplicarVariaveis(esc(texto), v, true);
  const paragrafos = comVars.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${p.replace(/\n/g, "<br>")}</p>`).join("");
  const link = `${SUPABASE_URL}/functions/v1/descadastrar-email?t=${token}`;
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1f2933;max-width:600px">
${paragrafos}
<hr style="border:0;border-top:1px solid #e3e6ea;margin:22px 0 10px">
<p style="font-size:12px;color:#6b7280;margin:0">Se não quiser mais receber nossos e-mails, <a href="${link}" style="color:#6b7280">clique aqui</a>.</p>
</div>`;
}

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
      const vars = { cliente: (it.cliente || "").trim() || "sua empresa", consultor: nomeRemetente, telefone: cfg.telefone || "" };
      const assunto = aplicarVariaveis(it.assunto, vars, false);
      try {
        await transporter.sendMail({
          from: `"${nomeRemetente}" <${cfg.email}>`,
          to: it.email,
          subject: assunto,
          html: montarHtml(it.corpo, vars, it.token),
          headers: {
            "List-Unsubscribe": `<${SUPABASE_URL}/functions/v1/descadastrar-email?t=${it.token}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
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
