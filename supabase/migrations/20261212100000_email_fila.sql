-- §201 — Disparo de e-mail em fila (Renovação / Banda larga / Incremento), pelo Hostinger de cada consultor.
-- Sem dado de cliente neste arquivo. Escrita só por RPC (security definer) ou pelo worker (service_role).

create table if not exists public.email_optout (
  email text primary key,
  em timestamptz not null default now(),
  origem text
);

create table if not exists public.email_liberacao (
  user_id uuid not null,
  email text not null,
  status text not null check (status in ('liberado','bloqueado')),
  em timestamptz not null default now(),
  primary key (user_id, email)
);

create table if not exists public.email_campanha (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  tipo text not null check (tipo in ('renovacao','banda_larga','incremento')),
  assunto text not null,
  corpo text not null,
  status text not null default 'ativa' check (status in ('ativa','pausada','cancelada','concluida')),
  motivo_pausa text,
  total int not null default 0,
  criado_em timestamptz not null default now()
);

create table if not exists public.email_fila (
  id bigint generated always as identity primary key,
  campanha_id bigint not null references public.email_campanha(id) on delete cascade,
  user_id uuid not null,
  carteira_id bigint references public.renovacao_carteira(id) on delete set null,
  cliente text,
  email text not null,
  token uuid not null default gen_random_uuid(),
  status text not null default 'pendente' check (status in ('pendente','enviando','enviado','erro','cancelado')),
  erro text,
  reservado_em timestamptz,
  enviado_em timestamptz,
  criado_em timestamptz not null default now()
);
create index if not exists email_fila_status_idx on public.email_fila (status, user_id);
create index if not exists email_fila_email_idx on public.email_fila (email);
create index if not exists email_fila_camp_idx on public.email_fila (campanha_id);
create unique index if not exists email_fila_token_idx on public.email_fila (token);

alter table public.email_optout enable row level security;
alter table public.email_liberacao enable row level security;
alter table public.email_campanha enable row level security;
alter table public.email_fila enable row level security;

drop policy if exists email_liberacao_select on public.email_liberacao;
create policy email_liberacao_select on public.email_liberacao for select using (user_id = auth.uid());
drop policy if exists email_campanha_select on public.email_campanha;
create policy email_campanha_select on public.email_campanha for select
  using (user_id = auth.uid() or public.get_my_role() = any (array['admin','supervisor']));
drop policy if exists email_fila_select on public.email_fila;
create policy email_fila_select on public.email_fila for select
  using (user_id = auth.uid() or public.get_my_role() = any (array['admin','supervisor']));
-- email_optout: sem policy = só service_role / RPC.

-- Alerta de endereço suspeito (não bloqueia sozinho: o consultor decide ao liberar; 'formato' nunca entra na fila).
create or replace function public.email_alerta(p_email text) returns text
language sql immutable as $$
  select case
    when p_email is null or p_email !~* '^[a-z0-9._%+\-]+@[a-z0-9\-]+(\.[a-z0-9\-]+)*\.[a-z]{2,}$' then 'formato'
    when lower(p_email) ~ '(contab|contador)' then 'setor'
    when split_part(lower(p_email),'@',1) ~ '^(fiscal|financeiro|fin|nfe|nf|nota|notas|faturamento|fatura|cobranca|rh|juridico|noreply|no-reply|nao-responda|naoresponda)([._-].*)?$' then 'setor'
    when split_part(lower(p_email),'@',2) in ('gmial.com','gmai.com','gamil.com','gmail.con','gmail.com.br','gmil.com','hotmal.com','hotmai.com','hotmail.con','outlok.com','outloo.com','yaho.com','yahoo.con','uol.com.b','bol.com.b','icloud.con') then 'dominio'
    else null end
$$;

-- Carteira do consultor logado (ou, para admin/supervisor, do consultor escolhido: só leitura) + e-mail do cadastro + situação.
drop function if exists public.email_carteira_lista();
create or replace function public.email_carteira_lista(p_consultor uuid default null)
returns table(carteira_id bigint, cnpj_digits text, razao_social text, nome_adm text, cidade text, email text,
              alerta text, liberacao text, optout boolean, recebido_30d boolean, na_fila boolean)
language sql stable security definer set search_path = public as $$
  with alvo as (
    select case when p_consultor is null or p_consultor = auth.uid() then auth.uid()
                when public.get_my_role() = any (array['admin','supervisor']) then p_consultor end as id
  ), base as (
    select r.id as carteira_id, r.cnpj_digits, r.razao_social, r.nome_adm, r.cidade,
           lower(btrim((regexp_split_to_array(c.email, '[;,\s]+'))[1])) as email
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
         exists (select 1 from email_fila f where f.email = b.email and f.status = 'pendente')
  from base b
  left join email_liberacao l on l.user_id = (select id from alvo) and l.email = b.email
  order by b.carteira_id
$$;

-- Libera / bloqueia / desfaz (p_status null) um ou vários e-mails do consultor logado.
create or replace function public.email_liberar(p_emails text[], p_status text)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'sem sessao'; end if;
  if p_status is null then
    delete from email_liberacao where user_id = auth.uid() and email = any (select lower(btrim(x)) from unnest(p_emails) x);
  else
    if p_status not in ('liberado','bloqueado') then raise exception 'status invalido'; end if;
    insert into email_liberacao (user_id, email, status)
    select auth.uid(), lower(btrim(x)), p_status from unnest(p_emails) x where btrim(x) <> ''
    on conflict (user_id, email) do update set status = excluded.status, em = now();
  end if;
  get diagnostics n = row_count;
  return n;
end $$;

-- Cria campanha e enfileira só quem está liberado, sem descadastro, sem envio nos últimos 30 dias, sem fila aberta.
create or replace function public.email_criar_campanha(p_tipo text, p_assunto text, p_corpo text, p_carteira_ids bigint[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare cid bigint; n int; sel int; r record;
begin
  if auth.uid() is null then raise exception 'sem sessao'; end if;
  if btrim(coalesce(p_assunto,'')) = '' or btrim(coalesce(p_corpo,'')) = '' then raise exception 'assunto e texto sao obrigatorios'; end if;
  if not exists (select 1 from user_email_config where user_id = auth.uid() and ativo) then
    raise exception 'conecte o seu e-mail Hostinger antes de criar a campanha';
  end if;
  select count(*) into sel from email_carteira_lista() l where l.carteira_id = any (p_carteira_ids);
  insert into email_campanha (user_id, tipo, assunto, corpo) values (auth.uid(), p_tipo, btrim(p_assunto), p_corpo) returning id into cid;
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

create or replace function public.email_campanha_acao(p_id bigint, p_acao text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from email_campanha where id = p_id and user_id = auth.uid()) then raise exception 'campanha nao encontrada'; end if;
  if p_acao = 'cancelar' then
    update email_campanha set status = 'cancelada' where id = p_id;
    update email_fila set status = 'cancelado', erro = 'cancelado pela consultora' where campanha_id = p_id and status = 'pendente';
  elsif p_acao = 'pausar' then update email_campanha set status = 'pausada', motivo_pausa = 'pausada pela consultora' where id = p_id and status = 'ativa';
  elsif p_acao = 'retomar' then update email_campanha set status = 'ativa', motivo_pausa = null where id = p_id and status = 'pausada';
  else raise exception 'acao invalida'; end if;
end $$;

-- Resumo das campanhas (do consultor logado ou, para admin/supervisor, do escolhido).
drop function if exists public.email_resumo();
create or replace function public.email_resumo(p_consultor uuid default null)
returns table(campanha_id bigint, tipo text, assunto text, status text, motivo_pausa text, criado_em timestamptz,
              total int, pendente int, enviado int, erro int, cancelado int, enviados_hoje int)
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
            ((date_trunc('day', now() at time zone 'America/Sao_Paulo')) at time zone 'America/Sao_Paulo'))
  from email_campanha c left join email_fila f on f.campanha_id = c.id
  where c.user_id = (select id from alvo)
  group by c.id order by c.id desc limit 30
$$;

-- Worker (service_role): reserva os próximos envios respeitando janela, ritmo e limite diário.
create or replace function public.email_fila_reservar(p_max_por_usuario int default 3)
returns table(fila_id bigint, campanha_id bigint, user_id uuid, email text, cliente text, token uuid, carteira_id bigint,
              assunto text, corpo text, tipo text)
language plpgsql security definer set search_path = public as $$
declare sp timestamp := now() at time zone 'America/Sao_Paulo';
begin
  perform pg_advisory_xact_lock(7201212);
  -- sem confirmação há mais de 15 min: não reenvia (evita duplicar); vira erro
  update email_fila set status = 'erro', erro = 'sem confirmacao de envio' where status = 'enviando' and reservado_em < now() - interval '15 minutes';
  update email_fila f set status = 'cancelado', erro = 'descadastrado' where f.status = 'pendente' and exists (select 1 from email_optout o where o.email = f.email);
  update email_campanha c set status = 'concluida' where c.status = 'ativa'
    and not exists (select 1 from email_fila f where f.campanha_id = c.id and f.status in ('pendente','enviando'));
  if extract(isodow from sp) > 5 or extract(hour from sp) < 8 or extract(hour from sp) >= 18 then return; end if;
  return query
  with uso as (
    select f.user_id, count(*) filter (where f.reservado_em > now() - interval '1 hour')::int h,
           count(*) filter (where f.reservado_em >= ((date_trunc('day', sp)) at time zone 'America/Sao_Paulo'))::int d
    from email_fila f where f.reservado_em is not null group by f.user_id
  ), cand as (
    select f.id, f.user_id, row_number() over (partition by f.user_id order by f.id) rn
    from email_fila f join email_campanha c on c.id = f.campanha_id and c.status = 'ativa'
    where f.status = 'pendente'
  ), ok as (
    select c.id from cand c left join uso u on u.user_id = c.user_id
    where c.rn <= least(p_max_por_usuario, 20 - coalesce(u.h,0), 100 - coalesce(u.d,0))
  ), res as (
    update email_fila f set status = 'enviando', reservado_em = now() from ok where f.id = ok.id returning f.*
  )
  select r.id, r.campanha_id, r.user_id, r.email, r.cliente, r.token, r.carteira_id, c.assunto, c.corpo, c.tipo
  from res r join email_campanha c on c.id = r.campanha_id;
end $$;

-- Descadastro (service_role): pelo token do link no rodapé.
create or replace function public.email_descadastrar(p_token uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_email text;
begin
  select f.email into v_email from email_fila f where f.token = p_token;
  if v_email is null then return false; end if;
  insert into email_optout (email, origem) values (v_email, 'link') on conflict do nothing;
  update email_fila set status = 'cancelado', erro = 'descadastrado' where email = v_email and status = 'pendente';
  return true;
end $$;

revoke all on function public.email_fila_reservar(int) from public, anon, authenticated;
revoke all on function public.email_descadastrar(uuid) from public, anon, authenticated;
grant execute on function public.email_fila_reservar(int) to service_role;
grant execute on function public.email_descadastrar(uuid) to service_role;
grant execute on function public.email_carteira_lista(uuid) to authenticated;
grant execute on function public.email_liberar(text[], text) to authenticated;
grant execute on function public.email_criar_campanha(text, text, text, bigint[]) to authenticated;
grant execute on function public.email_campanha_acao(bigint, text) to authenticated;
grant execute on function public.email_resumo(uuid) to authenticated;
