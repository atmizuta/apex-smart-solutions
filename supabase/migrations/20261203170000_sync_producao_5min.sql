-- §184 parte A (03/12/2026): sincronização da produção a cada 5 min de dia, para o alerta de biometria chegar rápido.
-- A API de carga aceita no máximo 3 execuções a cada 10 min por estrutura (429 LIMITE_API, visto no teste de 03/12:
-- de 3 em 3 min a 4ª chamada é recusada). De 5 em 5 min = 2 por janela de 10 min.
-- Horários em UTC (São Paulo = UTC-3):
--   job 1 '0-35/5,45-55/5 10-22 * * *' -> 07:00 às 19:55 SP. Pula o :40 por causa da sync-exportacao do :41.
--   O relatório das 17h (seção 56, corte 16:59) passa a usar a rodada das 17:00 (termina em ~2 s).
-- Os jobs da noite (sync-producao-20h, janela da noite, madrugada) não mudam.
-- O cron foi trocado no ar em 03/12 17:22 SP (teste aprovado pelo Rafael); esta linha só registra.
select cron.alter_job(job_id := 1, schedule := '0-35/5,45-55/5 10-22 * * *');

-- Botão "Atualizar dashboard agora" (seção 106) removido a pedido do Rafael (03/12): com a sync de 5 em 5 min não sobra
-- vaga no limite da API e a espera máxima já é de 5 min. APLICAR SÓ DEPOIS de publicar o painel sem o botão
-- (o painel antigo ainda chama a função).
drop function if exists public.producao_sync_agora();
delete from public.config where chave = 'producao_sync_agora_em';
