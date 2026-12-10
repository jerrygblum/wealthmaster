# Ticket implementation and release workflow

Status: repository support is prepared; activation on the owner's computer,
GitHub, and NAS is still required. No recurring task or NAS deployment has been
activated by adding these files.

The implementation runs locally using the owner's existing ChatGPT sign-in.
There is no OpenAI API key or API-backed Actions agent. Included plan usage and
GitHub Actions/Packages allowances still apply; this is not unlimited free compute.
The computer must be awake and the desktop app running for local scheduled tasks.

## Daily workflow

1. Create a GitHub issue with **Change request**, acceptance criteria, and owner
   testing steps. Use synthetic examples. The owner adds `codex:ready` to queue it.
2. The local worker claims one ticket, implements on `codex/issue-N`, runs relevant
   checks, and opens a PR. It explicitly dispatches CI for that branch.
3. CI tests the candidate and publishes both `sha-<full SHA>` images. A NAS task
   polls successful dispatches and updates the separate staging installation.
4. The worker checks staging `/version.json` against the PR head and checks
   `/actuator/health`. It mentions the owner in a PR comment with test steps and
   reports the handoff in the scheduled task inbox. Configure GitHub email/web
   notifications for mentions; no separate notification service is required.
5. Test on staging. Request fixes in the PR, or comment `/approve FULL_COMMIT_SHA`
   as `jerrygblum`. The next worker run rechecks the revision, staging health,
   dispatched CI, required PR checks, and mergeability before squash merging.
   Approvals for an older SHA do not authorize later changes.
6. Main CI validates and publishes the merged revision. The production NAS task
   deploys it with a backup and health checks. Merge commits can differ from the
   tested branch SHA; main is built and validated again before production.

Only one candidate uses staging at a time. A working ticket or open `codex/` PR
holds the queue until merged, explicitly abandoned, or recovered. A manual merge
also authorizes production deployment. The agent never approves its own work.

## Activate GitHub access and safeguards

The free GitHub CLI is installed on the development computer. Sign in yourself:

```sh
gh auth login --hostname github.com --git-protocol https --web
gh auth setup-git
gh auth status
```

Enable workflow access if prompted by GitHub CLI; creating a branch PR and
dispatching CI require repository access and Actions write access. Never put a
token in a ticket, this document, or the worker prompt.

Create the labels once:

```sh
gh label create 'codex:ready' --repo jerrygblum/wealthmaster --color 0E8A16 --description 'Owner-reviewed ticket queued for local Codex'
gh label create 'codex:working' --repo jerrygblum/wealthmaster --color FBCA04 --description 'Claimed ticket; holds the single staging slot'
```

Protect `main` in GitHub with a ruleset or branch protection: require a pull
request, successful backend/frontend/browser/deployment/demo checks, up-to-date
checks and resolved review conversations. Disable force pushes and deletions;
apply protections to the owner without an admin bypass. Select the actual check
names shown by a completed CI run, including both browser profiles. Restrict
branch writes to trusted contributors. Keep squash merging enabled.

For this single-owner flow, use the explicit SHA approval comment rather than
requiring a second human review: PRs opened using the owner's local credentials
are authored by the owner, who cannot submit an approving review to their own PR.
The approval-comment gate is enforced by the worker instructions, not by a custom
GitHub required check. A repository administrator can still manually merge; use
the documented owner testing procedure for those merges too.

Merge this setup through a reviewed PR and wait for main CI to succeed before
using the workflow. Dispatch support must be present on GitHub's default branch.

## Prepare isolated staging on the NAS

Existing production: `192.168.0.220`, `/volume2/docker/wealthmaster`.
Staging: `/volume2/docker/wealthmaster-staging`, Compose project
`wealthmaster-staging`, frontend loopback port `8089`. Production keeps project
`wealthmaster` and port `8088`. The separate Compose project gives staging its
own database volume and network. Never reuse the production volume, credentials,
backups, uploaded statements, or MFA encryption values in staging.

No new SSH account for Codex is necessary. The NAS pulls from GitHub using
outbound HTTPS. Set this up yourself through DSM administration or your existing
SSH access. The worker needs HTTP access to staging, not Docker/SSH administration.

1. Confirm the production project's existing name is `wealthmaster` before any
   update. Back up production and validate restoration using the
   [backup runbook](backup-restore.md).
2. Create `/volume2/docker/wealthmaster-staging`. Copy the reviewed
   `docker-compose.prod.yml`, `.env.production.example`, `scripts/deploy-nas.sh`,
   and `scripts/poll-nas-release.py` there. In the existing production directory,
   install the updated Compose file and both scripts as well. Keep these installed
   scripts and directories writable only by the trusted NAS administrator. The
   polling script never downloads and executes new scripts from a branch.
3. Copy `.env.production.example` to staging `.env` and set permissions to `600`.
   Choose an already-published successful main SHA for the initial image tag.
   Use `WEALTHMASTER_FRONTEND_PORT=8089`, new random database/MFA secrets, and
   a separate staging owner login. Keep `prod`, mandatory MFA and secure cookies.
   The staging app is a production-like installation containing synthetic data.
4. Configure a dedicated staging HTTPS hostname/certificate in DSM reverse proxy,
   forwarding to `127.0.0.1:8089`. Make it resolvable and trusted from your Mac;
   restrict staging to the trusted LAN. Do not expose the database/backend ports.
5. Start staging for the first time using the same procedure as
   [first installation](deployment.md#first-installation), but always use the
   staging directory and `-p wealthmaster-staging`:

   ```sh
   cd /volume2/docker/wealthmaster-staging
   sudo docker-compose -p wealthmaster-staging -f docker-compose.prod.yml config --quiet
   sudo docker-compose -p wealthmaster-staging -f docker-compose.prod.yml pull
   sudo docker-compose -p wealthmaster-staging -f docker-compose.prod.yml up -d
   sudo docker-compose -p wealthmaster-staging -f docker-compose.prod.yml ps
   ```

   Substitute `docker compose` if that is the installed command. Sign in over
   staging HTTPS, enroll a separate authenticator and add synthetic test data.
   Remove initial owner credentials after provisioning. Never run automated
   browser suites against this persistent staging database: they expect their
   own disposable test database.
6. Create a file `.deployment-environment` containing just `staging` in the staging
   directory, and one containing `production` in the production directory. These
   operator-owned markers prevent accidentally polling the wrong environment.

An initial staging installation is mandatory: the deployment script updates
existing healthy services and never bootstraps or replaces PostgreSQL volumes.
The production and staging Compose files have the same name but live in different
directories. Never run staging Compose with the production project name.

## Activate NAS release polling

Install/confirm Python 3.9+ on DSM and record its absolute binary path. The poller
uses only the standard library. It needs HTTPS access to GitHub/GHCR and the
existing Docker account's GHCR login if images are private. Public GitHub workflow
metadata requires no token. For a private repo, use `--token-file` with a NAS-only
mode-600 token file with Actions read and repository metadata read access.

Dry-run each environment first from an administrator shell (replace `python3`
with the absolute DSM Python path when scheduling):

```sh
python3 /volume2/docker/wealthmaster/poll-nas-release.py production /volume2/docker/wealthmaster
python3 /volume2/docker/wealthmaster-staging/poll-nas-release.py staging /volume2/docker/wealthmaster-staging
```

It must select the intended SHA, or say no release is ready/already deployed.
Then use DSM **Task Scheduler → Scheduled Task → User-defined script**, running
as the Docker-authorized administrator (often root). Create two tasks every five
minutes with these commands, using the confirmed absolute Python binary path:

```sh
python3 /volume2/docker/wealthmaster/poll-nas-release.py production /volume2/docker/wealthmaster --apply
python3 /volume2/docker/wealthmaster-staging/poll-nas-release.py staging /volume2/docker/wealthmaster-staging --apply
```

Configure DSM task failure notifications and protect their logs. This cadence is
about 24 list requests/hour across both tasks, plus branch checks, on an idle
public installation; shared GitHub rate limits may require a read token or a
slower cadence. No NAS passwords or inbound SSH access are stored in GitHub.

Production accepts only successful `CI` push runs for the current `main` head.
Staging accepts successful `CI` manual dispatches on same-repository `codex/`
branches, selecting the latest candidate run. A pending/failed newest run never
falls back to an older successful candidate. PR events do not publish images.
The selected branch must still point to the validated SHA. Only both image
publishing jobs completing successfully makes the overall CI run successful.

`release-status.json` records the attempted tag, state, timestamp and CI link.
The frontend `/version.json` serves its built commit without caching; check this
and `/actuator/health` to verify the deployed candidate. On deploy failure or
interruption, `.release-blocked` stops all further automatic updates. Diagnose
and recover using the backup runbook, then remove the marker only after verifying
the database and app state. After a power loss, inspect both `.deploy.lock` and
`.release-poll.lock` before removing stale locks. Disable the DSM tasks to pause
deployment. Backups accumulate; monitor free disk space and retain backups
according to the NAS backup policy.

Compose/script changes and new environment variables still require a deliberate
operator update on the NAS. Image deployment does not silently replace local
infrastructure configuration. Review these operational requirements before
approving the PR; disable polling while applying such changes when necessary.

## Activate the local worker

After staging HTTPS is ready, create ignored `.wealthmaster-workflow.json` at
the original repository root with the chosen URL:

```json
{"staging_url": "https://YOUR-STAGING-HOSTNAME"}
```

In the desktop app's Scheduled/Automations view, create a local project task
for Wealthmaster, hourly, using the current default model and a prompt:

> Read .github/codex/ticket-worker.md and follow it to process the Wealthmaster
> queue and existing pull requests. The operator configuration lives at the
> original repository root. Report blockers and ready-for-testing handoffs.

Use the local project as the task's starting directory. The worker creates a
separate Git worktree for each implementation; preserve the original checkout.
Review its permissions during a manual smoke run first: it needs GitHub network
access, Git branch/PR operations, local build tools and access to staging HTTPS.
Do not use an unsandboxed or blanket approval-bypass mode. If a necessary action
is denied, adjust narrowly through the desktop app's supported permission controls.
The IDE extension and this session's available scheduling tools cannot create a
new local scheduled task directly, so this activation step is manual.

Keep the Mac awake and app running. Hourly polling means pickup, notification,
and merging after approval can each wait for the next run. Use **Run now** for a
faster cycle. macOS/app notification permissions and GitHub watch settings control
how handoffs reach you. No queued work should produce public comments.

## First end-to-end validation

Use a small visible UI correction with synthetic acceptance steps. Verify: the
owner's ready label is recognized; one PR is created; both CI profiles pass;
branch dispatch publishes images; staging updates without touching production;
the deployed revision matches; the owner is notified; stale/wrong-user approval
comments do not merge; the exact owner approval merges; main CI publishes; and
production advances with a readable backup and healthy services. Record this
on-device evidence before treating the workflow as operational.

References: [local scheduled tasks](https://learn.chatgpt.com/docs/automations?surface=app),
[protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches),
and [GitHub workflow run API](https://docs.github.com/en/rest/actions/workflow-runs).
