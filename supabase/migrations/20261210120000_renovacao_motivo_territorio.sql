-- 10/12/2026: motivo de perda "Território" na Renovação (cliente fora da área atendida pela operação).
-- Troca a trava da lista de motivos; os 7 motivos antigos continuam valendo.
begin;
alter table public.renovacao_carteira drop constraint if exists renovacao_carteira_motivo_perda_check;
alter table public.renovacao_carteira add constraint renovacao_carteira_motivo_perda_check
  check (motivo_perda is null or motivo_perda in ('Preço', 'Foi p/ concorrente', 'Sem interesse', 'Insatisfeito c/ Claro',
    'Empresa fechada/baixada', 'Contato inválido', 'Território', 'Outro'));
commit;
