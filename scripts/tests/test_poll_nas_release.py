"""Release selection and failure interlocks using synthetic GitHub/Docker responses."""
import importlib.util
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

SPEC = importlib.util.spec_from_file_location(
    "poll_release", Path(__file__).resolve().parents[1] / "poll-nas-release.py")
RELEASE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RELEASE)
SHA = "2" * 40
REPO = "jerrygblum/wealthmaster"


def workflow(number=1, environment="production", **overrides):
    return {"run_number": number, "head_sha": SHA, "status": "completed",
            "conclusion": "success", "head_repository": {"full_name": REPO},
            "head_branch": "main" if environment == "production" else "codex/issue-1",
            "event": "push" if environment == "production" else "workflow_dispatch",
            "html_url": "https://github.com/example/actions/runs/1", **overrides}


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.calls = []
        self.configure("production")

    def configure(self, environment):
        self.environment = environment
        (self.directory / ".deployment-environment").write_text(environment)
        (self.directory / ".env").write_text(
            f"WEALTHMASTER_IMAGE_PREFIX=ghcr.io/{REPO}\n"
            "WEALTHMASTER_IMAGE_TAG=sha-" + "1" * 40 + "\n"
            f"WEALTHMASTER_FRONTEND_PORT={'8088' if environment == 'production' else '8089'}\n")
        self.runs = [workflow(environment=environment)]
        self.branch_sha = SHA

    def fetch(self, repository, endpoint, token):
        self.assertEqual(REPO, repository)
        if endpoint.startswith("branches/"):
            return {"commit": {"sha": self.branch_sha}}
        return {"workflow_runs": self.runs}

    def deploy(self, command, **kwargs):
        self.calls.append((command, kwargs))
        self.assertTrue((self.directory / ".release-blocked").exists())
        return SimpleNamespace(returncode=0)

    def poll(self, apply=True, runner=None):
        RELEASE.poll(self.directory, self.environment, REPO, apply=apply,
                     fetch=self.fetch, run=runner or self.deploy)

    def test_pending_or_failed_latest_run_does_not_fall_back_to_old_success(self):
        for status, conclusion in [("in_progress", None), ("completed", "failure")]:
            with self.subTest(status=status):
                self.runs = [workflow(), workflow(2, status=status, conclusion=conclusion)]
                self.poll()
                self.assertEqual([], self.calls)

    def test_environments_reject_other_branches_events_and_forks(self):
        for environment in ("production", "staging"):
            for overrides in ({"event": "pull_request"}, {"head_branch": "untrusted"},
                              {"head_repository": {"full_name": "other/fork"}},
                              {"head_repository": None}):
                self.assertIsNone(RELEASE.candidate(
                    [workflow(environment=environment, **overrides)], environment, REPO))

    def test_changed_branch_and_dry_run_never_deploy(self):
        self.branch_sha = "3" * 40
        self.poll()
        self.branch_sha = SHA
        self.poll(apply=False)
        self.assertEqual([], self.calls)
        self.assertFalse((self.directory / ".release-blocked").exists())

    def test_success_uses_correct_project_and_writes_health_status(self):
        for environment, project in [("production", "wealthmaster"), ("staging", "wealthmaster-staging")]:
            self.configure(environment)
            self.poll()
            command, kwargs = self.calls[-1]
            self.assertEqual("sha-" + SHA, command[2])
            self.assertEqual(project, kwargs["env"]["DEPLOY_COMPOSE_PROJECT"])
            status = json.loads((self.directory / "release-status.json").read_text())
            self.assertEqual("healthy", status["state"])
            self.assertEqual("sha-" + SHA, status["tag"])
            self.assertFalse((self.directory / ".release-blocked").exists())

    def test_failure_blocks_future_attempts_even_for_a_different_release(self):
        with self.assertRaises(RuntimeError):
            self.poll(runner=lambda *a, **k: SimpleNamespace(returncode=1))
        self.assertEqual("failed", json.loads((self.directory / "release-status.json").read_text())["state"])
        self.runs = [workflow(2, head_sha="3" * 40)]
        with self.assertRaisesRegex(ValueError, "blocked"):
            self.poll()
        self.assertEqual([], self.calls)

    def test_interrupted_deployment_keeps_interlock(self):
        def interrupted(*args, **kwargs):
            raise OSError("synthetic interruption")
        with self.assertRaises(OSError):
            self.poll(runner=interrupted)
        with self.assertRaisesRegex(ValueError, "blocked"):
            self.poll()

    def test_environment_marker_and_port_prevent_installation_mixups(self):
        (self.directory / ".deployment-environment").write_text("staging")
        with self.assertRaisesRegex(ValueError, "marker"):
            self.poll()
        self.environment = "staging"
        with self.assertRaisesRegex(ValueError, "port"):
            self.poll()
        self.assertEqual([], self.calls)

    def test_already_deployed_revision_is_a_noop(self):
        path = self.directory / ".env"
        path.write_text(path.read_text().replace("1" * 40, SHA))
        self.poll()
        self.assertEqual([], self.calls)


if __name__ == "__main__":
    unittest.main()
