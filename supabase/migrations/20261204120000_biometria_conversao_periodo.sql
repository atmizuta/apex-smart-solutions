-- 04/12/2026 (2): ganha p_de/p_ate (período livre, dia inclusive): com p_de preenchido vale no lugar do mês e o período anterior tem o mesmo tamanho, logo antes.
-- 04/12/2026: ganha o parâmetro p_base ('cadastro' = padrão, ou 'atualizacao'): define qual data coloca a linha do pedido no mês (cadastro ou atualização).
-- Destaque da conversão da biometria (maior ofensor de perda de venda), por vendedor, no mês escolhido + mês anterior (para a variação).
-- Contrato = número do pedido distinto cadastrado no mês. Convertido = saiu da fila Biometria para a fila Pedido; perdido na biometria = saiu da
-- Biometria para Venda perdida/Devolvido (e não converteu); em biometria agora = a etapa atual do contrato ainda é Biometria.
-- Acesso (SECURITY DEFINER): consultor só o próprio usuário Neo; admin todos; supervisor só a própria operação.
begin;

drop function if exists public.biometria_conversao_mes(date);
drop function if exists public.biometria_conversao_mes(date, text);

create or replace function public.biometria_conversao_mes(p_mes date default null, p_base text default 'cadastro', p_de date default null, p_ate date default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v_ini date := coalesce(date_trunc('month', p_mes)::date, date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date);
  v_a timestamptz; v_b timestamptz; v_pa timestamptz; v_atu boolean := lower(coalesce(p_base, 'cadastro')) = 'atualizacao'; v_role text := coalesce(public.get_my_role(), ''); v_op text; v_res jsonb;
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  select operacao into v_op from public.profiles where id = auth.uid();
  if p_de is not null then
    v_a := (p_de::timestamp at time zone 'America/Sao_Paulo');
    v_b := ((greatest(coalesce(p_ate, (now() at time zone 'America/Sao_Paulo')::date), p_de) + 1)::timestamp at time zone 'America/Sao_Paulo');
    v_pa := v_a - (v_b - v_a);
  else
    v_a := (v_ini::timestamp at time zone 'America/Sao_Paulo');
    v_b := ((v_ini + interval '1 month')::timestamp at time zone 'America/Sao_Paulo');
    v_pa := ((v_ini - interval '1 month')::timestamp at time zone 'America/Sao_Paulo');
  end if;
  with u as (
    select c.neo_usuario_id, pr.nome, pr.operacao
      from public.consultor_neo c join public.profiles pr on pr.id = c.profile_id
     where public.portab_pode(c.neo_usuario_id) and (v_role <> 'supervisor' or pr.operacao is not distinct from v_op)
  ), ok as (
    select distinct item_id from public.producao_etapa_historico where etapa_anterior ilike 'BIOMETRIA%' and etapa_nova ilike 'PEDIDO%'
  ), perd as (
    select distinct item_id from public.producao_etapa_historico
     where etapa_anterior ilike 'BIOMETRIA%' and (etapa_nova ilike 'VENDA PERDIDA%' or etapa_nova ilike 'DEVOLVIDO%')
  ), c as (
    select p.usuario_id, case when (case when v_atu then p.atualizacao else p.cadastro end) >= v_a then 'a' else 'p' end per, coalesce(p.numero_pedido, 'i' || p.item_id) ped,
           bool_or(p.item_id in (select item_id from ok)) ok, bool_or(p.item_id in (select item_id from perd)) perd, bool_or(p.etapa ilike 'BIOMETRIA%') parado
      from public.producao_pedidos_neo p
     where (case when v_atu then p.atualizacao else p.cadastro end) >= v_pa and (case when v_atu then p.atualizacao else p.cadastro end) < v_b and p.usuario_id in (select neo_usuario_id from u)
     group by 1, 2, 3
  ), g as (
    select usuario_id,
           count(*) filter (where per = 'a') contratos, count(*) filter (where per = 'a' and ok) ok,
           count(*) filter (where per = 'a' and perd and not ok) perdeu, count(*) filter (where per = 'a' and parado and not ok) parado,
           count(*) filter (where per = 'p') contratos_ant, count(*) filter (where per = 'p' and ok) ok_ant
      from c group by 1
  )
  select coalesce(jsonb_agg(jsonb_build_object('neo_usuario_id', u.neo_usuario_id, 'nome', u.nome, 'operacao', u.operacao,
           'contratos', coalesce(g.contratos, 0), 'ok', coalesce(g.ok, 0), 'perdeu', coalesce(g.perdeu, 0), 'parado', coalesce(g.parado, 0),
           'contratos_ant', coalesce(g.contratos_ant, 0), 'ok_ant', coalesce(g.ok_ant, 0)) order by u.nome), '[]'::jsonb)
    into v_res
    from u left join g on g.usuario_id = u.neo_usuario_id
   where public.portab_gestor() is false or coalesce(g.contratos, 0) > 0;
  return v_res;
end $$;

revoke all on function public.biometria_conversao_mes(date, text, date, date) from public, anon;
grant execute on function public.biometria_conversao_mes(date, text, date, date) to authenticated;

commit;
