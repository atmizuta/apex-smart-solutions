-- Pontuação do vendedor: a escala da venda bruta deixa de ser marcada à mão e passa a vir do Meus leads.
-- "No lead" no mês = recebeu lead pelo Meus leads no mês (distribuição automática ou pegou) OU, no mês atual, está com a chave "pode pegar" ligada.
-- No lead usa a escala "lead"; quem está fora do lead usa a escala "mailing portabilidade". Redistribuição feita pelo gestor não conta.
-- Remove a marcação manual criada no mesmo dia (tabela vazia, sem uso em produção).
begin;

drop function if exists public.pontuacao_mailing_definir(bigint, boolean);
drop table if exists public.pontuacao_perfil;

create or replace function public.pontuacao_mes(p_mes date default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v_hoje date := date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date;
  v_ini date := coalesce(date_trunc('month', p_mes)::date, date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date);
  v_a timestamptz; v_b timestamptz; v_res jsonb;
  v_ganho text[] := array['CONCLUIDO (NEOCRM)', 'ENTREGA (NEOCRM)', 'FATURAMENTO (NEOCRM)', 'PORTABILIDADE EM ANDAMENTO (NEOCRM)', 'VALIDAÇÃO ESIM (NEOCRM)'];
  v_voz text[] := array['VOZ - Novo', 'VOZ - Portabilidade', 'VOZ - Renovação', 'VOZ - TT + Renovação', 'VOZ - Tranf. Titularidade'];
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  v_a := (v_ini::timestamp at time zone 'America/Sao_Paulo');
  v_b := ((v_ini + interval '1 month')::timestamp at time zone 'America/Sao_Paulo');
  with u as (
    select c.neo_usuario_id, pr.nome, pr.operacao,
           (exists (select 1 from public.leads_distribuicao d where d.consultor_id = c.profile_id and d.tipo in ('auto', 'pegou')
                       and d.criado_em >= v_a and d.criado_em < v_b)
            or (v_ini = v_hoje and exists (select 1 from public.leads_equipe e where e.profile_id = c.profile_id and e.pode_pegar is true))) no_lead
      from public.consultor_neo c
      join public.profiles pr on pr.id = c.profile_id
     where public.portab_pode(c.neo_usuario_id)
  ), bio as (
    select distinct item_id from public.producao_etapa_historico where etapa_anterior ilike 'BIOMETRIA%' and etapa_nova ilike 'PEDIDO%'
  ), cad as (
    select p.usuario_id, coalesce(p.numero_pedido, 'i' || p.item_id) ped, bool_or(p.item_id in (select item_id from bio)) bio,
           bool_or(p.grupo = 'VOZ - Portabilidade') port, bool_or(p.grupo = 'VOZ - Novo') novo
      from public.producao_pedidos_neo p
     where p.cadastro >= v_a and p.cadastro < v_b and p.usuario_id in (select neo_usuario_id from u)
     group by 1, 2
  ), cadg as (
    select usuario_id, count(*) contratos, count(*) filter (where bio) bio, count(*) filter (where port) port, count(*) filter (where novo) novo from cad group by 1
  ), ativ as (
    select p.usuario_id,
           coalesce(sum(p.valor) filter (where p.grupo = any (v_voz)), 0) venda_bruta,
           count(distinct coalesce(p.numero_pedido, 'i' || p.item_id)) filter (where p.grupo = 'BANDA LARGA - Novo') bl
      from public.producao_pedidos_neo p
     where p.etapa = any (v_ganho) and p.usuario_id in (select neo_usuario_id from u)
       and coalesce(p.data_portabilidade, case when p.grupo ilike 'BANDA LARGA%' then p.data_instalacao end) >= v_a
       and coalesce(p.data_portabilidade, case when p.grupo ilike 'BANDA LARGA%' then p.data_instalacao end) < v_b
     group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object('neo_usuario_id', u.neo_usuario_id, 'nome', u.nome, 'operacao', u.operacao,
           'no_lead', u.no_lead, 'mailing', not u.no_lead,
           'contratos', coalesce(g.contratos, 0), 'bio', coalesce(g.bio, 0), 'port', coalesce(g.port, 0), 'novo', coalesce(g.novo, 0),
           'venda_bruta', coalesce(a.venda_bruta, 0), 'bl', coalesce(a.bl, 0)) order by u.nome), '[]'::jsonb)
    into v_res
    from u left join cadg g on g.usuario_id = u.neo_usuario_id left join ativ a on a.usuario_id = u.neo_usuario_id
   where public.portab_gestor() is false
      or coalesce(g.contratos, 0) > 0 or coalesce(a.venda_bruta, 0) > 0 or coalesce(a.bl, 0) > 0;
  return v_res;
end $$;

revoke all on function public.pontuacao_mes(date) from public, anon;
grant execute on function public.pontuacao_mes(date) to authenticated;

commit;
