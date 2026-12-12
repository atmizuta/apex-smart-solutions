# Reunião semanal de pedidos (§194) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Aba "Reunião semanal" no painel: pedidos cadastrados na semana em 4 blocos, devolvidos em filas pelo motivo do back office, cor por pedido (legenda editável, só admin marca) e resposta do supervisor.

**Architecture:** 4 tabelas novas com RLS fechada e 6 RPCs `security definer` numa migration só. A aba (`panel-reuniao`, prefixo JS `rs`) chama `reuniao_semana`. O bloco "Reunião" entra na gaveta que já existe (`mpAbrirPedido`/`mpPintarPedido`, §166) por uma RPC própria (`reuniao_pedido`), **sem recriar** `pedido_linha_do_tempo`. A exportação reaproveita `movExportLote` (§193).

**Tech Stack:** `_template.html` (JS puro, Supabase JS), Postgres/Supabase (plpgsql), testes jsdom (`renovacao_test_harness.js`), SQL de conferência rodado no `execute_sql` e sempre desfeito.

**Spec:** `docs/superpowers/specs/2026-12-08-reuniao-semanal-design.md`

## Global Constraints

- Partir da `oficial/main` (worktree `.worktrees/reuniao-semanal`); `git fetch oficial` imediatamente antes de merge/push; push sem force.
- Editar só `_template.html`; o painel é gerado por `python build_painel.py`. `_template.html` em LF.
- Design "Sinal de Ápice": não mexer no `<style>`, no menu nem no cabeçalho; cores só por variável (`var(--st-perdido)` etc.), nunca hex; reaproveitar `.card`, `.kpiGrid`/`.kpiCard`, `table.tbl`, `.btn`, `.field`, `.badge`, `.filterPill`, `.overlay`/`.modal`; avisos com `mostrarAviso`, fechar modal com `fecharOverlay`.
- Repo público: testes e SQL só com dados fictícios (prefixo ZZ, e-mails `@teste.invalid`).
- Banco é produção (`mdgfboijyqfkggcrhptn`): leitura livre; rodar o SQL de conferência, aplicar a migration e publicar o painel **só com ok do Rafael naquele momento**. Usar `execute_sql` com `begin; … commit;` (o `apply_migration` falha neste conector) e evitar `drop` no mesmo comando.
- Commit: mostrar repo/branch, arquivos e mensagem e **esperar o ok do Rafael**; sem assinatura de IA.
- Permissão: a mesma da §166 (`mp_escopo()` / `pedido_pode_ver`): admin vê todas as operações, supervisor a dele (`apex` ou `campinas`), consultor não usa a aba.
- Observação até 300 caracteres; resposta até 500; semana = segunda a sábado pela `cadastro` em `America/Sao_Paulo`.

## Review Focus

1. **Pedido com vários itens** (várias linhas em `producao_pedidos_neo`) tem que aparecer **uma vez só**, com a etapa do item mais recente. Teste em Task 1 (ZZR1 com 2 itens).
2. **Supervisor da outra operação** abrindo um pedido pelo número (gaveta) não pode marcar nem responder: `reuniao_responder` tem que recusar. Teste em Task 1.
3. **Link da Serasa** (`https://lvs.serasa.com.br/...`) nas anotações não pode decidir a fila, e "Cadastro atividade" não pode cair em Documento. Teste em Task 1.
4. **Cor desativada** depois de usada: a marcação antiga continua aparecendo com o nome dela na lista e no histórico. Teste em Task 2 (cor inativa no fixture).
5. **Troca rápida de semana** (‹ › clicados em sequência): a resposta atrasada da semana anterior não pode pintar por cima da semana atual (contador `geracao`). Teste em Task 2.

---

### Task 1: Banco — tabelas, filas, cores e RPCs

**Files:**
- Create: `supabase/migrations/20261208120000_reuniao_semanal.sql` (conferir com `ls supabase/migrations | tail -3` que o timestamp não colide; se colidir, usar o próximo livre e trocar em todo o plano)
- Create: `supabase/tests/reuniao_semanal_check.sql`

**Interfaces:**
- Produces (RPCs, todas `authenticated`):
  - `reuniao_semana(p_inicio date) returns jsonb` → `{ cores: [{id, nome, tom, descricao, ordem, ativo}], pedidos: [{numero, cliente, consultor, etapa, valor, na_etapa_desde, fila, vp_categoria, ultimo_texto, marcacao: {cor_id, obs, em, por} | null, resposta: {texto, em, por} | null}] }`; consultor → erro 42501.
  - `reuniao_pedido(p_numero text) returns jsonb` → `{ cores, marcacoes: [{cor_id, obs, em, por}] (mais nova primeiro), respostas: [{texto, em, por}], pode_marcar bool, pode_responder bool }`; `null` para consultor; erro 42501 se `pedido_pode_ver` = false.
  - `reuniao_marcar(p_numero text, p_cor int, p_obs text) returns void` (só admin).
  - `reuniao_responder(p_numero text, p_texto text) returns void` (admin/supervisor com `pedido_pode_ver`).
  - `reuniao_cores_salvar(p_cores jsonb) returns void` (só admin; array de `{id|null, nome, tom, descricao, ordem, ativo}`).
  - `reuniao_fila_de(p_numero text) returns text` (interna, sem grant para `authenticated`).
  - Valores de `tom`: `perdido | devolvido | andamento | ganho | neutro` (viram `var(--st-<tom>)` e `var(--st-<tom>-bg)`).

- [ ] **Step 1: Escrever o SQL de conferência (vai falhar: as funções não existem)**

`supabase/tests/reuniao_semanal_check.sql`:

```sql
-- §194 — rodar no execute_sql com a migration 20261208120000 colada logo depois do begin (ou depois de aplicada).
-- SEMPRE desfeito: termina com raise exception 'RESULTADO: ...'. Usuários e pedidos fictícios (ZZ).
-- Precisa de ok do Rafael para rodar (é escrita em produção, mesmo desfeita).
begin;
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-0000-0000-0000000ee001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.rsadm@teste.invalid'),
  ('00000000-0000-0000-0000-0000000ee002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.rssupa@teste.invalid'),
  ('00000000-0000-0000-0000-0000000ee003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.rssupc@teste.invalid'),
  ('00000000-0000-0000-0000-0000000ee004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.rsconsa@teste.invalid'),
  ('00000000-0000-0000-0000-0000000ee005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.rsconsc@teste.invalid');
insert into public.profiles (id, nome, username, role, operacao) values
  ('00000000-0000-0000-0000-0000000ee001', 'Zz Adm', 'zz.rsadm', 'admin', 'apex'),
  ('00000000-0000-0000-0000-0000000ee002', 'Zz SupA', 'zz.rssupa', 'supervisor', 'apex'),
  ('00000000-0000-0000-0000-0000000ee003', 'Zz SupC', 'zz.rssupc', 'supervisor', 'campinas'),
  ('00000000-0000-0000-0000-0000000ee004', 'Zz ConsA', 'zz.rsconsa', 'consultor', 'apex'),
  ('00000000-0000-0000-0000-0000000ee005', 'Zz ConsC', 'zz.rsconsc', 'consultor', 'campinas')
on conflict (id) do update set role = excluded.role, operacao = excluded.operacao;
insert into public.consultor_neo (profile_id, neo_usuario_id) values
  ('00000000-0000-0000-0000-0000000ee004', 990000941), ('00000000-0000-0000-0000-0000000ee005', 990000951);
-- semana fictícia 2030-01-07 (segunda) a 2030-01-12 (sábado), longe de dado real
-- ZZR1 Apex, devolvido, 2 itens (o mais novo é o DEVOLVIDO); ZZR2 Campinas, venda perdida; ZZR3 Apex, fora da semana
insert into public.producao_pedidos_neo (item_id, numero_pedido, usuario, usuario_id, etapa, cadastro, atualizacao, valor, quantidade, produto, cliente) values
  (990009101, 'ZZR1', 'ZZ CONS A', 990000941, 'NEGOCIACAO (NEOCRM)', '2030-01-08 10:00-03', '2030-01-08 10:00-03', 50, 1, 'Produto Teste', 'Cliente Teste 1'),
  (990009102, 'ZZR1', 'ZZ CONS A', 990000941, 'DEVOLVIDO (NEOCRM)',  '2030-01-08 10:00-03', '2030-01-09 10:00-03', 70, 1, 'Produto Teste', 'Cliente Teste 1'),
  (990009103, 'ZZR2', 'ZZ CONS C', 990000951, 'VENDA PERDIDA (NEOCRM)', '2030-01-10 10:00-03', '2030-01-10 12:00-03', 30, 1, 'Produto Teste', 'Cliente Teste 2'),
  (990009104, 'ZZR3', 'ZZ CONS A', 990000941, 'DEVOLVIDO (NEOCRM)', '2030-01-14 10:00-03', '2030-01-14 10:00-03', 10, 1, 'Produto Teste', 'Cliente Teste 3');
insert into public.pedido_movimentacoes (pedido_id, numero_pedido, etapa_id, etapa, entrou_em, saiu_em, entrou_por, saiu_por, sla_horas, consultor, vp_categoria) values
  (99901, 'ZZR1', 1, 'NEGOCIACAO', '2030-01-08 10:00-03', '2030-01-09 10:00-03', 'ZZ CONS A', 'ZZ BKO', 24, 'ZZ CONS A', null),
  (99901, 'ZZR1', 2, 'DEVOLVIDO',  '2030-01-09 10:00-03', null, 'ZZ BKO', null, 24, 'ZZ CONS A', null),
  (99902, 'ZZR2', 3, 'VENDA PERDIDA', '2030-01-10 12:00-03', null, 'ZZ CONS C', null, null, 'ZZ CONS C', 'Restrição de Crédito');
insert into public.pedido_anotacoes (numero_pedido, atualizado_em_neo, texto, tipo) values
  ('ZZR1', '2030-01-09 09:58-03', 'Cadastro atividade', 'livre'),
  ('ZZR1', '2030-01-09 09:59-03', 'https://lvs.serasa.com.br/ZZteste', 'livre'),
  ('ZZR1', '2030-01-09 10:00-03', 'A linha não foi encontrada. Prováveis motivos: inadimplencia, fatura em aberto', 'livre');

do $$ declare j jsonb; n int; c int; begin
  execute 'set local role authenticated';

  -- consultor não usa a aba
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000ee004', true);
  begin perform public.reuniao_semana('2030-01-07'); raise exception 'consultor deveria ser barrado';
  exception when insufficient_privilege then null; end;
  assert public.reuniao_pedido('ZZR1') is null, 'consultor não recebe o bloco Reunião';

  -- admin: os 2 pedidos da semana, ZZR1 uma vez só, com etapa do item mais novo e fila certa
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000ee001', true);
  j := public.reuniao_semana('2030-01-07');
  select count(*) into n from jsonb_array_elements(j->'pedidos') p where p->>'numero' like 'ZZR%';
  assert n = 2, 'admin vê 2 pedidos ZZ da semana, veio ' || n;
  select count(*) into n from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR1';
  assert n = 1, 'pedido com 2 itens aparece uma vez, veio ' || n;
  assert (select p->>'etapa' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR1') = 'DEVOLVIDO (NEOCRM)', 'etapa do item mais novo';
  assert (select p->>'fila' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR1') = 'Inadimplência / linha não encontrada', 'fila pelo texto do BKO (link e Cadastro atividade ignorados)';
  assert (select p->>'vp_categoria' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR2') = 'Restrição de Crédito', 'categoria da VP';
  assert (select p->>'fila' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR2') is null, 'fila só para devolvido';
  assert (select p->>'ultimo_texto' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR1') like 'A linha não foi encontrada%', 'último texto do BKO sem o link';
  assert jsonb_array_length(j->'cores') >= 5, 'cores da carga inicial';

  -- admin marca; cor inválida recusa; histórico mantém as duas
  select id into c from public.reuniao_cores where nome = 'Perdido';
  perform public.reuniao_marcar('ZZR1', c, 'cliente não vai pagar');
  begin perform public.reuniao_marcar('ZZR1', -1, 'x'); raise exception 'cor inválida deveria falhar';
  exception when invalid_parameter_value then null; end;
  perform public.reuniao_marcar('ZZR1', c, 'segunda reunião');
  j := public.reuniao_pedido('ZZR1');
  assert jsonb_array_length(j->'marcacoes') = 2 and j->'marcacoes'->0->>'obs' = 'segunda reunião', 'histórico, mais nova primeiro';
  assert (j->>'pode_marcar')::boolean and (j->>'pode_responder')::boolean, 'admin marca e responde';

  -- supervisor Apex: não marca; responde no pedido Apex; não vê nem responde o de Campinas
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000ee002', true);
  begin perform public.reuniao_marcar('ZZR1', c, 'x'); raise exception 'supervisor não deveria marcar';
  exception when insufficient_privilege then null; end;
  perform public.reuniao_responder('ZZR1', 'liguei, paga sexta');
  begin perform public.reuniao_responder('ZZR2', 'x'); raise exception 'supervisor de outra operação não responde';
  exception when insufficient_privilege then null; end;
  begin perform public.reuniao_responder('ZZR1', '   '); raise exception 'resposta vazia deveria falhar';
  exception when invalid_parameter_value then null; end;
  j := public.reuniao_semana('2030-01-07');
  select count(*) into n from jsonb_array_elements(j->'pedidos') p where p->>'numero' like 'ZZR%';
  assert n = 1, 'supervisor Apex só vê ZZR1, veio ' || n;
  assert (select p->'resposta'->>'texto' from jsonb_array_elements(j->'pedidos') p where p->>'numero' = 'ZZR1') = 'liguei, paga sexta', 'resposta aparece';
  assert not (public.reuniao_pedido('ZZR1')->>'pode_marcar')::boolean, 'supervisor não marca';

  -- legenda: supervisor não salva; admin renomeia e desativa; cor usada continua no histórico
  begin perform public.reuniao_cores_salvar('[]'::jsonb); raise exception 'supervisor não salva legenda';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000ee001', true);
  perform public.reuniao_cores_salvar(jsonb_build_array(jsonb_build_object('id', c, 'nome', 'Perdido de vez', 'tom', 'perdido', 'descricao', 'Não tem mais o que fazer', 'ordem', 1, 'ativo', false),
                                                       jsonb_build_object('id', null, 'nome', 'ZZ nova', 'tom', 'ganho', 'descricao', '', 'ordem', 9, 'ativo', true)));
  assert (select nome from public.reuniao_cores where id = c) = 'Perdido de vez' and not (select ativo from public.reuniao_cores where id = c), 'renomeia e desativa';
  assert exists (select 1 from public.reuniao_cores where nome = 'ZZ nova'), 'cria cor nova';
  begin perform public.reuniao_cores_salvar(jsonb_build_array(jsonb_build_object('id', null, 'nome', 'ZZ ruim', 'tom', 'roxo'))); raise exception 'tom fora da paleta deveria falhar';
  exception when check_violation then null; end;

  -- filas: biometria por "limite de tentativas"; sem texto = Sem motivo claro
  execute 'reset role';
  insert into public.pedido_anotacoes (numero_pedido, atualizado_em_neo, texto, tipo) values ('ZZR3', '2030-01-14 10:00-03', 'Excedido limite de tentativas', 'livre');
  assert public.reuniao_fila_de('ZZR3') = 'Biometria', 'limite de tentativas = biometria';
  assert public.reuniao_fila_de('ZZR9') = 'Sem motivo claro', 'sem anotação = sem motivo claro';
  raise exception 'RESULTADO: OK — todas as conferências da §194 passaram';
end $$;
```

- [ ] **Step 2: Rodar e ver falhar (só com ok do Rafael)**

Pedir ok: "Posso rodar o SQL de conferência da §194 no banco? Ele grava dados ZZ e desfaz tudo no fim." Com ok, rodar o arquivo inteiro no `execute_sql`.
Expected: erro `function public.reuniao_semana(unknown) does not exist`.

- [ ] **Step 3: Escrever a migration**

`supabase/migrations/20261208120000_reuniao_semanal.sql`:

```sql
-- 08/12/2026 — §194 Reunião semanal de pedidos: filas pelo motivo do back office, cor por pedido (legenda editável,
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
               (array_agg(n.cliente order by n.atualizacao desc nulls last))[1] cliente,
               (array_agg(n.usuario order by n.atualizacao desc nulls last))[1] consultor,
               (array_agg(n.etapa order by n.atualizacao desc nulls last))[1] etapa,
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
```

Observação: `reuniao_fila_de` é chamada por dentro de `reuniao_semana` (security definer, roda como dono), então funciona sem grant para `authenticated`. No check SQL ela é chamada depois de `reset role`.

- [ ] **Step 4: Rodar o check com a migration colada depois do `begin` (ok do Rafael)**

Montar um texto único: `begin;` + migration + resto do check (sem o `begin;` dele) e rodar no `execute_sql`.
Expected: erro `RESULTADO: OK — todas as conferências da §194 passaram` (o `raise` desfaz tudo). Qualquer outro erro = corrigir a migration e repetir.

- [ ] **Step 5: Aplicar a migration em produção (ok do Rafael naquele momento)**

Rodar `begin;` + migration + `commit;` no `execute_sql`. Conferir:

```sql
select (select count(*) from public.reuniao_filas) filas, (select count(*) from public.reuniao_cores) cores,
       (select count(*) from pg_proc where proname like 'reuniao_%') funcoes;
```
Expected: `filas 10, cores 5, funcoes 6`.

- [ ] **Step 6: Conferência real (só leitura)**

```sql
select set_config('request.jwt.claim.sub', (select id::text from public.profiles where role = 'admin' order by created_at limit 1), true);
with j as (select public.reuniao_semana('2026-11-30') d)
select jsonb_array_length(d->'pedidos') pedidos,
       (select count(*) from jsonb_array_elements(d->'pedidos') p where p->>'etapa' ilike 'DEVOLVIDO%') devolvidos_hoje,
       (select jsonb_object_agg(f, n) from (select p->>'fila' f, count(*) n from jsonb_array_elements(d->'pedidos') p where p->>'fila' is not null group by 1) x) filas
  from j;
```
Expected: cerca de 173 pedidos; a fila maior é "Inadimplência / linha não encontrada". Os números mudam com o tempo, porque a etapa é a de hoje.

- [ ] **Step 7: Commit (mostrar a mensagem e esperar o ok)**

```bash
git add supabase/migrations/20261208120000_reuniao_semanal.sql supabase/tests/reuniao_semanal_check.sql
git commit -m "feat(§194): banco da Reunião semanal — filas, cores, marcação e resposta"
```

---

### Task 2: Aba "Reunião semanal" (lista, blocos, filas, filtros, legenda visível)

**Files:**
- Modify: `_template.html`. Pontos de inserção:
  - nav: logo depois do botão `data-tab="movpedidos"` (perto da linha 2004);
  - panel: logo depois de `<aside class="kbFicha" id="mpFicha" …>` (perto da linha 2228);
  - enterApp: depois de `mpAplicarPermissao(); // §166` (perto da linha 4203);
  - tabs: no listener `#tabsNav`, depois da linha `if(btn.dataset.tab === 'movpedidos') …`;
  - JS: bloco novo logo depois de `function mpFecharPedido(){…}` (perto da linha 6775).
- Create: `test_reuniao_semanal.js`

**Interfaces:**
- Consumes: `reuniao_semana` (Task 1); `mpPodeAba`, `mpLinkPedido`, `mpDuracao`, `mpHoras`, `mpHora`, `mpDia`, `producaoEtapaCategoria`, `hojeSP`, `somaDiasStr`, `escapeHtml`, `ppSeguro`, `sb` (já existem).
- Produces: `rsEstado {inicio, dados, bloco, fila, filtro, geracao}`, `RS_BLOCOS`, `RS_TONS`, `RS_TOM_ROTULO`, `rsAplicarPermissao()`, `rsSegundaAnterior(hoje: 'YYYY-MM-DD'): 'YYYY-MM-DD'`, `rsAbrir()`, `rsCarregar()`, `rsPintar()`, `rsBloco(p)`, `rsCor(id)`, `rsSelo(cor|null): html`, `rsSemResposta(p): bool`, `rsHorasParado(p)`, `rsFiltrar(pedidos)`.

- [ ] **Step 1: Escrever o teste (vai falhar)**

`test_reuniao_semanal.js`:

```js
// Testa a §194 — aba Reunião semanal e bloco Reunião da gaveta. DADOS FICTÍCIOS.
require('./renovacao_test_harness.js').rodar(`
  const clicar = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const q = (s) => document.querySelector(s);
  const chamadas = (n) => window.__rpcCalls.filter(c => c.nome === n);
  const CORES = [
    { id: 1, nome: 'Perdido', tom: 'perdido', descricao: 'Não tem mais o que fazer', ordem: 1, ativo: true },
    { id: 2, nome: 'Aguardar pagamento', tom: 'andamento', descricao: '', ordem: 2, ativo: true },
    { id: 3, nome: 'Velha', tom: 'neutro', descricao: '', ordem: 3, ativo: false } ];
  const semana = (pedidos) => () => ({ data: { cores: CORES, pedidos }, error: null });
  const PEDIDOS = [
    { numero: 'ZZS1', cliente: 'ZZ C1', consultor: 'ZZ CONS A', etapa: 'DEVOLVIDO (NEOCRM)', valor: 50, na_etapa_desde: '2026-12-01T12:00:00Z',
      fila: 'Inadimplência / linha não encontrada', vp_categoria: null, ultimo_texto: 'A linha não foi encontrada', marcacao: null, resposta: null },
    { numero: 'ZZS2', cliente: 'ZZ C2', consultor: 'ZZ CONS B', etapa: 'DEVOLVIDO (NEOCRM)', valor: 40, na_etapa_desde: '2026-12-03T12:00:00Z',
      fila: 'Biometria', vp_categoria: null, ultimo_texto: 'Biometria reprovada',
      marcacao: { cor_id: 2, obs: 'paga sexta', em: '2026-12-07T13:00:00Z', por: 'Zz Adm' }, resposta: null },
    { numero: 'ZZS3', cliente: 'ZZ C3', consultor: 'ZZ CONS A', etapa: 'VENDA PERDIDA (NEOCRM)', valor: 30, na_etapa_desde: '2026-12-02T12:00:00Z',
      fila: null, vp_categoria: 'Não responde', ultimo_texto: '', marcacao: { cor_id: 3, obs: '', em: '2026-12-07T13:00:00Z', por: 'Zz Adm' },
      resposta: { texto: 'cliente sumiu', em: '2026-12-07T15:00:00Z', por: 'Zz Sup' } },
    { numero: 'ZZS4', cliente: 'ZZ C4', consultor: 'ZZ CONS B', etapa: 'CONCLUIDO (NEOCRM)', valor: 90, na_etapa_desde: '2026-12-04T12:00:00Z',
      fila: null, vp_categoria: null, ultimo_texto: '', marcacao: null, resposta: null },
    { numero: 'ZZS5', cliente: 'ZZ C5', consultor: 'ZZ CONS B', etapa: 'BIOMETRIA (NEOCRM)', valor: 20, na_etapa_desde: '2026-12-04T12:00:00Z',
      fila: null, vp_categoria: null, ultimo_texto: '', marcacao: null, resposta: null } ];
  window.__rpcRespostas.reuniao_semana = semana(PEDIDOS);

  // permissão
  currentUser = { id: 'u-c', nome: 'Zzc', role: 'consultor', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  eq(q('#tabBtnReuniao').style.display, 'none', 'consultor não vê a aba');
  currentUser = { id: 'u-s', nome: 'Zzs', role: 'supervisor', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  eq(q('#tabBtnReuniao').style.display, 'inline-block', 'supervisor vê a aba');
  eq(q('[data-rs-legenda-editar]').style.display, 'none', 'supervisor não edita a legenda');

  // semana padrão: segunda da semana anterior
  eq(rsSegundaAnterior('2026-12-08'), '2026-11-30', 'terça 08/12 → segunda 30/11');
  eq(rsSegundaAnterior('2026-12-07'), '2026-11-30', 'segunda 07/12 → segunda 30/11');
  eq(rsSegundaAnterior('2026-12-13'), '2026-11-30', 'domingo 13/12 → segunda 30/11');

  // abre: chama a RPC com a semana, mostra os 4 blocos e começa no Devolvido
  rsEstado.inicio = '2026-11-30';
  clicar(q('#tabsNav button[data-tab="reuniao"]')); await espera(40);
  assert(q('#panel-reuniao').classList.contains('active'), 'abre a aba');
  eq(chamadas('reuniao_semana').at(-1).args, { p_inicio: '2026-11-30' }, 'RPC com a semana');
  assert(/30\\/11\\/2026/.test(q('#rsTitulo').textContent) && /05\\/12\\/2026/.test(q('#rsTitulo').textContent), 'título com segunda e sábado');
  const kp = q('#rsConteudo .kpiGrid').textContent;
  assert(/Devolvido/.test(kp) && /Venda perdida/.test(kp) && /Em andamento/.test(kp) && /Ganho/.test(kp), '4 blocos');
  eq(q('[data-rs-bloco="devolvido"] .rnN').textContent, '2', '2 devolvidos');
  eq(q('[data-rs-bloco="andamento"] .rnN').textContent, '1', 'biometria conta como em andamento');

  // lista do Devolvido: sem cor primeiro; filas como pílulas
  const linhas = [...document.querySelectorAll('#rsConteudo tbody tr')].map(tr => tr.querySelector('[data-mp-pedido]').dataset.mpPedido);
  eq(linhas, ['ZZS1', 'ZZS2'], 'sem cor primeiro');
  assert(/Inadimplência/.test(q('#rsConteudo').textContent) && q('[data-rs-fila="Biometria"]'), 'pílulas das filas');
  clicar(q('[data-rs-fila="Biometria"]')); await espera(10);
  eq(document.querySelectorAll('#rsConteudo tbody tr').length, 1, 'filtra pela fila');
  assert(/Aguardar pagamento/.test(q('#rsConteudo tbody').textContent) && /paga sexta/.test(q('#rsConteudo tbody').textContent), 'cor e observação');
  assert(/Sem resposta/.test(q('#rsConteudo tbody').textContent), 'marcado sem resposta do supervisor');

  // Venda perdida: categoria da VP; cor desativada continua com o nome; resposta aparece
  clicar(q('[data-rs-bloco="perdido"]')); await espera(10);
  const tp = q('#rsConteudo tbody').textContent;
  assert(/Não responde/.test(tp) && /Velha/.test(tp) && /cliente sumiu/.test(tp), 'VP: categoria, cor inativa e resposta');
  assert(!/Velha/.test(q('#rsLegenda').textContent) && /Não tem mais o que fazer/.test(q('#rsLegenda').textContent), 'legenda só com cores ativas');

  // filtros extras
  clicar(q('[data-rs-bloco="devolvido"]')); await espera(10);
  const sel = q('[data-rs-filtro]'); sel.value = 'semcor'; sel.dispatchEvent(new window.Event('change', { bubbles: true })); await espera(10);
  eq([...document.querySelectorAll('#rsConteudo tbody tr')].length, 1, 'filtro Sem cor');
  rsEstado.filtro = ''; rsEstado.fila = '';

  // troca de semana: ‹ volta 7 dias; resposta atrasada da semana anterior não pinta por cima
  let soltar; window.__rpcRespostas.reuniao_semana = () => new Promise(r => { soltar = () => r({ data: { cores: CORES, pedidos: [] }, error: null }); });
  clicar(q('[data-rs-semana="-1"]')); await espera(5);
  eq(rsEstado.inicio, '2026-11-23', 'semana anterior');
  window.__rpcRespostas.reuniao_semana = semana(PEDIDOS);
  clicar(q('[data-rs-semana="1"]')); await espera(20);
  soltar(); await espera(20);
  eq(rsEstado.inicio, '2026-11-30', 'voltou para a semana certa');
  assert(document.querySelectorAll('#rsConteudo tbody tr').length > 0, 'resposta atrasada não apagou a semana atual');

  // erro da RPC avisa
  window.__rpcRespostas.reuniao_semana = () => ({ data: null, error: { message: 'falhou' } });
  await rsCarregar();
  assert(/Não foi possível carregar/.test(q('#rsConteudo').textContent), 'erro avisa');
  window.__rpcRespostas.reuniao_semana = semana(PEDIDOS); await rsCarregar();
  // TASK3_TESTES
`);
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `python build_painel.py >/dev/null && node test_reuniao_semanal.js`
Expected: FAIL (`rsAplicarPermissao is not defined` ou `#tabBtnReuniao` nulo).

- [ ] **Step 3: Botão no menu e painel**

Depois do botão `data-tab="movpedidos"`:

```html
      <!-- §194: Reunião semanal de pedidos — admin/supervisor; o banco filtra a operação do supervisor -->
      <button data-tab="reuniao" id="tabBtnReuniao" style="display:none" data-sub="Pedidos da semana, filas do back office e decisão por cor"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4M16 2v4M3 10h18M8 14h3M8 17h6"/></svg><span class="sbLabel">Reunião semanal</span></button>
```

Depois de `<aside class="kbFicha" id="mpFicha" …></aside>`:

```html
    <!-- §194 Reunião semanal (admin/supervisor). Clique no pedido abre a gaveta da §166 com o bloco Reunião. -->
    <section class="panel" id="panel-reuniao">
      <div class="card">
        <div class="mpTopo">
          <button type="button" class="btn btn-sm btn-outline" data-rs-semana="-1" style="width:auto" aria-label="Semana anterior">‹</button>
          <h3 style="margin:0" id="rsTitulo">Semana</h3>
          <button type="button" class="btn btn-sm btn-outline" data-rs-semana="1" style="width:auto" aria-label="Próxima semana">›</button>
          <button type="button" class="btn btn-sm btn-outline" data-rs-legenda-editar style="width:auto;margin-left:auto;display:none">Editar legenda</button>
          <button type="button" class="btn btn-sm btn-outline" data-rs-excel style="width:auto">Baixar Excel</button>
        </div>
        <div id="rsLegenda"></div>
      </div>
      <div id="rsConteudo"></div>
    </section>
```

- [ ] **Step 4: Ligar permissão e abertura**

No `enterApp`, depois de `mpAplicarPermissao(); // §166 …`:

```js
    rsAplicarPermissao(); // §194 Reunião semanal (admin/supervisor)
```

No listener de `#tabsNav`, depois da linha do `movpedidos`:

```js
  if(btn.dataset.tab === 'reuniao') rsAbrir(); // §194
```

- [ ] **Step 5: JS da aba**

Logo depois de `function mpFecharPedido(){…}`:

```js
/* ============ §194 REUNIÃO SEMANAL ============
   Pedidos cadastrados na semana (seg–sáb, SP) nos 4 blocos do Dashboard (§16.2), devolvidos em filas pelo texto do BKO,
   cor por pedido (legenda editável, só admin marca) e resposta do supervisor. Tudo pelas RPCs reuniao_* (escopo da §166). */
const rsEstado = { inicio: null, dados: null, bloco: 'devolvido', fila: '', filtro: '', geracao: 0 };
const RS_BLOCOS = [['perdido', 'Venda perdida'], ['devolvido', 'Devolvido'], ['andamento', 'Em andamento'], ['ganho', 'Ganho']];
const RS_TONS = ['perdido', 'devolvido', 'andamento', 'ganho', 'neutro'];
const RS_TOM_ROTULO = { perdido: 'Vermelho', devolvido: 'Laranja', andamento: 'Amarelo', ganho: 'Verde', neutro: 'Cinza' };
function rsAplicarPermissao(){
  rsEstado.geracao++; rsEstado.dados = null;
  const b = document.getElementById('tabBtnReuniao'); if(b) b.style.display = mpPodeAba() ? 'inline-block' : 'none';
  const ed = document.querySelector('[data-rs-legenda-editar]'); if(ed) ed.style.display = currentUser && currentUser.role === 'admin' ? 'inline-block' : 'none';
  ['rsConteudo', 'rsLegenda'].forEach(id => { const el = document.getElementById(id); if(el) el.innerHTML = ''; });
}
// Segunda-feira da semana anterior à de "hoje" ('YYYY-MM-DD', horário de SP).
function rsSegundaAnterior(hoje){
  const dow = new Date(hoje + 'T12:00:00Z').getUTCDay(); // 0 = domingo
  return somaDiasStr(hoje, -((dow + 6) % 7) - 7);
}
function rsAbrir(){
  if(!rsEstado.inicio) rsEstado.inicio = rsSegundaAnterior(hojeSP());
  return rsCarregar();
}
async function rsCarregar(){
  const g = ++rsEstado.geracao, el = document.getElementById('rsConteudo');
  document.getElementById('rsTitulo').textContent = 'Semana de ' + mpDia(rsEstado.inicio) + ' a ' + mpDia(somaDiasStr(rsEstado.inicio, 5));
  el.innerHTML = '<p class="kbMeta">Carregando…</p>';
  const r = await ppSeguro(() => sb.rpc('reuniao_semana', { p_inicio: rsEstado.inicio }));
  if(g !== rsEstado.geracao) return;
  if(!r || r.error || !r.data){ rsEstado.dados = null; el.innerHTML = '<p class="kbMeta">Não foi possível carregar a semana.</p>'; return; }
  rsEstado.dados = r.data; rsPintar();
}
function rsBloco(p){ return producaoEtapaCategoria(p.etapa); }
function rsCor(id){ return ((rsEstado.dados && rsEstado.dados.cores) || []).find(c => c.id === id) || null; }
function rsSelo(cor){
  return cor ? `<span class="badge" style="background:var(--st-${cor.tom}-bg);color:var(--st-${cor.tom})">${escapeHtml(cor.nome)}</span>` : '<span class="kbMeta">Sem cor</span>';
}
function rsSemResposta(p){ return !!p.marcacao && !(p.resposta && new Date(p.resposta.em) > new Date(p.marcacao.em)); }
function rsHorasParado(p){ return p.na_etapa_desde ? mpHoras(p.na_etapa_desde) : null; }
function rsFiltrar(pedidos){
  const f = rsEstado.filtro;
  return (pedidos || []).filter(p => rsBloco(p) === rsEstado.bloco)
    .filter(p => !rsEstado.fila || p.fila === rsEstado.fila)
    .filter(p => !f || (f === 'semcor' ? !p.marcacao : f === 'semresposta' ? rsSemResposta(p) : !!p.marcacao && String(p.marcacao.cor_id) === f))
    .sort((a, b) => (Number(!!a.marcacao) - Number(!!b.marcacao)) || ((rsHorasParado(b) || 0) - (rsHorasParado(a) || 0)));
}
function rsPintar(){
  const d = rsEstado.dados; if(!d) return;
  const e = escapeHtml, ps = d.pedidos || [];
  document.getElementById('rsLegenda').innerHTML = (d.cores || []).filter(c => c.ativo)
    .map(c => `<p class="kbMeta" style="margin:6px 0 0">${rsSelo(c)} ${e(c.descricao || 'sem descrição ainda')}</p>`).join('');
  const kpis = '<div class="kpiGrid">' + RS_BLOCOS.map(([k, rot]) =>
    `<button type="button" class="kpiCard${rsEstado.bloco === k ? ' active' : ''}" data-rs-bloco="${k}"><b class="rnN">${ps.filter(p => rsBloco(p) === k).length}</b><span>${rot}</span></button>`).join('') + '</div>';
  let filas = '';
  if(rsEstado.bloco === 'devolvido'){
    const cont = {}; ps.filter(p => rsBloco(p) === 'devolvido').forEach(p => { cont[p.fila || 'Sem motivo claro'] = (cont[p.fila || 'Sem motivo claro'] || 0) + 1; });
    filas = '<div class="filterPills">' + [['', 'Todas']].concat(Object.keys(cont).sort((a, b) => cont[b] - cont[a]).map(f => [f, f + ' · ' + cont[f]]))
      .map(([v, rot]) => `<button type="button" class="filterPill${rsEstado.fila === v ? ' active' : ''}" data-rs-fila="${e(v)}">${e(rot)}</button>`).join('') + '</div>';
  }
  const opcoes = [['', 'Todos'], ['semcor', 'Sem cor'], ['semresposta', 'Marcados sem resposta do supervisor']]
    .concat((d.cores || []).map(c => [String(c.id), 'Cor: ' + c.nome]));
  const filtro = `<select class="rnSel" data-rs-filtro aria-label="Filtro">${opcoes.map(([v, r]) => `<option value="${e(v)}"${rsEstado.filtro === v ? ' selected' : ''}>${e(r)}</option>`).join('')}</select>`;
  const lista = rsFiltrar(ps);
  const linhas = lista.map(p => {
    const h = rsHorasParado(p), cor = p.marcacao ? rsCor(p.marcacao.cor_id) : null, t = p.ultimo_texto || '';
    return `<tr><td>${mpLinkPedido(p.numero)}</td><td>${e(p.cliente || '')}</td><td>${e(p.consultor || '')}</td>`
      + `<td>${e(p.etapa || '')}<br><span class="kbMeta">${h == null ? '—' : 'há ' + mpDuracao(h)}</span></td>`
      + `<td>${e(p.fila || p.vp_categoria || '')}</td>`
      + `<td title="${e(t)}">${e(t.slice(0, 80))}${t.length > 80 ? '…' : ''}</td>`
      + `<td>${rsSelo(cor)}${p.marcacao && p.marcacao.obs ? '<br><span class="kbMeta">' + e(p.marcacao.obs) + '</span>' : ''}</td>`
      + `<td>${p.resposta ? e(p.resposta.texto) + '<br><span class="kbMeta">' + mpHora(p.resposta.em) + '</span>' : ''}`
      + `${rsSemResposta(p) ? '<span class="mpAlerta">Sem resposta</span>' : ''}</td></tr>`;
  }).join('');
  document.getElementById('rsConteudo').innerHTML = kpis + filas + filtro + (lista.length
    ? `<table class="tbl"><thead><tr><th>Pedido</th><th>Cliente</th><th>Consultor</th><th>Etapa</th><th>Fila / motivo VP</th><th>Último texto do BKO</th><th>Cor</th><th>Supervisor</th></tr></thead><tbody>${linhas}</tbody></table>`
    : '<p class="rnVazio">Nenhum pedido aqui.</p>');
}
document.addEventListener('click', (ev) => {
  const t = ev.target; if(!t || !t.closest) return;
  const sem = t.closest('[data-rs-semana]');
  if(sem){ rsEstado.inicio = somaDiasStr(rsEstado.inicio || rsSegundaAnterior(hojeSP()), 7 * Number(sem.dataset.rsSemana)); rsEstado.fila = ''; rsCarregar(); return; }
  const bl = t.closest('[data-rs-bloco]'); if(bl){ rsEstado.bloco = bl.dataset.rsBloco; rsEstado.fila = ''; rsPintar(); return; }
  const fi = t.closest('[data-rs-fila]'); if(fi){ rsEstado.fila = fi.dataset.rsFila; rsPintar(); return; }
});
document.addEventListener('change', (ev) => {
  const f = ev.target && ev.target.closest && ev.target.closest('[data-rs-filtro]');
  if(f){ rsEstado.filtro = f.value; rsPintar(); }
});
```

Nota: na fila, `p.fila` nulo num devolvido vira "Sem motivo claro" na pílula. O banco já devolve "Sem motivo claro", então isso só protege contra dado incompleto.

- [ ] **Step 6: Rodar e ver passar**

Run: `python build_painel.py >/dev/null && node test_reuniao_semanal.js`
Expected: todos passam (`0 falharam`). Rodar também `node test_movpedidos.js` (vizinho): continua passando.

- [ ] **Step 7: Commit (mostrar a mensagem e esperar o ok)**

```bash
git add _template.html test_reuniao_semanal.js
git commit -m "feat(§194): aba Reunião semanal com blocos, filas e filtros"
```

---

### Task 3: Bloco "Reunião" na gaveta — marcar cor e responder

**Files:**
- Modify: `_template.html`:
  - `mpAbrirPedido` (perto da linha 6765);
  - `mpPintarPedido` (perto da linha 6843; a última linha monta `el.innerHTML`);
  - listener de clique do rs (Task 2).
- Modify: `test_reuniao_semanal.js` (troca `// TASK3_TESTES`)

**Interfaces:**
- Consumes: `reuniao_pedido`, `reuniao_marcar`, `reuniao_responder` (Task 1); `rsSelo`, `rsEstado`, `rsCarregar` (Task 2); `mpEstado.fichaNumero`, `mpPintarPedido`, `mostrarAviso`.
- Produces: `mpEstado.reuniao` (resposta de `reuniao_pedido` ou `null`), `rsCardReuniao(r): html`, `rsMarcar()`, `rsResponder()`, `rsDepoisDeSalvar(numero)`.

- [ ] **Step 1: Testes (trocar `// TASK3_TESTES` por isto + `// TASK4_TESTES`)**

```js
  // gaveta: admin vê o bloco Reunião com histórico e marca
  window.__rpcRespostas.pedido_linha_do_tempo = () => ({ data: { cabecalho: { cliente: 'ZZ C1', consultor: 'ZZ CONS A', valor: 50, etapa: 'DEVOLVIDO (NEOCRM)' }, passagens: [], anotacoes: [] }, error: null });
  let reuniao = { cores: CORES, marcacoes: [{ cor_id: 2, obs: 'paga sexta', em: '2026-12-07T13:00:00Z', por: 'Zz Adm' }],
    respostas: [{ texto: 'liguei', em: '2026-12-07T15:00:00Z', por: 'Zz Sup' }], pode_marcar: true, pode_responder: true };
  window.__rpcRespostas.reuniao_pedido = () => ({ data: reuniao, error: null });
  window.__rpcRespostas.reuniao_marcar = () => ({ data: null, error: null });
  window.__rpcRespostas.reuniao_responder = () => ({ data: null, error: null });
  currentUser = { id: 'u-a', nome: 'Zza', role: 'admin', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  await mpAbrirPedido('ZZS1'); await espera(20);
  const corpo = q('#mpFichaCorpo').textContent;
  assert(/Reunião/.test(corpo) && /Aguardar pagamento/.test(corpo) && /liguei/.test(corpo), 'bloco Reunião com cor e resposta');
  assert(q('#rsCor') && !q('#rsCor option[value="3"]'), 'admin escolhe só cores ativas');
  q('#rsCor').value = '1'; q('#rsObs').value = '  não vai pagar  ';
  clicar(q('[data-rs-marcar]')); await espera(30);
  eq(chamadas('reuniao_marcar').at(-1).args, { p_numero: 'ZZS1', p_cor: 1, p_obs: 'não vai pagar' }, 'marca com a cor e a obs');
  assert(chamadas('reuniao_pedido').length >= 2, 'recarrega o bloco depois de salvar');

  // resposta vazia não chama a RPC; resposta preenchida chama
  const antes = chamadas('reuniao_responder').length;
  q('#rsResposta').value = '   '; clicar(q('[data-rs-responder]')); await espera(20);
  eq(chamadas('reuniao_responder').length, antes, 'resposta vazia não envia');
  q('#rsResposta').value = 'cliente paga quinta'; clicar(q('[data-rs-responder]')); await espera(20);
  eq(chamadas('reuniao_responder').at(-1).args, { p_numero: 'ZZS1', p_texto: 'cliente paga quinta' }, 'responde');

  // supervisor: responde, não marca
  reuniao = Object.assign({}, reuniao, { pode_marcar: false });
  currentUser = { id: 'u-s', nome: 'Zzs', role: 'supervisor', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  await mpAbrirPedido('ZZS1'); await espera(20);
  assert(!q('#rsCor') && q('#rsResposta'), 'supervisor só responde');

  // consultor: reuniao_pedido nem é chamada e o bloco não aparece
  const n0 = chamadas('reuniao_pedido').length;
  currentUser = { id: 'u-c', nome: 'Zzc', role: 'consultor', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  await mpAbrirPedido('ZZS1'); await espera(20);
  eq(chamadas('reuniao_pedido').length, n0, 'consultor não chama reuniao_pedido');
  assert(!/Reunião/.test(q('#mpFichaCorpo').textContent), 'consultor não vê o bloco');

  // falha da RPC do bloco não derruba a gaveta
  currentUser = { id: 'u-a', nome: 'Zza', role: 'admin', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  window.__rpcRespostas.reuniao_pedido = () => ({ data: null, error: { message: 'falhou' } });
  await mpAbrirPedido('ZZS1'); await espera(20);
  assert(/ZZ C1/.test(q('#mpFichaCorpo').textContent) && !/Salvar cor/.test(q('#mpFichaCorpo').textContent), 'gaveta abre sem o bloco');
  window.__rpcRespostas.reuniao_pedido = () => ({ data: reuniao, error: null });
  mpFecharPedido();
  // TASK4_TESTES
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `python build_painel.py >/dev/null && node test_reuniao_semanal.js`
Expected: FAIL em "bloco Reunião com cor e resposta".

- [ ] **Step 3: `mpAbrirPedido` busca o bloco em paralelo**

Trocar o corpo atual:

```js
async function mpAbrirPedido(numero){
  numero = String(numero || '').trim(); if(!numero) return;
  mpEstado.fichaNumero = numero; mpEstado.ficha = null; mpEstado.reuniao = null;
  document.getElementById('mpFicha').classList.add('aberta');
  mpPintarPedido('Carregando…');
  const [r, rr] = await Promise.all([
    ppSeguro(() => sb.rpc('pedido_linha_do_tempo', { p_numero: numero })),
    mpPodeAba() ? ppSeguro(() => sb.rpc('reuniao_pedido', { p_numero: numero })) : null]); // §194: só admin/supervisor
  if(mpEstado.fichaNumero !== numero) return;
  if(r.error || !r.data){ mpPintarPedido(r.error && /permiss/i.test(r.error.message || '') ? 'Você não tem permissão para ver este pedido (sem permissão).' : 'Não foi possível carregar o pedido.'); return; }
  mpEstado.reuniao = rr && !rr.error ? rr.data : null;
  mpEstado.ficha = r.data; mpPintarPedido();
}
```

- [ ] **Step 4: `mpPintarPedido` mostra o bloco logo depois do cabeçalho**

Trocar a última linha de `mpPintarPedido`:

```js
  el.innerHTML = topo + cab + rsCardReuniao(mpEstado.reuniao) + barra + mpCardNeo(d) + linha + motivo;
```

- [ ] **Step 5: Bloco e ações (no bloco §194, depois de `rsPintar`)**

```js
function rsCardReuniao(r){
  if(!r) return '';
  const e = escapeHtml, cores = r.cores || [], cor = id => cores.find(c => c.id === id) || null, ult = (r.marcacoes || [])[0];
  let h = '<div class="card"><h3>Reunião</h3>' + (ult ? `<p>${rsSelo(cor(ult.cor_id))} ${e(ult.obs || '')}</p>` : '<p class="kbMeta">Ainda sem cor.</p>');
  if(r.pode_marcar) h += `<select class="rnSel" id="rsCor" aria-label="Cor">${cores.filter(c => c.ativo).map(c => `<option value="${c.id}"${ult && ult.cor_id === c.id ? ' selected' : ''}>${e(c.nome)}</option>`).join('')}</select>`
    + '<textarea class="rnSel" id="rsObs" rows="2" maxlength="300" placeholder="O que fazer com este pedido" style="width:100%;height:auto;margin-top:8px"></textarea>'
    + '<button type="button" class="btn btn-sm" data-rs-marcar style="margin-top:8px">Salvar cor</button>';
  if(r.pode_responder) h += '<textarea class="rnSel" id="rsResposta" rows="2" maxlength="500" placeholder="Resposta do supervisor: o que foi feito" style="width:100%;height:auto;margin-top:8px"></textarea>'
    + '<button type="button" class="btn btn-sm btn-outline" data-rs-responder style="margin-top:8px">Enviar resposta</button>';
  const hist = (r.marcacoes || []).map(m => ({ em: m.em, html: `${rsSelo(cor(m.cor_id))} ${e(m.obs || '')} <span class="kbMeta">(${e(m.por || '')})</span>` }))
    .concat((r.respostas || []).map(s => ({ em: s.em, html: `💬 ${e(s.texto)} <span class="kbMeta">(${e(s.por || '')})</span>` })))
    .sort((a, b) => new Date(b.em) - new Date(a.em));
  if(hist.length) h += `<ul class="mpFeed">${hist.map(x => `<li><span class="mpHora">${mpHora(x.em)}</span><span>${x.html}</span></li>`).join('')}</ul>`;
  return h + '</div>';
}
async function rsDepoisDeSalvar(numero){
  const rr = await ppSeguro(() => sb.rpc('reuniao_pedido', { p_numero: numero }));
  if(mpEstado.fichaNumero === numero && rr && !rr.error){ mpEstado.reuniao = rr.data; mpPintarPedido(); }
  if(rsEstado.dados) rsCarregar();
}
async function rsMarcar(){
  const n = mpEstado.fichaNumero, sel = document.getElementById('rsCor'); if(!n || !sel) return;
  const r = await ppSeguro(() => sb.rpc('reuniao_marcar', { p_numero: n, p_cor: Number(sel.value), p_obs: document.getElementById('rsObs').value.trim() }));
  if(!r || r.error){ mostrarAviso('Não foi possível salvar a cor.', 'erro'); return; }
  mostrarAviso('Cor salva.', 'ok'); await rsDepoisDeSalvar(n);
}
async function rsResponder(){
  const n = mpEstado.fichaNumero, campo = document.getElementById('rsResposta'); if(!n || !campo) return;
  const texto = campo.value.trim();
  if(!texto){ mostrarAviso('Escreva o que foi feito antes de enviar.', 'erro'); return; }
  const r = await ppSeguro(() => sb.rpc('reuniao_responder', { p_numero: n, p_texto: texto }));
  if(!r || r.error){ mostrarAviso('Não foi possível enviar a resposta.', 'erro'); return; }
  mostrarAviso('Resposta enviada.', 'ok'); await rsDepoisDeSalvar(n);
}
```

No listener de clique do §194 (Task 2), antes do fim:

```js
  if(t.closest('[data-rs-marcar]')){ rsMarcar(); return; }
  if(t.closest('[data-rs-responder]')){ rsResponder(); return; }
```

- [ ] **Step 6: Rodar e ver passar**

Run: `python build_painel.py >/dev/null && node test_reuniao_semanal.js && node test_movpedidos.js`
Expected: os dois passam. `test_movpedidos.js` não conhece `reuniao_pedido`; o harness devolve `{data:null}` e o bloco simplesmente não aparece.

- [ ] **Step 7: Commit (mostrar a mensagem e esperar o ok)**

```bash
git add _template.html test_reuniao_semanal.js
git commit -m "feat(§194): bloco Reunião na gaveta do pedido — cor do admin e resposta do supervisor"
```

---

### Task 4: Editar legenda (admin)

**Files:**
- Modify: `_template.html`:
  - overlay novo logo depois do bloco `<div class="overlay" id="profileOverlay">…</div>` (perto da linha 3350, depois do `</div>` de fechamento dele);
  - JS no bloco §194;
  - listener de clique do rs.
- Modify: `test_reuniao_semanal.js` (troca `// TASK4_TESTES`)

**Interfaces:**
- Consumes: `reuniao_cores_salvar` (Task 1); `rsEstado.dados.cores`, `RS_TONS`, `RS_TOM_ROTULO`, `rsCarregar` (Task 2); `fecharOverlay`, `mostrarAviso`.
- Produces: `rsLegendaLinha(cor): html`, `rsLegendaAbrir()`, `rsLegendaColetar(): [{id, nome, tom, descricao, ordem, ativo}]`, `rsLegendaSalvar()`.

- [ ] **Step 1: Testes (trocar `// TASK4_TESTES` por isto + `// TASK5_TESTES`)**

```js
  // legenda: admin abre, edita, cria cor nova e salva
  window.__rpcRespostas.reuniao_cores_salvar = () => ({ data: null, error: null });
  currentUser = { id: 'u-a', nome: 'Zza', role: 'admin', operacao: 'apex', equipe: null }; rsAplicarPermissao();
  await rsCarregar(); await espera(10);
  eq(q('[data-rs-legenda-editar]').style.display, 'inline-block', 'admin vê Editar legenda');
  clicar(q('[data-rs-legenda-editar]')); await espera(10);
  assert(q('#rsLegendaOverlay').classList.contains('active'), 'abre o modal');
  eq(document.querySelectorAll('#rsLegendaLinhas [data-rs-cor]').length, 3, 'uma linha por cor, inclusive a inativa');
  document.querySelector('#rsLegendaLinhas [data-rs-cor="2"] [data-k="descricao"]').value = 'Cliente vai pagar a fatura';
  clicar(q('[data-rs-legenda-nova]')); await espera(10);
  const nova = [...document.querySelectorAll('#rsLegendaLinhas [data-rs-cor]')].at(-1);
  nova.querySelector('[data-k="nome"]').value = 'Reverter'; nova.querySelector('[data-k="tom"]').value = 'ganho';
  clicar(q('[data-rs-legenda-salvar]')); await espera(30);
  const env = chamadas('reuniao_cores_salvar').at(-1).args.p_cores;
  eq(env.length, 4, 'manda as 4 cores');
  eq(env[1], { id: 2, nome: 'Aguardar pagamento', tom: 'andamento', descricao: 'Cliente vai pagar a fatura', ordem: 2, ativo: true }, 'descrição editada');
  eq(env[3], { id: null, nome: 'Reverter', tom: 'ganho', descricao: '', ordem: 4, ativo: true }, 'cor nova');
  eq(env[2].ativo, false, 'inativa continua inativa');
  assert(!q('#rsLegendaOverlay').classList.contains('active') || q('#rsLegendaOverlay').classList.contains('apxClosing'), 'fecha o modal');

  // nome vazio não salva
  const n1 = chamadas('reuniao_cores_salvar').length;
  clicar(q('[data-rs-legenda-editar]')); await espera(10);
  document.querySelector('#rsLegendaLinhas [data-rs-cor="1"] [data-k="nome"]').value = '  ';
  clicar(q('[data-rs-legenda-salvar]')); await espera(20);
  eq(chamadas('reuniao_cores_salvar').length, n1, 'nome vazio não envia');
  fecharOverlay(q('#rsLegendaOverlay'));
  // TASK5_TESTES
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `python build_painel.py >/dev/null && node test_reuniao_semanal.js`
Expected: FAIL em "abre o modal".

- [ ] **Step 3: Overlay**

Depois do fechamento do `profileOverlay`:

```html
<!-- §194: legenda das cores da Reunião semanal (só admin) -->
<div class="overlay" id="rsLegendaOverlay">
  <div class="modal" style="max-width:560px">
    <div class="mHead">
      <button class="mClose" type="button" data-rs-legenda-fechar>&times;</button>
      <h2>Legenda das cores</h2>
      <div class="mCnpj">Nome e descrição de cada cor usada na reunião</div>
    </div>
    <div class="mBody">
      <div id="rsLegendaLinhas"></div>
      <button type="button" class="btn btn-sm btn-outline" data-rs-legenda-nova style="width:auto">+ Nova cor</button>
      <button type="button" class="btn" data-rs-legenda-salvar style="margin-top:12px">Salvar legenda</button>
    </div>
  </div>
</div>
```

- [ ] **Step 4: JS (no bloco §194)**

```js
function rsLegendaLinha(c){
  const e = escapeHtml;
  return `<div class="card" data-rs-cor="${c.id == null ? '' : c.id}">`
    + `<div class="field"><label>Nome</label><input type="text" data-k="nome" maxlength="40" value="${e(c.nome || '')}"></div>`
    + `<div class="field"><label>Cor</label><select data-k="tom">${RS_TONS.map(t => `<option value="${t}"${c.tom === t ? ' selected' : ''}>${RS_TOM_ROTULO[t]}</option>`).join('')}</select></div>`
    + `<div class="field"><label>Descrição</label><textarea data-k="descricao" rows="2" maxlength="300">${e(c.descricao || '')}</textarea></div>`
    + `<label><input type="checkbox" data-k="ativo"${c.ativo === false ? '' : ' checked'}> Ativa</label></div>`;
}
function rsLegendaAbrir(){
  document.getElementById('rsLegendaLinhas').innerHTML = ((rsEstado.dados && rsEstado.dados.cores) || []).map(rsLegendaLinha).join('');
  document.getElementById('rsLegendaOverlay').classList.add('active');
}
function rsLegendaColetar(){
  return [...document.querySelectorAll('#rsLegendaLinhas [data-rs-cor]')].map((el, i) => ({
    id: el.dataset.rsCor ? Number(el.dataset.rsCor) : null,
    nome: el.querySelector('[data-k="nome"]').value.trim(),
    tom: el.querySelector('[data-k="tom"]').value,
    descricao: el.querySelector('[data-k="descricao"]').value.trim(),
    ordem: i + 1,
    ativo: el.querySelector('[data-k="ativo"]').checked }));
}
async function rsLegendaSalvar(){
  const cores = rsLegendaColetar();
  if(cores.some(c => !c.nome)){ mostrarAviso('Toda cor precisa de um nome.', 'erro'); return; }
  const r = await ppSeguro(() => sb.rpc('reuniao_cores_salvar', { p_cores: cores }));
  if(!r || r.error){ mostrarAviso('Não foi possível salvar a legenda.', 'erro'); return; }
  fecharOverlay(document.getElementById('rsLegendaOverlay')); mostrarAviso('Legenda salva.', 'ok'); rsCarregar();
}
```

No listener de clique do §194:

```js
  if(t.closest('[data-rs-legenda-editar]')){ rsLegendaAbrir(); return; }
  if(t.closest('[data-rs-legenda-nova]')){ document.getElementById('rsLegendaLinhas').insertAdjacentHTML('beforeend', rsLegendaLinha({ id: null, nome: '', tom: 'neutro', descricao: '', ativo: true })); return; }
  if(t.closest('[data-rs-legenda-salvar]')){ rsLegendaSalvar(); return; }
  if(t.closest('[data-rs-legenda-fechar]') || t.id === 'rsLegendaOverlay'){ fecharOverlay(document.getElementById('rsLegendaOverlay')); return; }
```

- [ ] **Step 5: Rodar e ver passar**

Run: `python build_painel.py >/dev/null && node test_reuniao_semanal.js`
Expected: PASS.

- [ ] **Step 6: Commit (mostrar a mensagem e esperar o ok)**

```bash
git add _template.html test_reuniao_semanal.js
git commit -m "feat(§194): legenda das cores editável pelo admin"
```

---

### Task 5: Baixar Excel da semana

**Files:**
- Modify: `_template.html` (bloco §194 + listener)
- Modify: `test_reuniao_semanal.js` (troca `// TASK5_TESTES`)

**Interfaces:**
- Consumes: `movExportLote(numeros) → { cols, abaCols, resumo: {numero: {...}}, linhas } | null` e `movExportDataHora(iso)` (§193); `rsEstado`, `rsBloco`, `rsCor`, `RS_BLOCOS` (Task 2); `XLSX` global.
- Produces: `rsExcel()`.

- [ ] **Step 1: Testes (trocar `// TASK5_TESTES`)**

```js
  // Excel: todos os pedidos da semana + resumo das movimentações + aba Movimentações
  window.__rpcRespostas.pedidos_movimentacoes_lote = () => ({ data: [
    { numero: 'ZZS1', etapa: 'DEVOLVIDO', entrou_em: '2026-12-01T12:00:00Z', saiu_em: null, entrou_por: 'ZZ BKO', saiu_por: null, texto: 'Movimentado para DEVOLVIDO', vp_categoria: null } ], error: null });
  let gravou = null; XLSX.writeFile = (wb, nome) => { gravou = { wb, nome }; };
  await rsCarregar(); await espera(10);
  clicar(q('[data-rs-excel]')); await espera(40);
  assert(gravou, 'gerou o arquivo');
  eq(gravou.nome, 'reuniao_semanal_2026-11-30.xlsx', 'nome do arquivo');
  const aba = XLSX.utils.sheet_to_json(gravou.wb.Sheets['Pedidos']);
  eq(aba.length, 5, 'uma linha por pedido');
  const s2 = aba.find(l => l.Pedido === 'ZZS2');
  eq([s2.Bloco, s2.Fila, s2.Cor, s2['Observação da reunião']], ['Devolvido', 'Biometria', 'Aguardar pagamento', 'paga sexta'], 'colunas da reunião');
  eq(aba.find(l => l.Pedido === 'ZZS1')['Vezes devolvido'], 1, 'resumo das movimentações');
  assert(gravou.wb.Sheets['Movimentações'], 'aba Movimentações');

  // falha das movimentações: planilha sai mesmo assim, sem as colunas
  window.__rpcRespostas.pedidos_movimentacoes_lote = () => ({ data: null, error: { message: 'x' } });
  gravou = null; clicar(q('[data-rs-excel]')); await espera(40);
  assert(gravou && !gravou.wb.Sheets['Movimentações'], 'sai sem as movimentações');
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `python build_painel.py >/dev/null && node test_reuniao_semanal.js`
Expected: FAIL em "gerou o arquivo".

- [ ] **Step 3: JS (no bloco §194)**

```js
async function rsExcel(){
  const ps = (rsEstado.dados && rsEstado.dados.pedidos) || [];
  if(!ps.length){ mostrarAviso('Nada para exportar nesta semana.', 'info'); return; }
  const mov = await movExportLote(ps.map(p => p.numero)); // null em falha: a planilha sai sem as colunas (o aviso já saiu)
  const linhas = ps.map(p => {
    const cor = p.marcacao ? rsCor(p.marcacao.cor_id) : null;
    return Object.assign({
      Pedido: p.numero, Cliente: p.cliente || '', Consultor: p.consultor || '', Etapa: p.etapa || '',
      Bloco: (RS_BLOCOS.find(b => b[0] === rsBloco(p)) || [])[1] || '', Fila: p.fila || '',
      'Último texto do BKO': p.ultimo_texto || '', Cor: cor ? cor.nome : '', 'Observação da reunião': p.marcacao ? (p.marcacao.obs || '') : '',
      'Resposta do supervisor': p.resposta ? p.resposta.texto : '', 'Respondido em': p.resposta ? movExportDataHora(p.resposta.em) : '' },
      mov ? (mov.resumo[p.numero] || {}) : {});
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(linhas), 'Pedidos');
  if(mov && mov.linhas.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mov.linhas, { header: mov.abaCols }), 'Movimentações');
  XLSX.writeFile(wb, 'reuniao_semanal_' + rsEstado.inicio + '.xlsx');
}
```

No listener de clique do §194:

```js
  if(t.closest('[data-rs-excel]')){ rsExcel(); return; }
```

- [ ] **Step 4: Rodar e ver passar**

Run: `python build_painel.py >/dev/null && node test_reuniao_semanal.js && node test_movimentacoes_export.js`
Expected: PASS nos dois.

- [ ] **Step 5: Commit (mostrar a mensagem e esperar o ok)**

```bash
git add _template.html test_reuniao_semanal.js
git commit -m "feat(§194): Excel da semana com cor, resposta e movimentações"
```

---

### Task 6: Suíte inteira, REGRAS §194 e publicação

**Files:**
- Modify: `REGRAS_NEGOCIO.md` (seção nova no fim)
- Gerado: `painel_clientes_apex.html` (`python build_painel.py`)

- [ ] **Step 1: Suíte inteira e divs**

Run: `bash run_tests.sh`
Expected: nenhuma falha nova. Se algo falhar, rodar o mesmo teste na `oficial/main` sem a mudança: só vale falha que já acontece lá.

Run: `python -c "import re;s=open('_template.html',encoding='utf-8').read();print(len(re.findall(r'<div[\s>]',s)), s.count('</div>'))"`
Expected: os dois números iguais aos da `oficial/main` mais o que esta mudança acrescentou. São 6 `<div>` novos: 5 do overlay e 1 do `rsLegenda`; e o mesmo número de `</div>`.

- [ ] **Step 2: REGRAS §194**

`git fetch oficial` e conferir `grep -n '^## §' REGRAS_NEGOCIO.md | tail -3`. Se a §194 já existir, usar a próxima livre e trocar em todo o código e nos comentários. Acrescentar no fim:

```markdown
## §194 Reunião semanal de pedidos: filas do back office, cor por pedido e resposta do supervisor (08/12/2026, pedido do Rafael)

- **Pedido:** toda segunda o Rafael e o Guilherme passam um por um os pedidos cadastrados na semana anterior para ver o que dá para reverter; "o principal é ver o histórico de movimentação de cada pedido e criar filas para cada tipo de movimentação", a maior sendo inadimplência; o supervisor precisa ver esses pedidos.
- **Aba Reunião semanal** (admin/supervisor; supervisor vê a operação dele): semana seg–sáb pela data de cadastro (padrão: semana anterior, setas ‹ ›), cartões Venda perdida / Devolvido / Em andamento / Ganho (regra da §16.2, etapa atual), pílulas de fila no Devolvido, filtros Sem cor / Marcados sem resposta / por cor, lista com último texto do BKO, cor e resposta. Clique no pedido abre a gaveta da §166.
- **Filas:** primeira regra (tabela `reuniao_filas`, regex por ordem) que casa com todas as anotações do pedido sem links. Acrescentar palavra = `update` no banco. Medido em 08/12 na semana 30/11–05/12: 67 devolvidos, inadimplência 24, biometria 13, crédito 10, documento 8, 2 sem motivo.
- **Cores:** legenda editável pelo admin (`reuniao_cores`; tom = variável `--st-*`, sem hex). Cor usada não se apaga, só desativa. Descrições definidas na reunião de 14/12.
- **Marcação e resposta:** só admin marca (cor + obs até 300; cada marcação é uma linha nova = histórico); supervisor/admin respondem (até 500) sem mudar a cor. Bloco "Reunião" na gaveta (RPC própria `reuniao_pedido`; `pedido_linha_do_tempo` não foi alterada).
- **Banco:** migration `20261208120000_reuniao_semanal.sql` (4 tabelas com RLS sem policy; RPCs `reuniao_semana`, `reuniao_pedido`, `reuniao_marcar`, `reuniao_responder`, `reuniao_cores_salvar`; `reuniao_fila_de` interna). Conferência: `supabase/tests/reuniao_semanal_check.sql` (desfeito).
- **Excel:** todos os pedidos da semana + colunas da §193 + aba Movimentações.
- **Fase 2 (não feita):** devolvido há mais de 24 h e supervisor sem resposta em 4 h, como lista calculada sobre `reuniao_respostas`.
- **Testes:** `test_reuniao_semanal.js` (dados fictícios).
- **Status:** (preencher na publicação: data/hora SP, MD5 do painel, backup, commit da oficial).
```

- [ ] **Step 3: Commit (mostrar a mensagem e esperar o ok)**

```bash
git add REGRAS_NEGOCIO.md
git commit -m "docs(§194): Reunião semanal no REGRAS"
```

- [ ] **Step 4: Publicar (só com ok do Rafael naquele momento)**

Seguir a memória `apex-publicacao-painel`: baixar o painel no ar e comparar com o gerado; se o ar tiver algo que o repo não tem, juntar. Depois: backup, envio e MD5 do ar no mesmo comando. Abrir a aba como admin e conferir a semana 30/11 contra a conferência real da Task 1.

- [ ] **Step 5: Status no REGRAS, merge e push na oficial (ok do Rafael)**

Preencher a linha **Status** da §194. Rodar `git fetch oficial`, fazer o merge na `main` e o push sem force (mostrar a mensagem e esperar o ok).
