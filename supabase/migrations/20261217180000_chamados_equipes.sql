-- §221 Chamados: equipes criadas pelo admin, origem pelo perfil e destino fixo no tipo (17/12/2026, pedido do Anderson).
-- * Equipes viram cadastro (chamado_equipes). Começam Vendas, BKO, Renovação, Supervisão e Pós-venda; o admin cria outras.
-- * A equipe de quem abre vem do perfil, pela regra: equipe 'renovacao' → Renovação; admin/supervisor → Supervisão; demais → Vendas.
--   (as equipes com "regra" recebem esses membros; as outras não têm membros e ficam na fila do atendimento geral.)
-- * O destino é do TIPO (obrigatório): quem abre não escolhe. Troca de chip → Pós-venda; Dúvida / informação → Supervisão.
-- * Quem atende uma equipe: os membros dela (pela regra) + quem está em chamado_atendentes para ela + o atendimento geral
--   (chamado_gerais, vê e atende todas: começa só com o Anderson).

create table if not exists public.chamado_equipes (
  codigo text primary key check (codigo ~ '^[a-z0-9_]{2,30}$'),
  nome text not null,
  regra text unique check (regra in ('vendas', 'renovacao', 'supervisao')),
  ativo boolean not null default true,
  ordem integer not null default 100,
  criado_em timestamptz not null default now()
);
create unique index if not exists chamado_equipes_nome on public.chamado_equipes (lower(nome));
insert into public.chamado_equipes (codigo, nome, regra, ordem) values
  ('vendas', 'Vendas', 'vendas', 10), ('bko', 'BKO', null, 20), ('renovacao', 'Renovação', 'renovacao', 30),
  ('supervisao', 'Supervisão', 'supervisao', 40), ('posvenda', 'Pós-venda', null, 50)
on conflict (codigo) do nothing;

create table if not exists public.chamado_gerais (
  profile_id uuid primary key references public.profiles(id) on delete cascade
);
insert into public.chamado_gerais (profile_id) select id from public.profiles where nome = 'Anderson' and role = 'admin' on conflict do nothing;
delete from public.chamado_atendentes where profile_id in (select profile_id from public.chamado_gerais);   -- o geral já cobre todas

alter table public.chamado_equipes enable row level security;
alter table public.chamado_gerais enable row level security;
revoke all on public.chamado_equipes, public.chamado_gerais from anon, authenticated;

-- equipes deixam de ser lista fixa: checks viram chave estrangeira para o cadastro
alter table public.chamado_tipos drop constraint if exists chamado_tipos_equipe_padrao_check;
alter table public.chamado_atendentes drop constraint if exists chamado_atendentes_equipe_check;
alter table public.chamados drop constraint if exists chamados_destino_check;
alter table public.chamados drop constraint if exists chamados_origem_check;
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'chamado_tipos' and column_name = 'equipe_padrao') then
    alter table public.chamado_tipos rename column equipe_padrao to destino;
  end if;
end $$;
update public.chamado_tipos set destino = 'posvenda' where lower(nome) = 'troca de chip';
update public.chamado_tipos set destino = 'supervisao' where destino is null;
alter table public.chamado_tipos alter column destino set not null;
alter table public.chamado_tipos drop constraint if exists chamado_tipos_destino_fk;
alter table public.chamado_tipos add constraint chamado_tipos_destino_fk foreign key (destino) references public.chamado_equipes(codigo) on update cascade;
alter table public.chamado_atendentes drop constraint if exists chamado_atendentes_equipe_fk;
alter table public.chamado_atendentes add constraint chamado_atendentes_equipe_fk foreign key (equipe) references public.chamado_equipes(codigo) on update cascade on delete cascade;
alter table public.chamados drop constraint if exists chamados_origem_fk;
alter table public.chamados add constraint chamados_origem_fk foreign key (origem) references public.chamado_equipes(codigo) on update cascade;
alter table public.chamados drop constraint if exists chamados_destino_fk;
alter table public.chamados add constraint chamados_destino_fk foreign key (destino) references public.chamado_equipes(codigo) on update cascade;

-- Equipe de quem está logado, pela regra do perfil.
create or replace function public.ch_minha_equipe()
returns text language sql stable security definer set search_path = public as $$
  select e.codigo from public.profiles p
    join public.chamado_equipes e on e.regra = case when p.equipe = 'renovacao' then 'renovacao'
                                                     when p.role in ('admin', 'supervisor') then 'supervisao' else 'vendas' end
   where p.id = auth.uid();
$$;
revoke all on function public.ch_minha_equipe() from public, anon, authenticated;

-- Equipes cujos chamados eu atendo: a minha (pela regra) + as marcadas para mim + todas, se sou do atendimento geral.
create or replace function public.ch_minhas_equipes()
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct x order by x), '{}') from (
    select public.ch_minha_equipe() x
    union select equipe from public.chamado_atendentes where profile_id = auth.uid()
    union select e.codigo from public.chamado_equipes e where exists (select 1 from public.chamado_gerais g where g.profile_id = auth.uid())
  ) t where x is not null;
$$;
revoke all on function public.ch_minhas_equipes() from public, anon, authenticated;

create or replace function public.ch_config()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_role text := (select role from public.profiles where id = auth.uid()); v_adm boolean;
begin
  if auth.uid() is null or v_role is null then raise exception 'não autenticado'; end if;
  v_adm := v_role = 'admin';
  return jsonb_build_object(
    'minha_equipe', public.ch_minha_equipe(),
    'atendo', to_jsonb(public.ch_minhas_equipes()),
    'gerir_tipos', v_adm,
    'equipes', coalesce((select jsonb_agg(jsonb_build_object('codigo', e.codigo, 'nome', e.nome, 'regra', e.regra, 'ativo', e.ativo, 'ordem', e.ordem) order by e.ordem, e.nome)
                           from public.chamado_equipes e), '[]'::jsonb),
    'tipos', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'nome', t.nome, 'destino', t.destino, 'campos', to_jsonb(t.campos),
                                  'descricao_obrigatoria', t.descricao_obrigatoria, 'ativo', t.ativo, 'ordem', t.ordem) order by t.ordem, t.nome)
                         from public.chamado_tipos t
                        where v_adm or (t.ativo and exists (select 1 from public.chamado_equipes e where e.codigo = t.destino and e.ativo))), '[]'::jsonb));
end $$;

-- Abrir: origem pelo perfil, destino pelo tipo. (A versão antiga, que recebia origem e destino, sai.)
drop function if exists public.ch_abrir(integer, text, text, jsonb, text);
create or replace function public.ch_abrir(p_tipo integer, p_dados jsonb, p_descricao text)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_u uuid := auth.uid(); v_p public.profiles%rowtype; v_t public.chamado_tipos%rowtype; v_origem text := public.ch_minha_equipe();
  v_d jsonb := '{}'::jsonb; v_txt text; v_id bigint; v_desc text := nullif(btrim(coalesce(p_descricao, '')), '');
  v_ufs text[] := array['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
begin
  if v_u is null then raise exception 'não autenticado'; end if;
  select * into v_p from public.profiles where id = v_u;
  if not found then raise exception 'não autenticado'; end if;
  select * into v_t from public.chamado_tipos where id = p_tipo and ativo;
  if not found then raise exception 'Tipo de chamado inválido.' using errcode = '22023'; end if;
  if not exists (select 1 from public.chamado_equipes where codigo = v_t.destino and ativo) then raise exception 'A equipe deste tipo de chamado está inativa.' using errcode = '22023'; end if;
  if v_origem is null then raise exception 'Seu perfil não tem equipe de chamados.' using errcode = '22023'; end if;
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
  if v_d ? 'linha' and exists (select 1 from public.chamados c where c.tipo_id = v_t.id and c.dados->>'linha' = v_d->>'linha' and c.status in ('aberto', 'andamento')) then
    raise exception 'Já existe um chamado aberto deste tipo para esta linha.' using errcode = '23505';
  end if;

  insert into public.chamados (tipo_id, tipo_nome, origem, destino, solicitante, solicitante_nome, operacao, dados, descricao, ultima_msg_autor, lido_solicitante_em)
  values (v_t.id, v_t.nome, v_origem, v_t.destino, v_u, v_p.nome, v_p.operacao, v_d, v_desc, v_u, now())
  returning id into v_id;
  insert into public.chamado_mensagens (chamado_id, autor, autor_nome, texto, sistema) values (v_id, v_u, v_p.nome, 'Chamado aberto.', true);
  return v_id;
end $$;
revoke all on function public.ch_abrir(integer, jsonb, text) from public, anon;
grant execute on function public.ch_abrir(integer, jsonb, text) to authenticated;

-- Tipos (só admin): destino obrigatório.
create or replace function public.ch_tipo_salvar(p jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare v_id integer := nullif(p->>'id', '')::integer; v_nome text := btrim(coalesce(p->>'nome', ''));
  v_dest text := nullif(coalesce(p->>'destino', p->>'equipe_padrao'), ''); v_campos text[];
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if length(v_nome) < 2 or length(v_nome) > 80 then raise exception 'Informe o nome do tipo.' using errcode = '22023'; end if;
  if v_dest is null or not exists (select 1 from public.chamado_equipes where codigo = v_dest) then raise exception 'Escolha a equipe que recebe este tipo de chamado.' using errcode = '22023'; end if;
  select coalesce(array_agg(x), '{}') into v_campos from jsonb_array_elements_text(coalesce(p->'campos', '[]'::jsonb)) x;
  if not v_campos <@ array['razao_social', 'cnpj', 'endereco', 'linha', 'pedido']::text[] then raise exception 'Campo inválido.' using errcode = '22023'; end if;
  if exists (select 1 from public.chamado_tipos where lower(nome) = lower(v_nome) and id is distinct from v_id) then
    raise exception 'Já existe um tipo com esse nome.' using errcode = '23505';
  end if;
  if v_id is null then
    insert into public.chamado_tipos (nome, destino, campos, descricao_obrigatoria, ativo, ordem)
    values (v_nome, v_dest, v_campos, coalesce((p->>'descricao_obrigatoria')::boolean, true), coalesce((p->>'ativo')::boolean, true),
            coalesce(nullif(p->>'ordem', '')::integer, (select coalesce(max(ordem), 0) + 10 from public.chamado_tipos)))
    returning id into v_id;
  else
    update public.chamado_tipos set nome = v_nome, destino = v_dest, campos = v_campos,
           descricao_obrigatoria = coalesce((p->>'descricao_obrigatoria')::boolean, descricao_obrigatoria),
           ativo = coalesce((p->>'ativo')::boolean, ativo), ordem = coalesce(nullif(p->>'ordem', '')::integer, ordem)
     where id = v_id;
    if not found then raise exception 'Tipo não encontrado.' using errcode = '22023'; end if;
  end if;
  return v_id;
end $$;

-- Equipes (só admin): criar ou renomear/ativar. Código gerado do nome na criação (sem acento, minúsculo).
create or replace function public.ch_equipe_salvar(p jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare v_cod text := nullif(p->>'codigo', ''); v_nome text := btrim(coalesce(p->>'nome', '')); v_base text; v_n integer := 1;
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then raise exception 'sem permissão' using errcode = '42501'; end if;
  if length(v_nome) < 2 or length(v_nome) > 40 then raise exception 'Informe o nome da equipe.' using errcode = '22023'; end if;
  if exists (select 1 from public.chamado_equipes where lower(nome) = lower(v_nome) and codigo is distinct from v_cod) then
    raise exception 'Já existe uma equipe com esse nome.' using errcode = '23505';
  end if;
  if v_cod is null then
    v_base := left(regexp_replace(lower(translate(v_nome, 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç', 'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc')), '[^a-z0-9]+', '', 'g'), 26);
    if length(v_base) < 2 then v_base := 'equipe'; end if;
    v_cod := v_base;
    while exists (select 1 from public.chamado_equipes where codigo = v_cod) loop v_n := v_n + 1; v_cod := v_base || v_n; end loop;
    insert into public.chamado_equipes (codigo, nome, ativo, ordem)
    values (v_cod, v_nome, coalesce((p->>'ativo')::boolean, true), (select coalesce(max(ordem), 0) + 10 from public.chamado_equipes));
  else
    update public.chamado_equipes set nome = v_nome, ativo = coalesce((p->>'ativo')::boolean, ativo) where codigo = v_cod;
    if not found then raise exception 'Equipe não encontrada.' using errcode = '22023'; end if;
    if not coalesce((p->>'ativo')::boolean, true) and exists (select 1 from public.chamado_equipes where codigo = v_cod and regra is not null) then
      raise exception 'Vendas, Renovação e Supervisão são as equipes de quem abre: não podem ser desativadas.' using errcode = '22023';
    end if;
  end if;
  return v_cod;
end $$;
revoke all on function public.ch_equipe_salvar(jsonb) from public, anon;
grant execute on function public.ch_equipe_salvar(jsonb) to authenticated;
