# §194 Link curto da biometria (sem "Serasa" antes do clique) — design

Pedido do Rafael (08/12/2026): uma das maiores perdas está no link da biometria que o consultor manda no WhatsApp.
O link é do Serasa e o cliente, ao ver "serasa", acha que é cobrança ou golpe e **não clica**. Depois do clique não
há problema (a página da biometria mostra a Claro). O link do Serasa é por cliente e **vence em 24 h**.

Objetivo: o cliente recebe um link curto da Apex, sem "serasa" no texto, na prévia ou na legenda; e a equipe passa a
saber **quem abriu e quem não abriu** enquanto o link ainda vale.

## 1. Decisões

| Tema | Decisão |
|---|---|
| Caminho | Página estática no apexsmart + função no banco (abordagem 1). Sem PHP, sem Edge Function. |
| Formato | `apexsmart.com.br/<raiz do CNPJ>-<7 aleatórios>` (ex.: `apexsmart.com.br/12345678-k7p2xq9`). Sem CNPJ: `apexsmart.com.br/<7 aleatórios>`. Sem `/b/`. |
| Por que não só o CNPJ | CNPJ é público: quem soubesse o CNPJ abriria a biometria do cliente, e dava para varrer quais empresas fecham com a Apex. A parte aleatória é a "senha" do link. |
| Alfabeto aleatório | `23456789abcdefghijkmnpqrstuvwxyz` (32 símbolos, só minúsculas, sem 0/1/l/o). 7 símbolos = 34 bilhões de combinações (com ou sem CNPJ). Com 5 seriam só 33,5 milhões por CNPJ, varríveis em menos de 24 h por quem conhece o CNPJ (achado da revisão final; Rafael escolheu 7 em 08/12). |
| CNPJ | Opcional, só numérico (mesma regra do §147 / `kbCnpjValido` / `leads_cnpj_valido`). Alfanumérico fora, como no §147. |
| Validade | 24 h a partir da criação do código (não temos a hora em que a Claro gerou o link). |
| Prévia do WhatsApp | Tags OG fixas da Claro Empresas na página curta; o robô do WhatsApp não roda JS, então nunca segue até o Serasa e **nunca conta como abertura**. |
| Legenda | "O link leva ao ambiente seguro validado pelo Serasa." → "O link leva ao ambiente seguro de validação da Claro." |
| Domínio próprio | Depois. O banco não muda; só a página/`.htaccess` no novo domínio e a constante `BIO_LINK_BASE` no painel (§6). |

## 2. Banco

### 2.1 Tabela `public.bio_links`

| coluna | tipo | regra |
|---|---|---|
| codigo | text pk | `check (codigo ~ '^([0-9]{8}-[2-9a-km-np-z]{7}\|[2-9a-km-np-z]{7})$')` |
| link | text not null | `check (link ~ '^https://\S+$' and length(link) <= 2000)` |
| cnpj | text | `check (cnpj ~ '^[0-9]{14}$')`, nulo quando não informado |
| nome_cliente | text | até 150 caracteres |
| criado_por | uuid not null | `references profiles(id)` |
| criado_em | timestamptz not null | `default now()` |
| expira_em | timestamptz not null | `default now() + interval '24 hours'` |
| aberto_primeiro_em | timestamptz | |
| aberto_ultimo_em | timestamptz | |
| aberturas | int not null | `default 0` |

- O `\|` no `check` do `codigo` é só escape da tabela em Markdown; no SQL é `|`.
- Índice `(criado_por, criado_em desc)` e `(criado_em desc)`.
- RLS ligado, **sem policies**; `revoke all on bio_links from anon, authenticated`. Todo acesso passa pelas funções.

### 2.2 Funções (todas `security definer`, `set search_path to 'public'`)

**`bio_link_criar(p_link text, p_cnpj text, p_nome text) returns text`** — grant só para `authenticated`.
1. Perfil de `auth.uid()` precisa ter `role in ('admin','supervisor','consultor')` (agência e demais: erro).
2. `p_link` aparado; precisa casar `^https://\S+$` e ter até 2000 caracteres.
3. `p_cnpj`: só dígitos; vazio vira nulo; se vier, `leads_cnpj_valido` precisa aceitar.
4. **Reaproveita**: se já existe linha do mesmo `criado_por` com o mesmo `link` e o mesmo `cnpj` e `expira_em > now()`,
   devolve esse código (e atualiza `nome_cliente` se mudou).
5. Senão gera: `extensions.gen_random_bytes(n)`, cada byte `% 32` indexa o alfabeto (256 é múltiplo de 32, então não
   há viés). Prefixo `substr(cnpj,1,8) || '-'` + 5 símbolos, ou 7 símbolos sem CNPJ. Insere; em `unique_violation`
   tenta de novo (até 5 vezes).
6. Devolve o código.

**`bio_abrir(p_codigo text) returns jsonb`** — grant para `anon` e `authenticated` (a única liberada para a chave pública).
1. `lower(trim(p_codigo))`; fora do formato do `check` → `{"status":"nao_encontrado"}`.
2. `update bio_links set aberturas = aberturas + 1, aberto_ultimo_em = now(), aberto_primeiro_em = coalesce(aberto_primeiro_em, now())
   where codigo = v and expira_em > now() returning link` → `{"status":"ok","link":...}`.
3. Sem linha atualizada: existe o código → `{"status":"expirado"}`; não existe → `{"status":"nao_encontrado"}`.

**`bio_links_lista() returns table(codigo, nome_cliente, cnpj, criado_em, expira_em, aberto_primeiro_em, aberto_ultimo_em, aberturas, consultor)`**
— grant só para `authenticated`. Linhas com `criado_em > now() - interval '3 days'`; o consultor vê só as dele,
`tv_eh_gestor()` vê todas. `consultor` = `profiles.nome` de `criado_por`. **Não devolve o `link`** (não precisa e
evita expor o link do Serasa na tela).

Migration: `supabase/migrations/20261208150000_bio_links.sql`. Antes de aplicar, conferir por leitura que não existe
nada `bio_*` no banco (a consulta ficou pendente na conversa).

## 3. Painel — aba Biometria (`_template.html`)

**Campos** (card "Biometria facial"):
- `bioNome` (existe).
- **`bioCnpj` (novo, opcional)**: máscara de CNPJ; validado com `kbCnpjValido` ao encurtar. Texto de ajuda:
  "Opcional. O começo do CNPJ entra no link para o cliente reconhecer."
- `bioLegendaLink` (existe) + **botão `btnBioEncurtar` "Encurtar link"** ao lado.
- **Caixa `bioCurtoBox`** (escondida até encurtar): o link curto (`bioCurtoTxt`) + botão **"Copiar link"** (`btnBioCopiarCurto`).

**Comportamento:**
1. "Encurtar link": valida o link com `bioNormalizarLink` (precisa resultar em `https://`) e o CNPJ (se preenchido);
   erro inline em `bioErr`. Chama `sb.rpc('bio_link_criar', {p_link, p_cnpj, p_nome})`; mostra `BIO_LINK_BASE + codigo`.
   Botão desabilitado durante a chamada (evita dois cliques).
2. Constante `BIO_LINK_BASE = 'https://apexsmart.com.br/'`. A legenda leva o link **com** `https://` (o WhatsApp
   sempre deixa clicável); a caixa e a lista mostram sem o `https://`.
3. Qualquer mudança em `bioLegendaLink` ou `bioCnpj` **apaga o link curto** (esconde a caixa, legenda volta ao
   aviso). Mudança só no nome não apaga (o nome não entra no código).
4. `bioMontarLegenda(nome, linkCurto)`: usa o link curto; sem ele, o lugar do link mostra
   `[clique em "Encurtar link" no topo da página]`. Frase do Serasa trocada (§1).
5. "Copiar legenda" sem link curto → erro "Clique em Encurtar link antes de copiar a legenda." O link do Serasa **nunca
   sai cru pela aba**.

**Card novo "Links enviados (últimos 3 dias)"** (depois do card da legenda):
- Colunas: Cliente, CNPJ (só a raiz, `12.345.678`), Link (`…/12345678-k7p2xq9`), Criado, Status; + Consultor para gestor.
- Status: `✅ abriu HH:MM (N×)` / `⏳ não abriu · vence em X h` / `⌛ venceu sem abrir` (mesmas cores `--st-*`).
- Ordem: não abertos e ainda válidos primeiro (os mais antigos no topo), depois abertos, depois vencidos.
- Carrega ao abrir a aba, ao encurtar um link e no botão **Atualizar**. Sem auto-refresh.
- Erro da RPC: mensagem curta no card, sem quebrar a aba.

O resto da aba (imagens, "Baixar imagem", segundo cartão) não muda. Design (regras do `CLAUDE.md`): só classes que
já existem — `.card`, `.field`, `.btn`/`.btn-sm`/`.btn-outline`, `table.tbl`, `.badge` — e cores só por variável
(`var(--st-ganho)`, `var(--st-andamento)`, `var(--muted)` etc.), nunca hex fixo; avisos com `mostrarAviso`.
A `abrir.html` é página à parte (fora do painel) e segue o visual da `biometria.html`.

## 4. Página `abrir.html` (raiz do apexsmart)

- Fonte no repo: `abrir_template.html` com `__SUPABASE_URL__` / `__SUPABASE_ANON_KEY__`; o `build_painel.py` passa a
  gerar também `abrir.html` (mesma troca de placeholders). A chave pública já é a do painel.
- `<head>`: OG fixas — `og:title` "Claro Empresas: confirmação de identidade", `og:description` "Confirme sua
  identidade para concluir a ativação.", `og:image` `https://apexsmart.com.br/biometria_preview.png?v=2`;
  `<meta name="robots" content="noindex">`. Visual da `biometria.html` (degradê escuro, card).
- Script (sem biblioteca do Supabase): código = `location.pathname.slice(1)`; `fetch` POST
  `SUPABASE_URL + '/rest/v1/rpc/bio_abrir'` com `apikey` e `Authorization: Bearer <anon>`, corpo `{"p_codigo": ...}`.
  - `ok` → `location.replace(link)` (o "voltar" não prende o cliente).
  - `expirado` → "Este link expirou. O link de validação vale 24 horas. Peça um novo ao seu consultor."
  - `nao_encontrado` → "Link inválido. Confira com seu consultor."
  - erro de rede/HTTP → "Não foi possível abrir. Confira sua internet e tente de novo." + botão **Tentar de novo**.
- O link do Serasa só é usado em `location.replace`; nunca é escrito na tela.

## 5. Servidor (`.htaccess` do apexsmart)

Bloco novo, no padrão `# ===== Apex: ... =====`, dentro de `mod_rewrite`, **depois** das regras que já existem:

```apache
# ===== Apex: link curto da biometria (§194, 08/12/2026) =====
RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule ^([0-9]{8}-[2-9a-km-np-z]{7}|[2-9a-km-np-z]{7})$ abrir.html [L,NC]
# ===== fim =====
```

Reescrita interna (a URL curta fica na barra). Só pega o formato exato e só onde não há arquivo/pasta. Backup do
`.htaccess` atual antes de subir. O bloco fica registrado no REGRAS §194.

## 6. Domínio próprio (depois, fora desta entrega)

1. Comprar o domínio. Sugestão: nome **sem a marca "Claro"** e sem acento (marca de terceiro pode ser derrubada ou
   marcada como phishing; "ç" vira `xn--...` em vários apps).
2. Adicionar na Hostinger; subir `abrir.html` e o bloco do `.htaccess` na pasta dele.
3. Trocar `BIO_LINK_BASE` no painel. Links antigos com `apexsmart.com.br` continuam valendo (mesma tabela).

## 7. Testes

- **`test_bio_link.js` (novo, jsdom, `sb.rpc` simulado)**: CNPJ inválido bloqueia; link sem `https` bloqueia;
  encurtar mostra `apexsmart.com.br/<codigo>`; legenda usa o link curto e **não contém "serasa"** (sem distinção de
  maiúsculas); mudar link ou CNPJ apaga o link curto; mudar só o nome não apaga; copiar sem link curto mostra erro;
  lista ordena e formata os 3 status; gestor vê coluna Consultor.
- **`test_biometria_legenda.js` (reescrito)**: o teste atual confere que o link cru entra na legenda — exatamente o
  que muda. Passa a conferir a legenda com o link curto.
- **`test_abrir_html.js` (novo, jsdom, `fetch` simulado)**: `ok` chama `location.replace` com o link; `expirado`,
  `nao_encontrado` e erro de rede mostram a mensagem certa; tags OG presentes e sem "serasa".
- **SQL (`supabase/tests/bio_links_check.sql`)**, em transação com `rollback`, rodado com ok do Rafael: formato do
  código com e sem CNPJ; reaproveitamento; `bio_abrir` ok/expirado/nao_encontrado e contagem; consultor só vê os
  dele; anon não lê a tabela nem chama `bio_link_criar`/`bio_links_lista`.
- **Teste real (com ok)**: link curto a partir de um link do Serasa **já vencido**; mandar no WhatsApp do Rafael;
  conferir a prévia (Claro), o clique (cai no Serasa) e a lista ("✅ abriu"). Conferir também que
  `/painel_clientes_apex.html`, `/assets/...` e `/biometria.html` continuam abrindo.
- Suíte completa (`test_*.js`) sem quebras novas.

## 8. Ordem de entrada em produção (cada passo com ok do Rafael na hora)

1. Migration no Supabase (tabela + 3 funções) e teste SQL.
2. `abrir.html` + bloco do `.htaccess` na Hostinger (backup antes; MD5 do ar no mesmo comando do envio).
3. Painel publicado (comparar com o ar antes; juntar, nunca sobrescrever).
4. Teste real no WhatsApp.
5. REGRAS_NEGOCIO §194 (conferir o número depois do fetch) e merge na `oficial/main`.

## 9. Fora do escopo

- Ligar o status ao pedido NEO (opção C da conversa) — depois, quando a tela de acompanhamento estiver definida.
- Limpeza automática de linhas antigas (a tabela é pequena, ~30 links/dia); rever se crescer.
- Limite de tentativas no `bio_abrir` (a parte aleatória já torna a adivinhação inviável dentro das 24 h).
- `biometria.html` e a Edge `biometria-preview` antigas continuam como estão.
