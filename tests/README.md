# tests

Cross-service, end-to-end, and real-data verification suites.

Test tiers are kept strictly separated:
1. **Deterministic offline unit tests** (`services/api/tests/unit`, `apps/web/tests`): no external network or credentials required.
2. **Real-data integration tests** (`services/api/tests/integration`): require genuine `.nc` / COG datasets in `datasets/`.
3. **Live provider smoke tests**: require network access and provider credentials where applicable.
4. **Playwright E2E & latency tests** (`apps/web/e2e`): introduced in Phase 07+.
