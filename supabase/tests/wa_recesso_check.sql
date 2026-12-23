-- §243: confere o recesso com a config do ar. Só leitura.
do $$
declare q timestamptz; begin
  if public.wa_no_expediente_em('2026-12-23 11:30-03') is not true then raise exception 'FALHOU 1: 23/12 11h30 ainda é expediente'; end if;
  foreach q in array array['2026-12-23 12:00-03', '2026-12-24 10:00-03', '2026-12-28 15:00-03', '2027-01-03 23:59-03']::timestamptz[] loop
    if public.wa_no_expediente_em(q) then raise exception 'FALHOU 2: % devia ser recesso', q; end if;
    if public.wa_proximo_expediente(q) <> '2027-01-04 08:30-03' then raise exception 'FALHOU 3: % -> %', q, public.wa_proximo_expediente(q); end if;
  end loop;
  if public.wa_no_expediente_em('2027-01-04 07:00-03') or not public.wa_no_expediente_em('2027-01-04 09:00-03') then raise exception 'FALHOU 4: volta em 04/01'; end if;
  if public.wa_em_recesso('2027-01-04 00:00-03') or public.wa_proximo_expediente('2027-01-04 20:00-03') <> '2027-01-05 08:30-03' then raise exception 'FALHOU 5: depois do recesso'; end if;
  if public.wa_quando_texto('2027-01-04 08:30-03', '2026-12-23 12:00-03') <> 'segunda-feira, 04/01, a partir das 8h30' then raise exception 'FALHOU 6: %', public.wa_quando_texto('2027-01-04 08:30-03', '2026-12-23 12:00-03'); end if;
  if public.wa_quando_texto('2027-01-11 08:30-03', '2027-01-08 20:00-03') <> 'segunda-feira a partir das 8h30' then raise exception 'FALHOU 7: fim de semana comum'; end if;
  if public.wa_fim_do_silencio('2026-12-24 22:00-03') <> '2026-12-25 08:00-03' or public.wa_fim_do_silencio('2026-12-25 03:00-03') <> '2026-12-25 08:00-03'
    then raise exception 'FALHOU 8: silêncio até a manhã'; end if;
  raise notice 'OK: recesso conferido';
end $$;
select 'OK: recesso conferido' resultado;
