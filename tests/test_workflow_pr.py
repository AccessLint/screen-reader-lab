import contextlib
import io
import json
import os
import re
import runpy
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "plugins/screen-reader-lab/skills/setup/scripts/workflow_pr.py"
RELEASE = "https://app.accesslint.com/api/v1/screen-reader-lab"
REUSABLE = "AccessLint/screen-reader-lab/.github/workflows/voiceover-session.yml"
WORKFLOW = ".github/workflows/screen-reader-lab.yml"
REPOSITORY = "customer/private-site"
ROOT = f"repos/{REPOSITORY}"
BRANCH = "screen-reader-lab/setup"
REF = f"{ROOT}/git/ref/heads/{BRANCH}"
PR = f"https://github.com/{REPOSITORY}/pull/22"
SECRET = "private-test-gh-token"


class WorkflowPrTest(unittest.TestCase):
    def setUp(self):
        self.user = {"login": "octocat", "id": 123}
        self.repo = {"full_name": REPOSITORY, "id": 42, "default_branch": "stable", "archived": False,
                     "disabled": False, "permissions": {"push": True}}
        self.base = {"sha": "a" * 40, "commit": {"tree": {"sha": "b" * 40}}}
        self.sha = "c" * 40
        self.child = "d" * 40
        self.published = True
        self.workflow_exists = False
        self.branch = None
        self.head_after_push = self.child
        self.pulls = []
        self.scopes = "repo, workflow"
        self.posts = []
        self.fail = None
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        self.url = stack.enter_context(patch("urllib.request.urlopen"))
        response = self.url.return_value.__enter__.return_value
        response.geturl.return_value = RELEASE
        response.read.side_effect = lambda size: json.dumps({"workflow_sha": self.sha}).encode()[:size]
        stack.enter_context(patch("subprocess.run", side_effect=self.gh))
        stack.enter_context(patch.dict(os.environ, {"GH_TOKEN": SECRET, "GH_DEBUG": "api"}, clear=True))

    def gh(self, args, *, input, env, **kwargs):
        self.assertEqual(args[:5], ["gh", "api", "--hostname", "github.com", "--method"])
        self.assertNotIn("GH_DEBUG", env)
        self.assertNotIn(SECRET, str(args) + input)
        method, path = args[5:7]
        if method == "POST":
            self.assertEqual(args[7:], ["--input", "-"])
            self.posts.append((path, json.loads(input)))
        else:
            self.assertEqual(method, "GET")
            self.assertEqual(input, "")
        if path == self.fail:
            return subprocess.CompletedProcess(args, 1, SECRET, f"{SECRET} (HTTP 403)")
        data = self.reply(method, path)
        if data is None:
            return subprocess.CompletedProcess(args, 1, "", "gh: Not Found (HTTP 404)")
        if path == "user":
            self.assertEqual(args[7:], ["--include"])
            header = f"X-Oauth-Scopes: {self.scopes}\r\n" if self.scopes is not None else ""
            body = f"HTTP/2.0 200 OK\r\n{header}\r\n{json.dumps(data)}"
            return subprocess.CompletedProcess(args, 0, body, "")
        return subprocess.CompletedProcess(args, 0, json.dumps(data), "")

    def reply(self, method, path):
        if path == f"{ROOT}/git/refs" and method == "POST":
            self.branch = self.head_after_push
            return {}
        if path == f"{ROOT}/pulls" and method == "POST":
            return {"html_url": PR, "head": {"sha": self.child}, "base": {"ref": "stable"}, "draft": True}
        if path == REF:
            return {"object": {"sha": self.branch}} if self.branch else None
        if path == f"{ROOT}/contents/{WORKFLOW}?ref={self.base['sha']}":
            return {"type": "file"} if self.workflow_exists else None
        if path.startswith("repos/AccessLint/screen-reader-lab/contents/"):
            self.assertEqual(path, f"repos/AccessLint/screen-reader-lab/contents/.github/workflows/voiceover-session.yml?ref={self.sha}")
            if self.published:
                return {"path": ".github/workflows/voiceover-session.yml", "type": "file"}
            return None
        return {
            "user": self.user,
            ROOT: self.repo,
            f"{ROOT}/commits/stable": self.base,
            f"{ROOT}/pulls?head=customer%3Ascreen-reader-lab%2Fsetup&state=all": self.pulls,
            f"{ROOT}/git/trees": {"sha": "updated-tree"},
            f"{ROOT}/git/commits": {"sha": self.child},
        }[path]

    def run_cli(self, *args, error=None):
        output = io.StringIO()
        with patch.object(sys, "argv", [str(SCRIPT), REPOSITORY, *args]), \
                contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            if error is None:
                runpy.run_path(str(SCRIPT), run_name="__main__")
            else:
                with self.assertRaisesRegex(SystemExit, error) as failure:
                    runpy.run_path(str(SCRIPT), run_name="__main__")
                output.write(str(failure.exception))
        self.assertNotIn(SECRET, output.getvalue())
        return output.getvalue()

    def preview(self):
        output = self.run_cli()
        self.assertEqual(self.posts, [])
        return re.search(r"Review ID: (\w+)", output).group(1)

    def test_preview_uses_only_local_gh_and_an_anonymous_release_lookup(self):
        output = self.run_cli()
        self.assertEqual(self.posts, [])
        self.url.assert_called_once()
        request, = self.url.call_args.args
        self.assertEqual(self.url.call_args.kwargs, {"timeout": 10})
        self.assertEqual(request.full_url, RELEASE)
        self.assertEqual(request.get_method(), "GET")
        self.assertEqual(dict(request.header_items()), {
            "User-agent": "ScreenReaderLab-Setup/1.0 (+https://github.com/AccessLint/screen-reader-lab)",
            "Accept": "application/json",
        })
        for item in ("octocat", REPOSITORY, BRANCH, "stable", WORKFLOW, "Review ID:", "charges",
                     f"uses: {REUSABLE}@{self.sha}", "workflow_dispatch:", "request_id: ${{ inputs.request_id }}",
                     "id-token: write", "contents: read"):
            self.assertIn(item, output)
        for item in ("secrets:", "contents: write", "pull_request:", "push:", "actions/checkout"):
            self.assertNotIn(item, output)

    def test_missing_workflow_scope_warns_at_preview_and_stops_before_any_write(self):
        self.scopes = "repo, read:org"
        self.assertIn("gh auth refresh", self.run_cli())
        self.run_cli("--create", self.preview(), error="lacks the workflow scope")
        self.assertEqual(self.posts, [])

    def test_no_oauth_header_leaves_fine_grained_permissions_to_github(self):
        self.scopes = None
        self.assertIn(PR, self.run_cli("--create", self.preview()))

    def test_approval_adds_only_the_reviewed_file_in_a_draft_pr(self):
        output = self.run_cli("--create", self.preview())
        self.assertIn(PR, output)
        self.assertEqual([path for path, _ in self.posts], [
            f"{ROOT}/git/trees", f"{ROOT}/git/commits", f"{ROOT}/git/refs", f"{ROOT}/pulls"])
        tree, commit, ref, pull = [body for _, body in self.posts]
        self.assertEqual(tree["base_tree"], self.base["commit"]["tree"]["sha"])
        entry, = tree["tree"]
        self.assertEqual(entry["path"], WORKFLOW)
        self.assertIn(f"name: Screen Reader Lab @ {self.sha}\n", entry["content"])
        self.assertIn(entry["content"], output)
        self.assertEqual(commit["parents"], [self.base["sha"]])
        self.assertEqual(commit["tree"], "updated-tree")
        self.assertEqual(ref, {"ref": f"refs/heads/{BRANCH}", "sha": self.child})
        self.assertEqual((pull["head"], pull["base"], pull["draft"]), (BRANCH, "stable", True))

    def test_changed_account_repository_commit_or_release_invalidates_approval(self):
        review = self.preview()
        for obj, key, value in [(self.user, "id", 124), (self.repo, "id", 43), (self.base, "sha", "f" * 40)]:
            with self.subTest(key=key, value=value), patch.dict(obj, {key: value}):
                self.run_cli("--create", review, error="differs from the preview")
        self.sha = "e" * 40
        self.run_cli("--create", review, error="differs from the preview")
        self.assertEqual(self.posts, [])

    def test_never_overwrites_a_workflow_or_existing_setup_branch(self):
        review = self.preview()
        self.workflow_exists = True
        self.assertIn("unchanged", self.run_cli("--create", review))
        self.published = True
        self.workflow_exists = False
        self.branch = self.child
        self.run_cli("--create", review, error="already exists")
        self.assertEqual(self.posts, [])

    def test_never_opens_a_duplicate_or_reopens_a_closed_pr(self):
        review = self.preview()
        for state in ("open", "closed"):
            self.pulls = [{"head": {"repo": {"id": 42}}, "state": state, "html_url": PR}]
            self.assertIn(PR, self.run_cli("--create", review))
        self.assertEqual(self.posts, [])

    def test_changed_branch_after_push_is_never_used_for_a_pr(self):
        self.head_after_push = "9" * 40
        self.run_cli("--create", self.preview(), error="setup branch changed")
        self.assertEqual(self.posts[-1][0], f"{ROOT}/git/refs")
        self.assertNotIn(f"{ROOT}/pulls", [path for path, _ in self.posts])

    def test_release_without_a_published_workflow_is_rejected(self):
        review = self.preview()
        self.published = False
        self.run_cli("--create", review, error="reusable workflow is unavailable")
        self.assertEqual(self.posts, [])

    def test_signed_in_user_errors_do_not_expose_gh_output_or_retry(self):
        review = self.preview()
        self.fail = f"{ROOT}/git/refs"
        self.run_cli("--create", review, error="GitHub denied access")
        self.assertEqual([path for path, _ in self.posts].count(self.fail), 1)
        self.assertNotIn(f"{ROOT}/pulls", [path for path, _ in self.posts])

    def test_unavailable_unpinned_and_redirected_releases_never_write(self):
        for value in (None, "v1", "d" * 39):
            self.sha = value
            self.run_cli("--create", "unverified", error="Missing runner release SHA")
        self.url.return_value.__enter__.return_value.geturl.return_value = "https://example.org/wrong"
        self.run_cli("--create", "unverified", error="Unexpected release redirect")
        self.url.side_effect = OSError(SECRET)
        self.run_cli("--create", "unverified", error="No verified.*release")
        self.assertEqual(self.posts, [])


if __name__ == "__main__":
    unittest.main()
