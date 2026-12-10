#!/usr/bin/env python3
"""Deploy successful CI releases from a NAS task; stdlib only, no inbound access."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen


def github(repository, endpoint, token=None):
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "wealthmaster-nas"}
    if token:
        headers["Authorization"] = "Bearer " + token
    request = Request(f"https://api.github.com/repos/{repository}/{endpoint}", headers=headers)
    with urlopen(request, timeout=20) as response:
        return json.load(response)


def candidate(runs, environment, repository):
    """Consider the newest eligible run even when it is pending or has failed."""
    event = "push" if environment == "production" else "workflow_dispatch"
    eligible = [run for run in runs
                if run.get("event") == event
                and (run.get("head_repository") or {}).get("full_name", "").lower() == repository.lower()
                and (run.get("head_branch") == "main" if environment == "production"
                     else run.get("head_branch", "").startswith("codex/"))]
    if not eligible:
        return None
    latest = max(eligible, key=lambda run: (run["run_number"], run.get("run_attempt", 1)))
    if latest.get("status") != "completed" or latest.get("conclusion") != "success":
        return None
    if not re.fullmatch(r"[0-9a-f]{40}", latest.get("head_sha", "")):
        raise ValueError("CI returned an invalid revision")
    return latest


def env_values(directory):
    values = {}
    for line in (directory / ".env").read_text().splitlines():
        match = re.match(r"\s*(?:export\s+)?(WEALTHMASTER_[A-Z_]+)\s*=\s*(.*?)\s*$", line)
        if match:
            key, value = match.groups()
            if key in values:
                raise ValueError(f"Duplicate {key} in .env")
            values[key] = value.strip("\"'")
    return values


def write_status(directory, **values):
    values["updated_at"] = datetime.now(timezone.utc).isoformat()
    temporary = directory / ".release-status.tmp"
    temporary.write_text(json.dumps(values, indent=2) + "\n")
    temporary.replace(directory / "release-status.json")


def poll(directory, environment, repository, apply=False, token=None, fetch=github, run=subprocess.run):
    if (directory / ".deployment-environment").read_text().strip() != environment:
        raise ValueError("Deployment directory marker does not match the requested environment")
    if (directory / ".release-blocked").exists():
        raise ValueError("Automatic deployment is blocked after an interrupted/failed update; inspect and recover before removing .release-blocked")
    values = env_values(directory)
    expected_prefix = "ghcr.io/" + repository.lower()
    if values.get("WEALTHMASTER_IMAGE_PREFIX") != expected_prefix:
        raise ValueError("Image prefix must match the polled repository")
    if environment == "staging" and values.get("WEALTHMASTER_FRONTEND_PORT", "8088") == "8088":
        raise ValueError("Staging needs its own frontend port, for example 8089")
    query = {"event": "push" if environment == "production" else "workflow_dispatch", "per_page": 100}
    if environment == "production":
        query["branch"] = "main"
    data = fetch(repository, "actions/workflows/ci.yml/runs?" + urlencode(query), token)
    release = candidate(data["workflow_runs"], environment, repository)
    if release is None:
        print("No completed successful release is ready.")
        return
    branch = fetch(repository, "branches/" + quote(release["head_branch"], safe=""), token)
    if branch["commit"]["sha"] != release["head_sha"]:
        print("Waiting for CI on the current branch revision.")
        return
    tag = "sha-" + release["head_sha"]
    if values.get("WEALTHMASTER_IMAGE_TAG") == tag:
        print(f"Already deployed: {tag}")
        return
    print(f"{environment}: {tag} from {release['html_url']}")
    if not apply:
        print("Dry run; pass --apply to update this installation.")
        return
    # Leave a durable interlock even after power loss; never retry migrations blindly.
    (directory / ".release-blocked").write_text(tag + "\n")
    write_status(directory, environment=environment, tag=tag, state="deploying", run_url=release["html_url"])
    project = "wealthmaster" if environment == "production" else "wealthmaster-staging"
    result = run(["sh", str(directory / "deploy-nas.sh"), tag, str(directory)],
                 env={**os.environ, "DEPLOY_COMPOSE_PROJECT": project}, check=False)
    write_status(directory, environment=environment, tag=tag,
                 state="healthy" if result.returncode == 0 else "failed", run_url=release["html_url"])
    if result.returncode:
        raise RuntimeError("Deployment failed; automatic updates remain blocked pending recovery")
    (directory / ".release-blocked").unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("environment", choices=["production", "staging"])
    parser.add_argument("directory", type=Path)
    parser.add_argument("--repository", default="jerrygblum/wealthmaster")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--token-file", type=Path, help="Optional NAS-only Actions read token for private repositories")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", args.repository):
        parser.error("Invalid repository name")
    os.umask(0o077)
    directory = args.directory.resolve(strict=True)
    lock = directory / ".release-poll.lock"
    try:
        lock.mkdir()
    except FileExistsError:
        parser.exit(1, "Another poll is running, or a stale .release-poll.lock needs inspection.\n")
    try:
        token = args.token_file.read_text().strip() if args.token_file else None
        poll(directory, args.environment, args.repository, args.apply, token)
    except (OSError, ValueError, RuntimeError, KeyError) as error:
        print(f"Release check failed: {error}", file=sys.stderr)
        return 1
    finally:
        lock.rmdir()
    return 0


if __name__ == "__main__":
    sys.exit(main())
