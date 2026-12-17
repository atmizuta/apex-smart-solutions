-- Rollback da §219 (chamados internos). Apaga os chamados registrados.
drop function if exists public.ch_tipo_salvar(jsonb);
drop function if exists public.ch_responder(bigint, text, text);
drop function if exists public.ch_detalhe(bigint);
drop function if exists public.ch_contagem();
drop function if exists public.ch_lista(text);
drop function if exists public.ch_abrir(integer, text, text, jsonb, text);
drop function if exists public.ch_config();
drop function if exists public.ch_pode_ver(bigint);
drop function if exists public.ch_minhas_equipes();
drop table if exists public.chamado_mensagens;
drop table if exists public.chamados;
drop table if exists public.chamado_atendentes;
drop table if exists public.chamado_tipos;
