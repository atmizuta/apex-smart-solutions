-- §231 (18/12/2026, pedido do Rafael): reciclar o mailing do discador (Campinas e São Paulo) quando a campanha
-- aparece "Finalizado" no ProContact — botões na aba Discador + conferência automática do robô a cada 15 min.
-- O robô (apex-robo-procontact, src/reciclar*.js) fala com o banco pela Edge ingest-reciclagem (token do discador).
begin;

-- Pedidos do painel e o que o robô fez (rodadas automáticas só entram quando agem ou dão erro).
create table if not exists public.discador_reciclagem (
  id            bigserial primary key,
  campanha      text not null check (campanha in ('apex','campinas')),
  origem        text not null check (origem in ('botao','auto')),
  pedido_por    uuid,
  pedido_em     timestamptz not null default now(),
  disparado_em  timestamptz,
  iniciado_em   timestamptz,
  concluido_em  timestamptz,
  status        text not null default 'pendente'
                check (status in ('pendente','conferindo','nao_finalizada','ja_ativa','parada','sem_origem',
                                  'gerado','retomado','ensaio','erro')),
  carga_origem  text,
  carga_nova    text,
  contatos      int,
  erro          text
);
create index if not exists discador_reciclagem_campanha on public.discador_reciclagem (campanha, pedido_em desc);
create index if not exists discador_reciclagem_fila on public.discador_reciclagem (status) where status in ('pendente','conferindo');

-- Memória: última carga que o robô viu ligada em cada campanha (a tela não diz quando cada carga terminou).
create table if not exists public.discador_carga_ativa (
  campanha  text primary key check (campanha in ('apex','campinas')),
  carga     text not null,
  visto_em  timestamptz not null default now()
);

alter table public.discador_reciclagem enable row level security;
alter table public.discador_carga_ativa enable row level security;
revoke all on public.discador_reciclagem, public.discador_carga_ativa from anon, authenticated;
grant select on public.discador_reciclagem, public.discador_carga_ativa to authenticated;
revoke all on sequence public.discador_reciclagem_id_seq from anon, authenticated;
do $pol$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'discador_reciclagem' and policyname = 'discador_reciclagem_select') then
    create policy discador_reciclagem_select on public.discador_reciclagem for select to authenticated
      using (public.get_my_role() in ('admin','supervisor'));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'discador_carga_ativa' and policyname = 'discador_carga_ativa_select') then
    create policy discador_carga_ativa_select on public.discador_carga_ativa for select to authenticated
      using (public.get_my_role() in ('admin','supervisor'));
  end if;
end $pol$;

-- Dispara o workflow reciclar.yml do robô (mesmo token do Vault dos jobs robo-procontact-*).
create or replace function public.discador_reciclar_disparar() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://api.github.com/repos/rafaangelao/apex-robo-procontact/actions/workflows/reciclar.yml/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'github_robo_token'),
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'apex-supabase-reciclar',
      'Content-Type', 'application/json'),
    body := '{"ref":"main","inputs":{"modo":"real"}}'::jsonb,
    timeout_milliseconds := 30000);
end $$;

-- Botão do painel. Admin pede qualquer campanha; supervisor só a da própria operação.
create or replace function public.discador_reciclar_pedir(p_campanha text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_role text; v_op text; v_ped public.discador_reciclagem;
begin
  if auth.uid() is null or p_campanha not in ('apex','campinas') then
    return jsonb_build_object('ok', false, 'motivo', 'sem_permissao');
  end if;
  v_role := public.get_my_role();
  select coalesce(p.operacao, 'apex') into v_op from public.profiles p where p.id = auth.uid();
  if not (v_role = 'admin' or (v_role = 'supervisor' and v_op = p_campanha)) then
    return jsonb_build_object('ok', false, 'motivo', 'sem_permissao');
  end if;
  -- dois cliques quase juntos: um espera o outro (não duplica pedido)
  perform pg_advisory_xact_lock(hashtext('reciclar:' || p_campanha));
  update public.discador_reciclagem set status = 'erro', erro = 'A conferência não terminou.', concluido_em = now()
   where campanha = p_campanha and status = 'conferindo' and iniciado_em < now() - interval '20 minutes';
  select * into v_ped from public.discador_reciclagem
   where campanha = p_campanha and status in ('pendente','conferindo') order by pedido_em desc limit 1;
  if found then
    if v_ped.status = 'pendente' and (v_ped.disparado_em is null or v_ped.disparado_em < now() - interval '3 minutes') then
      perform public.discador_reciclar_disparar();
      update public.discador_reciclagem set disparado_em = now() where id = v_ped.id;
    end if;
    return jsonb_build_object('ok', true, 'id', v_ped.id, 'status', v_ped.status);
  end if;
  insert into public.discador_reciclagem (campanha, origem, pedido_por, disparado_em)
       values (p_campanha, 'botao', auth.uid(), now())
    returning * into v_ped;
  perform public.discador_reciclar_disparar();
  return jsonb_build_object('ok', true, 'id', v_ped.id, 'status', v_ped.status);
end $$;

-- Só o robô (Edge ingest-reciclagem, service_role): pega os pedidos pendentes (marca conferindo) e a memória.
create or replace function public.discador_reciclagem_estado() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ped jsonb;
begin
  with p as (
    update public.discador_reciclagem r set status = 'conferindo', iniciado_em = now()
     where r.id in (select q.id from public.discador_reciclagem q where q.status = 'pendente' for update skip locked)
    returning r.id, r.campanha)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'campanha', campanha)), '[]'::jsonb) into v_ped from p;
  return jsonb_build_object(
    'pedidos', v_ped,
    'ativas', coalesce((select jsonb_object_agg(campanha, carga) from public.discador_carga_ativa), '{}'::jsonb));
end $$;

-- Só o robô: grava o resultado de uma campanha. Atualiza a memória (carga ligada vista agora), fecha os pedidos
-- dessa campanha que estavam em conferência e, sem pedido, registra a rodada automática só quando agiu ou deu erro.
create or replace function public.discador_reciclagem_registrar(
  p_campanha text, p_status text, p_carga_ativa text, p_carga_origem text, p_carga_nova text,
  p_contatos int, p_erro text, p_pedidos bigint[]) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_campanha not in ('apex','campinas') then raise exception 'campanha inválida'; end if;
  if nullif(trim(p_carga_ativa), '') is not null then
    insert into public.discador_carga_ativa (campanha, carga, visto_em) values (p_campanha, trim(p_carga_ativa), now())
    on conflict (campanha) do update set carga = excluded.carga, visto_em = excluded.visto_em;
  end if;
  update public.discador_reciclagem
     set status = p_status, carga_origem = p_carga_origem, carga_nova = p_carga_nova, contatos = p_contatos,
         erro = p_erro, concluido_em = now()
   where id = any(coalesce(p_pedidos, '{}')) and campanha = p_campanha and status = 'conferindo';
  get diagnostics n = row_count;
  if n = 0 and p_status in ('gerado','retomado','erro') then
    insert into public.discador_reciclagem (campanha, origem, status, iniciado_em, concluido_em, carga_origem, carga_nova, contatos, erro)
         values (p_campanha, 'auto', p_status, now(), now(), p_carga_origem, p_carga_nova, p_contatos, p_erro);
  end if;
  return n;
end $$;

revoke all on function public.discador_reciclar_disparar(), public.discador_reciclagem_estado(),
  public.discador_reciclagem_registrar(text, text, text, text, text, int, text, bigint[]) from public, anon, authenticated;
grant execute on function public.discador_reciclagem_estado(),
  public.discador_reciclagem_registrar(text, text, text, text, text, int, text, bigint[]) to service_role;
revoke all on function public.discador_reciclar_pedir(text) from public, anon;
grant execute on function public.discador_reciclar_pedir(text) to authenticated;

-- Conferência automática: a cada 15 min das 7h às 20h59 (SP = UTC-3), fora dos minutos do robô das manuais
-- (:02 :17 :32 :47). Nasce DESLIGADA: liga depois do primeiro teste real (cron.alter_job(..., active := true)).
do $cron$
declare v_id bigint;
begin
  select jobid into v_id from cron.job where jobname = 'robo-reciclar-mailing';
  if v_id is null then
    v_id := cron.schedule('robo-reciclar-mailing', '7,22,37,52 10-23 * * *', 'select public.discador_reciclar_disparar()');
    perform cron.alter_job(v_id, active := false);
  end if;
end $cron$;

commit;
