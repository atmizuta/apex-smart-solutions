-- §181: fila 1x/noite (22:50 SP) e lote de 5 em 5 min das 23h às 07h SP (UTC 2-9). A vaga é do banco (consulta_espera_s).
-- Aplicado em produção em 03/12/2026 (jobs 40 e 41).
select cron.schedule('cliente-neo-semear', '50 1 * * *', $job$ select public.cliente_neo_semear(); $job$);
select cron.schedule('cliente-neo-lote', '*/5 2-9 * * *', $job$
  select net.http_post(url := 'https://mdgfboijyqfkggcrhptn.supabase.co/functions/v1/sync-clientes-neo',
    headers := jsonb_build_object('Content-Type','application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_producao_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$job$);
