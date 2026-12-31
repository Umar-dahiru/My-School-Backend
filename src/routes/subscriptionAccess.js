import { Router } from 'express';

const router = Router();

// Safe entitlement summary for every authenticated school member. It deliberately
// excludes prices, invoices, bank details and any platform billing controls.
router.get('/access', (req, res) => {
  const access = req.subscription || {};
  res.json({
    state: access.state || 'read_only',
    tierCode: access.tierCode || null,
    tierLevel: access.tierLevel || 0,
    daysLeft: access.daysLeft ?? 0,
    periodEndsAt: access.periodEndsAt || null,
    graceEndsAt: access.graceEndsAt || null,
    readOnlyAt: access.readOnlyAt || null,
    writeAllowed: Boolean(access.writeAllowed),
  });
});

export default router;
