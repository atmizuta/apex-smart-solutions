-- 08/12/2026 — §197 Anotações dos pedidos (com o autor calculado no painel) na planilha "Movimentações".
-- Mesma regra da §166/§193 (pedidos_movimentacoes_lote): admin todos, supervisor a operação dele, consultor só os dele.
-- Função NOVA de propósito: o painel antigo não chama; o painel novo segue sem as anotações se ela faltar.
create or replace function public.pedidos_anotacoes_lote(p_numeros text[]) returns jsonb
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
             'numero', a.numero_pedido, 'em', a.atualizado_em_neo, 'tipo', a.tipo, 'texto', a.texto,
             'status', a.status, 'descricao', a.descricao, 'vp_categoria', a.vp_categoria, 'etapa', a.etapa)
           order by a.numero_pedido, a.atualizado_em_neo)
      from public.pedido_anotacoes a
      join vis on vis.n = a.numero_pedido), '[]'::jsonb);
end $$;

revoke execute on function public.pedidos_anotacoes_lote(text[]) from public, anon;
grant execute on function public.pedidos_anotacoes_lote(text[]) to authenticated;
