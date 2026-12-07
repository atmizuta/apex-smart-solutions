-- Ranking de vendas só com pedidos que saíram da Biometria para Pedido (03/12/2026).
-- Acrescenta a coluna bio_ok na view producao_pedidos (true = o item passou da fila Biometria para a fila Pedido).
-- A leitura do histórico é feita por função SECURITY DEFINER (devolve só ids de item); a view segue security_invoker,
-- então cada pessoa continua vendo apenas as linhas a que já tem acesso. Coluna nova no fim: não quebra consultas atuais.
begin;

create or replace function public.bio_ok_itens()
 returns table(item_id bigint) language sql stable security definer set search_path to 'public'
as $$
  select distinct h.item_id from public.producao_etapa_historico h
   where h.etapa_anterior ilike 'BIOMETRIA%' and h.etapa_nova ilike 'PEDIDO%' and h.item_id is not null;
$$;
revoke all on function public.bio_ok_itens() from public, anon;
grant execute on function public.bio_ok_itens() to authenticated;

create or replace view public.producao_pedidos with (security_invoker = true) as
 select n.id, n.numero_pedido, n.grupo, n.usuario, n.etapa, n.cadastro, n.atualizacao, n.valor, n.quantidade, n.produto,
        n.cliente, n.cnpj, n.tag, n.criado_em, n.data_portabilidade, n.data_instalacao,
        (b.item_id is not null) as bio_ok
   from public.producao_pedidos_neo n
   left join public.bio_ok_itens() b on b.item_id = n.item_id;

commit;
