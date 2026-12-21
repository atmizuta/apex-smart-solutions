-- §231 (21/12/2026, análise do fim de semana + decisões do Rafael): agente v24.
-- Retomada (follow-up):
--   * "pergunta pendente" agora é: a última mensagem do agente tem "?" OU termina em botões ("... [A] [B]"). Antes, uma
--     pergunta que terminava em ":" com botões ("Essa linha vai ser:") nunca era retomada;
--   * 1ª retomada como na §228.1 (2 h depois, no máximo 1 a cada 24 h);
--   * 2ª retomada só na manhã seguinte (9h30 às 11h30, fora do expediente), 12 h ou mais depois da 1ª, ainda dentro da janela
--     de 24 h da Meta; a Edge Function só manda se a ficha estiver a 1 ou 2 itens do pronto (senão a vez se perde);
--   * followup_n conta as retomadas do silêncio atual (zera quando o cliente escreve: followup_ref).
--   * "Não respondi" (formato 'silencio', ferramenta nao_responder) e conversa encerrada (estado 'encerrada') não são retomados.
-- Horário: os consultores começam às 8h30 (decisão do Rafael): o agente atende até 8h30 e passa a dizer "a partir das 8h30".
begin;

alter table public.wa_conversas add column if not exists followup_n integer not null default 0;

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
    select c.id, c.ultimo_cliente_em, c.followup_em,
           case when c.followup_ref = c.ultimo_cliente_em then c.followup_n else 0 end as n_silencio
      from public.wa_conversas c
      cross join lateral (select m.autor, m.texto, m.em from public.wa_mensagens m
                           where m.conversa_id = c.id and m.formato <> 'aviso' order by m.id desc limit 1) u
     where c.estado = 'em_andamento'
       and c.ultimo_cliente_em > now() - interval '23 hours'
       and c.pausada_em is null
       and (c.silencio_ate is null or c.silencio_ate < now())
       and (c.trava_ate is null or c.trava_ate < now())
       and (c.falhou_em is null or c.falhou_em < now() - interval '10 minutes')
       and u.autor = 'agente'
       and (position('?' in coalesce(u.texto, '')) > 0 or coalesce(u.texto, '') ~ '\]\s*$')
       and u.em < now() - interval '2 hours'
  ), escolhidos as (
    select a.id, a.n_silencio + 1 as n from alvo a
     where (a.n_silencio = 0 and (a.followup_em is null or a.followup_em < now() - interval '24 hours'))
        or (a.n_silencio = 1 and a.followup_em < now() - interval '12 hours' and l between time '09:30' and time '11:30')
     order by a.ultimo_cliente_em
     limit 3
  ), marcados as (
    update public.wa_conversas c set followups = c.followups + 1, followup_n = e.n, followup_ref = c.ultimo_cliente_em, followup_em = now()
      from escolhidos e where c.id = e.id
    returning c.id, c.followup_n
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'n', m.followup_n)), '[]'::jsonb) into v from marcados m;
  return v;
end $$;

revoke all on function public.wa_followup_pendentes() from public, anon, authenticated;
grant execute on function public.wa_followup_pendentes() to service_role;

-- consultores a partir das 8h30 (primeira janela do expediente do agente)
update public.config set valor = jsonb_set(valor::jsonb, '{expediente,janelas,0,0}', '"08:30"')::text
 where chave = 'wa_agente' and valor::jsonb #>> '{expediente,janelas,0,0}' = '08:00';

commit;
