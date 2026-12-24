# Workflow contract

| Workflow | Purpose |
|---|---|
| `build.yml` | Required `Build` check on pull requests and reusable release build |
| `test.yml` | Required `Test` check on pull requests and reusable release test |
| `release.yml` | Build, test, package, and publish a numbered release after merge to `main` |
| `deploy.yml` | Deploy a release to a selected protected GitHub Environment |

`release.yml` creates pending deployment jobs for `staging`, `preprod`, and `production`. GitHub shows **Review deployments** when those environments have required reviewers. Approving one environment releases only that job.

Each environment must define `APP_URL`. The URL appears on the deployment job after approval. Add `scripts/deploy.sh` to perform the real provider-specific deployment. For this template's workflow test only, set `ALLOW_TEMPLATE_SMOKE_DEPLOY` to `true`. Remove that variable when adopting the template for a real project.

Deployment jobs are skipped until the repository variable `DEPLOY_ENABLED` is `true`.
`pr-policy.yml` checks the PR title and linked Linear key.
