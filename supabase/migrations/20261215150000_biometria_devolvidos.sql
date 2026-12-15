-- §215 Pedidos > Biometria e Devolvidos (15/12/2026, pedido do Rafael).
-- Sub-aba com os pedidos que estão AGORA em BIOMETRIA ou DEVOLVIDO no NEO: o consultor vê os dele, a supervisão os da operação,
-- o admin todos (mesmo escopo da §166). Toda entrada na sub-aba e todo pedido aberto ficam registrados em pedidos_bd_acessos;
-- o "Acompanhamento" (só admin/supervisor) cruza cada abertura com o NEO: houve passagem ou anotação nova em até 24 h?
-- O NEO não diz quem mexeu, então o painel mostra "mexeu no NEO depois", não "o consultor agiu".

create table if not exists public.pedidos_bd_acessos (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  evento text not null check (evento in ('entrou', 'abriu')),
  numero_pedido text,
  etapa text,
  em timestamptz not null default now()
);
create index if not exists pedidos_bd_acessos_em on public.pedidos_bd_acessos (em);
create index if not exists pedidos_bd_acessos_user on public.pedidos_bd_acessos (user_id, em);
alter table public.pedidos_bd_acessos enable row level security;
revoke all on public.pedidos_bd_acessos from anon, authenticated;

-- Base interna: um registro por pedido que está agora em biometria/devolvido. "desde" = entrada na etapa (passagem aberta).
create or replace function public.bd_pedidos()
returns table(numero_pedido text, tipo text, usuario_id bigint, consultor text, cliente text, operacao text, desde timestamptz)
language sql stable security definer set search_path = public as $$
  with u as (
    select distinct on (n.numero_pedido) n.numero_pedido, n.etapa, n.usuario_id::bigint usuario_id, n.usuario, n.cliente, n.atualizacao
      from public.producao_pedidos_neo n
     where n.numero_pedido in (select x.numero_pedido from public.producao_pedidos_neo x where x.etapa in ('BIOMETRIA (NEOCRM)', 'DEVOLVIDO (NEOCRM)'))
     order by n.numero_pedido, n.atualizacao desc nulls last)
  select u.numero_pedido, case when u.etapa = 'BIOMETRIA (NEOCRM)' then 'biometria' else 'devolvido' end, u.usuario_id, u.usuario, u.cliente,
         coalesce((select pr.operacao from public.consultor_neo cn join public.profiles pr on pr.id = cn.profile_id where cn.neo_usuario_id = u.usuario_id limit 1), 'apex'),
         coalesce((select max(m.entrou_em) from public.pedido_movimentacoes m
                    where m.numero_pedido = u.numero_pedido and m.saiu_em is null
                      and m.etapa = case when u.etapa = 'BIOMETRIA (NEOCRM)' then 'BIOMETRIA' else 'DEVOLVIDO' end), u.atualizacao)
    from u where u.etapa in ('BIOMETRIA (NEOCRM)', 'DEVOLVIDO (NEOCRM)');
$$;
revoke all on function public.bd_pedidos() from public, anon, authenticated;

create or replace function public.bd_lista()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_esc text := public.mp_escopo(); v_eu bigint := public.meu_neo_usuario_id();
  v_cons boolean := coalesce((select role = 'consultor' from public.profiles where id = auth.uid()), false);
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  return jsonb_build_object('gestor', v_esc is not null, 'itens', coalesce((
    select jsonb_agg(jsonb_build_object('pedido', b.numero_pedido, 'tipo', b.tipo, 'usuario_id', b.usuario_id, 'consultor', b.consultor,
             'cliente', b.cliente, 'operacao', b.operacao, 'desde', b.desde,
             'dias', greatest(0, (now() at time zone 'America/Sao_Paulo')::date - (b.desde at time zone 'America/Sao_Paulo')::date),
             'nota', a.nota, 'nota_em', a.em) order by b.desde)
      from public.bd_pedidos() b
      left join lateral (select left(coalesce(nullif(btrim(x.descricao), ''), x.texto), 300) nota, x.atualizado_em_neo em
                           from public.pedido_anotacoes x where x.numero_pedido = b.numero_pedido
                          order by x.atualizado_em_neo desc limit 1) a on true
     where v_esc = 'todas' or (v_esc is not null and b.operacao = v_esc) or (v_esc is null and v_cons and b.usuario_id = v_eu)), '[]'::jsonb));
end $$;
revoke all on function public.bd_lista() from public, anon;
grant execute on function public.bd_lista() to authenticated;

-- Registra entrada na sub-aba (no máximo 1 a cada 5 min por pessoa) e abertura de pedido (repetição em 2 min não conta).
create or replace function public.bd_registrar(p_evento text, p_numero text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_u uuid := auth.uid();
begin
  if v_u is null then raise exception 'não autenticado'; end if;
  if p_evento = 'entrou' then
    if exists (select 1 from public.pedidos_bd_acessos where user_id = v_u and evento = 'entrou' and em > now() - interval '5 minutes') then return; end if;
    insert into public.pedidos_bd_acessos (user_id, evento) values (v_u, 'entrou');
  elsif p_evento = 'abriu' then
    if nullif(btrim(coalesce(p_numero, '')), '') is null then raise exception 'pedido obrigatório' using errcode = '22023'; end if;
    if not coalesce(public.pedido_pode_ver(p_numero), false) then raise exception 'sem permissão' using errcode = '42501'; end if;
    if exists (select 1 from public.pedidos_bd_acessos where user_id = v_u and evento = 'abriu' and numero_pedido = p_numero and em > now() - interval '2 minutes') then return; end if;
    insert into public.pedidos_bd_acessos (user_id, evento, numero_pedido, etapa)
    values (v_u, 'abriu', p_numero, (select n.etapa from public.producao_pedidos_neo n where n.numero_pedido = p_numero order by n.atualizacao desc nulls last limit 1));
  else
    raise exception 'evento inválido' using errcode = '22023';
  end if;
end $$;
revoke all on function public.bd_registrar(text, text) from public, anon;
grant execute on function public.bd_registrar(text, text) to authenticated;

-- Acompanhamento: só admin (tudo) e supervisor (pessoas da operação dele).
create or replace function public.bd_acompanhamento(p_dias integer default 7)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_esc text := public.mp_escopo(); v_d integer := least(greatest(coalesce(p_dias, 7), 1), 90); v_ini timestamptz;
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  if v_esc is null then raise exception 'sem permissão' using errcode = '42501'; end if;
  v_ini := now() - make_interval(days => v_d);
  return (
    with pes as (
      select p.id, p.nome, p.role from public.profiles p
       where p.role in ('consultor', 'supervisor', 'admin') and (v_esc = 'todas' or coalesce(p.operacao, 'apex') = v_esc)),
    ev as (select e.* from public.pedidos_bd_acessos e join pes on pes.id = e.user_id where e.em >= v_ini),
    ab as (
      select e.user_id, e.numero_pedido, e.etapa, e.em,
             case when exists (select 1 from public.pedido_movimentacoes m where m.numero_pedido = e.numero_pedido and m.entrou_em > e.em and m.entrou_em <= e.em + interval '24 hours')
                    or exists (select 1 from public.pedido_anotacoes a where a.numero_pedido = e.numero_pedido and a.atualizado_em_neo > e.em and a.atualizado_em_neo <= e.em + interval '24 hours')
                  then 'mexeu' when e.em > now() - interval '24 hours' then 'aguardando' else 'sem_acao' end status
        from ev e where e.evento = 'abriu'),
    par as (
      select cn.profile_id, count(*) n from public.bd_pedidos() b join public.consultor_neo cn on cn.neo_usuario_id = b.usuario_id group by cn.profile_id),
    res as (
      select pes.id, pes.nome, pes.role,
             (select max(x.em) from public.pedidos_bd_acessos x where x.user_id = pes.id) ultimo_acesso,
             (select count(*) from ev where ev.user_id = pes.id and ev.evento = 'entrou') entradas,
             (select count(distinct ab.numero_pedido) from ab where ab.user_id = pes.id) abertos,
             (select count(*) from ab where ab.user_id = pes.id and ab.status = 'mexeu') mexeu,
             (select count(*) from ab where ab.user_id = pes.id and ab.status = 'sem_acao') sem_acao,
             (select count(*) from ab where ab.user_id = pes.id and ab.status = 'aguardando') aguardando,
             coalesce((select par.n from par where par.profile_id = pes.id), 0) parados
        from pes)
    select jsonb_build_object('dias', v_d,
      'pessoas', coalesce((select jsonb_agg(to_jsonb(r) || jsonb_build_object('nunca_abriu', r.parados > 0 and r.abertos = 0)
                             order by (r.parados > 0 and r.abertos = 0) desc, r.sem_acao desc, r.nome)
                             from res r where r.entradas > 0 or r.abertos > 0 or r.parados > 0), '[]'::jsonb),
      'aberturas', coalesce((select jsonb_agg(jsonb_build_object('user_id', a.user_id, 'pedido', a.numero_pedido, 'etapa', a.etapa, 'em', a.em, 'status', a.status,
                               'cliente', (select n.cliente from public.producao_pedidos_neo n where n.numero_pedido = a.numero_pedido order by n.atualizacao desc nulls last limit 1))
                               order by a.em desc)
                               from (select * from ab order by em desc limit 1000) a), '[]'::jsonb)));
end $$;
revoke all on function public.bd_acompanhamento(integer) from public, anon;
grant execute on function public.bd_acompanhamento(integer) to authenticated;
