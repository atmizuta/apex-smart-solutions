-- §194 (08/12/2026, Rafael): link curto da biometria. O cliente recebe apexsmart.com.br/<código> em vez do link do
-- Serasa (que ele via e desistia antes de clicar). A página abrir.html chama bio_abrir (chave anon), conta a abertura e
-- redireciona. Spec: docs/superpowers/specs/2026-12-08-link-curto-biometria-design.md.
-- Não apaga nenhum objeto. Aplicar com execute_sql (begin/commit). Conferência: supabase/tests/bio_links_check.sql (desfaz tudo).
begin;

create table if not exists public.bio_links (
  codigo             text primary key check (codigo ~ '^([0-9]{8}-[2-9a-km-np-z]{7}|[2-9a-km-np-z]{7})$'),
  link               text not null check (link ~ '^https://\S+$' and length(link) <= 2000),
  cnpj               text check (cnpj ~ '^[0-9]{14}$'),
  nome_cliente       text check (length(nome_cliente) <= 150),
  criado_por         uuid not null references public.profiles(id) on delete cascade,
  criado_em          timestamptz not null default now(),
  expira_em          timestamptz not null default now() + interval '24 hours',
  aberto_primeiro_em timestamptz,
  aberto_ultimo_em   timestamptz,
  aberturas          int not null default 0
);
create index if not exists bio_links_criado_por_idx on public.bio_links (criado_por, criado_em desc);
create index if not exists bio_links_criado_em_idx on public.bio_links (criado_em desc);
alter table public.bio_links enable row level security;   -- sem policy: só pelas funções abaixo
revoke all on table public.bio_links from public, anon, authenticated;

-- n símbolos do alfabeto sem 0/1/l/o. 256 é múltiplo de 32: byte % 32 não tem viés.
create or replace function public.bio_codigo_aleatorio(n int)
 returns text language sql volatile set search_path to 'public'
as $function$
  select string_agg(substr('23456789abcdefghijkmnpqrstuvwxyz', (get_byte(x.b, i) % 32) + 1, 1), '' order by i)
    from (select extensions.gen_random_bytes(n) as b) x, generate_series(0, n - 1) as i
$function$;

create or replace function public.bio_link_criar(p_link text, p_cnpj text, p_nome text)
 returns text language plpgsql volatile security definer set search_path to 'public'
as $function$
declare
  v_role text;
  v_link text := trim(coalesce(p_link, ''));
  v_cnpj text := nullif(regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g'), '');
  v_nome text := left(nullif(trim(coalesce(p_nome, '')), ''), 150);
  v_cod  text;
  i int;
begin
  select p.role into v_role from public.profiles p where p.id = auth.uid();
  if v_role is null or v_role not in ('admin', 'supervisor', 'consultor') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if v_link !~ '^https://\S+$' or length(v_link) > 2000 then
    raise exception 'link inválido' using errcode = '22023';
  end if;
  if v_cnpj is not null and not public.leads_cnpj_valido(v_cnpj) then
    raise exception 'CNPJ inválido' using errcode = '22023';
  end if;

  -- mesmo link + CNPJ do mesmo consultor ainda válido: devolve o mesmo código
  select b.codigo into v_cod from public.bio_links b
   where b.criado_por = auth.uid() and b.link = v_link and b.cnpj is not distinct from v_cnpj and b.expira_em > now()
   order by b.criado_em desc limit 1;
  if v_cod is not null then
    update public.bio_links b set nome_cliente = v_nome where b.codigo = v_cod and b.nome_cliente is distinct from v_nome;
    return v_cod;
  end if;

  for i in 1..5 loop
    v_cod := case when v_cnpj is null then public.bio_codigo_aleatorio(7)
                  else substr(v_cnpj, 1, 8) || '-' || public.bio_codigo_aleatorio(7) end;
    begin
      insert into public.bio_links (codigo, link, cnpj, nome_cliente, criado_por) values (v_cod, v_link, v_cnpj, v_nome, auth.uid());
      return v_cod;
    exception when unique_violation then null;  -- código já usado: sorteia de novo
    end;
  end loop;
  raise exception 'não foi possível gerar o código, tente de novo';
end
$function$;

create or replace function public.bio_abrir(p_codigo text)
 returns jsonb language plpgsql volatile security definer set search_path to 'public'
as $function$
declare v text := lower(trim(coalesce(p_codigo, ''))); v_link text;
begin
  if v !~ '^([0-9]{8}-[2-9a-km-np-z]{7}|[2-9a-km-np-z]{7})$' then
    return jsonb_build_object('status', 'nao_encontrado');
  end if;
  update public.bio_links b
     set aberturas = b.aberturas + 1, aberto_ultimo_em = now(), aberto_primeiro_em = coalesce(b.aberto_primeiro_em, now())
   where b.codigo = v and b.expira_em > now()
  returning b.link into v_link;
  if v_link is not null then return jsonb_build_object('status', 'ok', 'link', v_link); end if;
  if exists (select 1 from public.bio_links b where b.codigo = v) then return jsonb_build_object('status', 'expirado'); end if;
  return jsonb_build_object('status', 'nao_encontrado');
end
$function$;

-- Sem a coluna link: a tela só precisa do status, e o link do Serasa não volta para o navegador.
create or replace function public.bio_links_lista()
 returns table(codigo text, nome_cliente text, cnpj text, criado_em timestamptz, expira_em timestamptz,
               aberto_primeiro_em timestamptz, aberto_ultimo_em timestamptz, aberturas int, consultor text)
 language sql stable security definer set search_path to 'public'
as $function$
  select b.codigo, b.nome_cliente, b.cnpj, b.criado_em, b.expira_em, b.aberto_primeiro_em, b.aberto_ultimo_em, b.aberturas, p.nome
    from public.bio_links b left join public.profiles p on p.id = b.criado_por
   where b.criado_em > now() - interval '3 days'
     and (b.criado_por = auth.uid() or public.tv_eh_gestor())
   order by b.criado_em desc
$function$;

revoke all on function public.bio_codigo_aleatorio(int) from public, anon, authenticated;
revoke all on function public.bio_link_criar(text, text, text) from public, anon;
revoke all on function public.bio_abrir(text) from public;
revoke all on function public.bio_links_lista() from public, anon;
grant execute on function public.bio_link_criar(text, text, text) to authenticated, service_role;
grant execute on function public.bio_abrir(text) to anon, authenticated, service_role;
grant execute on function public.bio_links_lista() to authenticated, service_role;

commit;
