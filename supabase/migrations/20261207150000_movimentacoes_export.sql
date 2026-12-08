-- 07/12/2026 — §192 Movimentações dos pedidos nas planilhas exportadas (Dashboard, Fechamento, Mesa › Biometria).
-- Uma chamada devolve todas as passagens de até 1000 pedidos. Mesma regra da §166 (pedido_pode_ver), calculada uma vez
-- por chamada: admin vê todos, supervisor só a operação dele, consultor só os pedidos dele. Pedido fora do escopo
-- simplesmente não volta (a planilha sai com as colunas em branco). Sem nome/CNPJ do cliente na resposta.
create or replace function public.pedidos_movimentacoes_lote(p_numeros text[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_esc text := public.mp_escopo();
        v_role text := (select role from public.profiles where id = auth.uid());
        v_neo bigint;
begin
  if coalesce(array_length(p_numeros, 1), 0) > 1000 then
    raise exception 'no máximo 1000 pedidos por chamada' using errcode = '22023';
  end if;
  if v_esc is null and v_role is distinct from 'consultor' then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if v_esc is null then v_neo := public.meu_neo_usuario_id(); end if;
  return coalesce((
    with pedidos as (
      select distinct trim(x) n from unnest(p_numeros) x where coalesce(trim(x), '') <> ''
    ), vis as (
      select p.n from pedidos p
        left join public.mp_pedidos() o on o.numero_pedido = p.n
       where v_esc = 'todas'
          or (v_esc is not null and coalesce(o.operacao, 'apex') = v_esc)
          or (v_esc is null and v_neo is not null and exists (select 1 from public.producao_pedidos_neo x
                                                              where x.numero_pedido = p.n and x.usuario_id = v_neo))
    )
    select jsonb_agg(jsonb_build_object(
             'numero', m.numero_pedido, 'etapa', m.etapa, 'entrou_em', m.entrou_em, 'saiu_em', m.saiu_em,
             'entrou_por', m.entrou_por, 'saiu_por', m.saiu_por, 'texto', m.texto,
             'vp_categoria', case when m.etapa ilike 'VENDA PERDIDA%' then coalesce(m.vp_categoria,
                 (select a.vp_categoria from public.pedido_anotacoes a
                   where a.numero_pedido = m.numero_pedido and a.vp_categoria is not null
                     and a.atualizado_em_neo >= m.entrou_em - interval '1 minute'
                   order by a.atualizado_em_neo desc limit 1),
                 (select pa.categoria from public.producao_atividades pa where pa.numero_pedido = m.numero_pedido limit 1)) end)
           order by m.numero_pedido, m.entrou_em)
      from public.pedido_movimentacoes m
      join vis on vis.n = m.numero_pedido), '[]'::jsonb);
end $$;

revoke execute on function public.pedidos_movimentacoes_lote(text[]) from public, anon;
grant execute on function public.pedidos_movimentacoes_lote(text[]) to authenticated;
