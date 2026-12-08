# Link curto da biometria (§194) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o consultor transforma o link do Serasa num link curto da Apex (`apexsmart.com.br/<raiz CNPJ>-<5>` ou `<7>`), o cliente nunca vê "serasa" antes de clicar, e a aba Biometria mostra quem abriu.

**Architecture:** tabela `bio_links` (RLS sem policy) + 3 funções `security definer` no Supabase; a aba Biometria do `_template.html` chama `bio_link_criar`/`bio_links_lista`; a página estática `abrir.html` (gerada pelo `build_painel.py` a partir de `abrir_template.html`) chama `bio_abrir` com a chave anon e faz `location.replace`; uma regra no `.htaccess` da Hostinger manda o código curto para `abrir.html`.

**Tech Stack:** HTML/JS puro no painel (um `<script>` grande), Supabase Postgres (plpgsql), Python 3 (build), Node + jsdom (testes `test_*.js`), Apache `.htaccess` (Hostinger).

**Spec:** `docs/superpowers/specs/2026-12-08-link-curto-biometria-design.md`

## Global Constraints

- Trabalhar só no worktree `.worktrees/link-curto-biometria` (branch `feature/link-curto-biometria`, base `oficial/main`).
- Editar só `_template.html`; `painel_clientes_apex.html` e `abrir.html` são gerados por `python build_painel.py`.
- `_template.html` em LF. Sem cor fixa em hex no painel; classes existentes (`.card`, `.field`, `.btn`, `.btn-sm`, `.btn-outline`, `table.tbl`, `.catBadge`), avisos com `mostrarAviso`.
- Alfabeto aleatório: `23456789abcdefghijkmnpqrstuvwxyz` (32). Regex do código: `^([0-9]{8}-[2-9a-km-np-z]{7}|[2-9a-km-np-z]{7})$`.
- `BIO_LINK_BASE = 'https://apexsmart.com.br/'`. Validade 24 h. Lista: últimos 3 dias, sem a coluna `link`.
- Legenda: "O link leva ao ambiente seguro de validação da Claro." — nenhuma ocorrência de "serasa" (qualquer caixa) na legenda nem na `abrir.html`.
- Repo público: nada de dado real de cliente em teste (usar `11.222.333/0001-81`, `biometria.exemplo.test`, perfis `zz.*`).
- **Commit:** mostrar repo/branch, arquivos e mensagem ao Rafael e esperar ok antes de cada `git commit` (vários commits = mostrar todos juntos, um ok). Sem assinatura de IA.
- **Produção** (Supabase, Hostinger, publicar painel, push na `oficial/main`): só com ok do Rafael naquele momento, passo a passo (Task 5).

## Review Focus

- O consultor muda o link ou o CNPJ **enquanto** o `bio_link_criar` ainda responde → a resposta atrasada não pode entrar na legenda (teste na Task 2, "resposta atrasada").
- Tecla sem mudança de valor (setas, Ctrl+C) ou só a máscara do CNPJ mudando a formatação → o link curto **não** some (Task 2).
- `bio_abrir` devolve `ok` com link que não é `https://` (dado corrompido) → a página não redireciona e mostra "Link inválido" (Task 4).
- Alguém abre `apexsmart.com.br/abrir.html` direto, ou um endereço de 7 letras que não existe → "Link inválido", nunca tela em branco (Tasks 1 e 4).
- Nome do cliente com `<`/`>` na lista → escapado, sem HTML injetado (Task 3).

---

### Task 1: Banco — tabela `bio_links` e funções

**Files:**
- Create: `supabase/migrations/20261208120000_bio_links.sql`
- Create: `supabase/tests/bio_links_check.sql`

**Interfaces:**
- Produces:
  - `public.bio_link_criar(p_link text, p_cnpj text, p_nome text) returns text` — código (ex.: `11222333-k7p2xq9`); `authenticated`.
  - `public.bio_abrir(p_codigo text) returns jsonb` — `{"status":"ok","link":...}` | `{"status":"expirado"}` | `{"status":"nao_encontrado"}`; `anon` + `authenticated`.
  - `public.bio_links_lista() returns table(codigo text, nome_cliente text, cnpj text, criado_em timestamptz, expira_em timestamptz, aberto_primeiro_em timestamptz, aberto_ultimo_em timestamptz, aberturas int, consultor text)`; `authenticated`.

O SQL **não roda nesta task** (banco é produção): os arquivos são escritos e revisados aqui; aplicação e conferência ficam na Task 5, com ok.

- [ ] **Step 1: Escrever a conferência (o "teste que falha")**

Arquivo `supabase/tests/bio_links_check.sql`:

```sql
-- Verificação de 20261208120000_bio_links.sql (§194). Rodar SÓ depois da migration, no execute_sql.
-- Termina com o erro "RESULTADO: ok (§194)" de propósito: tudo é desfeito. DADOS FICTÍCIOS.
begin;
insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-0000-0000-00000000bc01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.bicons@teste.invalid'),
  ('00000000-0000-0000-0000-00000000bc02', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.bioutro@teste.invalid'),
  ('00000000-0000-0000-0000-00000000bc03', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz.bisup@teste.invalid');
insert into public.profiles (id, nome, username, role, operacao) values
  ('00000000-0000-0000-0000-00000000bc01', 'Zz BiCons', 'zz.bicons', 'consultor', 'apex'),
  ('00000000-0000-0000-0000-00000000bc02', 'Zz BiOutro', 'zz.bioutro', 'consultor', 'apex'),
  ('00000000-0000-0000-0000-00000000bc03', 'Zz BiSup', 'zz.bisup', 'supervisor', 'apex')
on conflict (id) do update set nome = excluded.nome, username = excluded.username, role = excluded.role, operacao = excluded.operacao;

do $$
declare c1 text; c2 text; c3 text; r jsonb; n int; falhou boolean;
begin
  -- grants: anon só pode bio_abrir; ninguém lê a tabela direto; a lista não devolve o link
  if has_function_privilege('anon', 'public.bio_link_criar(text,text,text)', 'execute') then raise exception 'anon executa bio_link_criar'; end if;
  if has_function_privilege('anon', 'public.bio_links_lista()', 'execute') then raise exception 'anon executa bio_links_lista'; end if;
  if not has_function_privilege('anon', 'public.bio_abrir(text)', 'execute') then raise exception 'anon não executa bio_abrir'; end if;
  if has_table_privilege('anon', 'public.bio_links', 'select') or has_table_privilege('authenticated', 'public.bio_links', 'select') then raise exception 'tabela legível direto'; end if;
  if pg_get_function_result('public.bio_links_lista()'::regprocedure) ~ '\mlink\M' then raise exception 'lista devolve o link'; end if;

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bc01', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bc01', true);

  -- formato com e sem CNPJ
  c1 := public.bio_link_criar('https://biometria.exemplo.test/v/abc', '11.222.333/0001-81', 'Cliente Teste');
  if c1 !~ '^11222333-[2-9a-km-np-z]{7}$' then raise exception 'formato com CNPJ: %', c1; end if;
  c2 := public.bio_link_criar('https://biometria.exemplo.test/v/def', '', null);
  if c2 !~ '^[2-9a-km-np-z]{7}$' then raise exception 'formato sem CNPJ: %', c2; end if;

  -- reaproveita o mesmo link + CNPJ do mesmo consultor
  c3 := public.bio_link_criar('https://biometria.exemplo.test/v/abc', '11222333000181', 'Nome Novo');
  if c3 <> c1 then raise exception 'não reaproveitou: % x %', c3, c1; end if;

  -- rejeições
  falhou := false; begin perform public.bio_link_criar('http://biometria.exemplo.test/v/x', null, null); exception when others then falhou := true; end;
  if not falhou then raise exception 'aceitou link sem https'; end if;
  falhou := false; begin perform public.bio_link_criar('https://biometria.exemplo.test/v/x', '11222333000180', null); exception when others then falhou := true; end;
  if not falhou then raise exception 'aceitou CNPJ com DV errado'; end if;

  -- abrir: ok (maiúsculas também), conta aberturas
  r := public.bio_abrir(upper(c1));
  if r->>'status' <> 'ok' or r->>'link' <> 'https://biometria.exemplo.test/v/abc' then raise exception 'abrir ok: %', r; end if;
  perform public.bio_abrir(c1);

  -- lista do dono: vê c1 com 2 aberturas e o nome novo
  select l.aberturas into n from public.bio_links_lista() l where l.codigo = c1 and l.nome_cliente = 'Nome Novo';
  if n is distinct from 2 then raise exception 'lista/aberturas: %', n; end if;

  -- outro consultor não vê; supervisor vê
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bc02', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bc02', true);
  select count(*) into n from public.bio_links_lista() l where l.codigo in (c1, c2);
  if n <> 0 then raise exception 'outro consultor vê %', n; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000bc03', 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000bc03', true);
  select count(*) into n from public.bio_links_lista() l where l.codigo in (c1, c2) and l.consultor = 'Zz BiCons';
  if n <> 2 then raise exception 'supervisor vê %', n; end if;

  -- anon: abre, mas não cria
  execute 'set local role anon';
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  falhou := false; begin perform public.bio_link_criar('https://biometria.exemplo.test/v/z', null, null); exception when others then falhou := true; end;
  if not falhou then raise exception 'anon criou link'; end if;
  if public.bio_abrir('zzzzzzz')->>'status' <> 'nao_encontrado' then raise exception 'código inexistente'; end if;
  if public.bio_abrir('abrir.html')->>'status' <> 'nao_encontrado' then raise exception 'formato inválido'; end if;
  if public.bio_abrir('../../etc')->>'status' <> 'nao_encontrado' then raise exception 'formato estranho'; end if;

  -- expirado
  execute 'reset role';
  update public.bio_links set expira_em = now() - interval '1 minute' where codigo = c2;
  if public.bio_abrir(c2)->>'status' <> 'expirado' then raise exception 'expirado'; end if;
  if (select b.aberturas from public.bio_links b where b.codigo = c2) <> 0 then raise exception 'expirado contou abertura'; end if;

  raise exception 'RESULTADO: ok (§194)';
end $$;
rollback;
```

- [ ] **Step 2: Escrever a migration**

Arquivo `supabase/migrations/20261208120000_bio_links.sql`:

```sql
-- §194 (08/12/2026, Rafael): link curto da biometria. O cliente recebe apexsmart.com.br/<código> em vez do link do
-- Serasa (que ele via e desistia antes de clicar). A página abrir.html chama bio_abrir (chave anon), conta a abertura e
-- redireciona. Spec: docs/superpowers/specs/2026-12-08-link-curto-biometria-design.md.
-- Sem DROP. Aplicar com execute_sql (begin/commit). Conferência: supabase/tests/bio_links_check.sql (desfaz tudo).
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
```

- [ ] **Step 3: Revisão estática**

Sem banco: o regex do código é o mesmo nos 3 lugares (`check`, `bio_abrir`, conferência); `echo -n 23456789abcdefghijkmnpqrstuvwxyz | wc -c` → `32`; `grep -ci "drop" supabase/migrations/20261208120000_bio_links.sql` → `0` (o conector falha com DROP — memória supabase-mcp-sql-grande); dentro das funções `plpgsql` com `returns table`, toda coluna da tabela vem com alias (`b.`/`p.`) para não colidir com os nomes de saída.

- [ ] **Step 4: Commit** (mensagem mostrada ao Rafael junto com as das outras tasks)

```bash
git add supabase/migrations/20261208120000_bio_links.sql supabase/tests/bio_links_check.sql
git commit -m "feat(banco): bio_links e funções do link curto da biometria (§194)"
```

---

### Task 2: Painel — CNPJ, "Encurtar link" e legenda sem Serasa

**Files:**
- Modify: `_template.html` — HTML da aba (`<section class="panel" id="panel-biometria">`, campos `bioNome`/`bioLegendaLink`, ~2270–2272) e JS da legenda (de `function bioMontarLegenda(nome, link){` até o `bioAtualizarLegenda();` antes de `/* ============ BUSCA ============ */`, ~11113–11150)
- Create: `test_bio_link.js`
- Modify (reescrever): `test_biometria_legenda.js`

**Interfaces:**
- Consumes: `sb.rpc('bio_link_criar', {p_link, p_cnpj, p_nome})` → `{data: '<codigo>', error}` (Task 1); `kbCnpjDigitos`, `kbCnpjValido`, `kbCnpjMascara` (§147, já existem); `bioNormalizarLink`, `bioPrimeiroNome`, `bioLinkValido`, `mostrarAviso` (já existem).
- Produces (Task 3 usa): `BIO_LINK_BASE`, `bioLinkCurto` (`''` quando não há), `bioCurtoSemProtocolo(url)`, `bioEncurtar()`, `bioLimparCurto()`, `bioMontarLegenda(nome, linkCurto)`; elementos `#bioCnpj`, `#btnBioEncurtar`, `#bioCurtoBox`, `#bioCurtoTxt`, `#btnBioCopiarCurto`, `#bioCurtoErr`. `bioEncurtar` chama `bioLinksCarregar()` só se existir (`typeof bioLinksCarregar === 'function'`), que a Task 3 define.

- [ ] **Step 1: Escrever o teste `test_bio_link.js`**

```js
// test_bio_link.js — §194 link curto da biometria na aba Biometria (08/12/2026). Requer: npm i jsdom
const fs = require('fs');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync('painel_clientes_apex.html', 'utf8');
const jsCode = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)[1];
const dom = new JSDOM(html.replace(/<script>[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;
const chamadas = [];
let respostaCriar = { data: '11222333-k7p2xq9', error: null };
let respostaLista = { data: [], error: null };
window.supabase = { createClient: () => ({
  auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => {} },
  from: () => ({ select: () => ({ order: () => ({ then: () => {} }) }) }),
  functions: { invoke: async () => ({ data: {}, error: null }) },
  rpc: async (nome, args) => { chamadas.push({ nome, args }); return nome === 'bio_link_criar' ? respostaCriar : nome === 'bio_links_lista' ? respostaLista : { data: null, error: null }; },
}) };
window.__chamadas = chamadas;
window.__setCriar = r => { respostaCriar = r; };
window.__setLista = r => { respostaLista = r; };
let copiado = null;
Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: t => { copiado = t; return Promise.resolve(); } } });
window.__copiado = () => copiado;
const t = `
window.__rodar = async function(){
  let ok = 0, fail = 0;
  const assert = (c, m) => { if(c) ok++; else { fail++; console.log('FALHOU:', m); } };
  const tick = () => new Promise(r => setTimeout(r, 0));
  const $ = id => document.getElementById(id);
  const disparar = (el, ev) => el.dispatchEvent(new window.Event(ev || 'input'));
  const criou = () => window.__chamadas.filter(c => c.nome === 'bio_link_criar').length;

  assert($('bioCnpj') && $('btnBioEncurtar') && $('bioCurtoBox') && $('bioCurtoErr'), 'campos novos existem');
  assert($('bioLegenda').value.indexOf('[clique em "Encurtar link" no topo da página]') >= 0, 'legenda inicial pede o link curto');
  assert(!/serasa/i.test($('bioLegenda').value), 'legenda sem Serasa');

  $('btnCopiarLegendaBio').click();
  assert($('bioLegendaErr').style.display === 'block' && /Encurtar link/.test($('bioLegendaErr').textContent), 'copiar sem link curto mostra erro');

  $('bioLegendaLink').value = 'javascript:alert(1)'; disparar($('bioLegendaLink'));
  $('btnBioEncurtar').click(); await tick();
  assert($('bioCurtoErr').style.display === 'block' && criou() === 0, 'link inválido não chama o banco');

  $('bioLegendaLink').value = 'https://biometria.exemplo.test/v/abc123'; disparar($('bioLegendaLink'));
  $('bioCnpj').value = '11.222.333/0001-80'; disparar($('bioCnpj'));
  $('btnBioEncurtar').click(); await tick();
  assert(/CNPJ inválido/.test($('bioCurtoErr').textContent) && criou() === 0, 'CNPJ inválido não chama o banco');

  $('bioCnpj').value = '11.222.333/0001-81'; disparar($('bioCnpj'));
  $('bioNome').value = 'ADRIANO APARECIDO'; disparar($('bioNome'));
  $('btnBioEncurtar').click(); await tick(); await tick();
  const c = window.__chamadas.find(x => x.nome === 'bio_link_criar');
  assert(c && c.args.p_link === 'https://biometria.exemplo.test/v/abc123' && c.args.p_cnpj === '11222333000181' && c.args.p_nome === 'ADRIANO APARECIDO', 'chama bio_link_criar com link, CNPJ só dígitos e nome');
  assert($('bioCurtoErr').style.display === 'none' && $('bioCurtoBox').style.display === 'flex' && $('bioCurtoTxt').textContent === 'apexsmart.com.br/11222333-k7p2xq9', 'mostra o link curto sem https');
  let leg = $('bioLegenda').value;
  assert(leg.indexOf('https://apexsmart.com.br/11222333-k7p2xq9') >= 0 && leg.indexOf('biometria.exemplo.test') < 0 && !/serasa/i.test(leg) && leg.indexOf('Olá, Adriano!') === 0, 'legenda com link curto, sem o link original e sem Serasa');
  assert(/ambiente seguro de validação da Claro/.test(leg), 'frase nova da legenda');

  $('btnCopiarLegendaBio').click(); await tick();
  assert($('bioLegendaErr').style.display === 'none' && (window.__copiado() || '').indexOf('https://apexsmart.com.br/11222333-k7p2xq9') >= 0, 'copia a legenda com o link curto');
  $('btnBioCopiarCurto').click(); await tick();
  assert(window.__copiado() === 'https://apexsmart.com.br/11222333-k7p2xq9', 'Copiar link copia o link curto');

  disparar($('bioLegendaLink'), 'keyup');
  $('bioNome').value = 'Maria'; disparar($('bioNome'));
  assert($('bioCurtoBox').style.display === 'flex' && $('bioLegenda').value.indexOf('https://apexsmart.com.br/11222333-k7p2xq9') >= 0, 'tecla sem mudança ou só o nome não apagam o link curto');
  $('bioCnpj').value = '11222333000181'; disparar($('bioCnpj'));
  assert($('bioCurtoBox').style.display === 'flex', 'mesmos dígitos do CNPJ (só formatação) não apagam');

  $('bioCnpj').value = ''; disparar($('bioCnpj'));
  assert($('bioCurtoBox').style.display === 'none' && $('bioLegenda').value.indexOf('apexsmart.com.br/11222333') < 0, 'mudar o CNPJ apaga o link curto');

  window.__setCriar({ data: 'x7k2m9p', error: null });
  $('btnBioEncurtar').click(); await tick(); await tick();
  assert($('bioCurtoTxt').textContent === 'apexsmart.com.br/x7k2m9p' && window.__chamadas.filter(x => x.nome === 'bio_link_criar').pop().args.p_cnpj === '', 'sem CNPJ: manda vazio e mostra o código');
  $('bioLegendaLink').value = 'https://biometria.exemplo.test/v/outro'; disparar($('bioLegendaLink'));
  assert($('bioCurtoBox').style.display === 'none', 'mudar o link apaga o link curto');

  let soltar; window.__setCriar(new Promise(r => { soltar = r; }));
  $('btnBioEncurtar').click(); await tick();
  assert($('btnBioEncurtar').disabled === true, 'botão travado enquanto espera');
  $('bioLegendaLink').value = 'https://biometria.exemplo.test/v/terceiro'; disparar($('bioLegendaLink'));
  soltar({ data: 'abcdefg', error: null }); await tick(); await tick();
  assert($('bioCurtoBox').style.display === 'none' && $('bioLegenda').value.indexOf('abcdefg') < 0 && $('btnBioEncurtar').disabled === false, 'resposta atrasada de outro link é descartada');

  window.__setCriar({ data: null, error: { message: 'falhou' } });
  $('btnBioEncurtar').click(); await tick(); await tick();
  assert($('bioCurtoErr').style.display === 'block' && $('bioCurtoBox').style.display === 'none' && $('btnBioEncurtar').disabled === false, 'erro do banco: mensagem e botão liberado');

  // __LISTA__ (Task 3 acrescenta os testes da lista aqui)
  return { ok, fail };
};
`;
(async () => {
  window.eval(jsCode + '\n' + t);
  await new Promise(r => setTimeout(r, 50));
  const { ok, fail } = await window.__rodar();
  console.log('RESULTADO: ' + ok + ' passaram, ' + fail + ' falharam');
  if(fail) process.exitCode = 1;
})();
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `python build_painel.py && node test_bio_link.js`
Expected: `FALHOU: campos novos existem` (e outras), exit 1.

- [ ] **Step 3: HTML da aba**

Em `_template.html`, logo depois da linha do campo `bioNome` (`<div class="field" style="margin:0;max-width:320px"><label>Nome do cliente</label>...`), inserir:

```html
        <div class="field" style="margin:14px 0 0;max-width:320px"><label>CNPJ do cliente (opcional)</label><input type="text" id="bioCnpj" placeholder="00.000.000/0000-00" inputmode="numeric" autocomplete="off"><div style="font-size:11px;color:var(--muted);margin-top:4px">O começo do CNPJ entra no link para o cliente reconhecer.</div></div>
```

Substituir a linha inteira do campo `bioLegendaLink` (`<div class="field" style="margin:14px 0 0;max-width:520px"><label>Link da biometria (gerado no pedido da Claro)</label>...`) por:

```html
        <!-- §194 (08/12/2026): o link do Serasa vira um link curto da Apex; só o link curto vai para o cliente -->
        <div class="field" style="margin:14px 0 0;max-width:560px"><label>Link da biometria (gerado no pedido da Claro)</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><input type="text" id="bioLegendaLink" placeholder="https://..." autocomplete="off" style="flex:1;min-width:200px"><button type="button" class="btn" id="btnBioEncurtar" style="width:auto">Encurtar link</button></div>
          <div id="bioCurtoBox" style="display:none;margin-top:8px;gap:8px;align-items:center;flex-wrap:wrap"><code id="bioCurtoTxt" style="flex:1;font-weight:700;color:var(--st-ganho)"></code><button type="button" class="btn btn-sm btn-outline" id="btnBioCopiarCurto" style="width:auto">Copiar link</button></div>
          <div class="loginError" id="bioCurtoErr" style="display:none;margin-top:8px"></div>
          <div style="font-size:11px;color:var(--muted);margin-top:4px">Cole o link do Serasa e clique em Encurtar link. O cliente recebe só o link curto, na legenda mais abaixo.</div></div>
```

- [ ] **Step 4: JS — substituir o bloco da legenda**

Substituir, em `_template.html`, de `function bioMontarLegenda(nome, link){` até a linha `bioAtualizarLegenda();` logo antes de `/* ============ BUSCA ============ */` (`bioPrimeiroNome`, `bioNormalizarLink` e `bioLinkValido` ficam como estão, acima) por:

```js
/* §194 (08/12/2026): link curto da biometria — o cliente não vê "serasa" antes de clicar.
   Spec: docs/superpowers/specs/2026-12-08-link-curto-biometria-design.md. */
const BIO_LINK_BASE = 'https://apexsmart.com.br/';
let bioLinkCurto = '';   // link curto completo (https://...) do link + CNPJ que estavam nos campos ao encurtar
let bioCurtoOrigem = ''; // link normalizado + '|' + dígitos do CNPJ usados para gerar bioLinkCurto
function bioOrigemAtual(){ return bioNormalizarLink(document.getElementById('bioLegendaLink').value) + '|' + kbCnpjDigitos(document.getElementById('bioCnpj').value); }
function bioCurtoSemProtocolo(u){ return String(u || '').replace(/^https?:\/\//, ''); }
function bioLimparCurto(){
  bioLinkCurto = ''; bioCurtoOrigem = '';
  document.getElementById('bioCurtoBox').style.display = 'none';
  document.getElementById('bioCurtoTxt').textContent = '';
}
function bioMontarLegenda(nome, linkCurto){
  const pn = bioPrimeiroNome(nome);
  const url = linkCurto || '[clique em "Encurtar link" no topo da página]';
  return 'Olá' + (pn ? ', ' + pn : '') + '! Tudo bem?\n\n'
    + 'Falta só uma etapa para finalizarmos o seu pedido com a Claro Empresas: a confirmação de identidade. Ela existe para proteger você e garantir que ninguém use os seus dados sem autorização.\n\n'
    + 'É simples e rápido, feito direto pelo celular: pelo link abaixo você tira uma foto do rosto e do documento de identidade.\n'
    + url + '\n\n'
    + 'O link leva ao ambiente seguro de validação da Claro. Se preferir, eu te acompanho por aqui durante o passo a passo.\n\n'
    + 'Fico à disposição!';
}
function bioAtualizarLegenda(){
  const ta = document.getElementById('bioLegenda');
  if(!ta) return;
  // link ou CNPJ mudaram desde que encurtou: o link curto seria de outro cliente, então some
  if(bioLinkCurto && bioOrigemAtual() !== bioCurtoOrigem) bioLimparCurto();
  ta.value = bioMontarLegenda(document.getElementById('bioNome').value, bioLinkCurto);
}
async function bioEncurtar(){
  const errEl = document.getElementById('bioCurtoErr');
  const btn = document.getElementById('btnBioEncurtar');
  const mostrarErro = m => { errEl.textContent = m; errEl.style.display = 'block'; };
  errEl.style.display = 'none';
  const link = bioNormalizarLink(document.getElementById('bioLegendaLink').value);
  const cnpjTxt = document.getElementById('bioCnpj').value;
  if(!/^https:\/\//i.test(link)) return mostrarErro('Cole o link da biometria (começando com https://).');
  if(kbCnpjDigitos(cnpjTxt) && !kbCnpjValido(cnpjTxt)) return mostrarErro('CNPJ inválido. Confira os números ou deixe em branco.');
  const origem = bioOrigemAtual();
  btn.disabled = true;
  try{
    const r = await sb.rpc('bio_link_criar', { p_link: link, p_cnpj: kbCnpjDigitos(cnpjTxt), p_nome: document.getElementById('bioNome').value.trim() });
    if(!r || r.error || !r.data) throw (r && r.error) || new Error('sem código');
    if(bioOrigemAtual() !== origem) return; // o consultor trocou o link/CNPJ enquanto esperava: descarta
    bioLinkCurto = BIO_LINK_BASE + r.data;
    bioCurtoOrigem = origem;
    document.getElementById('bioCurtoTxt').textContent = bioCurtoSemProtocolo(bioLinkCurto);
    document.getElementById('bioCurtoBox').style.display = 'flex';
    bioAtualizarLegenda();
    if(typeof bioLinksCarregar === 'function') bioLinksCarregar();
  }catch(e){
    console.error('bio_link_criar:', e);
    mostrarErro('Não foi possível encurtar o link agora. Tente de novo.');
  }finally{ btn.disabled = false; }
}
function bioCopiarTexto(texto, ta, msgOk){
  const ok = function(){ mostrarAviso(msgOk, 'ok'); };
  const fallback = function(){
    try{ ta.focus(); ta.select(); document.execCommand('copy'); ok(); }
    catch(e){ mostrarAviso('Não foi possível copiar automaticamente. Selecione o texto e copie manualmente.', 'erro'); }
  };
  if(navigator.clipboard && navigator.clipboard.writeText){ navigator.clipboard.writeText(texto).then(ok, fallback); } else { fallback(); }
}
['input','change','keyup','paste'].forEach(function(ev){
  ['bioLegendaLink', 'bioCnpj', 'bioNome'].forEach(function(id){
    document.getElementById(id).addEventListener(ev, function(){ bioAtualizarLegenda(); if(ev === 'paste') setTimeout(bioAtualizarLegenda, 0); });
  });
});
document.getElementById('bioCnpj').addEventListener('blur', function(){ if(kbCnpjDigitos(this.value).length === 14) this.value = kbCnpjMascara(this.value); });
document.getElementById('btnBioEncurtar').addEventListener('click', bioEncurtar);
document.getElementById('btnBioCopiarCurto').addEventListener('click', function(){
  // fallback usa a legenda, que já contém o link curto (só roda sem navigator.clipboard)
  if(bioLinkCurto) bioCopiarTexto(bioLinkCurto, document.getElementById('bioLegenda'), 'Link curto copiado.');
});
document.getElementById('btnCopiarLegendaBio').addEventListener('click', function(){
  const errEl = document.getElementById('bioLegendaErr');
  const ta = document.getElementById('bioLegenda');
  if(!bioLinkCurto){
    errEl.textContent = 'Clique em "Encurtar link" antes de copiar a legenda.';
    errEl.style.display = 'block';
    return;
  }
  errEl.style.display = 'none';
  bioCopiarTexto(ta.value, ta, 'Legenda copiada. Cole no campo de legenda ao enviar a foto no WhatsApp.');
});
bioAtualizarLegenda();
```

- [ ] **Step 5: Reescrever `test_biometria_legenda.js`**

```js
// test_biometria_legenda.js — legenda do WhatsApp da aba Biometria (§86, 15/10/2026). §194 (08/12/2026): o link do
// Serasa não entra mais na legenda, só o link curto (o fluxo completo está em test_bio_link.js). Requer: npm i jsdom
const fs = require('fs');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync('painel_clientes_apex.html', 'utf8');
const jsCode = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/)[1];
const dom = new JSDOM(html.replace(/<script>[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only', url: 'http://localhost/' });
const { window } = dom;
window.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => {} }, from: () => ({ select: () => ({ order: () => ({ then: () => {} }) }) }), functions: { invoke: async () => ({ data: {}, error: null }) }, rpc: async () => ({ data: null, error: null }) }) };
const t = `
let ok = 0, fail = 0;
function assert(c, m){ if(c) ok++; else { fail++; console.log('FALHOU:', m); } }
const nome = document.getElementById('bioNome'), link = document.getElementById('bioLegendaLink'), leg = document.getElementById('bioLegenda');
assert(nome && link && leg && document.getElementById('btnCopiarLegendaBio'), 'campos da legenda existem');
assert(leg.value.indexOf('[clique em "Encurtar link" no topo da página]') >= 0 && leg.value.indexOf('Olá!') === 0, 'legenda inicial sem nome/link');
nome.value = 'ADRIANO APARECIDO NAPPI'; nome.dispatchEvent(new window.Event('input'));
assert(leg.value.indexOf('Olá, Adriano!') === 0, 'usa o primeiro nome capitalizado (' + leg.value.slice(0, 20) + ')');
link.value = 'https://exemplo.claro.com.br/bio/abc123'; link.dispatchEvent(new window.Event('input'));
assert(leg.value.indexOf('exemplo.claro.com.br') < 0 && leg.value.indexOf('[clique em "Encurtar link"') >= 0, 'o link original nunca entra na legenda');
assert(!/serasa/i.test(leg.value), 'legenda sem Serasa');
assert(bioLinkValido('https://a.com/x') && bioLinkValido('http://a.com') && bioLinkValido('a.com/x') && bioNormalizarLink('claro.com.br/bio/1')==='https://claro.com.br/bio/1' && !bioLinkValido('abc') && !bioLinkValido('javascript:alert(1)') && !bioLinkValido('https://a b'), 'validacao do link');
document.getElementById('btnCopiarLegendaBio').click();
assert(document.getElementById('bioLegendaErr').style.display === 'block', 'copiar sem link curto mostra erro');
window.__res = () => ({ ok, fail });
`;
(async () => {
  window.eval(jsCode + '\n' + t);
  await new Promise(r => setTimeout(r, 50));
  const { ok, fail } = window.__res();
  console.log('RESULTADO: ' + ok + ' passaram, ' + fail + ' falharam');
  if(fail) process.exitCode = 1;
})();
```

- [ ] **Step 6: Rodar e ver passar**

Run: `python build_painel.py && node test_bio_link.js && node test_biometria_legenda.js && node test_biometria_tab.js`
Expected: os três com `RESULTADO: N passaram, 0 falharam`. Se `test_biometria_tab.js` falhar, ler o assert: ajustar só se ele conferia a estrutura antiga do campo de link (não mudar o comportamento das imagens).

- [ ] **Step 7: Commit** (mensagem mostrada ao Rafael junto com as das outras tasks)

```bash
git add _template.html painel_clientes_apex.html test_bio_link.js test_biometria_legenda.js
git commit -m "feat(biometria): Encurtar link e legenda sem Serasa na aba Biometria (§194)"
```

---

### Task 3: Painel — card "Links enviados (últimos 3 dias)"

**Files:**
- Modify: `_template.html` — HTML: novo card depois do card "Legenda com link para o WhatsApp" (antes do `</section>` de `panel-biometria`); JS: logo depois do bloco da Task 2; troca de aba (~4456, junto de `if(btn.dataset.tab === 'mailing') mbCarregar();`)
- Modify: `test_bio_link.js` (substituir a linha `// __LISTA__ ...`)

**Interfaces:**
- Consumes: `sb.rpc('bio_links_lista')` → `{data: [{codigo, nome_cliente, cnpj, criado_em, expira_em, aberto_primeiro_em, aberto_ultimo_em, aberturas, consultor}], error}` (Task 1); `escapeHtml`, `kbCnpjMascara`, `currentUser` (já existem).
- Produces: `bioLinksCarregar()` (async), `bioLinksRender(lista, agora, mostrarConsultor)` → string HTML, `bioLinkStatus(l, agora)` → `{ordem, cls, txt}`, `bioHora(iso, agora)` → string.

- [ ] **Step 1: Acrescentar os testes da lista**

Em `test_bio_link.js`, substituir a linha `  // __LISTA__ (Task 3 acrescenta os testes da lista aqui)` por (barras invertidas dobradas porque o trecho vive dentro de uma template string):

```js
  assert($('bioLinksLista') && $('btnBioLinksAtualizar'), 'card Links enviados existe');
  assert(window.__chamadas.some(x => x.nome === 'bio_links_lista'), 'recarrega a lista depois de encurtar');
  const agora = new Date('2026-12-08T15:00:00Z');
  const h = horas => new Date(agora.getTime() + horas * 3600000).toISOString();
  const lista = [
    { codigo: '45678912-r8t3qw5', nome_cliente: 'Pedro', cnpj: '45678912000100', criado_em: h(-20), expira_em: h(4), aberto_primeiro_em: h(-19), aberto_ultimo_em: h(-19), aberturas: 1, consultor: 'Caio' },
    { codigo: 'b4n8w2e', nome_cliente: 'Ana', cnpj: null, criado_em: h(-30), expira_em: h(-6), aberto_primeiro_em: null, aberto_ultimo_em: null, aberturas: 0, consultor: 'Luria' },
    { codigo: '98765432-a3b9mz6', nome_cliente: 'Maria <b>', cnpj: '98765432000198', criado_em: h(-3), expira_em: h(21), aberto_primeiro_em: null, aberto_ultimo_em: null, aberturas: 0, consultor: 'Caio' },
    { codigo: 'x7k2m9p', nome_cliente: 'Padaria', cnpj: null, criado_em: h(-5), expira_em: h(19), aberto_primeiro_em: null, aberto_ultimo_em: null, aberturas: 0, consultor: 'Caio' },
    { codigo: '11222333-k7p2xq9', nome_cliente: 'João', cnpj: '11222333000181', criado_em: h(-2), expira_em: h(22), aberto_primeiro_em: h(-1), aberto_ultimo_em: h(-0.5), aberturas: 2, consultor: 'Caio' },
  ];
  const div = document.createElement('div'); div.innerHTML = bioLinksRender(lista, agora, false);
  const linhas = [...div.querySelectorAll('tbody tr')].map(tr => tr.textContent);
  assert(linhas.length === 5, '5 linhas');
  assert(/Padaria/.test(linhas[0]) && /Maria/.test(linhas[1]), 'não abertos primeiro, o mais antigo no topo');
  assert(/João/.test(linhas[2]) && /Pedro/.test(linhas[3]) && /Ana/.test(linhas[4]), 'depois abertos (mais novo primeiro), depois vencidos');
  assert(/não abriu · vence em 19 h/.test(linhas[0]) && /abriu .*\\(2×\\)/.test(linhas[2]) && !/×/.test(linhas[3]) && /venceu sem abrir/.test(linhas[4]), 'textos de status');
  assert(/11\\.222\\.333/.test(linhas[2]) && !/0001/.test(linhas[2]) && linhas[2].indexOf('…/11222333-k7p2xq9') >= 0, 'CNPJ só a raiz e link curto');
  assert(div.innerHTML.indexOf('<b>') < 0 && /Maria <b>/.test(linhas[1]), 'nome escapado');
  assert(![...div.querySelectorAll('th')].some(th => th.textContent === 'Consultor'), 'consultor não vê coluna Consultor');
  const div2 = document.createElement('div'); div2.innerHTML = bioLinksRender(lista, agora, true);
  assert([...div2.querySelectorAll('th')].some(th => th.textContent === 'Consultor') && /Luria/.test(div2.textContent), 'gestor vê coluna Consultor');
  assert(/Nenhum link/.test(bioLinksRender([], agora, false)), 'lista vazia');
  window.__setLista({ data: null, error: { message: 'x' } }); await bioLinksCarregar();
  assert(/Não foi possível carregar/.test($('bioLinksLista').textContent), 'erro na lista não quebra a aba');
  window.__setLista({ data: lista, error: null }); $('btnBioLinksAtualizar').click(); await tick(); await tick();
  assert($('bioLinksLista').querySelectorAll('tbody tr').length === 5, 'Atualizar recarrega');
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `python build_painel.py && node test_bio_link.js`
Expected: `FALHOU: card Links enviados existe` e `ReferenceError: bioLinksRender is not defined` (exit 1).

- [ ] **Step 3: HTML do card**

Em `_template.html`, depois do `</div>` que fecha o card "Legenda com link para o WhatsApp" e antes de `    </section>` do `panel-biometria`:

```html
      <!-- §194 (08/12/2026): links curtos dos últimos 3 dias e se o cliente abriu -->
      <div class="card" style="margin-top:16px">
        <h3>Links enviados (últimos 3 dias)</h3>
        <p class="desc">Quem não abriu aparece primeiro: é quem precisa de ligação antes de o link vencer (24 h).</p>
        <div id="bioLinksLista" style="overflow-x:auto"></div>
        <button type="button" class="btn btn-sm btn-outline" id="btnBioLinksAtualizar" style="width:auto;margin-top:12px">Atualizar</button>
      </div>
```

- [ ] **Step 4: JS da lista**

Logo depois do `bioAtualizarLegenda();` final do bloco da Task 2:

```js
/* §194: lista "Links enviados" — o banco filtra (consultor: os dele; gestor: todos) e não devolve o link do Serasa. */
function bioHora(iso, agora){
  const d = new Date(iso), p = n => String(n).padStart(2, '0');
  const hm = p(d.getHours()) + ':' + p(d.getMinutes());
  const dia = x => x.getFullYear() + '-' + x.getMonth() + '-' + x.getDate();
  if(dia(d) === dia(agora)) return 'hoje ' + hm;
  if(dia(d) === dia(new Date(agora.getTime() - 86400000))) return 'ontem ' + hm;
  return p(d.getDate()) + '/' + p(d.getMonth() + 1) + ' ' + hm;
}
function bioLinkStatus(l, agora){
  if(l.aberturas > 0) return { ordem: 1, cls: 'convertido', txt: '✅ abriu ' + bioHora(l.aberto_primeiro_em, agora) + (l.aberturas > 1 ? ' (' + l.aberturas + '×)' : '') };
  const ms = new Date(l.expira_em) - agora;
  if(ms > 0) return { ordem: 0, cls: 'andamento', txt: '⏳ não abriu · vence em ' + Math.max(1, Math.ceil(ms / 3600000)) + ' h' };
  return { ordem: 2, cls: 'sem_contato', txt: '⌛ venceu sem abrir' };
}
function bioLinksRender(lista, agora, mostrarConsultor){
  if(!lista || !lista.length) return '<p class="desc" style="margin:0">Nenhum link encurtado nos últimos 3 dias.</p>';
  const t = x => new Date(x).getTime();
  const linhas = lista.map(l => ({ l, s: bioLinkStatus(l, agora) }))
    .sort((a, b) => a.s.ordem - b.s.ordem || (a.s.ordem === 0 ? t(a.l.criado_em) - t(b.l.criado_em) : t(b.l.criado_em) - t(a.l.criado_em)));
  return '<table class="tbl"><thead><tr><th>Cliente</th>' + (mostrarConsultor ? '<th>Consultor</th>' : '')
    + '<th>CNPJ</th><th>Link</th><th>Criado</th><th>Status</th></tr></thead><tbody>'
    + linhas.map(({ l, s }) => '<tr><td>' + escapeHtml(l.nome_cliente || '—') + '</td>'
      + (mostrarConsultor ? '<td>' + escapeHtml(l.consultor || '—') + '</td>' : '')
      + '<td>' + (l.cnpj ? escapeHtml(kbCnpjMascara(l.cnpj).slice(0, 10)) : '—') + '</td>'
      + '<td>…/' + escapeHtml(l.codigo) + '</td>'
      + '<td>' + escapeHtml(bioHora(l.criado_em, agora)) + '</td>'
      + '<td><span class="catBadge ' + s.cls + '">' + escapeHtml(s.txt) + '</span></td></tr>').join('')
    + '</tbody></table>';
}
async function bioLinksCarregar(){
  const el = document.getElementById('bioLinksLista');
  if(!el) return;
  let r;
  try{ r = await sb.rpc('bio_links_lista'); }catch(e){ r = { error: e }; }
  if(!r || r.error){
    if(r && r.error) console.error('bio_links_lista:', r.error);
    el.innerHTML = '<p class="desc" style="margin:0">Não foi possível carregar a lista agora.</p>';
    return;
  }
  el.innerHTML = bioLinksRender(r.data || [], new Date(), !!currentUser && currentUser.role !== 'consultor');
}
document.getElementById('btnBioLinksAtualizar').addEventListener('click', bioLinksCarregar);
```

- [ ] **Step 5: Gancho da troca de aba**

Na função de troca de aba, junto das linhas `if(btn.dataset.tab === 'mailing') mbCarregar();`, acrescentar:

```js
  if(btn.dataset.tab === 'biometria') bioLinksCarregar(); // §194
```

- [ ] **Step 6: Rodar e ver passar**

Run: `python build_painel.py && node test_bio_link.js && node test_biometria_legenda.js`
Expected: `RESULTADO: N passaram, 0 falharam` nos dois.

- [ ] **Step 7: Commit** (mensagem mostrada ao Rafael junto com as das outras tasks)

```bash
git add _template.html painel_clientes_apex.html test_bio_link.js
git commit -m "feat(biometria): lista Links enviados com quem abriu (§194)"
```

---

### Task 4: Página `abrir.html` e build

**Files:**
- Create: `abrir_template.html`
- Modify: `build_painel.py` (fim de `main()`, depois de gravar `painel_clientes_apex.html`)
- Create (gerado e versionado, como o painel): `abrir.html`
- Create: `test_abrir_html.js`

**Interfaces:**
- Consumes: `POST <SUPABASE_URL>/rest/v1/rpc/bio_abrir` com corpo `{"p_codigo": "..."}` → `{status, link?}` (Task 1).
- Produces: `abrir.html` (Task 5 sobe na raiz do apexsmart); globais da página `abAbrir(codigo, fetchFn, ir)` → `Promise<'ok'|'expirado'|'nao_encontrado'|'erro'>`, `abIniciar()`.

- [ ] **Step 1: Escrever `test_abrir_html.js`**

```js
// test_abrir_html.js — §194 página do link curto (abrir.html, gerada pelo build_painel.py). Requer: npm i jsdom
const fs = require('fs');
const { JSDOM } = require('jsdom');
const html = fs.readFileSync('abrir.html', 'utf8');
let ok = 0, fail = 0;
const assert = (c, m) => { if(c) ok++; else { fail++; console.log('FALHOU:', m); } };
assert(!/__SUPABASE_[A-Z_]+__/.test(html) && /https:\/\/[a-z0-9]+\.supabase\.co/.test(html), 'build trocou os placeholders');
assert(/property="og:title" content="Claro Empresas/.test(html) && /property="og:image" content="https:\/\/apexsmart\.com\.br\/biometria_preview\.png/.test(html), 'tags OG da Claro');
assert(!/serasa/i.test(html), 'página sem Serasa');
assert(/name="robots" content="noindex"/.test(html), 'noindex');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const resp = (status, corpo) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(corpo) });
function montar(){
  const dom = new JSDOM(html.replace(/<script>[\s\S]*?<\/script>/, ''), { runScripts: 'outside-only', url: 'https://apexsmart.com.br/11222333-k7p2xq9' });
  const chamadas = [];
  dom.window.fetch = (url, opts) => { chamadas.push({ url, opts }); return new Promise(() => {}); };
  dom.window.eval(script);
  return { w: dom.window, chamadas };
}
(async () => {
  const { w, chamadas } = montar();
  const $ = id => w.document.getElementById(id);
  await new Promise(r => setTimeout(r, 0));
  const corpo = chamadas[0] && JSON.parse(chamadas[0].opts.body);
  assert(chamadas.length === 1 && /\/rest\/v1\/rpc\/bio_abrir$/.test(chamadas[0].url) && corpo.p_codigo === '11222333-k7p2xq9' && chamadas[0].opts.headers.apikey && /^Bearer /.test(chamadas[0].opts.headers.Authorization), 'ao abrir chama bio_abrir com o código do endereço');
  assert(/^Abrindo/.test($('abTitulo').textContent) && !$('abSpin').hidden && $('abTentar').hidden, 'mostra Abrindo enquanto espera');

  let destino = null;
  let r = await w.abAbrir('11222333-k7p2xq9', () => resp(200, { status: 'ok', link: 'https://biometria.exemplo.test/v/abc' }), l => { destino = l; });
  assert(r === 'ok' && destino === 'https://biometria.exemplo.test/v/abc' && w.document.body.textContent.indexOf('biometria.exemplo.test') < 0, 'ok: redireciona sem escrever o link na tela');

  destino = null;
  r = await w.abAbrir('x', () => resp(200, { status: 'ok', link: 'javascript:alert(1)' }), l => { destino = l; });
  assert(r === 'nao_encontrado' && destino === null && /Link inválido/.test($('abTitulo').textContent), 'link que não é https não redireciona');

  r = await w.abAbrir('x', () => resp(200, { status: 'expirado' }), () => {});
  assert(r === 'expirado' && /expirou/.test($('abTitulo').textContent) && /24 horas/.test($('abTexto').textContent) && $('abTentar').hidden && $('abSpin').hidden, 'expirado');

  r = await w.abAbrir('x', () => resp(200, { status: 'nao_encontrado' }), () => {});
  assert(r === 'nao_encontrado' && /Link inválido/.test($('abTitulo').textContent) && $('abTentar').hidden, 'não encontrado');

  r = await w.abAbrir('x', () => resp(500, {}), () => {});
  assert(r === 'erro' && /Não foi possível abrir/.test($('abTitulo').textContent) && !$('abTentar').hidden, 'HTTP 500: tentar de novo');

  r = await w.abAbrir('x', () => Promise.reject(new Error('sem rede')), () => {});
  assert(r === 'erro' && !$('abTentar').hidden, 'sem rede: tentar de novo');

  $('abTentar').click();
  await new Promise(r2 => setTimeout(r2, 0));
  assert(chamadas.length === 2 && /^Abrindo/.test($('abTitulo').textContent) && $('abTentar').hidden, 'Tentar de novo chama de novo');

  console.log('RESULTADO: ' + ok + ' passaram, ' + fail + ' falharam');
  if(fail) process.exitCode = 1;
})();
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `node test_abrir_html.js`
Expected: erro `ENOENT ... abrir.html` (exit 1).

- [ ] **Step 3: Criar `abrir_template.html`**

```html
<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Claro Empresas: confirmação de identidade</title>
<!--
  §194 (08/12/2026): página do link curto da biometria. O .htaccess manda apexsmart.com.br/<código> para cá.
  Fonte: abrir_template.html; o build_painel.py gera abrir.html trocando __SUPABASE_URL__/__SUPABASE_ANON_KEY__
  (a mesma chave pública do painel). O WhatsApp lê só as tags abaixo e não roda JavaScript: a prévia mostra a Claro e
  a visita do robô não conta como abertura. Spec: docs/superpowers/specs/2026-12-08-link-curto-biometria-design.md.
-->
<meta property="og:title" content="Claro Empresas: confirmação de identidade">
<meta property="og:description" content="Confirme sua identidade para concluir a ativação.">
<meta property="og:image" content="https://apexsmart.com.br/biometria_preview.png?v=2">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary_large_image">
<style>
  [hidden]{display:none!important}
  body{margin:0;font-family:Arial,Helvetica,sans-serif;background:linear-gradient(135deg,#0d0d0d,#520b05);color:#fff;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}
  .card{max-width:440px;width:100%;text-align:center;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:36px 28px}
  h1{font-size:22px;margin:0 0 12px}
  p{color:#e6e6e6;font-size:15px;line-height:1.5;margin:0}
  .spin{width:36px;height:36px;border:4px solid rgba(255,255,255,.25);border-top-color:#fff;border-radius:50%;margin:0 auto 16px;animation:g 1s linear infinite}
  @keyframes g{to{transform:rotate(360deg)}}
  @media (prefers-reduced-motion:reduce){.spin{animation:none}}
  .btn{margin-top:22px;display:inline-block;background:#fff;color:#a80e26;font-weight:700;border:0;padding:14px 28px;border-radius:999px;font-size:16px;cursor:pointer}
</style>
</head>
<body>
  <div class="card" role="status" aria-live="polite">
    <div class="spin" id="abSpin"></div>
    <h1 id="abTitulo">Abrindo a validação…</h1>
    <p id="abTexto">Claro Empresas: confirmação de identidade</p>
    <button type="button" class="btn" id="abTentar" hidden>Tentar de novo</button>
  </div>
<script>
var AB_URL = '__SUPABASE_URL__';
var AB_KEY = '__SUPABASE_ANON_KEY__';

function abMostrar(titulo, texto, carregando, tentar){
  document.getElementById('abSpin').hidden = !carregando;
  document.getElementById('abTitulo').textContent = titulo;
  document.getElementById('abTexto').textContent = texto;
  document.getElementById('abTentar').hidden = !tentar;
}

// fetchFn e ir vêm de fora para o teste trocar; na página são window.fetch e location.replace.
function abAbrir(codigo, fetchFn, ir){
  return Promise.resolve()
    .then(function(){
      return fetchFn(AB_URL + '/rest/v1/rpc/bio_abrir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: AB_KEY, Authorization: 'Bearer ' + AB_KEY },
        body: JSON.stringify({ p_codigo: codigo })
      });
    })
    .then(function(r){ if(!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function(d){
      if(d && d.status === 'ok' && /^https:\/\/\S+$/i.test(d.link || '')){ ir(d.link); return 'ok'; }
      if(d && d.status === 'expirado'){
        abMostrar('Este link expirou', 'O link de validação vale 24 horas. Peça um novo ao seu consultor.', false, false);
        return 'expirado';
      }
      abMostrar('Link inválido', 'Confira com seu consultor.', false, false);
      return 'nao_encontrado';
    })
    .catch(function(){
      abMostrar('Não foi possível abrir', 'Confira sua internet e tente de novo.', false, true);
      return 'erro';
    });
}

function abIniciar(){
  abMostrar('Abrindo a validação…', 'Claro Empresas: confirmação de identidade', true, false);
  var codigo = decodeURIComponent(location.pathname.replace(/^\/+/, ''));
  return abAbrir(codigo, function(u, o){ return window.fetch(u, o); }, function(l){ location.replace(l); });
}

document.getElementById('abTentar').addEventListener('click', abIniciar);
abIniciar();
</script>
</body>
</html>
```

- [ ] **Step 4: `build_painel.py` gera `abrir.html`**

No fim de `main()`, depois do `print(f"OK — painel_clientes_apex.html gerado ...")`:

```python
    # §194 (08/12/2026): página do link curto da biometria — mesmas chaves públicas do painel
    with open("abrir_template.html", encoding="utf-8") as f:
        abrir = f.read().replace("__SUPABASE_URL__", SUPABASE_URL).replace("__SUPABASE_ANON_KEY__", SUPABASE_ANON_KEY)
    sobra = sorted(set(re.findall(r"__[A-Z_]+__", abrir)))
    if sobra:
        print(f"ERRO: sobraram placeholders em abrir.html: {sobra}", file=sys.stderr)
        sys.exit(1)
    with open("abrir.html", "w", encoding="utf-8", newline="\n") as f:
        f.write(abrir)
    print("OK — abrir.html gerado.")
```

- [ ] **Step 5: Rodar e ver passar**

Run: `python build_painel.py && node test_abrir_html.js`
Expected: `OK — abrir.html gerado.` e `RESULTADO: 13 passaram, 0 falharam`.

- [ ] **Step 6: Suíte completa**

Run: `bash run_tests.sh`
Expected: nenhuma falha nova em relação à `oficial/main` (conferir cada falha rodando o mesmo teste num checkout limpo da `oficial/main`, como manda o `CLAUDE.md`).

- [ ] **Step 7: Commit** (mensagem mostrada ao Rafael junto com as das outras tasks)

```bash
git add abrir_template.html abrir.html build_painel.py test_abrir_html.js
git commit -m "feat(biometria): página abrir.html do link curto (§194)"
```

---

### Task 5: Produção (cada passo com ok do Rafael na hora)

**Files:**
- Modify: `REGRAS_NEGOCIO.md` (seção nova, número livre conferido depois do fetch — hoje §194)
- Sem arquivo novo para o `.htaccess` (não é versionado; o bloco fica registrado no REGRAS).

**Interfaces:**
- Consumes: tudo das Tasks 1–4.

- [ ] **Step 1: Leitura prévia no banco (só leitura; pedir ok porque a consulta foi bloqueada na conversa)**

```sql
select 'tabela' tipo, table_schema || '.' || table_name nome from information_schema.tables where table_name like 'bio\_%'
union all
select 'funcao', n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where p.proname like 'bio\_%' and n.nspname = 'public'
union all
select 'pgcrypto', extnamespace::regnamespace::text from pg_extension where extname = 'pgcrypto';
```

Expected: nenhuma linha `tabela`/`funcao`; `pgcrypto | extensions`. Se `pgcrypto` estiver em outro schema, trocar `extensions.gen_random_bytes` na migration antes de seguir.

- [ ] **Step 2: Aplicar a migration (ok do Rafael)**

`execute_sql` com o conteúdo de `supabase/migrations/20261208120000_bio_links.sql` (tem `begin`/`commit`, sem `drop`).

- [ ] **Step 3: Rodar a conferência (ok do Rafael)**

`execute_sql` com `supabase/tests/bio_links_check.sql`.
Expected: erro `RESULTADO: ok (§194)` (tudo desfeito). Qualquer outra mensagem = falha; corrigir com `create or replace` (sem `drop`) e repetir.

- [ ] **Step 4: Subir `abrir.html` e o bloco do `.htaccess` (ok do Rafael)**

Antes do envio, anotar o código HTTP atual de `https://apexsmart.com.br/assets/` e `https://apexsmart.com.br/painel`. Seguir a memória `apex-publicacao-painel` (ssh `hostinger`, pasta `~/domains/apexsmart.com.br/public_html`). Num mesmo comando: backup do `.htaccess` em `~/deploy_backups/htaccess-<data>`, envio de `abrir.html`, bloco abaixo acrescentado no fim do `.htaccess`, MD5 do `abrir.html` no ar:

```apache
# ===== Apex: link curto da biometria (§194, 08/12/2026) =====
<IfModule mod_rewrite.c>
RewriteEngine On
RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule ^([0-9]{8}-[2-9a-km-np-z]{7}|[2-9a-km-np-z]{7})$ abrir.html [L,NC]
</IfModule>
# ===== fim =====
```

Conferir com `curl -s -o /dev/null -w '%{http_code}\n'`:
- `https://apexsmart.com.br/painel_clientes_apex.html` → 200
- `https://apexsmart.com.br/biometria.html` → 200
- `https://apexsmart.com.br/assets/` e `https://apexsmart.com.br/painel` → mesmo código anotado antes
- `https://apexsmart.com.br/zzzzzzz` → 200 e o corpo (`curl -s`) contém `Abrindo a validação`

Se algo quebrar: restaurar o backup do `.htaccess` na hora.

- [ ] **Step 5: Publicar o painel (ok do Rafael)**

Seguir a memória `apex-publicacao-painel`: `git fetch oficial`, merge da `oficial/main` na branch, `python build_painel.py`, `bash run_tests.sh`, baixar o painel do ar e comparar com o gerado (se o ar tiver algo que o repo não tem: juntar, nunca sobrescrever), backup, envio, MD5 do ar no mesmo comando.

- [ ] **Step 6: Teste real (com o Rafael)**

Rafael cola um link do Serasa **já vencido** e um CNPJ na aba Biometria → Encurtar link → manda o link curto no próprio WhatsApp. Conferir: prévia com a Claro (não Serasa); a legenda copiada deixa o link clicável; o clique abre a página do Serasa (vencida); a lista mostra "✅ abriu" depois de "Atualizar".

- [ ] **Step 7: REGRAS_NEGOCIO e oficial**

`git fetch oficial`; conferir o próximo § livre (`grep -n "^## §19" REGRAS_NEGOCIO.md | tail -3`). Escrever a seção: o que é, formato do código, tabela/funções, `abrir.html` + bloco do `.htaccess` acima, legenda nova, como trocar para o domínio próprio (spec §6), MD5 e hora da publicação. Commit (mensagem mostrada ao Rafael) e, com ok, merge na `oficial/main` e push sem force (fetch imediatamente antes).

```bash
git add REGRAS_NEGOCIO.md
git commit -m "docs: §194 link curto da biometria no ar"
```

- [ ] **Step 8: Memória**

Atualizar `apex-regras-negocio-doc` (próximo § livre) e acrescentar no `MEMORY.md` a linha do §194 (MD5 do painel, commit da oficial).
