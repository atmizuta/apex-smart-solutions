-- §184 Alerta de Biometria (03/12/2026, pedido do Rafael).
-- Quando um pedido do consultor entra em BIOMETRIA (NEOCRM), o painel abre uma tela cheia com som até ele ligar,
-- mandar WhatsApp ou marcar "Já falei". "Pendente" é calculado na hora (nada fica preso aberto):
--   está em biometria agora  +  última entrada em biometria (histórico) >= ligado_desde  +  sem ação depois da entrada.
-- Spec: docs/superpowers/specs/2026-12-03-alerta-biometria-design.md

-- 1) ações do consultor (o diário do alerta)
create table if not exists public.biometria_contatos (
  id bigint generated always as identity primary key,
  numero_pedido text not null,
  consultor_id uuid not null,
  acao text not null check (acao in ('ligar', 'whatsapp', 'ja_falei')),
  em timestamptz not null default now()
);
create index if not exists idx_biometria_contatos_pedido on public.biometria_contatos (numero_pedido, em desc);
alter table public.biometria_contatos enable row level security;
-- sem policy: o painel lê e grava só pelas RPCs abaixo (security definer)

-- 2) liga/desliga: sem a linha = desligado; ligado_desde evita alertar pedidos antigos no dia de ligar
--    (a linha é criada na publicação: insert into config ... '{"ligado_desde":"<agora>"}')

-- 3) pendentes do consultor logado
create or replace function public.minhas_biometrias_pendentes()
returns table (numero_pedido text, cliente text, cnpj text, valor numeric, entrou_em timestamptz, telefone text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_neo bigint;
  v_desde timestamptz;
begin
  if coalesce(public.get_my_role(), '') <> 'consultor' then return; end if;
  v_neo := public.producao_dono_neo(null);
  if v_neo is null then return; end if;
  select (c.valor::jsonb ->> 'ligado_desde')::timestamptz into v_desde from public.config c where c.chave = 'biometria_alerta';
  if v_desde is null then return; end if;

  return query
  with p as (
    select n.numero_pedido as num, max(n.cliente) as cli, max(regexp_replace(coalesce(n.cnpj, ''), '\D', '', 'g')) as doc,
           sum(coalesce(n.valor, 0)) as val
      from public.producao_pedidos_neo n
     where n.usuario_id = v_neo
     group by n.numero_pedido
    having bool_or(n.etapa = 'BIOMETRIA (NEOCRM)')
  ), f as (
    -- só os pendentes: o telefone é procurado depois, para poucos pedidos (03/12: 890 ms → 16 ms)
    select x.* from (
      select p.*, (select max(h.em) from public.producao_etapa_historico h
                    where h.numero_pedido = p.num and h.etapa_nova = 'BIOMETRIA (NEOCRM)' and h.origem = 'sync') as entrou
        from p) x
     where x.entrou >= v_desde
       and not exists (select 1 from public.biometria_contatos b where b.numero_pedido = x.num and b.em >= x.entrou)
  ), lf as (
    -- 1º o telefone do formulário do lead (o próprio cliente deu); uma varredura só dos leads (CNPJ sem índice limpo)
    select distinct on (l.d) l.d, l.phone_number
      from (select regexp_replace(coalesce(ld.cnpj, ''), '\D', '', 'g') as d, ld.phone_number, ld.criado_em_lead
              from public.leads ld
             where ld.apagado_em is null and nullif(ld.phone_number, '') is not null) l
     where l.d in (select f.doc from f where f.doc <> '')
     order by l.d, l.criado_em_lead desc nulls last
  )
  select f.num, f.cli, nullif(f.doc, ''), f.val, f.entrou,
         coalesce(
           lf.phone_number,
           -- 2º o número em que o consultor ligou (prefere ligação com conversa)
           (select d.telefone from public.discador_chamadas d
             where f.doc <> '' and d.cnpj = f.doc and nullif(d.telefone, '') is not null
             order by coalesce(d.tabulacao is not null and d.tabulacao <> 'SEM CONTATO', false) desc, d.gerada_em desc
             limit 1),
           -- 3º o cadastro de clientes
           (select coalesce(nullif(c.tel1, ''), nullif(c.tel2, ''), nullif(c.telefone_contato, ''))
              from public.clientes c
             where f.doc <> '' and c.cnpj_digits = f.doc
               and coalesce(nullif(c.tel1, ''), nullif(c.tel2, ''), nullif(c.telefone_contato, '')) is not null
             limit 1))
    from f left join lf on lf.d = f.doc
   order by f.entrou;
end $$;

-- 4) registrar a ação (Ligar / WhatsApp / Já falei)
create or replace function public.registrar_biometria_contato(p_numero_pedido text, p_acao text)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_neo bigint;
begin
  if p_acao is null or p_acao not in ('ligar', 'whatsapp', 'ja_falei') then
    raise exception 'ação inválida' using errcode = '22023';
  end if;
  v_neo := public.producao_dono_neo(null);
  if v_neo is null or not exists (select 1 from public.producao_pedidos_neo n
                                   where n.numero_pedido = p_numero_pedido and n.usuario_id = v_neo) then
    raise exception 'pedido não é seu' using errcode = '42501';
  end if;
  insert into public.biometria_contatos (numero_pedido, consultor_id, acao) values (p_numero_pedido, auth.uid(), p_acao);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.minhas_biometrias_pendentes() from public, anon;
revoke all on function public.registrar_biometria_contato(text, text) from public, anon;
grant execute on function public.minhas_biometrias_pendentes() to authenticated;
grant execute on function public.registrar_biometria_contato(text, text) to authenticated;
