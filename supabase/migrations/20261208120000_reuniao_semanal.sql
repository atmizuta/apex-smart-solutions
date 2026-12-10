-- 08/12/2026 — §201 Reunião semanal de pedidos: filas pelo motivo do back office, cor por pedido (legenda editável,
-- só admin marca) e resposta do supervisor. Tudo por RPC security definer; tabelas com RLS e sem policy.
-- Permissão = §166 (mp_escopo / pedido_pode_ver). Spec: docs/superpowers/specs/2026-12-08-reuniao-semanal-design.md
create table if not exists public.reuniao_filas (
  id serial primary key, nome text not null, ordem int not null, padrao text not null, ativo boolean not null default true);
create table if not exists public.reuniao_cores (
  id serial primary key, nome text not null check (length(trim(nome)) between 1 and 40),
  tom text not null check (tom in ('perdido', 'devolvido', 'andamento', 'ganho', 'neutro')),
  descricao text not null default '' check (length(descricao) <= 300), ordem int not null default 0, ativo boolean not null default true);
create table if not exists public.reuniao_marcacoes (
  id bigserial primary key, numero_pedido text not null, cor_id int not null references public.reuniao_cores(id),
  obs text not null default '' check (length(obs) <= 300), marcado_por uuid not null references public.profiles(id),
  marcado_em timestamptz not null default now());
create table if not exists public.reuniao_respostas (
  id bigserial primary key, numero_pedido text not null, texto text not null check (length(texto) between 1 and 500),
  por uuid not null references public.profiles(id), em timestamptz not null default now());
create index if not exists reuniao_marcacoes_pedido on public.reuniao_marcacoes (numero_pedido, marcado_em desc);
create index if not exists reuniao_respostas_pedido on public.reuniao_respostas (numero_pedido, em desc);
alter table public.reuniao_filas enable row level security;
alter table public.reuniao_cores enable row level security;
alter table public.reuniao_marcacoes enable row level security;
alter table public.reuniao_respostas enable row level security;

-- Carga inicial (só se vazia). Regras medidas em 08/12 nos 67 devolvidos da semana 30/11–05/12: 2 ficaram sem motivo.
insert into public.reuniao_filas (nome, ordem, padrao)
select * from (values
  ('Inadimplência / linha não encontrada', 1, 'inadimpl|fatura em aberto|fatura pendente|d[eé]bitos? em aberto|linhas? n[aã]o (foi|foram) encontrad|n[aã]o (foi|foram) encontrad[oa]s? linhas?|\d - ?n[aã]o foi encontrad|n[aã]o tem (nem uma )?linhas?|fideliz'),
  ('Antifraude', 2, 'antifraude'),
  ('Crédito', 3, 'cr[eé]dito|cota[cç][aã]o em aberto'),
  ('Biometria', 4, 'biometria|limite de tentativas'),
  ('Documento / cadastro', 5, 'inapt|baixad|contrato social|titular|n[uú]mero que ser|\mddd\M|endere[cç]o|\mcpf\M|erro de cadastro'),
  ('Portabilidade', 6, 'portabilidade|port-in|\mportar\M'),
  ('Plano / aparelho', 7, 'alterar o plano|exclusivo d[eo]|venda de aparelho|possibilidade de venda'),
  ('Duplicado / já é cliente', 8, 'duplicad|j[aá] consta|j[aá] tem o chip'),
  ('Cliente desistiu', 9, 'desist'),
  ('Concorrência / outro contrato', 10, 'instala[cç]|cancelar|concorr')) v(nome, ordem, padrao)
where not exists (select 1 from public.reuniao_filas);

insert into public.reuniao_cores (nome, tom, descricao, ordem)
select * from (values
  ('Perdido', 'perdido', 'Não tem mais o que fazer', 1),
  ('Laranja', 'devolvido', '', 2),
  ('Amarelo', 'andamento', '', 3),
  ('Verde', 'ganho', '', 4),
  ('Cinza', 'neutro', '', 5)) v(nome, tom, descricao, ordem)
where not exists (select 1 from public.reuniao_cores);

-- Fila = primeira regra (por ordem) que casa com todas as anotações do pedido, sem links (o link da Serasa é a biometria).
-- Todas as anotações, não só as depois da devolução: o BKO costuma escrever o motivo um pouco antes de mover.
create or replace function public.reuniao_fila_de(p_numero text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select f.nome from public.reuniao_filas f where f.ativo and t.x ~* f.padrao order by f.ordem, f.id limit 1), 'Sem motivo claro')
    from (select regexp_replace(coalesce(string_agg(concat_ws(' ', a.status, a.descricao, a.texto), ' || '), ''), 'https?://\S+', '', 'g') x
            from public.pedido_anotacoes a where a.numero_pedido = p_numero) t;
$$;
revoke execute on function public.reuniao_fila_de(text) from public, anon, authenticated;

create or replace function public.reuniao_semana(p_inicio date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_esc text := public.mp_escopo();
begin
  if v_esc is null then raise exception 'sem permissão' using errcode = '42501'; end if;
  return jsonb_build_object(
    'cores', (select coalesce(jsonb_agg(to_jsonb(c) order by c.ordem, c.id), '[]'::jsonb) from public.reuniao_cores c),
    'pedidos', coalesce((
      with ped as (
        select n.numero_pedido numero,
               (array_agg(n.cliente order by n.atualizacao desc nulls last, n.item_id desc))[1] cliente,
               (array_agg(n.usuario order by n.atualizacao desc nulls last, n.item_id desc))[1] consultor,
               (array_agg(n.etapa order by n.atualizacao desc nulls last, n.item_id desc))[1] etapa,
               sum(n.valor) valor
          from public.producao_pedidos_neo n
          left join public.mp_pedidos() o on o.numero_pedido = n.numero_pedido
         where (n.cadastro at time zone 'America/Sao_Paulo')::date between p_inicio and p_inicio + 5
           and (v_esc = 'todas' or coalesce(o.operacao, 'apex') = v_esc)
         group by n.numero_pedido)
      select jsonb_agg(jsonb_build_object(
        'numero', p.numero, 'cliente', p.cliente, 'consultor', p.consultor, 'etapa', p.etapa, 'valor', p.valor,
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

create or replace function public.reuniao_pedido(p_numero text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_role text := (select role from public.profiles where id = auth.uid());
begin
  if not coalesce(public.pedido_pode_ver(p_numero), false) then
    raise exception 'sem permissão para ver este pedido' using errcode = '42501';
  end if;
  if v_role is null or v_role not in ('admin', 'supervisor') then return null; end if;
  return jsonb_build_object(
    'cores', (select coalesce(jsonb_agg(to_jsonb(c) order by c.ordem, c.id), '[]'::jsonb) from public.reuniao_cores c),
    'marcacoes', coalesce((select jsonb_agg(jsonb_build_object('cor_id', r.cor_id, 'obs', r.obs, 'em', r.marcado_em, 'por', pr.nome) order by r.marcado_em desc)
                             from public.reuniao_marcacoes r left join public.profiles pr on pr.id = r.marcado_por where r.numero_pedido = p_numero), '[]'::jsonb),
    'respostas', coalesce((select jsonb_agg(jsonb_build_object('texto', s.texto, 'em', s.em, 'por', pr.nome) order by s.em desc)
                             from public.reuniao_respostas s left join public.profiles pr on pr.id = s.por where s.numero_pedido = p_numero), '[]'::jsonb),
    'pode_marcar', v_role = 'admin',
    'pode_responder', true);
end $$;

create or replace function public.reuniao_marcar(p_numero text, p_cor int, p_obs text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then
    raise exception 'só o admin marca a cor' using errcode = '42501';
  end if;
  if coalesce(trim(p_numero), '') = '' or not exists (select 1 from public.reuniao_cores where id = p_cor and ativo) then
    raise exception 'pedido ou cor inválida' using errcode = '22023';
  end if;
  insert into public.reuniao_marcacoes (numero_pedido, cor_id, obs, marcado_por)
  values (trim(p_numero), p_cor, left(coalesce(trim(p_obs), ''), 300), auth.uid());
end $$;

create or replace function public.reuniao_responder(p_numero text, p_texto text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce((select role from public.profiles where id = auth.uid()) in ('admin', 'supervisor'), false) is false
     or not coalesce(public.pedido_pode_ver(p_numero), false) then
    raise exception 'sem permissão para responder este pedido' using errcode = '42501';
  end if;
  if coalesce(trim(p_texto), '') = '' then raise exception 'resposta vazia' using errcode = '22023'; end if;
  insert into public.reuniao_respostas (numero_pedido, texto, por) values (trim(p_numero), left(trim(p_texto), 500), auth.uid());
end $$;

create or replace function public.reuniao_cores_salvar(p_cores jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if (select role from public.profiles where id = auth.uid()) is distinct from 'admin' then
    raise exception 'só o admin edita a legenda' using errcode = '42501';
  end if;
  for r in select * from jsonb_to_recordset(coalesce(p_cores, '[]'::jsonb)) as x(id int, nome text, tom text, descricao text, ordem int, ativo boolean) loop
    if r.id is null then
      insert into public.reuniao_cores (nome, tom, descricao, ordem, ativo)
      values (trim(r.nome), r.tom, coalesce(trim(r.descricao), ''), coalesce(r.ordem, 0), coalesce(r.ativo, true));
    else
      update public.reuniao_cores set nome = trim(r.nome), tom = r.tom, descricao = coalesce(trim(r.descricao), ''),
             ordem = coalesce(r.ordem, 0), ativo = coalesce(r.ativo, true) where id = r.id;
    end if;
  end loop;
end $$;

revoke execute on function public.reuniao_semana(date) from public, anon;
revoke execute on function public.reuniao_pedido(text) from public, anon;
revoke execute on function public.reuniao_marcar(text, int, text) from public, anon;
revoke execute on function public.reuniao_responder(text, text) from public, anon;
revoke execute on function public.reuniao_cores_salvar(jsonb) from public, anon;
grant execute on function public.reuniao_semana(date) to authenticated;
grant execute on function public.reuniao_pedido(text) to authenticated;
grant execute on function public.reuniao_marcar(text, int, text) to authenticated;
grant execute on function public.reuniao_responder(text, text) to authenticated;
grant execute on function public.reuniao_cores_salvar(jsonb) to authenticated;
