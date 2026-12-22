-- §237: agente do WhatsApp v27. Partiu das definições que estavam no ar em 22/12 (wa_salvar já com a §236).
-- 1) wa_status_pedido: soma as linhas do mesmo produto e mostra todas as etapas do pedido.
-- 2) "Precisa de humano" sai do painel quando o consultor responde. É calculado na leitura (humano_em x ultimo_consultor_em):
--    o eco de uma mensagem do agente pode entrar como "consultor" por instantes, e um estado gravado ficaria errado.

alter table public.wa_conversas add column if not exists humano_em timestamptz, add column if not exists humano_antes text;

-- conservador: na dúvida, continua "precisa de humano"
update public.wa_conversas set humano_em = coalesce(ultimo_agente_em, atualizada_em) where estado = 'precisa_humano' and humano_em is null;

create or replace function public.wa_estado_visto(p_estado text, p_antes text, p_humano_em timestamptz, p_consultor_em timestamptz)
 returns text language sql immutable set search_path to 'public'
as $function$
  select case when p_estado = 'precisa_humano' and p_consultor_em > p_humano_em then coalesce(p_antes, 'em_andamento') else p_estado end
$function$;
revoke all on function public.wa_estado_visto(text, text, timestamptz, timestamptz) from public, anon, authenticated;

create or replace function public.wa_adiar(p_conversa uuid)
 returns void
 language sql
 security definer
 set search_path to 'public'
as $function$
  -- revisão I4: 3 falhas seguidas passam para humano e silenciam até o expediente (sem laço de custo no fim de semana)
  update public.wa_conversas set falhou_em = now(), falhas = falhas + 1,
         estado = case when falhas + 1 >= 3 then 'precisa_humano' else estado end,
         humano_antes = case when falhas + 1 >= 3 and estado <> 'precisa_humano' then estado else humano_antes end,
         humano_em = case when falhas + 1 < 3 or (estado = 'precisa_humano' and coalesce(ultimo_consultor_em <= humano_em, humano_em is not null)) then humano_em else now() end,
         motivo_humano = case when falhas + 1 >= 3 then 'falhas repetidas do assistente' else motivo_humano end,
         silencio_ate = case when falhas + 1 >= 3 then public.wa_proximo_expediente(now()) else silencio_ate end
   where id = p_conversa $function$;

create or replace function public.wa_salvar(p_conversa uuid, p_ficha jsonb, p_alertas jsonb, p_estado text, p_motivo text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare c public.wa_conversas%rowtype; v_aba text; v_id text;
begin
  update public.wa_conversas set
         ficha = coalesce(p_ficha, ficha),
         alertas = coalesce(p_alertas, alertas),
         estado = coalesce(p_estado, estado),
         motivo_humano = case when p_estado = 'precisa_humano' then p_motivo else motivo_humano end,
         -- §237: desde quando espera uma pessoa. Pedido repetido sem resposta do consultor mantém a hora do primeiro.
         humano_antes = case when p_estado = 'precisa_humano' and estado <> 'precisa_humano' then estado else humano_antes end,
         humano_em = case when p_estado is distinct from 'precisa_humano'
                            or (estado = 'precisa_humano' and coalesce(ultimo_consultor_em <= humano_em, humano_em is not null)) then humano_em
                          else now() end,
         silencio_ate = case when p_estado = 'precisa_humano' and p_motivo = 'limite de respostas da noite'
                             then public.wa_proximo_expediente(now()) else silencio_ate end,
         atualizada_em = now()
   where id = p_conversa returning * into c;
  if not found then raise exception 'conversa não encontrada' using errcode = 'P0002'; end if;
  if c.lead_id is null and coalesce(c.ficha ->> 'nome', '') <> ''
     and (coalesce(c.ficha ->> 'cnpj', '') <> '' or jsonb_array_length(coalesce(c.ficha -> 'servicos', '[]'::jsonb)) > 0) then
    perform pg_advisory_xact_lock(hashtext('leads_entrada'));   -- §236: mesma trava da leads_entrada2
    -- §236: telefone primeiro; sem telefone igual, o CNPJ dos últimos 7 dias (formulário com outro número)
    select l.aba, l.id into v_aba, v_id from public.leads l
     where l.apagado_em is null
       and (public.wa_chave_tel(l.phone_number) = public.wa_chave_tel(c.telefone)
            or (l.criado_em_lead > now() - interval '7 days' and public.leads_chave_cnpj(l.cnpj) = public.leads_chave_cnpj(c.ficha ->> 'cnpj')))
     order by coalesce(public.wa_chave_tel(l.phone_number) = public.wa_chave_tel(c.telefone), false) desc, l.criado_em_lead desc nulls last limit 1;
    if v_id is null then
      v_id := 'wa:' || c.primeiro_wamid;
      perform public.leads_entrada2(jsonb_build_array(jsonb_build_object('id', v_id, 'criado_em_lead', now(),
               'full_name', c.ficha ->> 'nome', 'cnpj', c.ficha ->> 'cnpj', 'phone_number', c.telefone)), false, 'whatsapp');
      select l.aba into v_aba from public.leads l where l.id = v_id;
    end if;
    update public.wa_conversas set lead_aba = v_aba, lead_id = v_id where id = p_conversa;
  end if;
  return jsonb_build_object('lead_aba', coalesce(v_aba, c.lead_aba), 'lead_id', coalesce(v_id, c.lead_id));
end $function$;

create or replace function public.wa_status_pedido(p_conversa uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_cnpj text;
begin
  select coalesce(nullif(regexp_replace(coalesce(c.ficha ->> 'cnpj', ''), '\D', '', 'g'), ''),
                  nullif(regexp_replace(coalesce(l.cnpj, ''), '\D', '', 'g'), ''))
    into v_cnpj
    from public.wa_conversas c
    left join public.leads l on l.aba = c.lead_aba and l.id = c.lead_id
   where c.id = p_conversa;
  if v_cnpj is null or length(v_cnpj) <> 14 then
    return jsonb_build_object('cnpj_conhecido', false);
  end if;
  return jsonb_build_object(
    'cnpj_conhecido', true,
    -- §237: 1º soma por produto dentro do pedido (2 linhas iguais = x2), depois junta por pedido, com todas as etapas
    'pedidos', coalesce((with itens as (
        select p.numero_pedido, p.produto, sum(coalesce(p.quantidade, 1)) as qtd,
               min(p.cadastro) as cadastro, max(p.atualizacao) as atualizacao, max(p.data_portabilidade::text) as data_portabilidade,
               max(p.data_instalacao::text) as data_instalacao, max(p.bio_ok::text) as validacao_ok
          from public.producao_pedidos p
         where p.cnpj = v_cnpj and p.cadastro > now() - interval '180 days'
         group by p.numero_pedido, p.produto)
      select jsonb_agg(x order by x.cadastro desc) from (
        select i.numero_pedido,
               (select string_agg(distinct p2.etapa, ' / ') from public.producao_pedidos p2
                 where p2.cnpj = v_cnpj and p2.cadastro > now() - interval '180 days' and p2.numero_pedido is not distinct from i.numero_pedido) as etapa,
               string_agg(i.produto || ' x' || trim_scale(i.qtd::numeric), '; ' order by i.produto) filter (where i.produto not ilike 'CLARO MONITOR%') as produtos,
               min(i.cadastro)::date as cadastro, max(i.atualizacao)::date as atualizacao,
               max(i.data_portabilidade) as data_portabilidade, max(i.data_instalacao) as data_instalacao, max(i.validacao_ok) as validacao_ok
          from itens i
         group by i.numero_pedido
         order by min(i.cadastro) desc limit 5) x), '[]'::jsonb),
    'bko', coalesce((select jsonb_agg(jsonb_build_object('numero_pedido', b.numero_pedido, 'status', b.status_esteira,
               'devolucao', b.status_devolvido, 'motivos', b.motivos, 'obs', left(b.obs, 200), 'atualizado', b.atualizado_em::date)
               order by b.atualizado_em desc)
          from public.bko_pedido b where b.cnpj = v_cnpj), '[]'::jsonb),
    'portabilidade', (select jsonb_build_object('etapa', pc.etapa, 'proximo_retorno', pc.proximo_retorno::date)
          from public.portabilidade_controle pc where pc.cnpj = v_cnpj));
end $function$;

create or replace function public.wa_selos()
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(jsonb_agg(jsonb_build_object('aba', c.lead_aba, 'lead_id', c.lead_id,
           'estado', public.wa_estado_visto(c.estado, c.humano_antes, c.humano_em, c.ultimo_consultor_em))), '[]'::jsonb)
    from (select distinct on (lead_aba, lead_id) * from public.wa_conversas
           where lead_id is not null and atualizada_em > now() - interval '3 days'
           order by lead_aba, lead_id, criada_em desc) c
    join public.leads l on l.aba = c.lead_aba and l.id = c.lead_id
   where c.estado in ('em_andamento', 'pronto', 'precisa_humano') and l.apagado_em is null
     and (coalesce(public.get_my_role(), '') in ('admin', 'supervisor') or l.dono_id = auth.uid()
          or (l.dono_id is null and exists (select 1 from public.leads_equipe e where e.profile_id = auth.uid())))
$function$;

create or replace function public.wa_ficha(p_aba text, p_id text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare l public.leads%rowtype; c public.wa_conversas%rowtype;
begin
  select * into l from public.leads where aba = p_aba and id = p_id;
  if not found then raise exception 'lead não encontrado' using errcode = 'P0002'; end if;
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') and l.dono_id is distinct from auth.uid() then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  select * into c from public.wa_conversas where lead_aba = p_aba and lead_id = p_id order by criada_em desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('estado', public.wa_estado_visto(c.estado, c.humano_antes, c.humano_em, c.ultimo_consultor_em),
    'ficha', c.ficha - 'documentos', 'alertas', c.alertas, 'motivo', c.motivo_humano,
    'atualizada_em', c.atualizada_em,
    'documentos', coalesce((select jsonb_agg(jsonb_build_object('tipo', d ->> 'tipo', 'caminho', m.caminho, 'mime', m.mime) order by m.id)
                              from jsonb_array_elements(coalesce(c.ficha -> 'documentos', '[]'::jsonb)) d
                              join public.wa_mensagens m on m.wamid = d ->> 'mensagem_id' and m.conversa_id = c.id
                             where m.caminho is not null), '[]'::jsonb));
end $function$;

create or replace function public.wa_painel_conversas(p_limite integer default 300)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with ult as (
    select distinct on (c.telefone) c.*, public.wa_estado_visto(c.estado, c.humano_antes, c.humano_em, c.ultimo_consultor_em) as visto
      from public.wa_conversas c order by c.telefone, c.criada_em desc
  ), vis as (
    select u.*, l.full_name, l.dono_id from ult u
      left join public.leads l on l.aba = u.lead_aba and l.id = u.lead_id
     where coalesce(public.get_my_role(), '') in ('admin', 'supervisor')
        or (u.lead_id is not null and l.dono_id = auth.uid())
  ), lista as (
    select v.*, m.autor as m_autor, m.texto as m_texto, m.formato as m_formato, m.em as m_em from vis v
      left join lateral (select x.autor, x.texto, x.formato, x.em from public.wa_mensagens x
                           join public.wa_conversas o on o.id = x.conversa_id
                          where o.telefone = v.telefone order by x.em desc, x.id desc limit 1) m on true
     order by m.em desc nulls last
     limit greatest(1, least(coalesce(p_limite, 300), 1000))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'telefone', s.telefone, 'nome', coalesce(nullif(s.full_name, ''), s.nome_perfil), 'nome_perfil', s.nome_perfil,
      'estado', s.visto, 'motivo', s.motivo_humano, 'humano_em', case when s.visto = 'precisa_humano' then s.humano_em end,
      'pausada', s.pausada_em is not null,
      'silenciosa', coalesce(s.silencio_ate > now(), false), 'lead_aba', s.lead_aba, 'lead_id', s.lead_id,
      'dono', (select p.nome from public.profiles p where p.id = s.dono_id),
      'ultima_autor', s.m_autor, 'ultima_texto', left(coalesce(s.m_texto, '[' || s.m_formato || ']'), 90), 'ultima_em', s.m_em)
    order by s.m_em desc nulls last), '[]'::jsonb)
  from lista s
$function$;

create or replace function public.wa_painel_mensagens(p_conversa uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare c public.wa_conversas%rowtype; v_dono uuid;
begin
  select * into c from public.wa_conversas where id = p_conversa;
  if not found then raise exception 'conversa não encontrada' using errcode = 'P0002'; end if;
  select l.dono_id into v_dono from public.leads l where l.aba = c.lead_aba and l.id = c.lead_id;
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') and (c.lead_id is null or v_dono is distinct from auth.uid()) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'conversa', jsonb_build_object('id', c.id, 'telefone', c.telefone,
      'estado', public.wa_estado_visto(c.estado, c.humano_antes, c.humano_em, c.ultimo_consultor_em), 'motivo', c.motivo_humano,
      'alertas', c.alertas, 'pausada', c.pausada_em is not null, 'pausada_em', c.pausada_em,
      'pausada_por', (select p.nome from public.profiles p where p.id = c.pausada_por),
      'silencio_ate', case when c.silencio_ate > now() then c.silencio_ate end,
      'ficha', c.ficha - 'documentos',
      'documentos', coalesce((select jsonb_agg(jsonb_build_object('tipo', d ->> 'tipo', 'caminho', m.caminho, 'mime', m.mime) order by m.id)
                                from jsonb_array_elements(coalesce(c.ficha -> 'documentos', '[]'::jsonb)) d
                                join public.wa_mensagens m on m.wamid = d ->> 'mensagem_id' and m.conversa_id = c.id
                               where m.caminho is not null), '[]'::jsonb)),
    'mensagens', coalesce((select jsonb_agg(jsonb_build_object('autor', t.autor, 'formato', t.formato, 'texto', t.texto,
                     'caminho', t.caminho, 'mime', t.mime, 'nome_arquivo', t.nome_arquivo, 'em', t.em, 'origem', t.origem)
                     order by t.em, t.ord)
                   from (select * from (
                           select m.autor, m.formato, m.texto, m.caminho, m.mime, m.nome_arquivo, m.em, 'conversa' as origem, m.id as ord
                             from public.wa_mensagens m join public.wa_conversas o on o.id = m.conversa_id
                            where o.telefone = c.telefone
                           union all
                           select h.autor, h.formato, h.texto, null, null, null, h.em, 'historico', 0
                             from public.wa_historico h
                            where h.telefone = c.telefone and not exists (select 1 from public.wa_mensagens x where x.wamid = h.wamid)
                         ) u order by u.em desc limit 400) t), '[]'::jsonb));
end $function$;
