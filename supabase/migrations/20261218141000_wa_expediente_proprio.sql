-- §225: expediente próprio do agente (config wa_agente.expediente), separado da distribuição de leads (§146).
-- 18/12: consultores 8h–16h12 seg–sex até fevereiro, com almoço 13h–14h atendido pelo agente.
create or replace function public.wa_no_expediente_em(p_ts timestamptz default now())
 returns boolean language plpgsql stable security definer set search_path to 'public'
as $function$
declare e jsonb := (select valor::jsonb -> 'expediente' from public.config where chave = 'wa_agente');
  l timestamp := p_ts at time zone 'America/Sao_Paulo';
begin
  if e is null then return public.leads_dist_no_expediente(p_ts); end if;
  if not exists (select 1 from jsonb_array_elements_text(coalesce(e -> 'dias', '[]'::jsonb)) d where d::int = extract(isodow from l)::int) then
    return false;
  end if;
  return exists (select 1 from jsonb_array_elements(coalesce(e -> 'janelas', '[]'::jsonb)) j
                  where l::time >= (j ->> 0)::time and l::time < (j ->> 1)::time);
end $function$;
revoke execute on function public.wa_no_expediente_em(timestamptz) from public, anon, authenticated;
grant execute on function public.wa_no_expediente_em(timestamptz) to service_role;

update public.config set valor = (valor::jsonb || '{"expediente":{"dias":[1,2,3,4,5],"janelas":[["08:00","13:00"],["14:00","16:12"]]}}'::jsonb)::text
 where chave = 'wa_agente';

-- as 5 funções do agente passam a ler o expediente próprio (troca da chamada no texto da função em produção)
do $t$
declare f text; d text;
begin
  foreach f in array array['wa_contexto','wa_receber','wa_tick','wa_proximo_expediente','wa_no_expediente'] loop
    select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = f;
    if position('leads_dist_no_expediente(' in d) > 0 then execute replace(d, 'leads_dist_no_expediente(', 'wa_no_expediente_em('); end if;
  end loop;
end $t$;

-- §225 (18/12, pedido do Rafael): em ensaio o agente responde os números de teste a qualquer hora. Só a checagem do
-- "agora" (p_ts <= now(): agora e o que já passou) ignora o expediente; horários futuros seguem a regra (texto do próximo atendimento).
create or replace function public.wa_no_expediente_em(p_ts timestamptz default now())
 returns boolean language plpgsql stable security definer set search_path to 'public'
as $function$
declare cfg jsonb := coalesce((select valor::jsonb from public.config where chave = 'wa_agente'), '{}'::jsonb);
  e jsonb := cfg -> 'expediente'; l timestamp := p_ts at time zone 'America/Sao_Paulo';
begin
  if cfg ->> 'modo' = 'ensaio' and p_ts <= now() then return false; end if;
  if e is null then return public.leads_dist_no_expediente(p_ts); end if;
  if not exists (select 1 from jsonb_array_elements_text(coalesce(e -> 'dias', '[]'::jsonb)) d where d::int = extract(isodow from l)::int) then
    return false;
  end if;
  return exists (select 1 from jsonb_array_elements(coalesce(e -> 'janelas', '[]'::jsonb)) j
                  where l::time >= (j ->> 0)::time and l::time < (j ->> 1)::time);
end $function$;
