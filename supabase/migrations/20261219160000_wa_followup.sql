-- §228 (19/12/2026, pedido do Rafael): follow-up do agente. Quem parou de responder no meio da conversa recebe uma retomada
-- gentil (pergunta, sem cobrar). Regras:
--   * só conversa "em_andamento" (pronto e precisa_humano ficam com os consultores) e a última mensagem é do agente;
--   * só dentro da janela de 24 h da Meta (23 h de folga): fora dela, texto livre não sai sem modelo aprovado;
--   * retomada 2 h depois da última mensagem do agente, e só se ela for uma pergunta (tem "?"): despedida não retoma;
--   * §228.1 (19/12, Rafael viu retomada repetida): no máximo 1 retomada por conversa a cada 24 h (followup_em), mesmo que
--     o cliente responda no meio ("Agora não", "Ok" zeravam a contagem antiga e a despedida do agente disparava outra);
--   * só com o agente ligado, fora do expediente dos consultores e das 9h às 20h30 (horário de SP);
--   * respeita pausa do painel, silêncio pós-consultor, trava e falha recente (mesmas regras do wa_tick);
--   * no máximo 3 por tick (1 min). A função já conta a retomada (se o envio falhar, aquela vez se perde, não repete em laço).
begin;

alter table public.wa_conversas add column if not exists followups integer not null default 0;
alter table public.wa_conversas add column if not exists followup_ref timestamptz;
alter table public.wa_conversas add column if not exists followup_em timestamptz;   -- §228.1

create or replace function public.wa_followup_pendentes()
returns jsonb language plpgsql security definer set search_path = public as $$
declare cfg jsonb := coalesce((select valor::jsonb from public.config where chave = 'wa_agente'), '{}'::jsonb);
  l time := (now() at time zone 'America/Sao_Paulo')::time; v jsonb;
begin
  if coalesce(cfg ->> 'modo', 'desligado') <> 'ligado' or public.wa_no_expediente_em(now())
     or l < time '09:00' or l >= time '20:30' then
    return '[]'::jsonb;
  end if;
  with alvo as (
    select c.id, c.ultimo_cliente_em
      from public.wa_conversas c
      cross join lateral (select m.autor, m.texto, m.em from public.wa_mensagens m
                           where m.conversa_id = c.id and m.formato <> 'aviso' order by m.id desc limit 1) u
     where c.estado = 'em_andamento'
       and c.ultimo_cliente_em > now() - interval '23 hours'
       and (c.followup_em is null or c.followup_em < now() - interval '24 hours')   -- §228.1: 1 retomada por conversa a cada 24 h
       and c.pausada_em is null
       and (c.silencio_ate is null or c.silencio_ate < now())
       and (c.trava_ate is null or c.trava_ate < now())
       and (c.falhou_em is null or c.falhou_em < now() - interval '10 minutes')
       and u.autor = 'agente'
       and position('?' in coalesce(u.texto, '')) > 0   -- §228.1: só retoma pergunta sem resposta; despedida não
       and u.em < now() - interval '2 hours'
     order by c.ultimo_cliente_em
     limit 3
  ), marcados as (
    update public.wa_conversas c set followups = c.followups + 1, followup_ref = c.ultimo_cliente_em, followup_em = now()
      from alvo a where c.id = a.id
    returning c.id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'n', 1)), '[]'::jsonb) into v from marcados m;
  return v;
end $$;

revoke all on function public.wa_followup_pendentes() from public, anon, authenticated;
grant execute on function public.wa_followup_pendentes() to service_role;

commit;
