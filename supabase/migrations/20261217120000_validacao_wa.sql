-- §220 Link de validação no WhatsApp do cliente. Spec: docs/superpowers/specs/2026-12-17-validacao-link-whatsapp-design.md
-- Não apaga nenhum objeto. Aplicar com execute_sql (begin/commit). Conferência: supabase/tests/validacao_wa_check.sql (desfaz tudo).

alter table public.bio_links alter column criado_por drop not null;   -- nulo = link gravado pela §220 (automático)

create table if not exists public.validacao_envios (
  id bigserial primary key,
  numero_pedido text not null,
  link text not null,
  cnpj text,
  telefone text,
  empresa text,
  consultor text,
  bio_codigo text,
  ensaio boolean not null default false,
  status text not null default 'pendente'
    check (status in ('pendente', 'enviando', 'enviado', 'entregue', 'lido', 'falhou', 'sem_telefone')),
  tentativas int not null default 0,
  erro text,
  wamid text unique,
  criado_em timestamptz not null default now(),
  tentou_em timestamptz,
  enviado_em timestamptz,
  entregue_em timestamptz,
  lido_em timestamptz,
  respondeu_em timestamptz,
  resposta text,
  unique (numero_pedido, link)
);
create index if not exists validacao_envios_pedido_idx on public.validacao_envios (numero_pedido, criado_em desc);
create index if not exists validacao_envios_fila_idx on public.validacao_envios (id) where status in ('pendente', 'enviando');
alter table public.validacao_envios enable row level security;   -- sem policy: só pelas funções
revoke all on table public.validacao_envios from public, anon, authenticated;

insert into public.config (chave, valor)
select 'validacao_wa', '{"modo":"desligado","numeros_ensaio":[],"inicio":null}'
where not exists (select 1 from public.config where chave = 'validacao_wa');

-- celular brasileiro → 55 + DDD + 9 dígitos; fixo, curto ou lixo → null
create or replace function public.validacao_celular(p text) returns text
language sql immutable set search_path = public as $$
  select case when d ~ '^[1-9][0-9]9[0-9]{8}$' then '55' || d end
    from (select case when length(x) in (12, 13) and left(x, 2) = '55' then substr(x, 3) else ltrim(x, '0') end as d
            from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as x) a) b
$$;

-- ordem: digitado na Mesa → responsável no NEO (§181) → lead → discador → clientes → caderno
create or replace function public.validacao_telefone(p_cnpj text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select public.validacao_celular(bt.telefone) from public.biometria_telefone bt
      where bt.cnpj_digits = p_cnpj and public.validacao_celular(bt.telefone) is not null limit 1),
    (select public.validacao_celular(t.telefone) from public.cliente_neo_telefone t
      where t.cnpj = p_cnpj and t.origem = 'pessoa' and public.validacao_celular(t.telefone) is not null
      order by t.atualizado_em desc nulls last limit 1),
    (select public.validacao_celular(l.phone_number) from public.leads l
      where regexp_replace(coalesce(l.cnpj, ''), '\D', '', 'g') = p_cnpj and public.validacao_celular(l.phone_number) is not null
      order by l.criado_em_lead desc nulls last limit 1),
    (select public.validacao_celular(d.telefone) from public.discador_chamadas d
      where d.cnpj = p_cnpj and public.validacao_celular(d.telefone) is not null
      order by (d.atendida_em is not null) desc, d.gerada_em desc limit 1),
    (select public.validacao_celular(x.t) from public.clientes k
      cross join lateral (select coalesce(nullif(trim(k.telefone_contato), ''), nullif(trim(k.tel1), ''), nullif(trim(k.tel2), '')) as t) x
      where regexp_replace(coalesce(k.cnpj, ''), '\D', '', 'g') = p_cnpj and public.validacao_celular(x.t) is not null limit 1),
    (select public.validacao_celular(c.telefone) from public.caderno_notas c
      where regexp_replace(coalesce(c.cnpj, ''), '\D', '', 'g') = p_cnpj and public.validacao_celular(c.telefone) is not null
      order by c.atualizado_em desc limit 1))
  where length(coalesce(p_cnpj, '')) = 14
$$;

-- Fila do tick: registra links novos (com bio_links para o apexs.com.br/claro-empresas/<CNPJ> abrir) e entrega até 20.
create or replace function public.validacao_pendentes() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  cfg jsonb := coalesce((select c.valor::jsonb from public.config c where c.chave = 'validacao_wa'), '{}'::jsonb);
  v_modo text := coalesce(cfg ->> 'modo', 'desligado');
  v_inicio timestamptz := nullif(cfg ->> 'inicio', '')::timestamptz;
  v_ensaio text := public.validacao_celular(cfg -> 'numeros_ensaio' ->> 0);
  r record; p record; v_tel text; v_cons text; v_cod text; i int; j jsonb;
begin
  if v_modo not in ('ensaio', 'ligado') or v_inicio is null or (v_modo = 'ensaio' and v_ensaio is null) then return '[]'::jsonb; end if;
  if not pg_try_advisory_xact_lock(218) then return '[]'::jsonb; end if;   -- um tick por vez

  for r in
    select distinct on (a.numero_pedido, x.link) a.numero_pedido, x.link, a.atualizado_em_neo
      from public.pedido_anotacoes a
      cross join lateral (select regexp_replace(substring(coalesce(a.texto, '') || ' ' || coalesce(a.descricao, '')
                                 from 'https://(?:lvs\.serasa\.com\.br|link\.brsafe\.com\.br)/[^\s<>"'']+'), '[.,;:)\]]+$', '') as link) x   -- tira pontuação colada no fim
     where a.atualizado_em_neo >= greatest(v_inicio, now() - interval '20 hours')
       and x.link is not null
       and not exists (select 1 from public.validacao_envios e where e.numero_pedido = a.numero_pedido and e.link = x.link)
     order by a.numero_pedido, x.link, a.atualizado_em_neo
     limit 50
  loop
    continue when (select count(*) from public.validacao_envios e where e.numero_pedido = r.numero_pedido) >= 3;
    exit when v_modo = 'ensaio' and (select count(*) from public.validacao_envios e where e.ensaio and e.criado_em >= now() - interval '1 day') >= 5;
    begin   -- uma anotação que quebra vira 'falhou' e não trava a fila dos outros
      select max(regexp_replace(coalesce(n.cnpj, ''), '\D', '', 'g')) as cnpj, max(n.cliente) as cliente,
             max(n.usuario_id) as uid, max(n.usuario) as usuario
        into p from public.producao_pedidos_neo n where n.numero_pedido = r.numero_pedido;
      select split_part(initcap(lower(btrim(coalesce(e.nome_planilha, pr.nome, p.usuario, '')))), ' ', 1) into v_cons
        from (select 1) z
        left join public.consultor_neo c on c.neo_usuario_id = p.uid
        left join public.profiles pr on pr.id = c.profile_id
        left join public.leads_equipe e on e.profile_id = pr.id
       limit 1;
      v_tel := case when length(coalesce(p.cnpj, '')) = 14 then public.validacao_telefone(p.cnpj) end;

      v_cod := null;
      if length(coalesce(p.cnpj, '')) = 14 then
        for i in 1..5 loop
          begin
            v_cod := substr(p.cnpj, 1, 8) || '-' || public.bio_codigo_aleatorio(7);
            insert into public.bio_links (codigo, link, cnpj, nome_cliente, criado_por, expira_em)
            values (v_cod, r.link, p.cnpj, left(p.cliente, 150), null, r.atualizado_em_neo + interval '24 hours');
            exit;
          exception when unique_violation then v_cod := null;
          end;
        end loop;
      end if;

      insert into public.validacao_envios (numero_pedido, link, cnpj, telefone, empresa, consultor, bio_codigo, ensaio, status, erro)
      values (r.numero_pedido, r.link, nullif(p.cnpj, ''),
              case when v_tel is not null and v_modo = 'ensaio' then v_ensaio else v_tel end,
              nullif(initcap(lower(btrim(coalesce(p.cliente, '')))), ''), nullif(v_cons, ''), v_cod, v_modo = 'ensaio',
              case when v_tel is null or v_cod is null then 'sem_telefone' else 'pendente' end,
              case when v_cod is null then 'sem_cnpj' end)
      on conflict (numero_pedido, link) do nothing;
    exception when others then
      insert into public.validacao_envios (numero_pedido, link, status, erro)
      values (r.numero_pedido, r.link, 'falhou', left('registro: ' || sqlerrm, 200))
      on conflict (numero_pedido, link) do nothing;
    end;
  end loop;

  update public.validacao_envios e set status = 'falhou', erro = 'sem_resposta_da_funcao'
   where e.status = 'enviando' and e.tentou_em < now() - interval '5 minutes' and e.tentativas >= 2;

  with alvo as (
    select e.id from public.validacao_envios e
     where e.status = 'pendente' or (e.status = 'enviando' and e.tentou_em < now() - interval '5 minutes')
     order by e.id limit 20 for update skip locked
  ), marcado as (
    update public.validacao_envios e set status = 'enviando', tentou_em = now(), tentativas = e.tentativas + 1
      from alvo where e.id = alvo.id
    returning e.id, e.telefone, e.empresa, e.consultor, e.cnpj
  )
  select coalesce(jsonb_agg(to_jsonb(marcado)), '[]'::jsonb) into j from marcado;
  return j;
end $$;

revoke all on function public.validacao_celular(text), public.validacao_telefone(text), public.validacao_pendentes() from public, anon, authenticated;
grant execute on function public.validacao_pendentes() to service_role;

create or replace function public.validacao_marcar(p_id bigint, p_wamid text, p_erro text) returns void
language sql security definer set search_path = public as $$
  update public.validacao_envios set
    status = case when p_wamid is not null then 'enviado' else 'falhou' end,
    wamid = p_wamid, erro = left(p_erro, 200),
    enviado_em = case when p_wamid is not null then now() end
  where id = p_id and status = 'enviando'
$$;

-- retornos da Meta; nunca rebaixa (read antes de delivered continua lido)
create or replace function public.validacao_status(p_eventos jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  with ev as (
    select x ->> 'wamid' as wamid, x ->> 'status' as st, coalesce((x ->> 'em')::timestamptz, now()) as em, x ->> 'erro' as erro
      from jsonb_array_elements(coalesce(p_eventos, '[]'::jsonb)) x
  )
  update public.validacao_envios e set
    entregue_em = case when ev.st in ('delivered', 'read') then coalesce(e.entregue_em, ev.em) else e.entregue_em end,
    lido_em     = case when ev.st = 'read' then coalesce(e.lido_em, ev.em) else e.lido_em end,
    status = case when ev.st = 'failed' then 'falhou'
                  when ev.st = 'read' then 'lido'
                  when ev.st = 'delivered' and e.status <> 'lido' then 'entregue'
                  else e.status end,
    erro = case when ev.st = 'failed' then left(coalesce(ev.erro, 'failed'), 200) else e.erro end
  from ev where e.wamid = ev.wamid;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.validacao_resposta(p_telefone text, p_texto text, p_em timestamptz) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.validacao_envios e set respondeu_em = coalesce(p_em, now()), resposta = left(coalesce(nullif(p_texto, ''), '(mídia)'), 300)
   where e.id = (select v.id from public.validacao_envios v
                  where v.enviado_em is not null and public.wa_chave_tel(v.telefone) = public.wa_chave_tel(p_telefone)
                  order by v.enviado_em desc limit 1);
  return found;
end $$;

create or replace function public.validacao_wa_status(p_pedidos text[])
returns table(numero_pedido text, status text, ensaio boolean, enviado_em timestamptz, entregue_em timestamptz,
              lido_em timestamptz, respondeu_em timestamptz, resposta text)
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor', 'consultor') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  return query
  select distinct on (e.numero_pedido) e.numero_pedido, e.status, e.ensaio, e.enviado_em, e.entregue_em, e.lido_em, e.respondeu_em, e.resposta
    from public.validacao_envios e
   where e.numero_pedido = any ((coalesce(p_pedidos, '{}'::text[]))[1:300])
   order by e.numero_pedido, e.criado_em desc;
end $$;

revoke all on function public.validacao_marcar(bigint, text, text), public.validacao_status(jsonb),
  public.validacao_resposta(text, text, timestamptz), public.validacao_wa_status(text[]) from public, anon, authenticated;
grant execute on function public.validacao_marcar(bigint, text, text), public.validacao_status(jsonb),
  public.validacao_resposta(text, text, timestamptz) to service_role;
grant execute on function public.validacao_wa_status(text[]) to authenticated;
