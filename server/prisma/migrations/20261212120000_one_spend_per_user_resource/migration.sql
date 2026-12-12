-- A user may only be charged once for a given resource.
-- Fail explicitly if historical data already violates this invariant so no
-- transaction is silently discarded or altered during deployment.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM transactions
    WHERE type = 'SPEND'
      AND resource_id IS NOT NULL
    GROUP BY user_id, resource_id
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Cannot add unique download constraint: duplicate SPEND transactions exist for the same user/resource. Review and reconcile these rows first.';
  END IF;
END $$;

CREATE UNIQUE INDEX "transactions_one_spend_per_user_resource"
ON transactions (user_id, resource_id)
WHERE type = 'SPEND' AND resource_id IS NOT NULL;
