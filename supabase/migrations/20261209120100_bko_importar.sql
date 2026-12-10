-- §199 Importação única da planilha do BKO. Os dados chegam na chamada (p_dados), nunca em arquivo do repo.
-- p_aplicar = false: só devolve o relatório. Juntar, nunca sobrescrever: card da §169 já existente mantém a etapa;
-- bko_pedido existente só recebe campos que estavam vazios.
create or replace function public.bko_importar(p_dados jsonb, p_aplicar boolean default false)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_uid uuid := auth.uid();
  v_marca constant text := 'Importado da planilha BKO';
  r_port jsonb; r_est jsonb; r_dev jsonb;
begin
  if not exists (select 1 from public.profiles where id = v_uid and role = 'admin') then raise exception 'só admin'; end if;
  -- temporárias desta transação; "if not exists + truncate" porque a função pode rodar 2x na mesma transação
  create temp table if not exists _bk_port (cnpj text, etapa text, obs text, usuario_id bigint, etapa_atual text) on commit drop;
  create temp table if not exists _bk_ped (bloco text, regiao text, cotacao text, razao text, cnpj text, linhas int, esteira text,
                                           st text, radar text, setor text, motivos text, numero_pedido text) on commit drop;
  create temp table if not exists _bk_g (bloco text, numero_pedido text, cnpj text, razao text, cotacao text, linhas int, esteira text,
                                         regiao text, status_esteira text, radar text, setor text, status_devolvido text, motivos text,
                                         linhas_planilha bigint, ja_existia boolean) on commit drop;
  truncate _bk_port, _bk_ped, _bk_g;

  -- 1) Portabilidade: planilha por número → um alvo por cliente (CNPJ + consultor) da §169
  insert into _bk_port (cnpj, etapa, obs, usuario_id, etapa_atual)
  with l as (
    select regexp_replace(coalesce(x->>'cnpj', ''), '\D', '', 'g') cnpj,
           upper(btrim(regexp_replace(coalesce(x->>'status_sms', ''), '\s+', ' ', 'g'))) sms,
           upper(btrim(regexp_replace(coalesce(x->>'status', ''), '\s+', ' ', 'g'))) st
      from jsonb_array_elements(coalesce(p_dados->'portabilidade', '[]'::jsonb)) x),
  alvo as (   -- o mais atrasado vence: rota de entrega › sem resposta › confirmou › desistiu
    select cnpj,
           case when bool_or(sms = 'ROTA ENTREGA') then 'aguardando_sms'
                when bool_or(sms = 'SEM RESPOSTA DO SMS') then 'sem_resposta'
                when bool_or(sms = 'RESPONDIDO SMS' and st <> 'PORTADO') then 'confirmou'
                when bool_or(sms = 'CANCELADO' or st = 'LINHA CANCELADA') then 'desistiu' end etapa,
           concat_ws(' · ', v_marca,
                     case when bool_or(sms = 'ROTA ENTREGA') then 'Rota de entrega' end,
                     case when bool_or(st = 'CNPJ DIFERENTES') then 'CNPJ diferentes' end) obs
      from l where cnpj <> '' group by cnpj),
  cli as (   -- clientes da §169 com linha ainda aberta no NEO (SET–DEZ)
    select distinct p.cnpj, p.usuario_id::bigint usuario_id from public.producao_pedidos_neo p
     where p.grupo = 'VOZ - Portabilidade' and p.cadastro >= date '2026-09-01' and p.usuario_id is not null
       and p.etapa not ilike 'CONCLUIDO%' and p.etapa not ilike 'VENDA PERDIDA%' and p.etapa not ilike 'DEVOLVIDO%')
  select a.cnpj, a.etapa, a.obs, c.usuario_id, pc.etapa
    from alvo a
    left join cli c on c.cnpj = a.cnpj
    left join public.portabilidade_controle pc on pc.cnpj = a.cnpj and pc.usuario_id = c.usuario_id;

  r_port := (select jsonb_build_object(
      'clientes_planilha', count(distinct cnpj),
      'sem_cliente_neo', count(distinct cnpj) filter (where usuario_id is null),
      'novos', count(*) filter (where usuario_id is not null and etapa is not null and etapa_atual is null),
      'mantidos', count(*) filter (where usuario_id is not null and etapa_atual is not null),
      'nada_a_fazer', count(*) filter (where usuario_id is not null and etapa is null and etapa_atual is null))
    from _bk_port);

  -- 2) Esteira e 3) Devolvidos: linha da planilha → pedido do NEO pelo CNPJ
  insert into _bk_ped (bloco, regiao, cotacao, razao, cnpj, linhas, esteira, st, radar, setor, motivos, numero_pedido)
  with e as (
    select 'esteira'::text bloco, lower(btrim(x->>'regiao')) regiao, nullif(btrim(x->>'cotacao'), '') cotacao,
           nullif(btrim(regexp_replace(coalesce(x->>'razao', ''), '\s+', ' ', 'g')), '') razao,
           regexp_replace(coalesce(x->>'cnpj', ''), '\D', '', 'g') cnpj,
           nullif(regexp_replace(coalesce(x->>'linhas', ''), '\D', '', 'g'), '')::int linhas,
           nullif(upper(btrim(x->>'esteira')), '') esteira,
           nullif(upper(btrim(x->>'status')), '') st,
           null::text radar, null::text setor, null::text motivos
      from jsonb_array_elements(coalesce(p_dados->'esteira', '[]'::jsonb)) x
    union all
    select 'devolvidos', null, null,
           nullif(btrim(regexp_replace(coalesce(x->>'razao', ''), '\s+', ' ', 'g')), ''),
           regexp_replace(coalesce(x->>'cnpj', ''), '\D', '', 'g'), null, null,
           nullif(upper(btrim(x->>'status')), ''),
           nullif(btrim(x->>'radar'), ''), nullif(upper(btrim(x->>'setor')), ''),
           nullif(btrim(regexp_replace(coalesce(x->>'motivos', ''), '[\r\n]+', ' ', 'g')), '')
      from jsonb_array_elements(coalesce(p_dados->'devolvidos', '[]'::jsonb)) x)
  select e.*,
         case when e.bloco = 'esteira' then
           (select p.numero_pedido from public.producao_pedidos_neo p where e.cnpj <> '' and p.cnpj = e.cnpj
               and p.etapa in ('ENTREGA (NEOCRM)', 'PORTABILIDADE EM ANDAMENTO (NEOCRM)', 'PORTABILIDADE EM TRATATIVA (NEOCRM)', 'CONCLUIDO (NEOCRM)')
             order by p.cadastro desc nulls last limit 1)
         else
           (select p.numero_pedido from public.producao_pedidos_neo p where e.cnpj <> '' and p.cnpj = e.cnpj
             order by (p.etapa = 'DEVOLVIDO (NEOCRM)') desc, p.cadastro desc nulls last limit 1) end
    from e
   where (e.bloco = 'devolvidos' and (e.razao is not null or e.cnpj <> '')) or (e.bloco = 'esteira' and e.regiao in ('capital', 'interior'));

  -- uma linha por pedido (ou por CNPJ+região+radar quando é manual); status: o mais atrasado
  insert into _bk_g
  select bloco, numero_pedido, max(cnpj), max(razao), max(cotacao),
         case when numero_pedido is null then sum(coalesce(linhas, 1))::int end,
         case when numero_pedido is null then max(esteira) end,
         max(regiao),
         case when bloco = 'esteira' then
           case when bool_or(st = 'ANDAMENTO') then 'ANDAMENTO' when bool_or(st = 'NOVO') then 'NOVO'
                when bool_or(st = 'PORTADO') then 'PORTADO' end end,
         max(radar),
         max(setor) filter (where setor in ('REABERTO', 'CANCELADO', 'BOC')),
         case when bloco = 'devolvidos' then max(st) filter (where st in ('DEVOLVIDO', 'REABERTO', 'CANCELADO', 'PARCEIRO')) end,
         string_agg(distinct motivos, ' | '),
         count(*),
         bool_or(exists (select 1 from public.bko_pedido b where b.numero_pedido = g.numero_pedido))
    from _bk_ped g
   group by bloco, numero_pedido,
            case when numero_pedido is null then coalesce(cnpj, '') || '|' || coalesce(regiao, '') || '|' || coalesce(radar, '') end;

  r_est := (select jsonb_build_object('linhas_planilha', coalesce(sum(linhas_planilha), 0), 'pedidos', count(*),
                    'casados', count(*) filter (where numero_pedido is not null), 'manuais', count(*) filter (where numero_pedido is null),
                    'ja_existiam', count(*) filter (where ja_existia)) from _bk_g where bloco = 'esteira');
  r_dev := (select jsonb_build_object('linhas_planilha', coalesce(sum(linhas_planilha), 0), 'pedidos', count(*),
                    'casados', count(*) filter (where numero_pedido is not null), 'manuais', count(*) filter (where numero_pedido is null),
                    'ja_existiam', count(*) filter (where ja_existia)) from _bk_g where bloco = 'devolvidos');

  if p_aplicar then
    -- §169: card novo (ninguém mexeu) recebe a etapa; card existente só ganha a observação, uma vez
    with ins as (
      insert into public.portabilidade_controle (cnpj, usuario_id, etapa, motivo, observacao, atualizado_por)
      select cnpj, usuario_id, etapa, case when etapa = 'desistiu' then 'Outro (descrever na observação)' end, left(obs, 1000), v_uid
        from _bk_port where usuario_id is not null and etapa is not null and etapa_atual is null
      on conflict (cnpj, usuario_id) do nothing
      returning cnpj, usuario_id, etapa)
    insert into public.portabilidade_historico (cnpj, usuario_id, user_id, tipo, de, para, texto)
    select cnpj, usuario_id, v_uid, 'etapa', null, etapa, 'importado da planilha BKO' from ins;

    with up as (
      update public.portabilidade_controle pc
         set observacao = left(concat_ws(' · ', pc.observacao, b.obs), 1000), atualizado_em = now(), atualizado_por = v_uid
        from _bk_port b
       where pc.cnpj = b.cnpj and pc.usuario_id = b.usuario_id and b.etapa_atual is not null
         and coalesce(pc.observacao, '') not like '%' || v_marca || '%'
      returning pc.cnpj, pc.usuario_id, pc.observacao)
    insert into public.portabilidade_historico (cnpj, usuario_id, user_id, tipo, texto)
    select cnpj, usuario_id, v_uid, 'observacao', observacao from up;

    -- bko_pedido: pedido do NEO (upsert que só preenche vazios)
    insert into public.bko_pedido as b (numero_pedido, cnpj, razao, cotacao, regiao, status_esteira, radar, setor, status_devolvido, motivos, atualizado_por)
    select numero_pedido, max(cnpj), max(razao), max(cotacao), max(regiao), max(status_esteira), max(radar), max(setor), max(status_devolvido),
           string_agg(motivos, ' | '), v_uid
      from _bk_g where numero_pedido is not null group by numero_pedido
    on conflict (numero_pedido) do update set
      cnpj = coalesce(b.cnpj, excluded.cnpj), razao = coalesce(b.razao, excluded.razao), cotacao = coalesce(b.cotacao, excluded.cotacao),
      regiao = coalesce(b.regiao, excluded.regiao), status_esteira = coalesce(b.status_esteira, excluded.status_esteira),
      radar = coalesce(b.radar, excluded.radar), setor = coalesce(b.setor, excluded.setor),
      status_devolvido = coalesce(b.status_devolvido, excluded.status_devolvido), motivos = coalesce(b.motivos, excluded.motivos);

    -- itens manuais: não repete se já existe manual com o mesmo CNPJ + região + radar
    insert into public.bko_pedido (numero_pedido, cnpj, razao, cotacao, linhas, esteira, regiao, status_esteira, radar, setor, status_devolvido, motivos, atualizado_por)
    select null, g.cnpj, coalesce(g.razao, g.cnpj), g.cotacao, g.linhas, g.esteira, g.regiao, g.status_esteira, g.radar, g.setor, g.status_devolvido, g.motivos, v_uid
      from _bk_g g
     where g.numero_pedido is null
       and not exists (select 1 from public.bko_pedido b where b.numero_pedido is null and coalesce(b.cnpj, '') = coalesce(g.cnpj, '')
                         and coalesce(b.regiao, '') = coalesce(g.regiao, '') and coalesce(b.radar, '') = coalesce(g.radar, ''));
  end if;

  return jsonb_build_object('aplicado', p_aplicar, 'portabilidade', r_port, 'esteira', r_est, 'devolvidos', r_dev);
end $$;

revoke all on function public.bko_importar(jsonb, boolean) from public, anon;
grant execute on function public.bko_importar(jsonb, boolean) to authenticated;
