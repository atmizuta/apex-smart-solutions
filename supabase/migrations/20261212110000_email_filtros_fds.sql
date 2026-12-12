-- §201 (complemento) — filtros da carteira na aba E-mails e envio em fim de semana por pedido do consultor.
-- Sem dado de cliente neste arquivo.

alter table public.email_campanha add column if not exists fim_de_semana boolean not null default false;

-- Lista com os atributos usados nos filtros (linhas, apto, viabilidade de banda larga, cidade, classificação).
drop function if exists public.email_carteira_lista(uuid);
create or replace function public.email_carteira_lista(p_consultor uuid default null)
returns table(carteira_id bigint, cnpj_digits text, razao_social text, nome_adm text, cidade text, email text,
              alerta text, liberacao text, optout boolean, recebido_30d boolean, na_fila boolean,
              linhas_voz int, apto text, fixa_viavel boolean, tem_fixa boolean, classificacao text)
language sql stable security definer set search_path = public as $$
  with alvo as (
    select case when p_consultor is null or p_consultor = auth.uid() then auth.uid()
                when public.get_my_role() = any (array['admin','supervisor']) then p_consultor end as id
  ), base as (
    select r.id as carteira_id, r.cnpj_digits, r.razao_social, r.nome_adm, r.cidade,
           lower(btrim((regexp_split_to_array(c.email, '[;,\s]+'))[1])) as email,
           r.linhas_voz, r.apto, r.fixa_viavel, r.tem_fixa, r.classificacao
    from renovacao_carteira r
    left join lateral (
      select cl.email from clientes cl
      where cl.cnpj_digits = r.cnpj_digits and coalesce(btrim(cl.email), '') <> ''
      order by cl.atualizado_em desc nulls last limit 1
    ) c on true
    where r.consultor_id = (select id from alvo)
  )
  select b.carteira_id, b.cnpj_digits, b.razao_social, b.nome_adm, b.cidade, b.email,
         case when b.email is null or b.email = '' then 'sem_email'
              else coalesce(public.email_alerta(b.email),
                            case when count(*) over (partition by b.email) > 1 then 'repetido' end) end,
         l.status,
         exists (select 1 from email_optout o where o.email = b.email),
         exists (select 1 from email_fila f where f.email = b.email and f.status in ('enviando','enviado')
                 and f.reservado_em > now() - interval '30 days'),
         exists (select 1 from email_fila f where f.email = b.email and f.status = 'pendente'),
         b.linhas_voz, b.apto, b.fixa_viavel, b.tem_fixa, b.classificacao
  from base b
  left join email_liberacao l on l.user_id = (select id from alvo) and l.email = b.email
  order by b.carteira_id
$$;
grant execute on function public.email_carteira_lista(uuid) to authenticated;

-- Campanha com a opção de enviar também aos sábados e domingos (decisão do consultor, por campanha).
drop function if exists public.email_criar_campanha(text, text, text, bigint[]);
create or replace function public.email_criar_campanha(p_tipo text, p_assunto text, p_corpo text, p_carteira_ids bigint[], p_fim_de_semana boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cid bigint; n int; sel int;
begin
  if auth.uid() is null then raise exception 'sem sessao'; end if;
  if btrim(coalesce(p_assunto,'')) = '' or btrim(coalesce(p_corpo,'')) = '' then raise exception 'assunto e texto sao obrigatorios'; end if;
  if not exists (select 1 from user_email_config where user_id = auth.uid() and ativo) then
    raise exception 'conecte o seu e-mail Hostinger antes de criar a campanha';
  end if;
  select count(*) into sel from email_carteira_lista() l where l.carteira_id = any (p_carteira_ids);
  insert into email_campanha (user_id, tipo, assunto, corpo, fim_de_semana)
  values (auth.uid(), p_tipo, btrim(p_assunto), p_corpo, coalesce(p_fim_de_semana, false)) returning id into cid;
  insert into email_fila (campanha_id, user_id, carteira_id, cliente, email)
  select cid, auth.uid(), l.carteira_id, coalesce(nullif(l.razao_social,''), l.nome_adm), l.email
  from email_carteira_lista() l
  where l.carteira_id = any (p_carteira_ids) and l.liberacao = 'liberado'
    and coalesce(l.alerta,'') not in ('formato','sem_email') and not l.optout and not l.recebido_30d and not l.na_fila;
  get diagnostics n = row_count;
  update email_campanha set total = n where id = cid;
  if n = 0 then update email_campanha set status = 'cancelada', motivo_pausa = 'nenhum cliente elegivel' where id = cid; end if;
  return jsonb_build_object('campanha_id', cid, 'enfileirados', n, 'selecionados', sel);
end $$;
grant execute on function public.email_criar_campanha(text, text, text, bigint[], boolean) to authenticated;

-- Worker: dia útil 8h-18h para todas; sábado e domingo (8h-18h) só para campanhas marcadas com fim_de_semana.
create or replace function public.email_fila_reservar(p_max_por_usuario int default 3)
returns table(fila_id bigint, campanha_id bigint, user_id uuid, email text, cliente text, token uuid, carteira_id bigint,
              assunto text, corpo text, tipo text)
language plpgsql security definer set search_path = public as $$
declare sp timestamp := now() at time zone 'America/Sao_Paulo';
        fds boolean := extract(isodow from now() at time zone 'America/Sao_Paulo') > 5;
begin
  perform pg_advisory_xact_lock(7201212);
  update email_fila set status = 'erro', erro = 'sem confirmacao de envio' where status = 'enviando' and reservado_em < now() - interval '15 minutes';
  update email_fila f set status = 'cancelado', erro = 'descadastrado' where f.status = 'pendente' and exists (select 1 from email_optout o where o.email = f.email);
  update email_campanha c set status = 'concluida' where c.status = 'ativa'
    and not exists (select 1 from email_fila f where f.campanha_id = c.id and f.status in ('pendente','enviando'));
  if extract(hour from sp) < 8 or extract(hour from sp) >= 18 then return; end if;
  return query
  with uso as (
    select f.user_id, (count(*) filter (where f.reservado_em > now() - interval '1 hour'))::int h,
           (count(*) filter (where f.reservado_em >= ((date_trunc('day', sp)) at time zone 'America/Sao_Paulo')))::int d
    from email_fila f where f.reservado_em is not null group by f.user_id
  ), cand as (
    select f.id, f.user_id, row_number() over (partition by f.user_id order by f.id) rn
    from email_fila f join email_campanha c on c.id = f.campanha_id and c.status = 'ativa'
    where f.status = 'pendente' and (not fds or c.fim_de_semana)
  ), ok as (
    select c.id from cand c left join uso u on u.user_id = c.user_id
    where c.rn <= least(p_max_por_usuario, 20 - coalesce(u.h,0), 100 - coalesce(u.d,0))
  ), res as (
    update email_fila f set status = 'enviando', reservado_em = now() from ok where f.id = ok.id returning f.*
  )
  select r.id, r.campanha_id, r.user_id, r.email, r.cliente, r.token, r.carteira_id, c.assunto, c.corpo, c.tipo
  from res r join email_campanha c on c.id = r.campanha_id;
end $$;
revoke all on function public.email_fila_reservar(int) from public, anon, authenticated;
grant execute on function public.email_fila_reservar(int) to service_role;

-- Resumo passa a informar se a campanha envia em fim de semana.
drop function if exists public.email_resumo(uuid);
create or replace function public.email_resumo(p_consultor uuid default null)
returns table(campanha_id bigint, tipo text, assunto text, status text, motivo_pausa text, criado_em timestamptz,
              total int, pendente int, enviado int, erro int, cancelado int, enviados_hoje int, fim_de_semana boolean)
language sql stable security definer set search_path = public as $$
  with alvo as (
    select case when p_consultor is null or p_consultor = auth.uid() then auth.uid()
                when public.get_my_role() = any (array['admin','supervisor']) then p_consultor end as id
  )
  select c.id, c.tipo, c.assunto, c.status, c.motivo_pausa, c.criado_em, c.total,
         (count(*) filter (where f.status in ('pendente','enviando')))::int,
         (count(*) filter (where f.status = 'enviado'))::int,
         (count(*) filter (where f.status = 'erro'))::int,
         (count(*) filter (where f.status = 'cancelado'))::int,
         (select count(*)::int from email_fila x where x.user_id = (select id from alvo) and x.reservado_em >=
            ((date_trunc('day', now() at time zone 'America/Sao_Paulo')) at time zone 'America/Sao_Paulo')),
         c.fim_de_semana
  from email_campanha c left join email_fila f on f.campanha_id = c.id
  where c.user_id = (select id from alvo)
  group by c.id order by c.id desc limit 30
$$;
grant execute on function public.email_resumo(uuid) to authenticated;
