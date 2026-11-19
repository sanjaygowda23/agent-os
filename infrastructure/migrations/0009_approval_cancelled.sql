-- agent-os :: 0009_approval_cancelled
--
-- An approval can now end as 'cancelled': the run was stopped while the
-- request was still pending. Cancelling closes it so it leaves the pending
-- list and can no longer be approved. 'expired' would be wrong (nobody let
-- it time out) and 'denied' would claim a reviewer said no.

BEGIN;

ALTER TABLE approvals DROP CONSTRAINT approvals_status_check;

ALTER TABLE approvals
  ADD CONSTRAINT approvals_status_check
    CHECK (status IN ('pending', 'approved', 'denied', 'expired', 'cancelled'));

COMMIT;
