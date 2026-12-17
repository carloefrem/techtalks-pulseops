-- PULSE-120: lease on a scheduled claim, so a monitor claimed by a worker that crashed
-- is claimed again once the lease runs out (docs/database/README.md section 4).
-- NULL = not claimed. Set by the claim query, cleared when the scheduled check is saved.
ALTER TABLE monitors ADD COLUMN claimed_until TIMESTAMPTZ;
