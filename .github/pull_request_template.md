## Change summary
<!-- What changed and why? -->

## Validation
- [ ] Relevant GitHub Actions checks pass
- [ ] Frontend and backend changes are compatible (when both are affected)
- [ ] No production secrets, environment files, or database credentials are included
- [ ] No production database migration or seed was run as part of CI

## Database safety
- [ ] Testing changes use testing-only environment variables and database
- [ ] Production database configuration remains separate and unchanged
- [ ] Any migration has been reviewed for backward compatibility and a rollback plan

## Release and rollback
- [ ] This change is safe to promote from testing to main
- [ ] If a regression is found after merge, create a revert commit/PR using Git revert; do not reset or force-push shared branches
- [ ] If the faulty change reached production, prepare and review a revert on main as well
