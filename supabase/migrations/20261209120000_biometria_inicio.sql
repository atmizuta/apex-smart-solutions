-- §198 (08/12/2026): Biometria na tela inicial. Só leitura. Regra = biometria_conversao_mes (contratos cadastrados no
-- mês que passaram de BIOMETRIA para PEDIDO ÷ contratos do mês). Consultor recebe só os números dele + a média do
-- time (sem nomes); gestor (admin; supervisor só da operação dele) recebe a equipe. p_fora = §189 (fora do Dashboard).
create or replace function public.biometria_inicio(p_fora bigint[] default '{}')
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_role text; v_op text; v_neo bigint; v_gestor boolean;
  v_ini date := date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date;
  v_a timestamptz; v_b timestamptz; v_res jsonb; v_fora bigint[];
begin
  if v_uid is null then raise exception 'não autenticado' using errcode = '42501'; end if;
  select role, operacao into v_role, v_op from public.profiles where id = v_uid;
  v_gestor := coalesce(v_role in ('admin', 'supervisor'), false);
  if not v_gestor and v_role is distinct from 'consultor' then raise exception 'sem acesso' using errcode = '42501'; end if;
  select c.neo_usuario_id into v_neo from public.consultor_neo c where c.profile_id = v_uid limit 1;
  v_a := v_ini::timestamp at time zone 'America/Sao_Paulo';
  v_b := (v_ini + interval '1 month')::timestamp at time zone 'America/Sao_Paulo';
  -- Consultor NÃO escolhe quem sai da média: com p_fora livre, chamar com [] e com [X] revelaria os números do colega X.
  -- Para ele vale a lista fixa da §189 (mesma de NEO_IDS_FORA_DO_DASHBOARD no painel; mudou lá, mudar aqui).
  v_fora := case when v_gestor then coalesce(p_fora, '{}'::bigint[]) else array[103427, 103790, 103489]::bigint[] end;

  with u as (
    select c.neo_usuario_id, pr.nome
      from public.consultor_neo c join public.profiles pr on pr.id = c.profile_id
     where pr.role = 'consultor' and not (c.neo_usuario_id = any(v_fora))
       and (v_role = 'admin' or pr.operacao is not distinct from v_op)
  ), okx as (
    select distinct item_id from public.producao_etapa_historico where etapa_anterior ilike 'BIOMETRIA%' and etapa_nova ilike 'PEDIDO%'
  ), perdx as (
    select distinct item_id from public.producao_etapa_historico
     where etapa_anterior ilike 'BIOMETRIA%' and (etapa_nova ilike 'VENDA PERDIDA%' or etapa_nova ilike 'DEVOLVIDO%')
  ), c as (
    select p.usuario_id, coalesce(p.numero_pedido, 'i' || p.item_id) ped, max(p.cliente) cliente, min(p.cadastro) cadastro,
           bool_or(p.item_id in (select item_id from okx)) ok, bool_or(p.item_id in (select item_id from perdx)) perd,
           bool_or(p.etapa ilike 'BIOMETRIA%') parado
      from public.producao_pedidos_neo p
     where p.cadastro >= v_a and p.cadastro < v_b
       and (p.usuario_id in (select neo_usuario_id from u) or p.usuario_id = v_neo)
     group by 1, 2
  ), g as (
    select usuario_id, count(*) contratos, count(*) filter (where ok) ok, count(*) filter (where perd and not ok) perdeu,
           count(*) filter (where parado and not ok) parado
      from c group by 1
  ), par as (
    select c.usuario_id, c.ped, c.cliente,
           coalesce((select max(h.em) from public.producao_etapa_historico h
                      where h.numero_pedido = c.ped and h.etapa_nova ilike 'BIOMETRIA%'), c.cadastro) entrou
      from c where c.parado and not c.ok
  ), ent as (
    select numero_pedido, min(em) entrou from public.producao_etapa_historico
     where etapa_nova ilike 'BIOMETRIA%' and em >= now() - interval '90 days' and em < now() - interval '3 days'
     group by 1
  ), s as (
    -- saiu = primeira saída da biometria para qualquer etapa; passou = primeira passagem para PEDIDO
    select e.entrou,
           (select min(h.em) from public.producao_etapa_historico h
             where h.numero_pedido = e.numero_pedido and h.etapa_anterior ilike 'BIOMETRIA%' and h.em >= e.entrou) saiu,
           (select min(h.em) from public.producao_etapa_historico h
             where h.numero_pedido = e.numero_pedido and h.etapa_anterior ilike 'BIOMETRIA%'
               and h.etapa_nova ilike 'PEDIDO%' and h.em >= e.entrou) passou
      from ent e
  ), fx(de_h, ate_h) as (values (0, 2), (2, 24), (24, 72), (72, null::int)), cv as (
    -- denominador: ainda em biometria no começo da faixa (não saiu antes dela); numerador: desses, os que passaram
    select fx.de_h, fx.ate_h, count(s.entrou) n, count(s.passou) passou
      from fx left join s on (s.saiu is null or s.saiu - s.entrou >= make_interval(hours => fx.de_h))
     group by 1, 2
  )
  select jsonb_build_object(
    'mes', to_char(v_ini, 'YYYY-MM'),
    'papel', case when v_gestor then 'gestor' else 'consultor' end,
    'eu', case when v_gestor or v_neo is null then null else
            (select jsonb_build_object('contratos', coalesce(sum(contratos), 0), 'ok', coalesce(sum(ok), 0),
                                       'perdeu', coalesce(sum(perdeu), 0), 'parado', coalesce(sum(parado), 0))
               from g where usuario_id = v_neo) end,
    'media', (select jsonb_build_object('contratos', coalesce(sum(contratos), 0), 'ok', coalesce(sum(ok), 0),
                       'pct', case when sum(contratos) > 0 then round(100.0 * sum(ok) / sum(contratos), 1) end)
                from g where usuario_id in (select neo_usuario_id from u)),
    'curva', (select jsonb_agg(jsonb_build_object('de_h', de_h, 'ate_h', ate_h,
                       'chance', case when n >= 30 then round(100.0 * passou / n, 1) end) order by de_h) from cv),
    'parados', case when v_gestor or v_neo is null then '[]'::jsonb else
            coalesce((select jsonb_agg(jsonb_build_object('numero_pedido', ped, 'cliente', cliente, 'entrou_em', entrou) order by entrou)
                        from par where usuario_id = v_neo), '[]'::jsonb) end,
    'equipe', case when not v_gestor then '[]'::jsonb else
            coalesce((select jsonb_agg(jsonb_build_object('neo_usuario_id', g.usuario_id, 'nome', u.nome, 'contratos', g.contratos,
                                 'ok', g.ok, 'parado', g.parado,
                                 'mais_24h', (select count(*) from par where par.usuario_id = g.usuario_id and par.entrou < now() - interval '24 hours'))
                                 order by u.nome)
                        from g join u on u.neo_usuario_id = g.usuario_id where g.contratos > 0), '[]'::jsonb) end
  ) into v_res;
  return v_res;
end $$;

revoke all on function public.biometria_inicio(bigint[]) from public, anon;
grant execute on function public.biometria_inicio(bigint[]) to authenticated;
