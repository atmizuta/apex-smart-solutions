-- §226.2 (18/12/2026): responder pelo painel, só admin/supervisor. A Edge Function wa-enviar chama estas duas funções
-- com o JWT de quem está no painel (a regra de cargo fica no banco) e manda pela Cloud API com o token do servidor.
-- Janela da Meta: texto livre só até 24 h depois da última mensagem do cliente (qualquer conversa do telefone).

create or replace function public.wa_painel_preparar_envio(p_conversa uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.wa_conversas%rowtype; v_ult timestamptz;
begin
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  select * into c from public.wa_conversas where id = p_conversa;
  if not found then raise exception 'conversa não encontrada' using errcode = 'P0002'; end if;
  select max(m.em) into v_ult from public.wa_mensagens m join public.wa_conversas o on o.id = m.conversa_id
   where o.telefone = c.telefone and m.autor = 'cliente';
  return jsonb_build_object('telefone', c.telefone, 'ultimo_cliente_em', v_ult,
    'janela_ok', v_ult is not null and v_ult > now() - interval '24 hours');
end $$;

-- grava a mensagem enviada como do consultor e silencia o agente por 30 min (mesma regra do eco do celular)
create or replace function public.wa_painel_registrar_envio(p_conversa uuid, p_wamid text, p_texto text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if coalesce(public.get_my_role(), '') not in ('admin', 'supervisor') then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  if coalesce(p_wamid, '') = '' or coalesce(trim(p_texto), '') = '' then raise exception 'entrada inválida' using errcode = '22023'; end if;
  insert into public.wa_mensagens (wamid, conversa_id, autor, formato, texto, em)
  values (p_wamid, p_conversa, 'consultor', 'texto', left(p_texto, 4000), now())
  on conflict (wamid) do nothing;
  update public.wa_conversas set ultimo_consultor_em = now(), atualizada_em = now(),
         silencio_ate = greatest(coalesce(silencio_ate, now()), now() + interval '30 minutes')
   where id = p_conversa;
  if not found then raise exception 'conversa não encontrada' using errcode = 'P0002'; end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.wa_painel_preparar_envio(uuid), public.wa_painel_registrar_envio(uuid, text, text) from public, anon;
grant execute on function public.wa_painel_preparar_envio(uuid), public.wa_painel_registrar_envio(uuid, text, text) to authenticated;
