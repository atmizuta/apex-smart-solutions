-- §244: no recesso ninguém olha o painel, e o selo do WhatsApp sumia 3 dias depois da última atualização da conversa.
-- Durante o recesso e até 7 dias depois, a janela conta a partir de 3 dias antes do começo dele. Fora disso, 3 dias como antes.
create or replace function public.wa_selos()
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(jsonb_agg(jsonb_build_object('aba', c.lead_aba, 'lead_id', c.lead_id,
           'estado', public.wa_estado_visto(c.estado, c.humano_antes, c.humano_em, c.ultimo_consultor_em))), '[]'::jsonb)
    from (select distinct on (lead_aba, lead_id) * from public.wa_conversas
           where lead_id is not null
             and atualizada_em > least(now(), (select (valor::jsonb -> 'recesso' ->> 'de')::timestamptz from public.config   -- least ignora null
                  where chave = 'wa_agente' and now() >= (valor::jsonb -> 'recesso' ->> 'de')::timestamptz
                    and now() < (valor::jsonb -> 'recesso' ->> 'ate')::timestamptz + interval '7 days')) - interval '3 days'
           order by lead_aba, lead_id, criada_em desc) c
    join public.leads l on l.aba = c.lead_aba and l.id = c.lead_id
   where c.estado in ('em_andamento', 'pronto', 'precisa_humano') and l.apagado_em is null
     and (coalesce(public.get_my_role(), '') in ('admin', 'supervisor') or l.dono_id = auth.uid()
          or (l.dono_id is null and exists (select 1 from public.leads_equipe e where e.profile_id = auth.uid())))
$function$;
