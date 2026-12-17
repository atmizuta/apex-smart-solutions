-- §219 Chamados internos entre equipes (17/12/2026, pedido do Anderson).
-- Qualquer usuário logado abre um chamado para uma equipe (Vendas, BKO, Renovação, Supervisão), escolhendo o tipo numa lista
-- suspensa. O tipo diz quais campos pedir (ex.: Troca de chip = razão social, CNPJ, endereço com CEP e linha). Cada chamado tem
-- status (aberto, em andamento, resolvido, cancelado) e conversa. Quem atende cada equipe fica em chamado_atendentes (começa só
-- com o Anderson, em todas). Tabelas fechadas (RLS sem política, sem grant): tudo passa pelas funções ch_*.

create table if not exists public.chamado_tipos (
  id integer generated always as identity primary key,
  nome text not null,
  equipe_padrao text check (equipe_padrao in ('vendas', 'bko', 'renovacao', 'supervisao')),
  campos text[] not null default '{}',
  descricao_obrigatoria boolean not null default true,
  ativo boolean not null default true,
  ordem integer not null default 100,
  criado_em timestamptz not null default now(),
  check (campos <@ array['razao_social', 'cnpj', 'endereco', 'linha', 'pedido']::text[])
);
create unique index if not exists chamado_tipos_nome on public.chamado_tipos (lower(nome));

create table if not exists public.chamado_atendentes (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  equipe text not null check (equipe in ('vendas', 'bko', 'renovacao', 'supervisao')),
  primary key (profile_id, equipe)
);

create table if not exists public.chamados (
  id bigint generated always as identity primary key,
  tipo_id integer references public.chamado_tipos(id),
  tipo_nome text not null,
  origem text not null check (origem in ('vendas', 'bko', 'renovacao', 'supervisao')),
  destino text not null check (destino in ('vendas', 'bko', 'renovacao', 'supervisao')),
  solicitante uuid not null,
  solicitante_nome text,
  operacao text,
  dados jsonb not null default '{}'::jsonb,
  descricao text,
  status text not null default 'aberto' check (status in ('aberto', 'andamento', 'resolvido', 'cancelado')),
  atendente uuid,
  atendente_nome text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  resolvido_em timestamptz,
  ultima_msg_em timestamptz not null default now(),
  ultima_msg_autor uuid,
  lido_solicitante_em timestamptz,
  lido_atendimento_em timestamptz
);
create index if not exists chamados_destino on public.chamados (destino, status);
create index if not exists chamados_solicitante on public.chamados (solicitante, criado_em desc);

create table if not exists public.chamado_mensagens (
  id bigint generated always as identity primary key,
  chamado_id bigint not null references public.chamados(id) on delete cascade,
  autor uuid,
  autor_nome text,
  texto text not null,
  sistema boolean not null default false,
  em timestamptz not null default now()
);
create index if not exists chamado_mensagens_ch on public.chamado_mensagens (chamado_id, em);

alter table public.chamado_tipos enable row level security;
alter table public.chamado_atendentes enable row level security;
alter table public.chamados enable row level security;
alter table public.chamado_mensagens enable row level security;
revoke all on public.chamado_tipos, public.chamado_atendentes, public.chamados, public.chamado_mensagens from anon, authenticated;

-- Tipos iniciais e atendimento inicial (Anderson em todas as equipes).
insert into public.chamado_tipos (nome, equipe_padrao, campos, descricao_obrigatoria, ordem)
select 'Troca de chip', 'bko', array['razao_social', 'cnpj', 'endereco', 'linha'], false, 10
 where not exists (select 1 from public.chamado_tipos where lower(nome) = 'troca de chip');
insert into public.chamado_tipos (nome, equipe_padrao, campos, descricao_obrigatoria, ordem)
select 'Dúvida / informação', null, '{}', true, 20
 where not exists (select 1 from public.chamado_tipos where lower(nome) = lower('Dúvida / informação'));
insert into public.chamado_atendentes (profile_id, equipe)
select p.id, e.equipe from public.profiles p cross join (values ('vendas'), ('bko'), ('renovacao'), ('supervisao')) e(equipe)
 where p.nome = 'Anderson' and p.role = 'admin'
on conflict do nothing;

-- Equipes que eu atendo.
create or replace function public.ch_minhas_equipes()
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(equipe order by equipe), '{}') from public.chamado_atendentes where profile_id = auth.uid();
$$;
revoke all on function public.ch_minhas_equipes() from public, anon, authenticated;

create or replace function public.ch_pode_ver(p_id bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chamados c where c.id = p_id
                   and (c.solicitante = auth.uid() or c.destino = any(public.ch_minhas_equipes())));
$$;
revoke all on function public.ch_pode_ver(bigint) from public, anon, authenticated;

-- Configuração da tela: tipos, equipes que atendo, se posso cadastrar tipos (admin).
create or replace function public.ch_config()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_role text := (select role from public.profiles where id = auth.uid());
begin
  if auth.uid() is null or v_role is null then raise exception 'não autenticado'; end if;
  return jsonb_build_object(
    'atendo', to_jsonb(public.ch_minhas_equipes()),
    'gerir_tipos', v_role = 'admin',
    'tipos', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'nome', t.nome, 'equipe_padrao', t.equipe_padrao, 'campos', to_jsonb(t.campos),
                                  'descricao_obrigatoria', t.descricao_obrigatoria, 'ativo', t.ativo, 'ordem', t.ordem) order by t.ordem, t.nome)
                         from public.chamado_tipos t where t.ativo or v_role = 'admin'), '[]'::jsonb));
end $$;
revoke all on function public.ch_config() from public, anon;
grant execute on function public.ch_config() to authenticated;

-- Abrir chamado. p_dados traz os campos do tipo; o banco confere cada um.
create or replace function public.ch_abrir(p_tipo integer, p_origem text, p_destino text, p_dados jsonb, p_descricao text)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_u uuid := auth.uid(); v_p public.profiles%rowtype; v_t public.chamado_tipos%rowtype;
  v_d jsonb := '{}'::jsonb; v_txt text; v_id bigint; v_desc text := nullif(btrim(coalesce(p_descricao, '')), '');
  v_ufs text[] := array['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
begin
  if v_u is null then raise exception 'não autenticado'; end if;
  select * into v_p from public.profiles where id = v_u;
  if not found then raise exception 'não autenticado'; end if;
  select * into v_t from public.chamado_tipos where id = p_tipo and ativo;
  if not found then raise exception 'Tipo de chamado inválido.' using errcode = '22023'; end if;
  if coalesce(p_origem, '') not in ('vendas', 'bko', 'renovacao', 'supervisao') then raise exception 'Escolha a sua equipe.' using errcode = '22023'; end if;
  if coalesce(p_destino, '') not in ('vendas', 'bko', 'renovacao', 'supervisao') then raise exception 'Escolha a equipe de destino.' using errcode = '22023'; end if;
  p_dados := coalesce(p_dados, '{}'::jsonb);

  if 'razao_social' = any(v_t.campos) then
    v_txt := btrim(coalesce(p_dados->>'razao_social', ''));
    if length(v_txt) < 2 or length(v_txt) > 200 then raise exception 'Informe a razão social.' using errcode = '22023'; end if;
    v_d := v_d || jsonb_build_object('razao_social', v_txt);
  end if;
  if 'cnpj' = any(v_t.campos) then
    v_txt := regexp_replace(coalesce(p_dados->>'cnpj', ''), '\D', '', 'g');
    if not coalesce(public.leads_cnpj_valido(v_txt), false) then raise exception 'CNPJ inválido.' using errcode = '22023'; end if;
    v_d := v_d || jsonb_build_object('cnpj', v_txt);
  end if;
  if 'endereco' = any(v_t.campos) then
    v_txt := regexp_replace(coalesce(p_dados->>'cep', ''), '\D', '', 'g');
    if v_txt !~ '^\d{8}$' then raise exception 'CEP inválido (8 números).' using errcode = '22023'; end if;
    if length(btrim(coalesce(p_dados->>'logradouro', ''))) < 3 then raise exception 'Informe a rua/avenida.' using errcode = '22023'; end if;
    if btrim(coalesce(p_dados->>'numero', '')) = '' then raise exception 'Informe o número do endereço (ou S/N).' using errcode = '22023'; end if;
    if length(btrim(coalesce(p_dados->>'cidade', ''))) < 2 then raise exception 'Informe a cidade.' using errcode = '22023'; end if;
    if upper(btrim(coalesce(p_dados->>'uf', ''))) <> all(v_ufs) then raise exception 'UF inválida.' using errcode = '22023'; end if;
    v_d := v_d || jsonb_build_object('cep', v_txt, 'logradouro', left(btrim(p_dados->>'logradouro'), 200), 'numero', left(btrim(p_dados->>'numero'), 20),
                                     'complemento', left(btrim(coalesce(p_dados->>'complemento', '')), 100), 'bairro', left(btrim(coalesce(p_dados->>'bairro', '')), 100),
                                     'cidade', left(btrim(p_dados->>'cidade'), 100), 'uf', upper(btrim(p_dados->>'uf')));
  end if;
  if 'linha' = any(v_t.campos) then
    v_txt := regexp_replace(coalesce(p_dados->>'linha', ''), '\D', '', 'g');
    if v_txt !~ '^[1-9][1-9]\d{8,9}$' then raise exception 'Número da linha inválido (DDD + número).' using errcode = '22023'; end if;
    v_d := v_d || jsonb_build_object('linha', v_txt);
  end if;
  if 'pedido' = any(v_t.campos) then
    v_txt := btrim(coalesce(p_dados->>'pedido', ''));
    if v_txt = '' or length(v_txt) > 40 then raise exception 'Informe o número do pedido.' using errcode = '22023'; end if;
    v_d := v_d || jsonb_build_object('pedido', v_txt);
  end if;
  if v_t.descricao_obrigatoria and v_desc is null then raise exception 'Descreva o chamado.' using errcode = '22023'; end if;
  if length(coalesce(v_desc, '')) > 4000 then raise exception 'Descrição muito longa (máx. 4000 caracteres).' using errcode = '22023'; end if;

  -- mesma linha com troca de chip ainda aberta: não duplica
  if v_d ? 'linha' and exists (select 1 from public.chamados c where c.tipo_id = v_t.id and c.dados->>'linha' = v_d->>'linha' and c.status in ('aberto', 'andamento')) then
    raise exception 'Já existe um chamado aberto deste tipo para esta linha.' using errcode = '23505';
  end if;

  insert into public.chamados (tipo_id, tipo_nome, origem, destino, solicitante, solicitante_nome, operacao, dados, descricao, ultima_msg_autor, lido_solicitante_em)
  values (v_t.id, v_t.nome, p_origem, p_destino, v_u, v_p.nome, v_p.operacao, v_d, v_desc, v_u, now())
  returning id into v_id;
  insert into public.chamado_mensagens (chamado_id, autor, autor_nome, texto, sistema) values (v_id, v_u, v_p.nome, 'Chamado aberto.', true);
  return v_id;
end $$;
revoke all on function public.ch_abrir(integer, text, text, jsonb, text) from public, anon;
grant execute on function public.ch_abrir(integer, text, text, jsonb, text) to authenticated;

-- Lista: 'meus' (que abri) ou 'atender' (das equipes que atendo). nao_lido = mensagem do outro lado que ainda não vi.
create or replace function public.ch_lista(p_escopo text default 'meus')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_u uuid := auth.uid(); v_eq text[] := public.ch_minhas_equipes();
begin
  if v_u is null then raise exception 'não autenticado'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'tipo', c.tipo_nome, 'origem', c.origem, 'destino', c.destino, 'solicitante', c.solicitante_nome,
             'atendente', c.atendente_nome, 'status', c.status, 'criado_em', c.criado_em, 'atualizado_em', c.atualizado_em, 'dados', c.dados,
             'descricao', left(coalesce(c.descricao, ''), 200),
             'nao_lido', case when p_escopo = 'atender'
                              then (c.status = 'aberto' and c.lido_atendimento_em is null) or (c.ultima_msg_autor is distinct from v_u and c.ultima_msg_autor = c.solicitante and c.ultima_msg_em > coalesce(c.lido_atendimento_em, '-infinity'))
                              else c.ultima_msg_autor is distinct from v_u and c.ultima_msg_em > coalesce(c.lido_solicitante_em, '-infinity') end)
             order by case when c.status in ('aberto', 'andamento') then 0 else 1 end, c.ultima_msg_em desc)
      from (select * from public.chamados x
             where case when p_escopo = 'atender' then x.destino = any(v_eq) else x.solicitante = v_u end
             order by x.ultima_msg_em desc limit 500) c), '[]'::jsonb);
end $$;
revoke all on function public.ch_lista(text) from public, anon;
grant execute on function public.ch_lista(text) to authenticated;

-- Contador do menu: chamados para atender com novidade + respostas não lidas nos meus.
create or replace function public.ch_contagem()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_u uuid := auth.uid(); v_eq text[] := public.ch_minhas_equipes();
begin
  if v_u is null then raise exception 'não autenticado'; end if;
  return jsonb_build_object(
    'atender', (select count(*) from public.chamados c where c.destino = any(v_eq) and c.status in ('aberto', 'andamento')
                  and ((c.status = 'aberto' and c.lido_atendimento_em is null)
                       or (c.ultima_msg_autor = c.solicitante and c.ultima_msg_autor is distinct from v_u and c.ultima_msg_em > coalesce(c.lido_atendimento_em, '-infinity')))),
    'meus', (select count(*) from public.chamados c where c.solicitante = v_u and c.ultima_msg_autor is distinct from v_u
               and c.ultima_msg_em > coalesce(c.lido_solicitante_em, '-infinity')));
end $$;
revoke all on function public.ch_contagem() from public, anon;
grant execute on function public.ch_contagem() to authenticated;

-- Detalhe com a conversa; marca como lido para o lado de quem abriu.
create or replace function public.ch_detalhe(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_u uuid := auth.uid(); v_c public.chamados%rowtype; v_atendo boolean;
begin
  if v_u is null then raise exception 'não autenticado'; end if;
  select * into v_c from public.chamados where id = p_id;
  if not found or not public.ch_pode_ver(p_id) then raise exception 'sem permissão' using errcode = '42501'; end if;
  v_atendo := v_c.destino = any(public.ch_minhas_equipes());
  if v_c.solicitante = v_u then update public.chamados set lido_solicitante_em = now() where id = p_id; end if;
  if v_atendo then update public.chamados set lido_atendimento_em = now() where id = p_id; end if;
  return jsonb_build_object('id', v_c.id, 'tipo', v_c.tipo_nome, 'origem', v_c.origem, 'destino', v_c.destino, 'solicitante', v_c.solicitante_nome,
    'operacao', v_c.operacao, 'atendente', v_c.atendente_nome, 'status', v_c.status, 'criado_em', v_c.criado_em, 'resolvido_em', v_c.resolvido_em,
    'dados', v_c.dados, 'descricao', v_c.descricao, 'sou_solicitante', v_c.solicitante = v_u, 'atendo', v_atendo,
    'mensagens', coalesce((select jsonb_agg(jsonb_build_object('autor', m.autor_nome, 'meu', m.autor = v_u, 'texto', m.texto, 'sistema', m.sistema, 'em', m.em) order by m.em, m.id)
                             from public.chamado_mensagens m where m.chamado_id = p_id), '[]'::jsonb));
end $$;
revoke all on function public.ch_detalhe(bigint) from public, anon;
grant execute on function public.ch_detalhe(bigint) to authenticated;

-- Mensagem e/ou mudança de status. Quem atende muda para qualquer status; quem abriu pode cancelar ou reabrir um resolvido.
create or replace function public.ch_responder(p_id bigint, p_texto text default null, p_status text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_u uuid := auth.uid(); v_nome text; v_c public.chamados%rowtype; v_atendo boolean; v_txt text := nullif(btrim(coalesce(p_texto, '')), '');
  v_rot jsonb := '{"aberto":"Aberto","andamento":"Em andamento","resolvido":"Resolvido","cancelado":"Cancelado"}';
begin
  if v_u is null then raise exception 'não autenticado'; end if;
  select * into v_c from public.chamados where id = p_id for update;
  if not found or not public.ch_pode_ver(p_id) then raise exception 'sem permissão' using errcode = '42501'; end if;
  v_atendo := v_c.destino = any(public.ch_minhas_equipes());
  v_nome := (select nome from public.profiles where id = v_u);
  if v_txt is null and p_status is null then raise exception 'Escreva uma mensagem.' using errcode = '22023'; end if;
  if length(coalesce(v_txt, '')) > 4000 then raise exception 'Mensagem muito longa (máx. 4000 caracteres).' using errcode = '22023'; end if;
  if p_status is not null and p_status not in ('aberto', 'andamento', 'resolvido', 'cancelado') then raise exception 'status inválido' using errcode = '22023'; end if;
  if p_status is not null and not v_atendo then
    if not ((p_status = 'cancelado' and v_c.status in ('aberto', 'andamento')) or (p_status = 'aberto' and v_c.status = 'resolvido')) then
      raise exception 'sem permissão' using errcode = '42501';
    end if;
  end if;
  if v_txt is not null and p_status is null and v_c.status in ('resolvido', 'cancelado') and not v_atendo then
    raise exception 'Chamado encerrado. Reabra para continuar a conversa.' using errcode = '22023';
  end if;

  if p_status is not null and p_status <> v_c.status then
    update public.chamados set status = p_status, atualizado_em = now(),
           resolvido_em = case when p_status in ('resolvido', 'cancelado') then now() else null end,
           atendente = case when v_atendo then v_u else atendente end, atendente_nome = case when v_atendo then v_nome else atendente_nome end
     where id = p_id;
    insert into public.chamado_mensagens (chamado_id, autor, autor_nome, texto, sistema)
    values (p_id, v_u, v_nome, 'Status: ' || (v_rot->>p_status) || '.', true);
  end if;
  if v_txt is not null then
    insert into public.chamado_mensagens (chamado_id, autor, autor_nome, texto) values (p_id, v_u, v_nome, v_txt);
    -- quem atende e responde um chamado aberto assume o atendimento
    update public.chamados set status = case when v_atendo and status = 'aberto' and p_status is null then 'andamento' else status end,
           atendente = case when v_atendo then v_u else atendente end, atendente_nome = case when v_atendo then v_nome else atendente_nome end
     where id = p_id;
  end if;
  update public.chamados set ultima_msg_em = now(), ultima_msg_autor = v_u, atualizado_em = now(),
         lido_solicitante_em = case when solicitante = v_u then now() else lido_solicitante_em end,
         lido_atendimento_em = case when v_atendo then now() else lido_atendimento_em end
   where id = p_id;
end $$;
revoke all on function public.ch_responder(bigint, text, text) from public, anon;
grant execute on function public.ch_responder(bigint, text, text) to authenticated;

-- Cadastro de tipos (só admin). p: {id?, nome, equipe_padrao, campos[], descricao_obrigatoria, ativo, ordem}
create or replace function public.ch_tipo_salvar(p jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare v_id integer := nullif(p->>'id', '')::integer; v_nome text := btrim(coalesce(p->>'nome', ''));
  v_eq text := nullif(p->>'equipe_padrao', ''); v_campos text[];
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if length(v_nome) < 2 or length(v_nome) > 80 then raise exception 'Informe o nome do tipo.' using errcode = '22023'; end if;
  if v_eq is not null and v_eq not in ('vendas', 'bko', 'renovacao', 'supervisao') then raise exception 'Equipe inválida.' using errcode = '22023'; end if;
  select coalesce(array_agg(x), '{}') into v_campos from jsonb_array_elements_text(coalesce(p->'campos', '[]'::jsonb)) x;
  if not v_campos <@ array['razao_social', 'cnpj', 'endereco', 'linha', 'pedido']::text[] then raise exception 'Campo inválido.' using errcode = '22023'; end if;
  if exists (select 1 from public.chamado_tipos where lower(nome) = lower(v_nome) and id is distinct from v_id) then
    raise exception 'Já existe um tipo com esse nome.' using errcode = '23505';
  end if;
  if v_id is null then
    insert into public.chamado_tipos (nome, equipe_padrao, campos, descricao_obrigatoria, ativo, ordem)
    values (v_nome, v_eq, v_campos, coalesce((p->>'descricao_obrigatoria')::boolean, true), coalesce((p->>'ativo')::boolean, true),
            coalesce(nullif(p->>'ordem', '')::integer, (select coalesce(max(ordem), 0) + 10 from public.chamado_tipos)))
    returning id into v_id;
  else
    update public.chamado_tipos set nome = v_nome, equipe_padrao = v_eq, campos = v_campos,
           descricao_obrigatoria = coalesce((p->>'descricao_obrigatoria')::boolean, descricao_obrigatoria),
           ativo = coalesce((p->>'ativo')::boolean, ativo), ordem = coalesce(nullif(p->>'ordem', '')::integer, ordem)
     where id = v_id;
    if not found then raise exception 'Tipo não encontrado.' using errcode = '22023'; end if;
  end if;
  return v_id;
end $$;
revoke all on function public.ch_tipo_salvar(jsonb) from public, anon;
grant execute on function public.ch_tipo_salvar(jsonb) to authenticated;
