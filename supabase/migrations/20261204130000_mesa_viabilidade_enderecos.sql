-- Mesa > Viabilidade: endereço de instalação dos pedidos do NEO (producao_neo_raw) por pedido.
-- Só admin e supervisor. A checagem de cobertura (geocodificação + KMZ) é feita no navegador.
create or replace function public.mesa_viabilidade_enderecos(p_de date default null, p_ate date default null)
returns table(numero_pedido text, cliente text, cnpj text, consultor text, etapa text, grupo text,
              cadastro timestamptz, cep text, numero text, logradouro text, bairro text, cidade text, uf text)
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  return query
    select distinct on (n.numero_pedido)
           n.numero_pedido::text, n.cliente::text, n.cnpj::text, n.usuario::text, n.etapa::text, n.grupo::text, n.cadastro,
           regexp_replace(coalesce(r.raw->>'cepInstalacao', ''), '\D', '', 'g'),
           btrim(coalesce(r.raw->>'numeroInstalacao', '')),
           btrim(coalesce(r.raw->>'logradouroInstalacao', '')),
           btrim(coalesce(r.raw->>'bairroInstalacao', '')),
           btrim(coalesce(r.raw->>'cidadeInstalacao', '')),
           btrim(coalesce(r.raw->>'estadoInstalacao', ''))
      from public.producao_pedidos_neo n
      join public.producao_neo_raw r on r.item_id = n.item_id
     where n.numero_pedido is not null
       and length(regexp_replace(coalesce(r.raw->>'cepInstalacao', ''), '\D', '', 'g')) = 8
       and (p_de is null or (n.cadastro at time zone 'America/Sao_Paulo')::date >= p_de)
       and (p_ate is null or (n.cadastro at time zone 'America/Sao_Paulo')::date <= p_ate)
     order by n.numero_pedido, n.cadastro;
end $$;
revoke all on function public.mesa_viabilidade_enderecos(date, date) from public, anon;
grant execute on function public.mesa_viabilidade_enderecos(date, date) to authenticated;
