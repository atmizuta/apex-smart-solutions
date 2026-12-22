-- §239: a Meta aceita o envio e avisa depois (status "failed") quando não entrega. Guarda o código na mensagem e avisa o gestor.
begin;
set local lock_timeout = '5s';
alter table public.wa_mensagens add column if not exists falha text;   -- código de erro da Meta; nulo = nenhuma falha avisada

create or replace function public.wa_falha_envio(p_eventos jsonb) returns int
language plpgsql security definer set search_path = public as $function$
declare n int; v_erro text;
begin
  with ev as (
    select x ->> 'wamid' as wamid, left(coalesce(x ->> 'erro', 'desconhecido'), 40) as erro
      from jsonb_array_elements(coalesce(p_eventos, '[]'::jsonb)) x
  ), up as (
    update public.wa_mensagens m set falha = ev.erro from ev where m.wamid = ev.wamid and m.autor <> 'cliente' returning m.falha
  )
  select count(*), max(falha) into n, v_erro from up;
  if n > 0 then perform public.leads_dist_aviso('wa_nao_entregue', jsonb_build_object('em', now(), 'erro', v_erro)); end if;
  return n;
end $function$;
revoke all on function public.wa_falha_envio(jsonb) from public, anon, authenticated;
grant execute on function public.wa_falha_envio(jsonb) to service_role;

-- as duas leituras do painel são as da §237 mais o campo da falha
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
    select v.*, m.autor as m_autor, m.texto as m_texto, m.formato as m_formato, m.em as m_em, m.falha as m_falha from vis v
      left join lateral (select x.autor, x.texto, x.formato, x.em, x.falha from public.wa_mensagens x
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
      'ultima_autor', s.m_autor, 'ultima_texto', left(coalesce(s.m_texto, '[' || s.m_formato || ']'), 90), 'ultima_em', s.m_em, 'ultima_falha', s.m_falha)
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
                     'caminho', t.caminho, 'mime', t.mime, 'nome_arquivo', t.nome_arquivo, 'em', t.em, 'origem', t.origem, 'falha', t.falha)
                     order by t.em, t.ord)
                   from (select * from (
                           select m.autor, m.formato, m.texto, m.caminho, m.mime, m.nome_arquivo, m.em, 'conversa' as origem, m.id as ord, m.falha
                             from public.wa_mensagens m join public.wa_conversas o on o.id = m.conversa_id
                            where o.telefone = c.telefone
                           union all
                           select h.autor, h.formato, h.texto, null, null, null, h.em, 'historico', 0, null
                             from public.wa_historico h
                            where h.telefone = c.telefone and not exists (select 1 from public.wa_mensagens x where x.wamid = h.wamid)
                         ) u order by u.em desc limit 400) t), '[]'::jsonb));
end $function$;
commit;
