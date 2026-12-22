# §235 Viabilidade de fibra pelo portal da Claro no agente do WhatsApp

Data: 21/12/2026 · Status: desenho aprovado em conversa (caminho 2), spec para revisão

## Objetivo

Quando o cliente da conversa de vendas (WhatsApp 97617) quer fibra e passa CEP + número, o agente confere
no portal de parceiros da Claro se tem fibra no endereço e responde na mesma vez, em segundos.
Hoje o agente não consulta nada; o painel só estima pelo KMZ (`cobertura_kmz`, raio de 150 m).

Deu certo quando: o cliente recebe "tem" / "não tem" de acordo com o portal sem o consultor abrir o portal, e,
quando a consulta não for possível, a conversa segue com "o consultor confirma a cobertura".

## Regra do Rafael (fonte da verdade)

- Consulta por CEP devolve logradouro(s) = **tem fibra**.
- Portal responde "Nenhum endereço encontrado" (lista vazia) = **não tem**.

## O que o portal faz (levantado em 21/12, só leitura do código público)

- Front `app.conexaoclarobrasil.com.br/vendas`, API `api.conexaoclarobrasil.com.br/vendas`.
- Consulta (confirmada no DevTools em 21/12): `GET /api/viabilidade/endereco/net?cep=00000-000&cidade=<código>`
  com os headers `Authorization: Bearer <chave>`, `X-Usuario-Canal: AGENTE_AUTORIZADO`, `g-recaptcha-response: null`
  e `x-flag-captcha: false`. `net` = tipo de serviço "COM CABO" (fibra); `cep` com traço; `cidade` = código do portal.
  Resposta (confirmada 22/12): `200 { cep, logradouro, cidade, enderecos: [...] }`; com fibra `enderecos` tem itens,
  sem fibra vem `enderecos: []` (o aviso "Nenhum endereço encontrado" é só da tela).
- Lista de imóveis (não usada na v1): `GET /api/viabilidade/hp/{empresa}` → `{ hps: [...] }`.
- Cidades: `GET api.conexaoclarobrasil.com.br/localizacao/api/viabilidade/cidades?uf=SP` → lista de
  `{ id, codigo, nome, uf, ativo, ... }` (942 em SP); `codigo` (texto) é o que vai em `cidade=`; `nome` em maiúsculo sem acento.
- Captcha da consulta: invisível, ligado/desligado por agente autorizado em
  `GET /api/viabilidade/endereco/captcha-status` (`showCaptcha`). Hoje desligado para a Apex.
- **Login**: `POST /oauth/token` com usuário, senha e **reCAPTCHA Enterprise obrigatório**, sem refresh token.
  Sessão única: outro login com o mesmo usuário derruba a sessão anterior.

## Decisões

1. **Login é sempre humano.** Ninguém automatiza o login nem passa/contorna captcha. O Rafael entra no portal
   normalmente e cola a chave de acesso (cabeçalho `Authorization` de qualquer chamada, copiado no DevTools)
   num campo do painel. O Claude nunca vê, digita nem grava a chave.
2. **Sem fila, sem robô, sem tick.** A API responde em segundos: a ferramenta consulta dentro da vez do agente,
   como `consultar_pedido` (§232). (Robô no Actions foi descartado: o login dele esbarraria no captcha.)
3. **Captcha ligado = parar.** Se `showCaptcha` vier true ou a API pedir captcha, não tenta: cai na reserva.
4. **Usuário do portal**: o mesmo do Back Office, que quase ninguém usa (Rafael, 21/12). Quem entrar com ele
   derruba a chave; o painel mostra "desconectado" e o Rafael cola outra.
5. **Reserva (v1)**: consultor confirma. KMZ como reserva fica para depois (precisaria geocodificar pelo Google
   na Edge Function); entra se as quedas forem frequentes.
6. Usa a regra do Rafael por CEP; o número vai junto no resultado para o consultor, sem conferir a lista de HPs.

## Componentes

### Banco (migration nova)

- Tabela `portal_claro_sessao` (1 linha): `chave text` (nunca sai do servidor),
  `conectado_em timestamptz`, `caiu_em timestamptz`, `motivo_queda text`. RLS ligada, sem policy.
- RPC `portal_claro_conectar(p_chave text)` — security definer, só admin (mesmo teste de cargo das outras RPCs
  de admin): grava a chave, `conectado_em = now()`, limpa `caiu_em`. Não devolve a chave.
- RPC `portal_claro_status()` — admin: devolve `conectado_em`, `caiu_em`, `motivo_queda` (nunca a chave).
- RPC `portal_claro_chave()` — só service_role: devolve a chave para a Edge Function (null se caiu: não insiste com chave morta).
- RPC `portal_claro_caiu(p_motivo text)` — só service_role: grava `caiu_em` e o motivo (uma vez por queda).
- Resultado na conversa: campos novos na ficha `viab_resultado` ("tem" | "nao_tem" | "nao_consultado") e
  `viab_cep` (qual CEP foi consultado), gravados pela ferramenta (a ficha já é jsonb; sem coluna nova).

### Edge Function `whatsapp-webhook`

- `portal.ts` (novo, puro e testável): `consultarViabilidade(fetch, chave, agente, cidadeUf, cep)` →
  `{ tem: boolean, ruas: number } | { erro: "sem_chave" | "expirou" | "captcha" | "fora_do_ar" | "cidade" }`.
  - 401/403 → `expirou`; resposta pedindo captcha ou `showCaptcha` true → `captcha`; 5xx ou 8 s sem resposta →
    `fora_do_ar`; cidade não achada na lista do portal → `cidade`.
  - Lista de cidades guardada em memória da função (muda raramente).
  - Logs sem CEP, endereço, chave nem telefone: só o tipo do resultado.
- `agente.ts`: ferramenta `consultar_viabilidade` (sem parâmetros; usa `cep_fibra`/`numero_fibra` ou
  `cep`/`numero_endereco` da ficha, conforme `fibra_mesmo_endereco`, e a cidade/UF que `enderecoCep` já devolve).
  - Tem → "Tem fibra Claro no endereço. Siga a venda da fibra."
  - Não tem → "Não tem fibra nesse endereço. Diga com cuidado e ofereça o que dá (móvel)."
  - Erro → "Não deu para conferir agora. Diga que o consultor confirma a cobertura; siga a conversa."
    `index.ts` chama `portal_claro_caiu` quando for `expirou`/`captcha`.
  - Sem CEP/número na ficha → "Peça CEP e número do endereço da fibra e salve antes de consultar."
- `prompt.ts`: uma linha — quando o cliente quer fibra e já passou CEP + número, chame `consultar_viabilidade`
  uma vez por endereço; não prometa cobertura antes.
- `index.ts`: liga a dependência nova às RPCs e ao `fetch`.

### Painel (`_template.html`)

- Admin → cartão "Portal Claro": status (conectado desde … / desconectado desde …, motivo), campo tipo senha
  para colar a chave e botão Conectar (`portal_claro_conectar`). O campo é limpo depois de enviar.
- Aba WhatsApp, ficha da conversa: selo "Fibra: tem / não tem / não consultado" a partir de `viab_resultado`.

## Fluxo

1. Cliente: "quero fibra, CEP x, número y" → agente salva na ficha → chama `consultar_viabilidade`.
2. Função lê a chave (`portal_claro_chave`); sem chave → reserva.
3. CEP → cidade/UF (ViaCEP, já usado) → código da cidade no portal → `GET /api/viabilidade/endereco/net`.
4. `enderecos` com item → tem; vazio → não tem; grava `viab_resultado` na ficha; agente responde.
5. Erro → reserva; se a chave caiu, o painel mostra desconectado.

## Quanto a chave dura

Não se sabe. `conectado_em` e `caiu_em` medem; depois de alguns dias decide-se se reconectar é diário ou semanal.

## Testes

- `portal.test.ts`: tem, não tem, 401, captcha, 500, demora, cidade inexistente (fetch falso, dados inventados).
- `agente.test.ts`: ferramenta sem endereço, com tem, com não tem, com erro chamando `caiu`.
- Painel: teste do cartão (status sem chave, envio limpa o campo) no padrão dos testes existentes.
- Nenhum CEP, endereço, CNPJ, telefone ou chave real em código, testes ou logs.

## Fora do escopo (v1)

KMZ como reserva; conferência do número na lista de HPs; login automático (não se faz: captcha); consulta pelo
painel fora da conversa.

## Riscos

- Quem entrar com o usuário do portal derruba a consulta até a próxima chave.
- Se a Claro ligar o captcha da consulta para a Apex, tudo vai para o consultor.
- Não se sabe se o portal aceita a chave vinda de outro IP (servidor do Supabase); a Tarefa 1 testa isso antes
  de qualquer código. Se recusar, a frente para e volta para a conversa.
