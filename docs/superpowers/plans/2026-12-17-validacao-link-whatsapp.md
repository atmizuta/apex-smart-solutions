# §220 Link de validação no WhatsApp do cliente — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** quando o link do Serasa chega nas anotações do pedido, o cliente recebe o modelo `apex_validacao_link` pelo chip da Apex, e o consultor vê a situação no painel.

**Architecture:** o banco descobre os links novos, acha o celular, grava `bio_links` e entrega a fila (`validacao_pendentes`); o tick de 1 min da Edge Function `whatsapp-webhook` envia pelo `WA_CHIP_PHONE_ID`; o webhook grava status e respostas do chip (que nunca vão para o agente); o painel lê `validacao_wa_status`.

**Tech Stack:** Postgres (Supabase, plpgsql), Deno Edge Function (TypeScript, `node:test`), painel `_template.html` (JS puro, testes jsdom).

**Spec:** `docs/superpowers/specs/2026-12-17-validacao-link-whatsapp-design.md`

## Global Constraints

- Para o cliente a palavra é **validação**; nunca "biometria" em texto que o cliente vê.
- Envia na hora (inclusive à noite); o consultor não recebe cópia no WhatsApp.
- Repo público: nada de telefone, CNPJ real, phone_id ou token em código, teste ou log. Testes com DADOS FICTÍCIOS.
- Logs da função só com id e código de erro.
- No máximo 3 envios por pedido; só links com `atualizado_em_neo >= greatest(inicio, now() - 20 h)`.
- Chave `config.validacao_wa`: `{"modo":"desligado"|"ensaio"|"ligado","numeros_ensaio":[...],"inicio":<timestamptz>}`.
- Escrita em produção (migration, secret, deploy, publicar painel, mudar `config`) **só com ok do Rafael na hora, um por um**.
- Painel: não mexer no `<style>` Sinal de Ápice; cores só por variável; `_template.html` em LF; editar só o template e rodar `python build_painel.py`.
- Commits: mostrar repo/branch, arquivos e mensagem ao Rafael e esperar ok; sem assinatura de IA.

## Review Focus

1. Mesmo link em duas anotações do mesmo pedido → um envio só (unique + `distinct on`). Teste no check SQL (Task 1).
2. Webhook de status chega fora de ordem (`read` antes de `delivered`) → fica `lido`, não volta para `entregue`. Teste no check SQL (Task 2).
3. Telefone fixo ou com formato estranho (`p:+55…`, `011…`, 10 dígitos) → só celular válido vira destino. Teste no check SQL (Task 1).
4. Cliente responde ao chip com número no formato antigo (sem o 9) → resposta cai no envio certo (`wa_chave_tel`). Teste no check SQL (Task 2).
5. Texto da resposta com HTML → painel mostra escapado. Teste no `test_alerta_biometria.js` (Task 5).

---

### Task 1: Banco — tabela, celular e fila (`validacao_pendentes`)

**Files:**
- Create: `supabase/migrations/20261217120000_validacao_wa.sql`
- Create: `supabase/tests/validacao_wa_check.sql`

**Interfaces:**
- Produces: tabela `public.validacao_envios`; `public.validacao_celular(text) → text` (`55DDD9XXXXXXXX` ou null); `public.validacao_telefone(cnpj text) → text`; `public.validacao_pendentes() → jsonb` (array de `{id bigint, telefone text, empresa text, consultor text, cnpj text}`), só `service_role`.

- [ ] **Step 1: Escrever o check SQL (falha porque nada existe)**

`supabase/tests/validacao_wa_check.sql` (rodar no `execute_sql`; termina com erro de propósito e desfaz tudo):

```sql
-- Verificação de 20261217120000_validacao_wa.sql (§220). Rodar no execute_sql.
-- Termina com o erro "RESULTADO: ok (§220)" de propósito: tudo é desfeito. DADOS FICTÍCIOS.
begin;
update public.config set valor = '{"modo":"ligado","numeros_ensaio":[],"inicio":"' || (now() - interval '1 hour')::text || '"}' where chave = 'validacao_wa';
insert into public.producao_pedidos_neo (id, item_id, numero_pedido, cnpj, cliente, usuario) values
  (-218001, -218001, 'ZZ218A', '11.222.333/0001-81', 'PADARIA ZZ TESTE LTDA', 'ZZ USUARIO'),
  (-218002, -218002, 'ZZ218B', '11222333000262', 'ZZ SEM FONE LTDA', 'ZZ USUARIO'),
  (-218003, -218003, 'ZZ218C', '11222333000343', 'ZZ ANTIGO LTDA', 'ZZ USUARIO');
insert into public.discador_chamadas (id, gerada_em, status, cnpj, telefone) values
  (-218001, now(), 'zz', '11222333000181', '1133334444'),        -- fixo: ignorado
  (-218002, now() - interval '1 day', 'zz', '11222333000181', 'p:+55 (11) 90000-0218');
insert into public.pedido_anotacoes (numero_pedido, atualizado_em_neo, texto, tipo) values
  ('ZZ218A', now() - interval '10 minutes', 'Link: https://lvs.serasa.com.br/zzteste1 ok', 'livre'),
  ('ZZ218A', now() - interval '9 minutes',  'de novo https://lvs.serasa.com.br/zzteste1', 'livre'),   -- mesmo link
  ('ZZ218B', now() - interval '5 minutes',  'https://link.brsafe.com.br/zzteste2', 'livre'),
  ('ZZ218C', now() - interval '2 hours',    'https://lvs.serasa.com.br/zzteste3', 'livre');           -- antes do início

do $$
declare j jsonb; n bigint; e record;
begin
  if public.validacao_celular('p:+55 (11) 90000-0218') is distinct from '5511900000218' then raise exception 'celular com p:+55'; end if;
  if public.validacao_celular('011900000218') is distinct from '5511900000218' then raise exception 'celular com 0'; end if;
  if public.validacao_celular('1133334444') is not null then raise exception 'fixo virou celular'; end if;
  if public.validacao_celular('551133334444') is not null then raise exception 'fixo com 55 virou celular'; end if;
  if has_function_privilege('authenticated', 'public.validacao_pendentes()', 'execute') then raise exception 'authenticated executa a fila'; end if;

  j := public.validacao_pendentes();
  if jsonb_array_length(j) <> 1 then raise exception 'esperava 1 na fila, veio %', j; end if;
  if j -> 0 ->> 'telefone' <> '5511900000218' or j -> 0 ->> 'cnpj' <> '11222333000181' then raise exception 'destino errado: %', j; end if;
  if j -> 0 ->> 'empresa' <> 'Padaria Zz Teste Ltda' then raise exception 'empresa: %', j -> 0 ->> 'empresa'; end if;
  select count(*) into n from public.validacao_envios where numero_pedido = 'ZZ218A'; if n <> 1 then raise exception 'mesmo link gerou % envios', n; end if;
  select status into e from public.validacao_envios where numero_pedido = 'ZZ218B'; if e.status <> 'sem_telefone' then raise exception 'sem fone: %', e.status; end if;
  if exists (select 1 from public.validacao_envios where numero_pedido = 'ZZ218C') then raise exception 'pegou link de antes do início'; end if;
  if (public.bio_abrir('11222333000181') ->> 'link') <> 'https://lvs.serasa.com.br/zzteste1' then raise exception 'bio_abrir não abre o link automático'; end if;
  if jsonb_array_length(public.validacao_pendentes()) <> 0 then raise exception 'reentregou o que está enviando'; end if;

  -- teto de 3 por pedido
  insert into public.pedido_anotacoes (numero_pedido, atualizado_em_neo, texto, tipo) values
    ('ZZ218A', now(), 'https://lvs.serasa.com.br/zzteste4', 'livre'), ('ZZ218A', now(), 'https://lvs.serasa.com.br/zzteste5', 'livre'),
    ('ZZ218A', now(), 'https://lvs.serasa.com.br/zzteste6', 'livre');
  perform public.validacao_pendentes();
  select count(*) into n from public.validacao_envios where numero_pedido = 'ZZ218A'; if n <> 3 then raise exception 'teto: % envios', n; end if;

  -- desligado não faz nada
  update public.config set valor = '{"modo":"desligado"}' where chave = 'validacao_wa';
  insert into public.pedido_anotacoes (numero_pedido, atualizado_em_neo, texto, tipo) values ('ZZ218B', now(), 'https://lvs.serasa.com.br/zzteste7', 'livre');
  if jsonb_array_length(public.validacao_pendentes()) <> 0 or exists (select 1 from public.validacao_envios where link like '%zzteste7') then raise exception 'desligado enviou'; end if;

  -- ensaio: marca como ensaio (ZZ218B não tem fone → sem_telefone, não entra na fila)
  update public.config set valor = '{"modo":"ensaio","numeros_ensaio":["11900000999"],"inicio":"' || (now() - interval '1 hour')::text || '"}' where chave = 'validacao_wa';
  j := public.validacao_pendentes();
  if jsonb_array_length(j) <> 0 then raise exception 'ensaio: esperava fila vazia: %', j; end if;
  if not exists (select 1 from public.validacao_envios where link like '%zzteste7' and ensaio) then raise exception 'ensaio não marcou'; end if;

  -- (Task 2 acrescenta testes aqui)

  raise exception 'RESULTADO: ok (§220)';
end $$;
rollback;
```

- [ ] **Step 2: Rodar o check e ver falhar**

Rodar o arquivo no `execute_sql` (projeto `mdgfboijyqfkggcrhptn`). Esperado: erro `function public.validacao_celular(unknown) does not exist`. O `rollback`/erro final garante que nada fica.

- [ ] **Step 3: Escrever a migration (parte 1)**

`supabase/migrations/20261217120000_validacao_wa.sql`:

```sql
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
      cross join lateral (select substring(coalesce(a.texto, '') || ' ' || coalesce(a.descricao, '')
                                 from 'https://(?:lvs\.serasa\.com\.br|link\.brsafe\.com\.br)/[^\s<>"'']+') as link) x
     where a.atualizado_em_neo >= greatest(v_inicio, now() - interval '20 hours')
       and x.link is not null
       and not exists (select 1 from public.validacao_envios e where e.numero_pedido = a.numero_pedido and e.link = x.link)
     order by a.numero_pedido, x.link, a.atualizado_em_neo
     limit 50
  loop
    continue when (select count(*) from public.validacao_envios e where e.numero_pedido = r.numero_pedido) >= 3;
    exit when v_modo = 'ensaio' and (select count(*) from public.validacao_envios e where e.ensaio and e.criado_em >= now() - interval '1 day') >= 5;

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
```

- [ ] **Step 4: Rodar a migration + o check numa transação desfeita**

No `execute_sql`, rodar `begin;` + o conteúdo da migration + o conteúdo do check sem a linha `begin;` dele. É leitura: o check termina em erro e desfaz tudo. Esperado: `ERROR: RESULTADO: ok (§220)`. **Não aplicar de verdade ainda** (Task 7, com ok).

- [ ] **Step 5: Commit (mostrar ao Rafael antes)**

```bash
git add supabase/migrations/20261217120000_validacao_wa.sql supabase/tests/validacao_wa_check.sql
git commit -m "feat(§220): fila do link de validação no banco"
```

---

### Task 2: Banco — resultado, status, resposta e leitura do painel

**Files:**
- Modify: `supabase/migrations/20261217120000_validacao_wa.sql` (acrescentar no fim)
- Modify: `supabase/tests/validacao_wa_check.sql` (no lugar de `-- (Task 2 acrescenta testes aqui)`)

**Interfaces:**
- Consumes: `validacao_envios`, `validacao_pendentes()` (Task 1).
- Produces (service_role): `validacao_marcar(p_id bigint, p_wamid text, p_erro text) → void`; `validacao_status(p_eventos jsonb) → int` (eventos `{wamid, status: sent|delivered|read|failed, em, erro}`); `validacao_resposta(p_telefone text, p_texto text, p_em timestamptz) → boolean`.
- Produces (authenticated): `validacao_wa_status(p_pedidos text[])` → linhas `{numero_pedido, status, ensaio, enviado_em, entregue_em, lido_em, respondeu_em, resposta}` (a mais recente por pedido).

- [ ] **Step 1: Acrescentar os testes ao check** (no lugar de `-- (Task 2 acrescenta testes aqui)`)

```sql
  -- resultado do envio, status fora de ordem, resposta com número sem o 9
  select id into n from public.validacao_envios where link = 'https://lvs.serasa.com.br/zzteste1';
  perform public.validacao_marcar(n, 'wamid.zz218', null);
  if (select status from public.validacao_envios where id = n) <> 'enviado' then raise exception 'marcar enviado'; end if;
  perform public.validacao_status('[{"wamid":"wamid.zz218","status":"read","em":"2026-12-17T15:00:00Z"}]');
  perform public.validacao_status('[{"wamid":"wamid.zz218","status":"delivered","em":"2026-12-17T14:59:00Z"}]');
  select * into e from public.validacao_envios where id = n;
  if e.status <> 'lido' or e.lido_em is null or e.entregue_em is null then raise exception 'status fora de ordem: %', e.status; end if;
  if not public.validacao_resposta('551100000218', 'não abriu', now()) then raise exception 'resposta não casou'; end if;   -- wa_id antigo sem o 9
  if (select resposta from public.validacao_envios where id = n) <> 'não abriu' then raise exception 'resposta não gravou'; end if;
  select id into n from public.validacao_envios where link = 'https://lvs.serasa.com.br/zzteste4';
  update public.validacao_envios set status = 'enviando' where id = n;
  perform public.validacao_marcar(n, null, '131026');
  if (select status || erro from public.validacao_envios where id = n) <> 'falhou131026' then raise exception 'marcar falhou'; end if;
  if has_function_privilege('authenticated', 'public.validacao_status(jsonb)', 'execute') then raise exception 'authenticated grava status'; end if;
  if not has_function_privilege('authenticated', 'public.validacao_wa_status(text[])', 'execute') then raise exception 'painel sem leitura'; end if;
  if has_function_privilege('anon', 'public.validacao_wa_status(text[])', 'execute') then raise exception 'anon lê o painel'; end if;
```

- [ ] **Step 2: Rodar e ver falhar** — mesmo procedimento da Task 1 Step 4. Esperado: `function public.validacao_marcar(bigint, unknown, unknown) does not exist`.

- [ ] **Step 3: Acrescentar à migration**

```sql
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
```

- [ ] **Step 4: Rodar migration + check desfeitos.** Esperado: `ERROR: RESULTADO: ok (§220)`.

- [ ] **Step 5: Commit (mostrar ao Rafael antes)**

```bash
git add supabase/migrations/20261217120000_validacao_wa.sql supabase/tests/validacao_wa_check.sql
git commit -m "feat(§220): status, resposta e leitura do envio de validação"
```

---

### Task 3: Webhook — separar o chip e ler status

**Files:**
- Modify: `supabase/functions/whatsapp-webhook/recebimento.ts`
- Test: `supabase/functions/whatsapp-webhook/recebimento.test.ts`

**Interfaces:**
- Produces: `Evento` ganha `numero_id: string | null` (de `value.metadata.phone_number_id`); `export type Status = { wamid: string; status: string; em: string; erro: string | null; numero_id: string | null }`; `export function lerStatus(corpo: unknown): Status[]`.

- [ ] **Step 1: Testes**

Em `recebimento.test.ts`: na linha do `assert.deepEqual(ev[0], {...})` acrescentar `numero_id: null` ao objeto esperado; trocar o import para `import { assinaturaValida, lerPayload, lerStatus, verificacao } from "./recebimento.ts";` e acrescentar no fim:

```ts
test("numero_id vem do metadata; status do chip com erro", () => {
  const corpo = { entry: [{ changes: [{ field: "messages", value: {
    metadata: { phone_number_id: "zz-chip" },
    messages: [{ id: "wamid.r1", from: "550000000002", type: "text", text: { body: "não abriu" }, timestamp: "1765980000" }],
    statuses: [
      { id: "wamid.s1", status: "delivered", timestamp: "1765980000" },
      { id: "wamid.s2", status: "failed", timestamp: "1765980001", errors: [{ code: 131026 }] },
      { status: "read" },
    ],
  } }] }] };
  assert.equal(lerPayload(corpo)[0].numero_id, "zz-chip");
  assert.deepEqual(lerStatus(corpo), [
    { wamid: "wamid.s1", status: "delivered", em: new Date(1765980000000).toISOString(), erro: null, numero_id: "zz-chip" },
    { wamid: "wamid.s2", status: "failed", em: new Date(1765980001000).toISOString(), erro: "131026", numero_id: "zz-chip" },
  ]);
  for (const lixo of [null, "x", {}, { entry: [{ changes: [{ field: "messages", value: { statuses: "x" } }] }] }]) assert.deepEqual(lerStatus(lixo), []);
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `deno test supabase/functions/whatsapp-webhook/recebimento.test.ts`
Expected: FAIL (`lerStatus` não exportado / `numero_id` ausente).

- [ ] **Step 3: Implementar em `recebimento.ts`**

No tipo `Evento`, acrescentar `numero_id: string | null;`. Trocar a assinatura de `evento` para receber o número:

```ts
function evento(m: Record<string, unknown>, tipo: Evento["tipo"], telefone: unknown, nome: string | null, numero: string | null): Evento | null {
```

e no objeto do `return` acrescentar `numero_id: numero,`. Em `lerPayload`, logo após `const ch = obj(c), v = obj(ch.value);` acrescentar `const numero = String(obj(v.metadata).phone_number_id ?? "") || null;` e passar `numero` como último argumento nas duas chamadas de `evento(...)`. Acrescentar no fim do arquivo:

```ts
export type Status = { wamid: string; status: string; em: string; erro: string | null; numero_id: string | null };

// §220: retornos de envio (sent/delivered/read/failed) — usados só para o chip
export function lerStatus(corpo: unknown): Status[] {
  const out: Status[] = [];
  for (const e of arr(obj(corpo).entry)) {
    for (const c of arr(obj(e).changes)) {
      const ch = obj(c), v = obj(ch.value);
      if (ch.field !== "messages") continue;
      const numero = String(obj(v.metadata).phone_number_id ?? "") || null;
      for (const s of arr(v.statuses)) {
        const o = obj(s), ts = Number(o.timestamp), er = obj(arr(o.errors)[0]);
        if (!o.id || !o.status) continue;
        out.push({ wamid: String(o.id), status: String(o.status),
          em: new Date(Number.isFinite(ts) && ts > 0 ? ts * 1000 : Date.now()).toISOString(),
          erro: er.code != null ? String(er.code) : null, numero_id: numero });
      }
    }
  }
  return out;
}
```

- [ ] **Step 4: Rodar** `deno test supabase/functions/whatsapp-webhook/` — Expected: todos PASS.

- [ ] **Step 5: Commit (mostrar ao Rafael antes)**

```bash
git add supabase/functions/whatsapp-webhook/recebimento.ts supabase/functions/whatsapp-webhook/recebimento.test.ts
git commit -m "feat(§220): webhook lê o número de destino e os status de envio"
```

---

### Task 4: Envio pelo chip no tick e roteamento do webhook

**Files:**
- Create: `supabase/functions/whatsapp-webhook/validacao.ts`
- Create: `supabase/functions/whatsapp-webhook/validacao.test.ts`
- Modify: `supabase/functions/whatsapp-webhook/index.ts` (cabeçalho, imports, `tick`, laço do POST)

**Interfaces:**
- Consumes: `validacao_pendentes`, `validacao_marcar`, `validacao_status`, `validacao_resposta` (Tasks 1–2); `lerStatus`, `Evento.numero_id` (Task 3).
- Produces: `export const MODELO = "apex_validacao_link"`; `export type ItemValidacao = { id: number; telefone: string; empresa: string | null; consultor: string | null; cnpj: string }`; `export function corpoModelo(it: ItemValidacao)`; `export function lerResposta(http: number, j: unknown): { wamid: string | null; erro: string | null }`.

- [ ] **Step 1: Testes** — `validacao.test.ts`:

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { corpoModelo, lerResposta, MODELO } from "./validacao.ts";

const textos = (c: ReturnType<typeof corpoModelo>) => c.template.components[0].parameters.map((p) => p.text);

test("corpo do modelo: empresa, consultor e CNPJ no botão", () => {
  const c = corpoModelo({ id: 1, telefone: "5511900000000", empresa: "Padaria  Zz\nTeste", consultor: "Mariana", cnpj: "00000000000191" });
  assert.equal(c.to, "5511900000000");
  assert.equal(c.template.name, MODELO);
  assert.equal(c.template.language.code, "pt_BR");
  assert.deepEqual(textos(c), ["Padaria Zz Teste", "Mariana"]);
  assert.deepEqual(c.template.components[1], { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "00000000000191" }] });
});

test("sem empresa/consultor usa texto neutro; nome longo é cortado", () => {
  assert.deepEqual(textos(corpoModelo({ id: 2, telefone: "5511900000000", empresa: null, consultor: " ", cnpj: "00000000000191" })), ["cliente", "a Apex"]);
  assert.equal(textos(corpoModelo({ id: 3, telefone: "x", empresa: "A".repeat(200), consultor: "B", cnpj: "1" }))[0].length, 60);
});

test("resposta da Meta: id = enviado; erro traz o código", () => {
  assert.deepEqual(lerResposta(200, { messages: [{ id: "wamid.ok" }] }), { wamid: "wamid.ok", erro: null });
  assert.deepEqual(lerResposta(400, { error: { code: 132001 } }), { wamid: null, erro: "132001" });
  assert.deepEqual(lerResposta(500, null), { wamid: null, erro: "http 500" });
  assert.deepEqual(lerResposta(200, {}), { wamid: null, erro: "http 200" });
});
```

- [ ] **Step 2: Rodar e ver falhar** — `deno test supabase/functions/whatsapp-webhook/validacao.test.ts` → FAIL (módulo não existe).

- [ ] **Step 3: `validacao.ts`**

```ts
// §220: monta o modelo apex_validacao_link e lê a resposta da Cloud API. Sem rede: testado com node:test.
export const MODELO = "apex_validacao_link";
export type ItemValidacao = { id: number; telefone: string; empresa: string | null; consultor: string | null; cnpj: string };

// a Meta recusa parâmetro com quebra de linha ou espaços seguidos
const limpar = (s: string | null, padrao: string, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max) || padrao;

export function corpoModelo(it: ItemValidacao) {
  return {
    messaging_product: "whatsapp", to: it.telefone, type: "template",
    template: {
      name: MODELO, language: { code: "pt_BR" },
      components: [
        { type: "body", parameters: [{ type: "text", text: limpar(it.empresa, "cliente", 60) }, { type: "text", text: limpar(it.consultor, "a Apex", 30) }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: it.cnpj }] },
      ],
    },
  };
}

export function lerResposta(http: number, j: unknown): { wamid: string | null; erro: string | null } {
  const o = (j && typeof j === "object" ? j : {}) as { messages?: { id?: unknown }[]; error?: { code?: unknown } };
  const id = o.messages?.[0]?.id;
  if (http >= 200 && http < 300 && id) return { wamid: String(id), erro: null };
  return { wamid: null, erro: o.error?.code != null ? String(o.error.code) : `http ${http}` };
}
```

- [ ] **Step 4: Rodar** `deno test supabase/functions/whatsapp-webhook/` → PASS.

- [ ] **Step 5: Ligar no `index.ts`**

No cabeçalho, na linha `// Secrets: ...`, acrescentar `WA_CHIP_PHONE_ID (§220: chip do link de validação; vazio = desligado)`. Imports — trocar a linha do `recebimento.ts` e acrescentar:

```ts
import { assinaturaValida, lerPayload, lerStatus, verificacao } from "./recebimento.ts";
import { corpoModelo, lerResposta } from "./validacao.ts";
import type { ItemValidacao } from "./validacao.ts";
```

Trocar a função `tick()` inteira por:

```ts
// §220: link de validação pelo chip. Erro de um envio não derruba os outros; o banco limita a 20 por tick.
async function enviarValidacoes() {
  const chip = env("WA_CHIP_PHONE_ID");
  if (!chip) return;
  const itens = await rpc<ItemValidacao[]>("validacao_pendentes");
  await Promise.all(itens.map(async (it) => {
    let res: { wamid: string | null; erro: string | null };
    try {
      const r = await fetch(`${GRAPH}/${chip}/messages`, {
        method: "POST", headers: { Authorization: `Bearer ${env("WA_TOKEN")}`, "Content-Type": "application/json" },
        body: JSON.stringify(corpoModelo(it)), signal: AbortSignal.timeout(15000),
      });
      res = lerResposta(r.status, await r.json().catch(() => null));
    } catch { res = { wamid: null, erro: "rede" }; }
    await rpc("validacao_marcar", { p_id: it.id, p_wamid: res.wamid, p_erro: res.erro });
    log(`validação ${it.id}: ${res.wamid ? "enviada" : "falhou " + res.erro}`);
  }));
}

async function tick() {
  const agente = (async () => {
    const t = await rpc<{ pendentes: string[] }>("wa_tick");
    await Promise.all((t.pendentes ?? []).map((c) => atenderSeguro(c)));   // em paralelo: 5 em série estourariam o limite de tempo da função
  })().catch((e) => log(`tick agente: ${(e as Error).message}`));
  const validacao = enviarValidacoes().catch((e) => log(`tick validação: ${(e as Error).message}`));
  await Promise.all([agente, validacao]);
}
```

No POST, trocar a linha `for (const ev of lerPayload(corpo)) {` por:

```ts
    // §220: o que chega no chip nunca vai para o agente — só status e resposta do cliente ao link de validação
    const chip = env("WA_CHIP_PHONE_ID");
    const doChip = (x: { numero_id: string | null }) => chip !== "" && x.numero_id === chip;
    const eventos = lerPayload(corpo);
    const sts = lerStatus(corpo).filter(doChip);
    if (sts.length) await rpc("validacao_status", { p_eventos: sts });
    for (const ev of eventos.filter((x) => doChip(x) && x.tipo === "cliente")) {
      await rpc("validacao_resposta", { p_telefone: ev.telefone, p_texto: ev.texto ?? `(${ev.formato})`, p_em: ev.em });
    }
    for (const ev of eventos.filter((x) => !doChip(x))) {
```

(o resto do laço continua igual).

- [ ] **Step 6: Conferir tipos e testes**

Run: `deno check supabase/functions/whatsapp-webhook/index.ts && deno test supabase/functions/whatsapp-webhook/`
Expected: sem erro de tipo; todos PASS.

- [ ] **Step 7: Commit (mostrar ao Rafael antes)**

```bash
git add supabase/functions/whatsapp-webhook/validacao.ts supabase/functions/whatsapp-webhook/validacao.test.ts supabase/functions/whatsapp-webhook/index.ts
git commit -m "feat(§220): tick envia o link de validação pelo chip; chip fora do agente"
```

---

### Task 5: Painel — situação do envio no alerta e em Biometria e Devolvidos

**Files:**
- Modify: `_template.html` (antes de `function baRender()` ~l.20953; `baRender`; `baCarregar` ~l.21000; `bdCarregar`/`bdRender` ~l.23390–23428)
- Test: `test_alerta_biometria.js`, `test_biodev.js`

**Interfaces:**
- Consumes: RPC `validacao_wa_status(p_pedidos text[])` (Task 2).
- Produces: `vwTexto(s) → string`, `vwCarregar(pedidos: string[]) → Promise<objeto por numero_pedido>`; `baEstado.wa`, `bdEstado.wa`.

- [ ] **Step 1: Testes**

Em `test_alerta_biometria.js`, logo antes do bloco final `baResetar();\n  await corrida;`, acrescentar (se o `baCarregar` não rodar por papel, repetir antes dele as linhas de `currentUser`/vínculo do consultor usadas no começo do arquivo):

```js
  // §220: situação do link de validação no cartão
  eq(vwTexto(null), '', 'sem envio, sem texto');
  assert(/mande você/.test(vwTexto({ status: 'sem_telefone' })), 'sem telefone pede para o consultor mandar');
  assert(/^\\(ensaio\\) /.test(vwTexto({ status: 'enviado', ensaio: true, enviado_em: iso(agora) })), 'ensaio marcado');
  window.__rpcRespostas.validacao_wa_status = () => ({ data: [{ numero_pedido: 'ZZB1', status: 'lido', ensaio: false, enviado_em: iso(agora - 120000),
    entregue_em: iso(agora - 100000), lido_em: iso(agora - 60000), respondeu_em: iso(agora - 30000), resposta: 'não abriu <b>x</b>' }], error: null });
  pend = [P1, P2];
  await baCarregar();
  eq(chamadas('validacao_wa_status').at(-1).args.p_pedidos.slice().sort(), ['ZZB1', 'ZZB2'], 'pede a situação dos pedidos do alerta');
  const c1 = [...cartoes()].find(c => /ZZB1/.test(c.textContent)), c2 = [...cartoes()].find(c => /ZZB2/.test(c.textContent));
  assert(/Cliente viu o link de validação às/.test(c1.textContent) && /Cliente respondeu: "não abriu <b>x<\\/b>"/.test(c1.textContent), 'lido + resposta: ' + c1.textContent);
  assert(!c1.querySelector('b'), 'resposta escapada');
  assert(!/validação/.test(c2.textContent), 'pedido sem envio não mostra linha');
```

Em `test_biodev.js`, logo depois do `assert(... 'pedido_linha_do_tempo' ... '(§166)');` do consultor, acrescentar:

```js
  window.__rpcRespostas.validacao_wa_status = () => ({ data: [{ numero_pedido: '100', status: 'entregue', ensaio: false, entregue_em: '2026-12-14T13:05:00Z' }], error: null });
  await bdCarregar(); await espera(10);
  document.querySelector('[data-bd-filtro="biometria"]').click(); await espera(10);
  assert(document.getElementById('bdThead').textContent.includes('WhatsApp'), 'coluna WhatsApp');
  assert(document.getElementById('bdTbody').textContent.includes('entregue ao cliente às 10:05'), 'situação na linha: ' + document.getElementById('bdTbody').textContent);
  eq(window.__rpcCalls.filter(c => c.nome === 'validacao_wa_status').at(-1).args.p_pedidos, ['100', '101'], 'só pedidos em biometria');
```

(`eq` existe no harness do `test_biodev.js`? Se não existir, usar `assert(JSON.stringify(...) === JSON.stringify(['100','101']), ...)`.)

- [ ] **Step 2: Rodar e ver falhar**

Run: `bash run_tests.sh "test_alerta_biometria.js test_biodev.js"` — Expected: FAIL (`vwTexto is not defined` / sem coluna WhatsApp).

- [ ] **Step 3: Implementar**

Antes de `function baRender(){`:

```js
// §220: situação do link de validação enviado pelo WhatsApp da Apex (chip)
function vwHora(v){ return v ? new Date(v).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }) : ''; }
function vwTexto(s){
  if(!s) return '';
  const t = s.status === 'lido' ? 'Cliente viu o link de validação às ' + vwHora(s.lido_em) + ' ✓✓'
    : s.status === 'entregue' ? 'Link de validação entregue ao cliente às ' + vwHora(s.entregue_em) + ' ✓'
    : s.status === 'enviado' ? 'Link de validação enviado ao cliente às ' + vwHora(s.enviado_em)
    : (s.status === 'pendente' || s.status === 'enviando') ? 'Enviando o link de validação ao cliente...'
    : s.status === 'sem_telefone' ? 'Sem celular no painel: mande você o link de validação'
    : s.status === 'falhou' ? 'Não foi pelo WhatsApp da Apex: mande você o link de validação' : '';
  if(!t) return '';
  return (s.ensaio ? '(ensaio) ' : '') + t + (s.resposta ? ' · Cliente respondeu: "' + s.resposta + '"' : '');
}
async function vwCarregar(pedidos){
  const nums = [...new Set((pedidos || []).filter(Boolean).map(String))];
  if(!nums.length) return {};
  const r = await ppSeguro(() => sb.rpc('validacao_wa_status', { p_pedidos: nums }));
  if(!r || r.error || !Array.isArray(r.data)){ if(r && r.error) console.error('validacao_wa_status:', r.error); return {}; }
  const m = {}; r.data.forEach(s => { m[s.numero_pedido] = s; }); return m;
}
```

Em `baCarregar`, logo depois de `baEstado.lista = r.data || [];`:

```js
  baEstado.wa = await vwCarregar(baEstado.lista.map(p => p.numero_pedido));
  if(geracao !== baEstado.geracao) return;
```

Em `baRender`, no template do cartão, logo depois de `<p class="baInfo">${escapeHtml(info)}</p>`:

```js
${vwTexto((baEstado.wa || {})[p.numero_pedido]) ? `<p style="font-size:var(--fs-xs);color:var(--muted);margin:4px 0 0">${escapeHtml(vwTexto((baEstado.wa || {})[p.numero_pedido]))}</p>` : ''}
```

Em `bdCarregar`, logo depois da linha `bdEstado.itens = ...; bdEstado.gestor = ...;`:

```js
  bdEstado.wa = await vwCarregar(bdEstado.itens.filter(i => i.tipo === 'biometria').map(i => i.pedido));
  if(g !== bdEstado.geracao) return;
```

Em `bdRender`: no `bdThead`, depois de `<th>Na etapa</th>` acrescentar `<th>WhatsApp</th>`; no `bdTbody`, depois de `<td>${bdDias(i)}</td>` acrescentar:

```js
<td>${vwTexto((bdEstado.wa || {})[i.pedido]) ? `<span style="font-size:var(--fs-xs)">${escapeHtml(vwTexto((bdEstado.wa || {})[i.pedido]))}</span>` : '<span class="desc">—</span>'}</td>
```

e no `colspan` da linha vazia trocar `${gest ? 6 : 5}` por `${gest ? 7 : 6}`.

- [ ] **Step 4: Gerar e testar**

Run: `python build_painel.py && bash run_tests.sh "test_alerta_biometria.js test_biodev.js test_biometria_inicio.js"`
Expected: 3 passaram, 0 falharam. Conferir que o `_template.html` continua LF (`git diff` sem `^M`).

- [ ] **Step 5: Commit (mostrar ao Rafael antes)**

```bash
git add _template.html test_alerta_biometria.js test_biodev.js
git commit -m "feat(§220): painel mostra a situação do link de validação no WhatsApp"
```

---

### Task 6: REGRAS §220 e suíte inteira

**Files:**
- Modify: `REGRAS_NEGOCIO.md` (nova seção no fim)

- [ ] **Step 1:** `git fetch oficial` e conferir que §220 continua livre: `git show oficial/main:REGRAS_NEGOCIO.md | grep -n "§220"` (vazio). Se ocupada, usar a próxima livre e trocar `§220` em todos os arquivos desta branch.
- [ ] **Step 2:** acrescentar a seção:

```markdown
## §220 Link de validação direto no WhatsApp do cliente (17/12/2026, pedido do Rafael)

- **O quê:** quando o link do Serasa chega nas anotações do pedido (etapa BIOMETRIA), o cliente recebe pelo chip da Apex o modelo `apex_validacao_link` (utilidade): "Olá, {{empresa}}! ... falta só a validação" + botão **Fazer validação** → `apexs.com.br/claro-empresas/<CNPJ>`. Para o cliente a palavra é sempre **validação**.
- **Quando:** na hora, inclusive à noite (o link chega com a sincronização das anotações: ~10 min de dia, ~1 h de madrugada). Consultor não recebe cópia; vê no alerta de biometria (§184) e em Pedidos > Biometria e Devolvidos (§215).
- **Celular:** digitado na Mesa → responsável no NEO (§181) → lead → discador → clientes → caderno; só celular. Sem celular = "mande você o link".
- **Limites:** 3 envios por pedido; só links das últimas 20 h e depois do `inicio`; chave `config.validacao_wa` (`desligado` | `ensaio` | `ligado`). Ensaio desvia para `numeros_ensaio[0]`, até 5/dia.
- **Chip × agente:** o webhook separa pelo `phone_number_id`; o que chega no chip só grava status/resposta e nunca vai para o agente (que segue só no 97617).
- **Custo:** ~US$ 0,0068 por envio, no cartão da conta de pagamento do chip.
- **Arquivos:** migration `20261217120000_validacao_wa.sql` (tabela `validacao_envios`; `validacao_pendentes/marcar/status/resposta/wa_status`; `bio_links.criado_por` aceita nulo = automático); conferência `supabase/tests/validacao_wa_check.sql`; `whatsapp-webhook` (`validacao.ts`, `lerStatus` em `recebimento.ts`, tick); secret `WA_CHIP_PHONE_ID`; painel `vwTexto`/`vwCarregar`.
- **Spec/plano:** `docs/superpowers/specs/2026-12-17-validacao-link-whatsapp-design.md`, `docs/superpowers/plans/2026-12-17-validacao-link-whatsapp.md`.
- **Status:** a preencher na publicação (data/hora, MD5 do painel, commit).
```

- [ ] **Step 3:** suíte inteira: `bash run_tests.sh` e `deno test supabase/functions/whatsapp-webhook/`. Aceitável só falha que também acontece no oficial/main sem a mudança.
- [ ] **Step 4: Commit (mostrar ao Rafael antes)** — `git add REGRAS_NEGOCIO.md docs/superpowers/plans/2026-12-17-validacao-link-whatsapp.md docs/superpowers/specs/2026-12-17-validacao-link-whatsapp-design.md` e `git commit -m "docs(§220): regras do link de validação no WhatsApp"`.

---

### Task 7: Ligar em produção (cada passo só com ok do Rafael)

- [ ] **Step 1 (ok):** aplicar a migration no `execute_sql` com `begin; … commit;`. Conferir `select valor from config where chave = 'validacao_wa'` → `desligado`; rodar o check de novo → `RESULTADO: ok (§220)`.
- [ ] **Step 2 (ok):** secret `WA_CHIP_PHONE_ID` = phone_id do chip (memória `apex-whatsapp-coexistencia`), via `create_edge_function_secret`. Nunca no repo.
- [ ] **Step 3 (ok):** conferir que o modelo está **Aprovado** no WhatsApp Manager. Publicar `whatsapp-webhook` (`verify_jwt=false`, levando `../verificar-cnpj/verificar.ts`). Conferir: GET sem token → 403; POST sem assinatura → 401; log do próximo tick sem erro.
- [ ] **Step 4 (ok):** publicar o painel seguindo a memória `apex-publicacao-painel` (comparar com o ar, backup, MD5 no mesmo comando).
- [ ] **Step 5 (ok):** ensaio — `update config set valor = '{"modo":"ensaio","numeros_ensaio":["<número do Rafael>"],"inicio":"<agora>"}' where chave = 'validacao_wa'` (número só no banco). Esperar um link real chegar; o Rafael recebe, toca no botão, abre o Serasa; conferir `validacao_envios` (enviado → entregue → lido) e o alerta com "(ensaio)".
- [ ] **Step 6 (ok):** ligar — `modo = ligado`, `inicio = now()`. Acompanhar o 1º dia: `select status, erro, count(*) from validacao_envios where not ensaio group by 1, 2`.
- [ ] **Step 7:** preencher o Status da §220; commit (mostrar antes) e push na main oficial (fetch antes, sem force, com ok).
