-- §232 (21/12/2026, P8 da análise do fim de semana): o agente consulta o andamento do pedido do cliente, para responder
-- pós-venda (andamento, chip, portabilidade, instalação) sem passar tudo para humano. Só leitura; só o service_role chama.
-- CNPJ: o da ficha da conversa ou o do lead ligado a ela. Fontes: producao_pedidos (NEO + manual), bko_pedido (esteira e
-- devoluções) e portabilidade_controle (etapa do SMS de confirmação). Pedidos dos últimos 180 dias, os 5 mais recentes.
begin;

create or replace function public.wa_status_pedido(p_conversa uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_cnpj text;
begin
  select coalesce(nullif(regexp_replace(coalesce(c.ficha ->> 'cnpj', ''), '\D', '', 'g'), ''),
                  nullif(regexp_replace(coalesce(l.cnpj, ''), '\D', '', 'g'), ''))
    into v_cnpj
    from public.wa_conversas c
    left join public.leads l on l.aba = c.lead_aba and l.id = c.lead_id
   where c.id = p_conversa;
  if v_cnpj is null or length(v_cnpj) <> 14 then
    return jsonb_build_object('cnpj_conhecido', false);
  end if;
  return jsonb_build_object(
    'cnpj_conhecido', true,
    -- o NEO grava uma linha por item: junta por pedido e deixa de fora o Claro Monitor (vem em toda linha)
    'pedidos', coalesce((select jsonb_agg(x order by x.cadastro desc) from (
        select p.numero_pedido, max(p.etapa) as etapa,
               string_agg(distinct p.produto || ' x' || coalesce(p.quantidade::text, '1'), '; ') filter (where p.produto not ilike 'CLARO MONITOR%') as produtos,
               min(p.cadastro)::date as cadastro, max(p.atualizacao)::date as atualizacao,
               max(p.data_portabilidade::text) as data_portabilidade, max(p.data_instalacao::text) as data_instalacao, max(p.bio_ok::text) as validacao_ok
          from public.producao_pedidos p
         where p.cnpj = v_cnpj and p.cadastro > now() - interval '180 days'
         group by p.numero_pedido
         order by min(p.cadastro) desc limit 5) x), '[]'::jsonb),
    'bko', coalesce((select jsonb_agg(jsonb_build_object('numero_pedido', b.numero_pedido, 'status', b.status_esteira,
               'devolucao', b.status_devolvido, 'motivos', b.motivos, 'obs', left(b.obs, 200), 'atualizado', b.atualizado_em::date)
               order by b.atualizado_em desc)
          from public.bko_pedido b where b.cnpj = v_cnpj), '[]'::jsonb),
    'portabilidade', (select jsonb_build_object('etapa', pc.etapa, 'proximo_retorno', pc.proximo_retorno::date)
          from public.portabilidade_controle pc where pc.cnpj = v_cnpj));
end $$;

revoke all on function public.wa_status_pedido(uuid) from public, anon, authenticated;
grant execute on function public.wa_status_pedido(uuid) to service_role;

commit;
