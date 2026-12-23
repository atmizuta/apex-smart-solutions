-- §212 Conferência: Pendências de portabilidade vindas da planilha do BKO. DADOS FICTÍCIOS. Tudo é desfeito no rollback.
-- Rodar com execute_sql (com ok do Rafael) depois da migration 20261215120000: este arquivo inteiro.
begin;
create temp table _quem on commit drop as
select (select id from public.profiles where role = 'admin' order by created_at limit 1) adm;
grant select on _quem to authenticated;

insert into public.producao_pedidos_neo (item_id, numero_pedido, grupo, usuario, etapa, cadastro, atualizacao, quantidade, cliente, cnpj, usuario_id)
values (990000201, '99000201', 'VOZ - Portabilidade', 'Zza', 'PORTABILIDADE EM TRATATIVA (NEOCRM)', now() - interval '3 days', now(), 1, 'Zz Um', '00000000000901', 990001),
       (990000202, '99000202', 'VOZ - Portabilidade', 'Zza', 'PORTABILIDADE EM TRATATIVA (NEOCRM)', now() - interval '2 days', now(), 1, 'Zz Dois', '00000000000902', 990001),
       (990000206, '99000206', 'VOZ - Portabilidade', 'Zza', 'CONCLUIDO (NEOCRM)', now() - interval '2 days', now(), 1, 'Zz Seis', '00000000000906', 990001);
-- planilha: 901 sem resposta, 902 CNPJ diferente, 903 respondeu (não é pendência), 905 já portado (não é pendência), 906 pedido concluído no NEO (§240: não é pendência)
insert into public.bko_planilha_linha (tipo, ordem, cnpj, razao, telefone, status_sms, status) values
  ('portabilidade', 0, '00000000000901', 'Zz Um', '11900000901', 'SEM RESPOSTA DO SMS', null),
  ('portabilidade', 0, '00000000000902', 'Zz Dois', '11900000902', 'SEM RESPOSTA DO SMS', 'CNPJ DIFERENTES'),
  ('portabilidade', 0, '00000000000901', 'Zz Um', '11900000903', 'RESPONDIDO SMS', 'ANDAMENTO'),
  ('portabilidade', 0, '00000000000901', 'Zz Um', '11900000905', 'SEM RESPOSTA DO SMS', 'PORTADO'),
  ('portabilidade', 0, '00000000000906', 'Zz Seis', '11900000906', 'SEM RESPOSTA DO SMS', null);
-- arquivo da Claro: 901 e 903 estão na planilha (planilha manda); 904 só na Claro (continua valendo)
insert into public.pendencias_claro (cnpj, razao_social, msisdn, status_ea, motivo_recusa) values
  ('00000000000901', 'Zz Um', '11900000901', 'Autenticação rejeitada EA', 'SEM RESPOSTA DE SMS'),
  ('00000000000901', 'Zz Um', '11900000903', 'Autenticação rejeitada EA', 'SEM RESPOSTA DE SMS'),
  ('00000000000901', 'Zz Um', '11900000904', 'Autenticação rejeitada EA', 'CPFS DIFERENTES');

select set_config('request.jwt.claims', json_build_object('sub', (select adm from _quem), 'role', 'authenticated')::text, true);
set local role authenticated;
do $$ declare it jsonb; ch text[]; begin
  it := (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(public.pendencias_listar()->'itens') x
          where x->>'tipo' = 'portabilidade' and x->>'cnpj' in ('00000000000901', '00000000000902', '00000000000906'));
  ch := (select array_agg(x->>'chave' order by x->>'chave') from jsonb_array_elements(it) x);
  if ch is distinct from array['p|11900000904|CPFS DIFERENTES|Autenticação rejeitada EA', 'p|planilha|11900000901', 'p|planilha|11900000902']
    then raise exception 'FALHOU: itens %', ch; end if;
  if (select x->>'motivo' from jsonb_array_elements(it) x where x->>'chave' = 'p|planilha|11900000902') <> 'Cnpjs Diferentes' then raise exception 'FALHOU: motivo CNPJ'; end if;
  if (select x->>'motivo' from jsonb_array_elements(it) x where x->>'chave' = 'p|planilha|11900000901') <> 'Sem Resposta De Sms' then raise exception 'FALHOU: motivo SMS'; end if;
  if (select (x->>'dias')::int from jsonb_array_elements(it) x where x->>'chave' = 'p|planilha|11900000901') <> 3 then raise exception 'FALHOU: dias desde o pedido'; end if;
  if (select x->>'detalhe' from jsonb_array_elements(it) x where x->>'chave' = 'p|planilha|11900000901') <> 'Planilha BKO' then raise exception 'FALHOU: detalhe'; end if;
end $$;
reset role;
select 'pendencias_planilha_check OK' as resultado;
rollback;
