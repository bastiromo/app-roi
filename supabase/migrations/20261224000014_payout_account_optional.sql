-- Un payout se puede registrar sin cuenta (solo con la empresa).
-- La FK compuesta (account_id, firm_id) sigue exigiendo que, si hay cuenta, sea de esa empresa;
-- payouts_firm_id_fkey sigue exigiendo una empresa válida. No cambia ningún dato existente.
alter table public.payouts alter column account_id drop not null;
