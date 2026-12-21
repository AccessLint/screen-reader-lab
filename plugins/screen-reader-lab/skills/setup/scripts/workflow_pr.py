import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

RELEASE = "https://app.accesslint.com/api/v1/screen-reader-lab"
RUNNER = "AccessLint/screen-reader-lab"
SHARED = ".github/workflows/voiceover-session.yml"
WORKFLOW = ".github/workflows/screen-reader-lab.yml"
BRANCH = "screen-reader-lab/setup"
TITLE = "Set up Screen Reader Lab for GitHub Actions"


class Stop(Exception):
    pass


def github(path, payload=None, missing=False):
    args = ["gh", "api", "--hostname", "github.com", "--method", "POST" if payload else "GET", path]
    if path == "user":
        args.append("--include")
    if payload:
        args += ["--input", "-"]
    environment = {**os.environ, "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1"}
    environment.pop("GH_DEBUG", None)
    result = subprocess.run(args, input=json.dumps(payload) if payload else "", text=True,
                            capture_output=True, timeout=35, env=environment)
    if result.returncode:
        if missing and "(HTTP 404)" in result.stderr:
            return None
        if "(HTTP 403)" in result.stderr:
            raise Stop("GitHub denied access. Check your account, branch rules and workflow permissions.")
        if "(HTTP 401)" in result.stderr:
            raise Stop("Sign in locally with gh auth login --hostname github.com and check your account.")
        raise Stop("GitHub did not confirm the request. Check gh auth status and inspect the repository before retrying.")
    if path == "user":
        headers, separator, body = result.stdout.replace("\r\n", "\n").partition("\n\n")
        if not separator:
            raise Stop("GitHub did not confirm the local account. Check gh auth status.")
        scopes = next((line.partition(":")[2] for line in headers.splitlines()
                       if line.lower().startswith("x-oauth-scopes:")), None)
        return json.loads(body), scopes is None or "workflow" in {item.strip() for item in scopes.split(",")}
    return json.loads(result.stdout)


def release():
    request = Request(RELEASE, headers={
        "User-Agent": "ScreenReaderLab-Setup/1.0 (+https://github.com/AccessLint/screen-reader-lab)",
        "Accept": "application/json",
    })
    try:
        with urlopen(request, timeout=10) as response:
            if response.geturl() != RELEASE:
                raise Stop("Unexpected release redirect. No workflow proposed.")
            sha = json.loads(response.read(4096)).get("workflow_sha")
    except (OSError, ValueError, AttributeError):
        raise Stop("No verified Screen Reader Lab runner release is available. No workflow proposed.") from None
    if not isinstance(sha, str) or not re.fullmatch("[0-9a-f]{40}", sha):
        raise Stop("Missing runner release SHA. No workflow proposed.")
    file = github(f"repos/{RUNNER}/contents/{SHARED}?ref={sha}", missing=True)
    if not file or file.get("path") != SHARED or file.get("type") != "file":
        raise Stop("The released reusable workflow is unavailable. No workflow proposed.")
    return sha


def workflow(sha):
    return f"""name: Screen Reader Lab @ {sha}
on:
  workflow_dispatch:
    inputs:
      request_id:
        description: Screen Reader Lab request ID
        required: true
        type: string
permissions:
  contents: read
  id-token: write
jobs:
  voiceover:
    uses: {RUNNER}/{SHARED}@{sha}
    with:
      request_id: ${{{{ inputs.request_id }}}}
"""


def inspect_repository(name, creating=False):
    if not re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9_.-]+", name) or name.split("/")[1] in (".", ".."):
        raise Stop("Specify the GitHub.com repository as OWNER/REPO.")
    user, workflow_scope = github("user")
    path = f"repos/{name}"
    repo = github(path)
    if repo["full_name"].lower() != name.lower() or repo["archived"] or repo["disabled"]:
        raise Stop("Check the repository name and confirm it is active.")
    if not repo.get("permissions", {}).get("push"):
        raise Stop("The current gh account needs permission to push a setup branch in this repository.")
    base = repo["default_branch"]
    if not base or base == BRANCH:
        raise Stop("This repository needs a default branch distinct from the setup branch.")
    commit = github(f"{path}/commits/{quote(base, safe='')}")
    if github(f"{path}/contents/{WORKFLOW}?ref={commit['sha']}", missing=True) is not None:
        print(f"{repo['full_name']} already has {WORKFLOW} on {base}. Left it unchanged. Check AccessLint readiness.")
        return
    query = urlencode({"head": name.split('/')[0] + ":" + BRANCH, "state": "all"})
    for pr in github(f"{path}/pulls?{query}"):
        if (pr["head"].get("repo") or {}).get("id") == repo["id"]:
            print(f"Existing {pr['state']} setup PR: {pr['html_url']}. No changes made.")
            return
    if github(f"{path}/git/ref/heads/{BRANCH}", missing=True) is not None:
        raise Stop(f"Branch {BRANCH} already exists. Review it before proceeding. No changes made.")
    sha = release()
    content = workflow(sha)
    identity = [user["id"], user["login"], repo["id"], repo["full_name"], base, commit["sha"], content]
    review = hashlib.sha256(json.dumps(identity).encode()).hexdigest()[:20]
    print(f"GitHub.com account {user['login']} | {repo['full_name']} | {BRANCH} → {base} @ {commit['sha']}")
    print(f"Draft PR adding only {WORKFLOW}\n\n{content}")
    print(f"Review the runner at https://github.com/{RUNNER}/blob/{sha}/{SHARED}")
    print("Setup does not launch VoiceOver. Existing repository CI may run on push or PR.")
    print("Future launches may incur macOS Actions charges for the repository owner.")
    if not workflow_scope:
        message = ("Your GitHub CLI login lacks the workflow scope. Review the requested permissions and, "
                   "if you agree, run gh auth refresh --hostname github.com --scopes workflow locally. "
                   "Then preview again. This does not change the Screen Reader Lab App permissions.")
        if creating:
            raise Stop(message)
        print(message)
    return path, base, commit, content, sha, review


def create(path, base, commit, content, sha):
    entry = {"path": WORKFLOW, "mode": "100644", "type": "blob", "content": content}
    tree = github(f"{path}/git/trees", {"base_tree": commit["commit"]["tree"]["sha"], "tree": [entry]})
    child = github(f"{path}/git/commits", {"message": TITLE, "tree": tree["sha"], "parents": [commit["sha"]]})
    github(f"{path}/git/refs", {"ref": "refs/heads/" + BRANCH, "sha": child["sha"]})
    print(f"Created {BRANCH} at {child['sha']}.")
    ref = github(f"{path}/git/ref/heads/{BRANCH}")
    if ref["object"]["sha"] != child["sha"]:
        raise Stop("The setup branch changed. Review it manually. No PR requested.")
    body = (f"Adds a manually dispatched [Screen Reader Lab workflow](https://github.com/{RUNNER}/blob/{sha}/{SHARED}) "
            "for testing approved websites in Safari with VoiceOver. It passes a request ID and uses GitHub OIDC "
            "to connect to AccessLint. No repository secrets are required.\n\n"
            "Merging does not start a session. Each launch uses this repository owner's macOS GitHub Actions "
            "minutes and may incur charges. Review the pinned workflow before merging.")
    pr = github(f"{path}/pulls", {"head": BRANCH, "base": base, "title": TITLE, "body": body, "draft": True})
    if pr["head"]["sha"] != child["sha"] or pr["base"]["ref"] != base or not pr["draft"]:
        raise Stop(f"Review the unexpected PR state at {pr['html_url']}. Do not merge automatically.")
    print(f"Draft PR: {pr['html_url']}")


def main():
    parser = argparse.ArgumentParser(description="Preview a Screen Reader Lab workflow PR using your GitHub CLI account.")
    parser.add_argument("repository", metavar="OWNER/REPO")
    parser.add_argument("--create", metavar="REVIEW_ID")
    args = parser.parse_args()
    plan = inspect_repository(args.repository, creating=bool(args.create))
    if not plan:
        return
    if not args.create:
        print(f"Review ID: {plan[-1]}")
        return
    if args.create != plan[-1]:
        raise Stop("The account, repository, base or workflow differs from the preview. Review it again.")
    create(*plan[:-1])


if __name__ == "__main__":
    try:
        main()
    except Stop as error:
        sys.exit(str(error))
    except FileNotFoundError:
        sys.exit("GitHub CLI is required. Install gh locally and run gh auth login --hostname github.com.")
    except (OSError, subprocess.TimeoutExpired, KeyError, ValueError, TypeError):
        sys.exit("Setup could not be confirmed. Inspect the branch and pull requests before trying again.")
