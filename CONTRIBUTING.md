# Contributing to Front Desk

How changes get from an idea to the school server. The details are in `docs/development.md` (working on the code) and `docs/releasing.md` (versions and releases).

## Issues

- Report bugs and ideas as GitHub issues. Label them `bug` or `enhancement`: the release notes group issues by those labels ("Fixed" and "Added and improved").
- For a bug, say what you did, what you expected and what happened, with the level and browser if it's in the game.

## Asking Claude

Write `@claude` in an issue, a pull request comment or a review, followed by what you want: thoughts on an issue, a review, or a fix. Claude replies as `claude[bot]`, following `CLAUDE.md`. It runs in GitHub Actions (`.github/workflows/claude.yml`), and only people with write access can start it.

## Making a change

1. **Branch from `main`.** Give the branch a short, clear name, such as `fix-else-if-position` or `dark-mode`.
2. **Work in small, clearly described commits.** Run `pytest` before and after. The full suite takes a few minutes.
3. **Add a line to `CHANGELOG.md`** under `## [Unreleased]`, in words a teacher would understand. Use `### Added`, `### Changed` or `### Fixed`.
4. **Open a pull request into `main`.** The **Tests** workflow runs the whole suite on it; merge once it shows a green tick. If it fixes an issue, write `Fixes #12` (or `Closes #12`) in the description, or link the issue in the pull request's sidebar. That closes the issue when the pull request is merged, and puts it in the next release's notes.
5. **Merge with "Create a merge commit"**, not squash or rebase, so `main` and `release` keep sharing history.

Keep to the rules in `CLAUDE.md`. In short:

- use the generic Cliffside scenario only;
- put validation only in the submit macro;
- use Access naming and exact Access terms;
- write UK English;
- store no personal data;
- use no CDNs;
- never use `eval`.

`tests/test_rules.py` checks some of these.

## Branches

| Branch | What it is |
|---|---|
| `main` | Development (nightly). Every change lands here first, by pull request. |
| `release` | Production: what the school server runs. Only updated for a release. |
| feature branches | One per change, from `main`, merged back by pull request. |

## Releasing

A release is just a merge into `release`. Everything else is automatic.

1. On a branch from `main`, bump `__version__` in `app/__init__.py`. Use PATCH for fixes (1.0.1), MINOR for new features (1.1.0), and MAJOR for anything the server needs doing (2.0.0).
2. In `CHANGELOG.md`, rename `## [Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD` and start a new empty `## [Unreleased]` above it. Merge this into `main`.
3. Open a pull request from `main` into `release`, titled `Release vX.Y.Z`, and merge it with a merge commit.
4. The **Release** workflow runs every test again, then tags `vX.Y.Z` and publishes the GitHub release. The notes contain the changelog entry, the issues fixed and the pull requests merged since the last release. Check the run on the Actions tab.
5. Update the server with the README's **Updating** steps.

If a test fails, the version wasn't bumped, or there's no changelog entry for it, the workflow fails and publishes nothing. Fix it on `main`, then merge into `release` again.

**Urgent fixes:** when `main` has unreleased work you don't want to ship yet, branch from `release` instead, bump the PATCH version, and open the pull request into `release`. Afterwards, merge `release` back into `main`.
