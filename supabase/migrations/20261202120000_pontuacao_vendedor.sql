-- Pontuação do vendedor (gráfico circular na entrada do Dashboard): 4 indicadores do mês, cada um vira pontos de 0 a 10 por faixa (faixas no painel).
-- Acesso só por RPC (SECURITY DEFINER): consultor vê só o próprio usuário Neo (consultor_neo); admin/supervisor veem todos (portab_pode).
-- Bases (mesmas regras já usadas no painel):
--   conversão biometria = contratos cadastrados no mês que saíram da fila Biometria para a fila Pedido ÷ contratos cadastrados no mês;
--   portabilidade % = contratos com VOZ - Portabilidade ÷ (contratos com Portabilidade + contratos com VOZ - Novo), cadastrados no mês;
--   venda bruta = receita das linhas de voz (Novo, Portabilidade, Renovação, TT + Renovação, Transferência de titularidade) ATIVADAS no mês
--     (regra da aba Fechamento: data_portabilidade; só etapas de ganho);
--   banda larga ativa = contratos BANDA LARGA - Novo ativados no mês (data_portabilidade, senão data_instalacao), etapas de ganho.
-- Escala da venda bruta (lead x mailing portabilidade): definida só por admin, por usuário Neo (padrão = lead). Sem DROP.
begin;

create table if not exists public.pontuacao_perfil (
  neo_usuario_id bigint primary key,
  mailing boolean not null default false,
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid default auth.uid()
);
alter table public.pontuacao_perfil enable row level security;
-- sem policies: tudo pelas funções abaixo.

create or replace function public.pontuacao_mailing_definir(p_usuario bigint, p_mailing boolean)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
begin
  if coalesce(public.get_my_role(), '') <> 'admin' then raise exception 'só administrador define a escala' using errcode = '42501'; end if;
  if not exists (select 1 from public.consultor_neo where neo_usuario_id = p_usuario) then raise exception 'usuário Neo desconhecido' using errcode = '22023'; end if;
  insert into public.pontuacao_perfil as t (neo_usuario_id, mailing, atualizado_em, atualizado_por)
  values (p_usuario, coalesce(p_mailing, false), now(), auth.uid())
  on conflict (neo_usuario_id) do update set mailing = excluded.mailing, atualizado_em = now(), atualizado_por = auth.uid();
  return jsonb_build_object('neo_usuario_id', p_usuario, 'mailing', coalesce(p_mailing, false));
end $$;

create or replace function public.pontuacao_mes(p_mes date default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v_ini date := coalesce(date_trunc('month', p_mes)::date, date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date);
  v_a timestamptz; v_b timestamptz; v_res jsonb;
  v_ganho text[] := array['CONCLUIDO (NEOCRM)', 'ENTREGA (NEOCRM)', 'FATURAMENTO (NEOCRM)', 'PORTABILIDADE EM ANDAMENTO (NEOCRM)', 'VALIDAÇÃO ESIM (NEOCRM)'];
  v_voz text[] := array['VOZ - Novo', 'VOZ - Portabilidade', 'VOZ - Renovação', 'VOZ - TT + Renovação', 'VOZ - Tranf. Titularidade'];
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  v_a := (v_ini::timestamp at time zone 'America/Sao_Paulo');
  v_b := ((v_ini + interval '1 month')::timestamp at time zone 'America/Sao_Paulo');
  with u as (
    select c.neo_usuario_id, pr.nome, pr.operacao, coalesce(pf.mailing, false) mailing
      from public.consultor_neo c
      join public.profiles pr on pr.id = c.profile_id
      left join public.pontuacao_perfil pf on pf.neo_usuario_id = c.neo_usuario_id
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
  select coalesce(jsonb_agg(jsonb_build_object('neo_usuario_id', u.neo_usuario_id, 'nome', u.nome, 'operacao', u.operacao, 'mailing', u.mailing,
           'contratos', coalesce(g.contratos, 0), 'bio', coalesce(g.bio, 0), 'port', coalesce(g.port, 0), 'novo', coalesce(g.novo, 0),
           'venda_bruta', coalesce(a.venda_bruta, 0), 'bl', coalesce(a.bl, 0)) order by u.nome), '[]'::jsonb)
    into v_res
    from u left join cadg g on g.usuario_id = u.neo_usuario_id left join ativ a on a.usuario_id = u.neo_usuario_id
   where public.portab_gestor() is false
      or coalesce(g.contratos, 0) > 0 or coalesce(a.venda_bruta, 0) > 0 or coalesce(a.bl, 0) > 0;
  return v_res;
end $$;

revoke all on function public.pontuacao_mailing_definir(bigint, boolean), public.pontuacao_mes(date) from public, anon;
grant execute on function public.pontuacao_mailing_definir(bigint, boolean), public.pontuacao_mes(date) to authenticated;

commit;
