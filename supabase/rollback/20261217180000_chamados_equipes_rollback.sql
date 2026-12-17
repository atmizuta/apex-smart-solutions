-- Rollback da §221 (volta à §219: equipes fixas, origem/destino escolhidos por quem abre).
-- Só funciona se nenhum chamado/tipo usar equipe criada depois (as FKs caem e os checks antigos voltam).
drop function if exists public.ch_equipe_salvar(jsonb);
drop function if exists public.ch_abrir(integer, jsonb, text);
alter table public.chamados drop constraint if exists chamados_origem_fk;
alter table public.chamados drop constraint if exists chamados_destino_fk;
alter table public.chamado_atendentes drop constraint if exists chamado_atendentes_equipe_fk;
alter table public.chamado_tipos drop constraint if exists chamado_tipos_destino_fk;
alter table public.chamado_tipos rename column destino to equipe_padrao;
alter table public.chamado_tipos alter column equipe_padrao drop not null;
update public.chamado_tipos set equipe_padrao = 'bko' where equipe_padrao = 'posvenda';
insert into public.chamado_atendentes (profile_id, equipe)
select g.profile_id, e.equipe from public.chamado_gerais g cross join (values ('vendas'), ('bko'), ('renovacao'), ('supervisao')) e(equipe) on conflict do nothing;
drop function if exists public.ch_minha_equipe();
drop table if exists public.chamado_gerais;
drop table if exists public.chamado_equipes;
-- depois: reaplicar as funções ch_minhas_equipes, ch_config, ch_abrir(5 args) e ch_tipo_salvar de 20261217120000_chamados_internos.sql
