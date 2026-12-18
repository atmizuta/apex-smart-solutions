-- §226: aba "WhatsApp" no painel — ver as conversas do 97617 e pausar o agente por conversa.
-- As tabelas wa_* seguem fechadas (RLS sem policy): o painel lê só por estas funções, com a mesma regra do wa_ficha
-- (admin/supervisor tudo; consultor só conversa de lead dele; conversa sem lead só gestor).
-- Pausa em coluna própria: silencio_ate é regravado por wa_receber/wa_adiar/wa_salvar e zerado por wa_registrar_envio.

alter table public.wa_conversas add column if not exists pausada_em timestamptz;
alter table public.wa_conversas add column if not exists pausada_por uuid;

-- lista: a conversa mais nova de cada telefone, com a última mensagem (de qualquer conversa do telefone)
create or replace function public.wa_painel_conversas(p_limite int default 300)
returns jsonb language sql stable security definer set search_path = public as $$
  with ult as (
    select distinct on (c.telefone) c.* from public.wa_conversas c order by c.telefone, c.criada_em desc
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
      'estado', s.estado, 'motivo', s.motivo_humano, 'pausada', s.pausada_em is not null,
      'silenciosa', coalesce(s.silencio_ate > now(), false), 'lead_aba', s.lead_aba, 'lead_id', s.lead_id,
      'dono', (select p.nome from public.profiles p where p.id = s.dono_id),
      'ultima_autor', s.m_autor, 'ultima_texto', left(coalesce(s.m_texto, '[' || s.m_formato || ']'), 90), 'ultima_em', s.m_em)
    order by s.m_em desc nulls last), '[]'::jsonb)
  from lista s
$$;

-- uma conversa: todas as mensagens do telefone (conversas antigas + histórico do celular), mais novas por último
create or replace function public.wa_painel_mensagens(p_conversa uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.wa_conversas%rowtype; v_dono uuid;
begin
  select * into c from public.wa_conversas where id = p_conversa;
  if not found then raise exception 'conversa não encontrada' using errcode = 'P0002'; end if;
  select l.dono_id into v_dono from public.leads l where l.aba = c.lead_aba and l.id = c.lead_id;
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') and (c.lead_id is null or v_dono is distinct from auth.uid()) then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'conversa', jsonb_build_object('id', c.id, 'telefone', c.telefone, 'estado', c.estado, 'motivo', c.motivo_humano,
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
end $$;

-- pausar/retomar o agente numa conversa (só gestor). Não mexe em atualizada_em (ela decide quando abre conversa nova).
create or replace function public.wa_painel_pausar(p_conversa uuid, p_pausar boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  update public.wa_conversas
     set pausada_em = case when p_pausar then now() end, pausada_por = case when p_pausar then auth.uid() end
   where id = p_conversa;
  if not found then raise exception 'conversa não encontrada' using errcode = 'P0002'; end if;
  return jsonb_build_object('pausada', p_pausar);
end $$;

-- anexos: gestor abre de qualquer conversa; consultor só de lead dele (antes: só arquivo ligado a lead)
create or replace function public.wa_pode_ver_documento(p_caminho text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.wa_mensagens m
                   join public.wa_conversas c on c.id = m.conversa_id
                   left join public.leads l on l.aba = c.lead_aba and l.id = c.lead_id
                  where m.caminho = p_caminho
                    and (coalesce(public.get_my_role(), '') in ('admin', 'supervisor') or l.dono_id = auth.uid()))
$$;

revoke all on function public.wa_painel_conversas(int), public.wa_painel_mensagens(uuid), public.wa_painel_pausar(uuid, boolean) from public, anon;
grant execute on function public.wa_painel_conversas(int), public.wa_painel_mensagens(uuid), public.wa_painel_pausar(uuid, boolean) to authenticated;

-- o agente respeita a pausa: wa_contexto (silenciosa) e wa_tick (não entra na fila). Copiados do ar, uma linha muda em cada.
create or replace function public.wa_contexto(p_conversa uuid)
returns jsonb language sql stable security definer set search_path = public as $function$
  select jsonb_build_object(
    'no_expediente', public.wa_no_expediente_em(now()),
    'modo', coalesce(k.cfg ->> 'modo', 'desligado'),
    'numeros_ensaio', coalesce(k.cfg -> 'numeros_ensaio', '[]'::jsonb),
    'max_respostas_noite', coalesce((k.cfg ->> 'max_respostas_noite')::int, 40),
    'agora_texto', (array['segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo'])[extract(isodow from now() at time zone 'America/Sao_Paulo')::int]
                   || ', ' || to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI'),
    'proximo_expediente', public.wa_quando_texto(public.wa_proximo_expediente(now())),
    'conversa', jsonb_build_object('id', c.id, 'telefone', c.telefone, 'estado', c.estado, 'ficha', c.ficha,
       'respostas_noite', c.respostas_noite, 'silenciosa', coalesce(c.silencio_ate > now(), false) or c.pausada_em is not null, 'avisou_falha', c.avisou_falha),
    'lead', (select jsonb_build_object('nome', l.full_name, 'dono_nome', p.nome) from public.leads l
              left join public.profiles p on p.id = l.dono_id where l.aba = c.lead_aba and l.id = c.lead_id),
    'mensagens', coalesce((select jsonb_agg(jsonb_build_object('id', m.wamid, 'autor', m.autor, 'formato', m.formato, 'texto', m.texto,
                     'caminho', m.caminho, 'mime', m.mime) order by m.id)
                   from (select * from public.wa_mensagens where conversa_id = c.id order by id desc limit 60) m), '[]'::jsonb),
    'anteriores', coalesce((select jsonb_agg(jsonb_build_object('autor', a.autor, 'formato', a.formato, 'texto', left(a.texto, 300),
                     'quando', to_char(a.em at time zone 'America/Sao_Paulo', 'DD/MM/YY HH24:MI')) order by a.em)
                   from (select * from (
                           select h.autor, h.formato, h.texto, h.em from public.wa_historico h
                            where h.telefone = c.telefone and not exists (select 1 from public.wa_mensagens x where x.wamid = h.wamid)
                           union all
                           select m.autor, m.formato, m.texto, m.em from public.wa_mensagens m join public.wa_conversas o on o.id = m.conversa_id
                            where o.telefone = c.telefone and o.id <> c.id and m.formato <> 'aviso'
                         ) t
                         where t.em < coalesce((select min(m2.em) from public.wa_mensagens m2 where m2.conversa_id = c.id), now())
                         order by t.em desc limit 30) a), '[]'::jsonb))
  from public.wa_conversas c
  cross join (select coalesce((select valor::jsonb from public.config where chave = 'wa_agente'), '{}'::jsonb) as cfg) k
  where c.id = p_conversa
$function$;

create or replace function public.wa_tick()
returns jsonb language plpgsql security definer set search_path = public as $function$
declare v_exp boolean := public.wa_no_expediente_em(now());
  cfg jsonb := coalesce((select valor::jsonb from public.config where chave = 'wa_agente'), '{}'::jsonb);
  v_modo text := coalesce(cfg ->> 'modo', 'desligado'); v_pend jsonb := '[]'::jsonb; v_sem boolean;
  v_av jsonb := coalesce((select valor::jsonb from public.config where chave = 'leads_distribuicao_aviso'), '{}'::jsonb);
begin
  if v_exp then
    update public.wa_conversas set respostas_noite = 0, avisou_falha = false, falhas = 0 where respostas_noite > 0 or avisou_falha or falhas > 0;
  end if;
  -- coexistência cai se o app do celular ficar ~14 dias sem abrir: 48 h sem mensagem nenhuma (cliente ou consultor) é sinal
  v_sem := v_modo <> 'desligado' and exists (select 1 from public.wa_mensagens)
           and not exists (select 1 from public.wa_mensagens where recebida_em > now() - interval '48 hours' and autor <> 'agente');
  if v_sem and not (v_av ? 'wa_sem_mensagens') then perform public.leads_dist_aviso('wa_sem_mensagens', jsonb_build_object('em', now()));
  elsif not v_sem and (v_av ? 'wa_sem_mensagens') then perform public.leads_dist_aviso('wa_sem_mensagens', null);
  end if;
  if not v_exp and v_modo <> 'desligado' then
    select coalesce(jsonb_agg(x.id), '[]'::jsonb) into v_pend from (
      select c.id from public.wa_conversas c
       where c.ultimo_cliente_em > now() - interval '3 days'
         and not public.wa_no_expediente_em(c.ultimo_cliente_em)   -- revisão C1: mensagem do dia é do consultor, não do agente
         and (c.silencio_ate is null or c.silencio_ate < now())
         and c.pausada_em is null   -- §226: pausada no painel
         and (c.trava_ate is null or c.trava_ate < now())
         and (c.falhou_em is null or c.falhou_em < now() - interval '10 minutes')
         and (v_modo = 'ligado' or public.wa_chave_tel(c.telefone) in
               (select public.wa_chave_tel(n) from jsonb_array_elements_text(coalesce(cfg -> 'numeros_ensaio', '[]'::jsonb)) n))
         and (select m.autor from public.wa_mensagens m where m.conversa_id = c.id and m.formato <> 'aviso' order by m.id desc limit 1) = 'cliente'
         and (select max(m.recebida_em) from public.wa_mensagens m where m.conversa_id = c.id) < now() - interval '20 seconds'
       order by c.ultimo_cliente_em limit 5) x;
  end if;
  return jsonb_build_object('no_expediente', v_exp, 'modo', v_modo, 'pendentes', v_pend);
end $function$;
