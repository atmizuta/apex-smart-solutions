-- §181 parte C, item 1: mailing dos clientes do NEO com telefone (aba Mailing, layout do ProContact).
-- Decisão do Rafael em 07/12/2026: só admin e supervisor (quem vê a aba Mailing); filtros na tela (UF, dono, etapa, só celular).
-- Devolve UM jsonb (não setof): a API do Supabase corta lista em 1.000 linhas e já são ~2.000 clientes.
-- Filtrar fica no painel: são poucos milhares de linhas e assim a tela conta na hora a cada filtro.
create or replace function public.cliente_neo_mailing() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') then raise exception 'Só admin e supervisor.'; end if;
  return coalesce((
    with ult as (   -- último pedido do CNPJ no NEO (produção), em qualquer etapa
      select distinct on (x.d) x.d as cnpj, x.etapa, x.cadastro
        from (select regexp_replace(coalesce(pp.cnpj, ''), '[^0-9]', '', 'g') as d, pp.etapa, pp.cadastro, pp.id
                from public.producao_pedidos_neo pp) x
       order by x.d, x.cadastro desc nulls last, x.id desc)
    select jsonb_agg(jsonb_build_object(
             'cnpj', c.cnpj, 'nome', c.nome, 'cidade', c.cidade, 'uf', c.uf,
             'donos', (select string_agg(distinct coalesce(pr.nome, r->>'nome'), ', ')
                         from jsonb_array_elements(c.responsaveis) r
                         left join public.consultor_neo cn on cn.neo_usuario_id = (r->>'estrutura_usuario_id')::bigint
                         left join public.profiles pr on pr.id = cn.profile_id
                        where coalesce((r->>'ativo')::boolean, true)),
             'etapa', u.etapa, 'etapa_em', u.cadastro,
             'telefones', (select jsonb_agg(jsonb_build_object('telefone', t.telefone, 'nome', t.nome) order by t.origem, t.telefone)
                             from public.cliente_neo_telefone t where t.cnpj = c.cnpj))
           order by c.cnpj)
      from public.cliente_neo c left join ult u on u.cnpj = c.cnpj
     where c.situacao = 'cliente' and exists (select 1 from public.cliente_neo_telefone t where t.cnpj = c.cnpj)
  ), '[]'::jsonb);
end $$;

revoke all on function public.cliente_neo_mailing() from public, anon;
grant execute on function public.cliente_neo_mailing() to authenticated;
