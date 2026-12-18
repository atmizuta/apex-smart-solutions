-- §225: histórico da coexistência. No cadastro do número (Embedded Signup) a Meta manda UMA vez, pelo webhook `history`,
-- até 180 dias de conversa do app do celular. Fica em tabela própria, fora de wa_mensagens: histórico não abre conversa,
-- não mexe em ultimo_cliente_em (o wa_tick responderia conversas velhas), selo nem ficha. O agente só lê, via wa_contexto.
create table if not exists public.wa_historico (
  wamid text primary key,
  telefone text not null,
  autor text not null check (autor in ('cliente', 'consultor')),
  formato text not null,
  texto text,
  em timestamptz not null,
  recebida_em timestamptz not null default now()
);
create index if not exists wa_historico_telefone on public.wa_historico (telefone, em desc);
create index if not exists wa_historico_recebida on public.wa_historico (recebida_em);
alter table public.wa_historico enable row level security;
revoke all on public.wa_historico from anon, authenticated;

-- Grava um pedaço do histórico (os pedaços chegam fora de ordem e a Meta reenvia: wamid repetido é ignorado).
create or replace function public.wa_historico_receber(p_linhas jsonb)
 returns int language plpgsql security definer set search_path to 'public'
as $function$
declare n int;
begin
  insert into public.wa_historico (wamid, telefone, autor, formato, texto, em)
  select r.wamid, regexp_replace(r.telefone, '\D', '', 'g'), r.autor, coalesce(r.formato, 'outro'), r.texto, coalesce(r.em, now())
    from jsonb_to_recordset(coalesce(p_linhas, '[]'::jsonb)) as r(wamid text, telefone text, autor text, formato text, texto text, em timestamptz)
   where coalesce(r.wamid, '') <> '' and regexp_replace(coalesce(r.telefone, ''), '\D', '', 'g') <> '' and r.autor in ('cliente', 'consultor')
  on conflict (wamid) do nothing;
  get diagnostics n = row_count;
  return n;
end $function$;

-- Igual à de produção (lida em 07/12, = 20261124120000) + 'anteriores': as 30 últimas mensagens deste telefone antes da
-- conversa atual (histórico do celular + conversas encerradas), mais antigas primeiro, texto cortado em 300 caracteres.
create or replace function public.wa_contexto(p_conversa uuid)
 returns jsonb language sql stable security definer set search_path to 'public'
as $function$
  select jsonb_build_object(
    'no_expediente', public.leads_dist_no_expediente(now()),
    'modo', coalesce(k.cfg ->> 'modo', 'desligado'),
    'numeros_ensaio', coalesce(k.cfg -> 'numeros_ensaio', '[]'::jsonb),
    'max_respostas_noite', coalesce((k.cfg ->> 'max_respostas_noite')::int, 40),
    'agora_texto', (array['segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo'])[extract(isodow from now() at time zone 'America/Sao_Paulo')::int]
                   || ', ' || to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI'),
    'proximo_expediente', public.wa_quando_texto(public.wa_proximo_expediente(now())),
    'conversa', jsonb_build_object('id', c.id, 'telefone', c.telefone, 'estado', c.estado, 'ficha', c.ficha,
       'respostas_noite', c.respostas_noite, 'silenciosa', coalesce(c.silencio_ate > now(), false), 'avisou_falha', c.avisou_falha),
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

-- Igual à de produção (lida em 07/12, = 20261124120000) + histórico na mesma guarda de 90 dias (LGPD).
create or replace function public.wa_limpar()
 returns int language plpgsql security definer set search_path to 'public'
as $function$
declare n int;
begin
  delete from public.wa_mensagens where recebida_em < now() - interval '90 days';
  get diagnostics n = row_count;
  delete from public.wa_conversas c where c.atualizada_em < now() - interval '90 days'
     and not exists (select 1 from public.wa_mensagens m where m.conversa_id = c.id);
  delete from public.wa_historico where recebida_em < now() - interval '90 days';
  return n;
end $function$;

revoke execute on function public.wa_historico_receber(jsonb) from public, anon, authenticated;
grant execute on function public.wa_historico_receber(jsonb) to service_role;
