# Branches, versions and releases

## Branches

| Branch | What it is |
|---|---|
| `main` | Development (nightly). Everything new lands here first, by pull request. It should always pass `pytest`, but it isn't what students use. |
| `release` | Production: the version on the school server. It only changes when the teacher asks for a release. |
| feature branches | One per piece of work (for example `level6-navigation` or `fix-board-ties`), branched from `main` and merged back by pull request. |

When merging pull requests into `main` or `release`, use **Create a merge commit** (not squash or rebase), so `release` and `main` keep sharing history and later releases merge cleanly.

## Versions

Versions follow `MAJOR.MINOR.PATCH`:

- **PATCH** (1.0.1): bug fixes only. Nothing a student or the teacher has to learn.
- **MINOR** (1.1.0): new features that keep everything working, such as a new level, a dashboard feature or a new scenario pack.
- **MAJOR** (2.0.0): changes that need the teacher to do something on the server, such as a database change that old backups can't restore into, or a new required setting.

The version lives in `app/__init__.py` as `__version__`. `/healthz` reports it, so `curl https://games.example.co.uk/healthz` shows what the server is running.

## Making a release

Only when the teacher asks. Run the commands from a clean checkout of `main`.

1. **Check `main`.** Run `pytest` and make sure it all passes. The Edge check and the load test are part of that. GitHub runs the whole suite too (steps 3 and 4).
2. **Bump the version and changelog** on a branch called `release-prep-X.Y.Z`:
   - Set `__version__` in `app/__init__.py`.
   - Add a `## [X.Y.Z] - YYYY-MM-DD` section at the top of `CHANGELOG.md`: what changed, in words a teacher would use, plus anything the server needs (new settings, backup first, and so on).
   - Open a pull request into `main` and merge it once the teacher agrees.
3. **Update `release`:** open a pull request from `main` into `release`, titled `Release vX.Y.Z`. The **Tests** workflow runs on it; wait for the green tick, then merge it with a merge commit once the teacher agrees.
4. **The release publishes itself.** Merging into `release` runs the **Release** workflow (`.github/workflows/release.yml`). It runs the whole test suite again on the merged code (`.github/workflows/tests.yml`), and only if every test passes does it tag the merge `vX.Y.Z` and publish a GitHub release called "Front Desk vX.Y.Z". Check the run on the repository's Actions tab, then read the release it made.
5. **Deploy:** on the server, follow the README's "Updating" section. The server's checkout follows the `release` branch.

## How the release notes are written

`.github/scripts/release_notes.py` builds the release description from:

1. **The version's `CHANGELOG.md` entry**, word for word, so write that entry for teachers.
2. **The issues fixed since the last release**, grouped by label: `bug` under "Fixed", `enhancement` under "Added and improved", and anything else under "Other issues". An issue counts when a merged pull request closes it. Write `Fixes #12` (or `Closes #12`) in the pull request's description, or link the issue in the pull request's sidebar. Issues closed by hand, without a pull request, aren't listed.
3. **The pull requests merged since the last release.** Pull requests into `release` itself, such as `Release vX.Y.Z`, are left out.
4. The server update steps, and a link comparing this version with the last one.

The workflow **fails and publishes nothing** if:

- any test fails;
- that version is already tagged, because someone forgot to bump `__version__`;
- or `CHANGELOG.md` has no entry for it.

To fix it, bump the version on `main`, merge it into `release` again, or re-run the workflow from the Actions tab (**Run workflow**, branch `release`).

To preview the notes before releasing, run this on a checkout where `__version__` has been bumped but not yet tagged:

```
python .github/scripts/release_notes.py --out notes.md
```

## Fixing something urgent in production

If `main` has moved on with unreleased work, branch from `release` (`hotfix-X.Y.Z`), fix it, bump the PATCH version and changelog, and open a pull request into `release`. Merging it publishes the release as above. Then merge `release` back into `main` so the fix isn't lost.
