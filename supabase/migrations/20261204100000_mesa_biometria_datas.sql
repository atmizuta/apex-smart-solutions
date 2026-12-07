-- Mesa do Supervisor > Biometria: filtro por data de cadastro ou de atualização do pedido (04/12/2026).
-- Função leve e separada da mesa_biometria (que não muda): devolve, por pedido/etapa parado em Biometria ou Aguardando assinatura,
-- a data de cadastro (a mais antiga das linhas) e a de atualização (a mais recente). Só admin e supervisor.
begin;
create or replace function public.mesa_biometria_datas()
returns table(numero_pedido text, etapa text, cadastro timestamptz, atualizacao timestamptz)
language plpgsql stable security definer set search_path to 'public' as $f$
begin
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  return query
    select n.numero_pedido::text, n.etapa::text, min(n.cadastro), max(n.atualizacao)
      from public.producao_pedidos_neo n
     where n.numero_pedido is not null and n.etapa in ('BIOMETRIA (NEOCRM)', 'AGUARDANDO ASSINATURA (NEOCRM)')
     group by n.numero_pedido, n.etapa;
end $f$;
revoke all on function public.mesa_biometria_datas() from public, anon;
grant execute on function public.mesa_biometria_datas() to authenticated;
commit;
