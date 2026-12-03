"""Write the notes for a GitHub release of Front Desk.

Run by .github/workflows/release.yml whenever something is merged into the
`release` branch, and can be run by hand to preview the notes:

    python .github/scripts/release_notes.py --out notes.md

It reads the version from app/__init__.py and that version's CHANGELOG.md entry,
then asks GitHub (with the `gh` command) which pull requests went in since the
previous release and which issues they fixed ("Fixes #12" in a pull request's
description, or an issue linked in its sidebar).

It prints `version=X.Y.Z` and `tag=vX.Y.Z` lines for the workflow, and exits with
an error if that version has already been released or has no changelog entry.
Only the standard library is used, so the workflow needs nothing installed.
"""

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# Issue labels, and the heading their issues go under. Anything else goes under "Other issues".
ISSUE_GROUPS = [
    ("bug", "Fixed"),
    ("enhancement", "Added and improved"),
]


# ---------- Reading the repo ----------


def read_version(root=ROOT):
    """The `__version__` in app/__init__.py, such as "1.0.1"."""
    text = (root / "app" / "__init__.py").read_text(encoding="utf-8")
    match = re.search(r'^__version__\s*=\s*"(\d+\.\d+\.\d+)"', text, re.M)
    if not match:
        raise SystemExit("Couldn't find __version__ in app/__init__.py.")
    return match.group(1)


def changelog_section(changelog, version):
    """The text of CHANGELOG.md's `## [version]` entry, without its heading, or None."""
    pattern = rf"^## \[{re.escape(version)}\][^\n]*\n(.*?)(?=^## \[|\Z)"
    match = re.search(pattern, changelog, re.M | re.S)
    return match.group(1).strip() if match else None


def version_key(tag):
    """("v1.10.0" -> (1, 10, 0)) so versions sort as numbers, not text. None if it isn't a version tag."""
    match = re.fullmatch(r"v(\d+)\.(\d+)\.(\d+)", tag)
    return tuple(int(part) for part in match.groups()) if match else None


def previous_tag(tags, version):
    """The newest version tag older than `version`, or None for the first release."""
    current = version_key("v" + version)
    older = [tag for tag in tags if version_key(tag) and version_key(tag) < current]
    return max(older, key=version_key) if older else None


# ---------- Writing the notes ----------


def group_issues(issues):
    """Split issues into [(heading, [issue, ...]), ...] by label, keeping only headings that have issues."""
    groups = {heading: [] for _, heading in ISSUE_GROUPS}
    other = []
    for issue in sorted(issues, key=lambda item: item["number"]):
        labels = {label.lower() for label in issue.get("labels", [])}
        heading = next((heading for label, heading in ISSUE_GROUPS if label in labels), None)
        (groups[heading] if heading else other).append(issue)
    result = [(heading, groups[heading]) for _, heading in ISSUE_GROUPS if groups[heading]]
    if other:
        result.append(("Other issues", other))
    return result


def format_notes(version, section, issues, pulls, previous, repo):
    """The release description, in Markdown."""
    lines = [section.strip(), ""] if section else []

    if issues:
        lines += ["## Issues closed in this release", ""]
        for heading, group in group_issues(issues):
            lines += [f"### {heading}", ""]
            for issue in group:
                fixed_by = ", ".join(f"#{number}" for number in issue.get("fixedBy", []))
                suffix = f" (fixed in {fixed_by})" if fixed_by else ""
                lines.append(f"- {issue['title']} (#{issue['number']}){suffix}")
            lines.append("")

    if pulls:
        lines += ["## Pull requests", ""]
        for pull in sorted(pulls, key=lambda item: item["number"]):
            lines.append(f"- {pull['title']} (#{pull['number']})")
        lines.append("")

    lines += [
        "## Updating the server",
        "",
        "Follow the README's **Updating** section: back up, `git pull`, then "
        "`docker compose up -d --build`. Afterwards `/healthz` reports "
        f'`"version": "{version}"`.',
        "",
    ]
    if previous:
        lines.append(f"**All changes:** https://github.com/{repo}/compare/{previous}...v{version}")
    return "\n".join(lines).rstrip() + "\n"


# ---------- Asking GitHub ----------


def run(*args):
    """Run a command and return what it prints. If it fails, stop and show its error."""
    result = subprocess.run(args, capture_output=True, text=True, encoding="utf-8")
    if result.returncode != 0:
        raise SystemExit(f"{' '.join(args[:3])} failed:\n{result.stderr.strip()}")
    return result.stdout


def gh_json(*args):
    return json.loads(run("gh", *args) or "null")


def local_tags():
    return run("git", "tag", "--list", "v*").split()


def commits_since(previous, head):
    """Every commit on `head` since `previous` (or all of them for the first release)."""
    span = f"{previous}..{head}" if previous else head
    return run("git", "rev-list", span).split()


def already_released(sha, previous):
    """True if commit `sha` was already part of the `previous` release."""
    if not previous:
        return False
    result = subprocess.run(["git", "merge-base", "--is-ancestor", sha, previous], capture_output=True)
    return result.returncode == 0


def merged_pulls(repo):
    """Every merged pull request, newest first."""
    fields = "number,title,baseRefName,headRefOid,mergeCommit"
    return gh_json("pr", "list", "--repo", repo, "--state", "merged", "--limit", "1000", "--json", fields) or []


def pulls_in_release(pulls, shas, previous, release_branch, is_released=already_released):
    """The pull requests that went into this release.

    A pull request counts when its merge commit is one of this release's commits
    (`shas`), it wasn't into `release` itself, and its work wasn't already in the
    previous release. Matching on the merge commit also catches a pull request
    that GitHub marked merged because another one brought its commits in.
    """
    in_release = set(shas)
    found = []
    for pull in pulls:
        merge = (pull.get("mergeCommit") or {}).get("oid")
        if merge not in in_release or pull["baseRefName"] == release_branch:
            continue
        if is_released(pull["headRefOid"], previous):
            continue
        found.append({"number": pull["number"], "title": pull["title"]})
    return found


CLOSING_ISSUES_QUERY = """
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      closingIssuesReferences(first: 50) {
        nodes { number title labels(first: 20) { nodes { name } } }
      }
    }
  }
}
"""


def issues_fixed_by(repo, pulls):
    """The issues those pull requests closed, each with the pull requests that fixed it."""
    owner, name = repo.split("/")
    issues = {}
    for pull in pulls:
        data = gh_json(
            "api", "graphql",
            "-f", f"query={CLOSING_ISSUES_QUERY}",
            "-f", f"owner={owner}", "-f", f"name={name}", "-F", f"number={pull['number']}",
        )
        nodes = data["data"]["repository"]["pullRequest"]["closingIssuesReferences"]["nodes"]
        for node in nodes:
            issue = issues.setdefault(node["number"], {
                "number": node["number"],
                "title": node["title"],
                "labels": [label["name"] for label in node["labels"]["nodes"]],
                "fixedBy": [],
            })
            issue["fixedBy"].append(pull["number"])
    return list(issues.values())


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", default="release-notes.md", help="where to write the notes")
    parser.add_argument("--repo", help="owner/name (default: this checkout's GitHub repository)")
    parser.add_argument("--head", default="HEAD", help="the commit being released")
    parser.add_argument("--release-branch", default="release")
    args = parser.parse_args(argv)

    version = read_version()
    tag = f"v{version}"
    tags = local_tags()
    if tag in tags:
        raise SystemExit(
            f"{tag} has already been released. Bump __version__ in app/__init__.py "
            "and add a CHANGELOG.md entry before merging into release (docs/releasing.md)."
        )

    section = changelog_section((ROOT / "CHANGELOG.md").read_text(encoding="utf-8"), version)
    if not section:
        raise SystemExit(f"CHANGELOG.md has no '## [{version}]' entry.")

    repo = args.repo or gh_json("repo", "view", "--json", "nameWithOwner")["nameWithOwner"]
    previous = previous_tag(tags, version)
    shas = commits_since(previous, args.head)
    pulls = pulls_in_release(merged_pulls(repo), shas, previous, args.release_branch)
    issues = issues_fixed_by(repo, pulls)

    Path(args.out).write_text(format_notes(version, section, issues, pulls, previous, repo), encoding="utf-8")
    print(f"version={version}")
    print(f"tag={tag}")
    print(f"previous={previous or ''}")
    print(f"Wrote {args.out}: {len(pulls)} pull requests, {len(issues)} issues.", file=sys.stderr)


if __name__ == "__main__":
    main()
