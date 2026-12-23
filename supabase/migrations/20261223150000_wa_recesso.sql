-- §243 (23/12/2026, pedido do Rafael): recesso de fim de ano. O agente atende 24 h por dia de 23/12 12h até 04/01.
-- Período em config.wa_agente.recesso = {"de","ate"}; fora dele tudo volta ao expediente normal sozinho.
-- Encerrar antes: update public.config set valor = (valor::jsonb - 'recesso')::text where chave = 'wa_agente';
begin;

create or replace function public.wa_em_recesso(p_ts timestamptz default now())
returns boolean language sql stable security definer set search_path to 'public' as $function$
  select coalesce((select p_ts >= (valor::jsonb -> 'recesso' ->> 'de')::timestamptz and p_ts < (valor::jsonb -> 'recesso' ->> 'ate')::timestamptz
                     from public.config where chave = 'wa_agente'), false)
$function$;

-- até quando o agente fica quieto depois de 3 falhas ou do limite de respostas: no recesso, a próxima manhã às 8h
create or replace function public.wa_fim_do_silencio(p_ts timestamptz default now())
returns timestamptz language sql stable security definer set search_path to 'public' as $function$
  select case when public.wa_em_recesso(p_ts) then
    (date_trunc('day', (p_ts at time zone 'America/Sao_Paulo') - interval '8 hours') + interval '1 day 8 hours') at time zone 'America/Sao_Paulo'
    else public.wa_proximo_expediente(p_ts) end
$function$;

revoke all on function public.wa_em_recesso(timestamptz), public.wa_fim_do_silencio(timestamptz) from public, anon, authenticated;
grant execute on function public.wa_em_recesso(timestamptz), public.wa_fim_do_silencio(timestamptz) to service_role;

CREATE OR REPLACE FUNCTION public.wa_no_expediente_em(p_ts timestamp with time zone DEFAULT now())
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare cfg jsonb := coalesce((select valor::jsonb from public.config where chave = 'wa_agente'), '{}'::jsonb);
  e jsonb := cfg -> 'expediente'; l timestamp := p_ts at time zone 'America/Sao_Paulo';
begin
  if cfg ->> 'modo' = 'ensaio' and p_ts <= now() then return false; end if;
  if public.wa_em_recesso(p_ts) then return false; end if;   -- §243
  if e is null then return public.leads_dist_no_expediente(p_ts); end if;
  if not exists (select 1 from jsonb_array_elements_text(coalesce(e -> 'dias', '[]'::jsonb)) d where d::int = extract(isodow from l)::int) then
    return false;
  end if;
  return exists (select 1 from jsonb_array_elements(coalesce(e -> 'janelas', '[]'::jsonb)) j
                  where l::time >= (j ->> 0)::time and l::time < (j ->> 1)::time);
end $function$;

CREATE OR REPLACE FUNCTION public.wa_proximo_expediente(p_ts timestamp with time zone DEFAULT now())
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t timestamptz := date_trunc('minute', p_ts); t2 timestamptz;
begin
  -- §243: no recesso, procura a partir do fim dele (a busca só enxerga 8 dias)
  if public.wa_em_recesso(p_ts) then
    select (valor::jsonb -> 'recesso' ->> 'ate')::timestamptz into t from public.config where chave = 'wa_agente';
    p_ts := t;
  end if;
  for i in 0 .. 8 * 24 * 4 loop
    exit when public.wa_no_expediente_em(t);
    t := t + interval '15 minutes';
  end loop;
  if not public.wa_no_expediente_em(t) then return null; end if;
  t2 := greatest(date_trunc('minute', p_ts), t - interval '15 minutes');
  while not public.wa_no_expediente_em(t2) loop t2 := t2 + interval '1 minute'; end loop;
  return t2;
end $function$;

CREATE OR REPLACE FUNCTION public.wa_quando_texto(p_alvo timestamp with time zone, p_agora timestamp with time zone DEFAULT now())
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select case when p_alvo is null then 'no próximo expediente' else
    case (a.alvo::date - a.agora::date) when 0 then 'hoje' when 1 then 'amanhã'
      else (array['segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo'])[extract(isodow from a.alvo)::int]
           -- §243: longe demais, só o dia da semana confunde ("segunda-feira" parece a próxima)
           || case when a.alvo::date - a.agora::date > 3 then ', ' || to_char(a.alvo, 'DD/MM') || ',' else '' end end
    || ' a partir das ' || extract(hour from a.alvo)::int || 'h'
    || case when extract(minute from a.alvo) > 0 then to_char(a.alvo, 'MI') else '' end end
  from (select p_alvo at time zone 'America/Sao_Paulo' as alvo, p_agora at time zone 'America/Sao_Paulo' as agora) a
$function$;

CREATE OR REPLACE FUNCTION public.wa_contexto(p_conversa uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'no_expediente', public.wa_no_expediente_em(now()),
    'recesso', public.wa_em_recesso(now()),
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

CREATE OR REPLACE FUNCTION public.wa_tick()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_exp boolean := public.wa_no_expediente_em(now());
  cfg jsonb := coalesce((select valor::jsonb from public.config where chave = 'wa_agente'), '{}'::jsonb);
  v_modo text := coalesce(cfg ->> 'modo', 'desligado'); v_pend jsonb := '[]'::jsonb; v_sem boolean;
  v_av jsonb := coalesce((select valor::jsonb from public.config where chave = 'leads_distribuicao_aviso'), '{}'::jsonb);
begin
  -- §243: no recesso não há expediente para zerar os contadores; zera de manhã
  if v_exp or (public.wa_em_recesso(now()) and (now() at time zone 'America/Sao_Paulo')::time between time '08:00' and time '08:05') then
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
         -- §226.1: mensagem do expediente sem resposta de ninguém também entra (até 24 h)
         and (not public.wa_no_expediente_em(c.ultimo_cliente_em) or c.ultimo_cliente_em > now() - interval '24 hours')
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

CREATE OR REPLACE FUNCTION public.wa_salvar(p_conversa uuid, p_ficha jsonb, p_alertas jsonb, p_estado text, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
                             then public.wa_fim_do_silencio(now()) else silencio_ate end,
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

CREATE OR REPLACE FUNCTION public.wa_adiar(p_conversa uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- revisão I4: 3 falhas seguidas passam para humano e silenciam até o expediente (sem laço de custo no fim de semana)
  update public.wa_conversas set falhou_em = now(), falhas = falhas + 1,
         estado = case when falhas + 1 >= 3 then 'precisa_humano' else estado end,
         humano_antes = case when falhas + 1 >= 3 and estado <> 'precisa_humano' then estado else humano_antes end,
         humano_em = case when falhas + 1 < 3 or (estado = 'precisa_humano' and coalesce(ultimo_consultor_em <= humano_em, humano_em is not null)) then humano_em else now() end,
         motivo_humano = case when falhas + 1 >= 3 then 'falhas repetidas do assistente' else motivo_humano end,
         silencio_ate = case when falhas + 1 >= 3 then public.wa_fim_do_silencio(now()) else silencio_ate end
   where id = p_conversa $function$;

update public.config set valor = (valor::jsonb || '{"recesso": {"de": "2026-12-23T12:00:00-03:00", "ate": "2027-01-04T00:00:00-03:00"}}'::jsonb)::text
 where chave = 'wa_agente';
commit;
