-- 10/12/2026 — §201.1 Reunião semanal: a semana pode ser pela data de Cadastro (padrão) ou de Atualização do pedido no NEO,
-- igual ao filtro do Dashboard. Com Atualização entram os pedidos com algum item atualizado na semana (o NEO guarda só a
-- última atualização de cada item). Os itens de fora da semana do mesmo pedido entram no cálculo (etapa/valor do pedido inteiro).
-- A versão de 1 parâmetro fica como atalho para Cadastro: abas abertas antes da publicação continuam funcionando.
create or replace function public.reuniao_semana(p_inicio date, p_base text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_esc text := public.mp_escopo();
        v_de timestamptz := p_inicio::timestamp at time zone 'America/Sao_Paulo';
        v_ate timestamptz := (p_inicio + 6)::timestamp at time zone 'America/Sao_Paulo'; -- seg 00:00 até dom 00:00
begin
  if v_esc is null then raise exception 'sem permissão' using errcode = '42501'; end if;
  if p_inicio is null or p_base is null or p_base not in ('cadastro', 'atualizacao') then
    raise exception 'semana ou base inválida' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'cores', (select coalesce(jsonb_agg(to_jsonb(c) order by c.ordem, c.id), '[]'::jsonb) from public.reuniao_cores c),
    'pedidos', coalesce((
      with alvo as (
        select distinct x.numero_pedido from public.producao_pedidos_neo x
         where case when p_base = 'atualizacao' then x.atualizacao else x.cadastro end >= v_de
           and case when p_base = 'atualizacao' then x.atualizacao else x.cadastro end < v_ate),
      ped as (
        select n.numero_pedido numero,
               (array_agg(n.cliente order by n.atualizacao desc nulls last, n.item_id desc))[1] cliente,
               (array_agg(n.usuario order by n.atualizacao desc nulls last, n.item_id desc))[1] consultor,
               (array_agg(n.etapa order by n.atualizacao desc nulls last, n.item_id desc))[1] etapa,
               sum(n.valor) valor
          from public.producao_pedidos_neo n
          join alvo a on a.numero_pedido = n.numero_pedido
          left join public.mp_pedidos() o on o.numero_pedido = n.numero_pedido
         where v_esc = 'todas' or coalesce(o.operacao, 'apex') = v_esc
         group by n.numero_pedido)
      select jsonb_agg(jsonb_build_object(
        'numero', p.numero, 'cliente', p.cliente, 'consultor', p.consultor, 'etapa', p.etapa, 'valor', p.valor,
        -- linhas do pedido por etapa: o painel soma por categoria para bater com a Visão Geral, que conta linhas
        'linhas_etapa', (select jsonb_object_agg(z.etapa, z.n) from (select coalesce(x.etapa, '') etapa, count(*) n
                           from public.producao_pedidos_neo x where x.numero_pedido = p.numero group by 1) z),
        'na_etapa_desde', (select max(m.entrou_em) from public.pedido_movimentacoes m where m.numero_pedido = p.numero),
        'fila', case when p.etapa ilike 'DEVOLVIDO%' then public.reuniao_fila_de(p.numero) end,
        'vp_categoria', case when p.etapa ilike 'VENDA PERDIDA%' then (select m.vp_categoria from public.pedido_movimentacoes m
                          where m.numero_pedido = p.numero and m.etapa ilike 'VENDA PERDIDA%' order by m.entrou_em desc limit 1) end,
        'ultimo_texto', (select left(btrim(regexp_replace(concat_ws(' · ', a.status, a.descricao, a.texto), 'https?://\S+', '', 'g')), 300)
                           from public.pedido_anotacoes a
                          where a.numero_pedido = p.numero
                            and regexp_replace(concat_ws(' ', a.status, a.descricao, a.texto), 'https?://\S+|\s|Cadastro atividade', '', 'g') <> ''
                          order by a.atualizado_em_neo desc limit 1),
        'marcacao', (select jsonb_build_object('cor_id', r.cor_id, 'obs', r.obs, 'em', r.marcado_em, 'por', pr.nome)
                       from public.reuniao_marcacoes r left join public.profiles pr on pr.id = r.marcado_por
                      where r.numero_pedido = p.numero order by r.marcado_em desc limit 1),
        'resposta', (select jsonb_build_object('texto', s.texto, 'em', s.em, 'por', pr.nome)
                       from public.reuniao_respostas s left join public.profiles pr on pr.id = s.por
                      where s.numero_pedido = p.numero order by s.em desc limit 1)
      ) order by p.numero) from ped p), '[]'::jsonb));
end $$;

create or replace function public.reuniao_semana(p_inicio date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  return public.reuniao_semana(p_inicio, 'cadastro');
end $$;

revoke execute on function public.reuniao_semana(date, text) from public, anon;
grant execute on function public.reuniao_semana(date, text) to authenticated;
