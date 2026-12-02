# Branches, versions and releases

## Branches

| Branch | What it is |
|---|---|
| `main` | Development (nightly). Everything new lands here first, by pull request. It should always pass `pytest`, but it isn't what students use. |
| `release` | Production: the version on the school server. It only changes when the teacher asks for a release. |
| feature branches | One per piece of work (for example `level6-navigation` or `fix-board-ties`), branched from `main` and merged back by pull request. |

The `milestone-1-…` to `milestone-7-…` branches are history from the first build. They don't need updating, and can be deleted once `main` has everything.

When merging pull requests into `main` or `release`, use **Create a merge commit** (not squash or rebase), so `release` and `main` keep sharing history and later releases merge cleanly.

## Versions

Versions follow `MAJOR.MINOR.PATCH`:

- **PATCH** (1.0.1): bug fixes only. Nothing a student or the teacher has to learn.
- **MINOR** (1.1.0): new features that keep everything working, such as a new level, a dashboard feature or a new scenario pack.
- **MAJOR** (2.0.0): changes that need the teacher to do something on the server, such as a database change that old backups can't restore into, or a new required setting.

The version lives in `app/__init__.py` as `__version__`. `/healthz` reports it, so `curl https://games.example.co.uk/healthz` shows what the server is running.

## Making a release

Only when the teacher asks. Run the commands from a clean checkout of `main`.

1. **Check `main`.** Run `pytest` and make sure it all passes. The Edge check and the load test are part of that.
2. **Bump the version and changelog** on a branch called `release-prep-X.Y.Z`:
   - Set `__version__` in `app/__init__.py`.
   - Add a `## [X.Y.Z] - YYYY-MM-DD` section at the top of `CHANGELOG.md`: what changed, in words a teacher would use, plus anything the server needs (new settings, backup first, and so on).
   - Open a pull request into `main` and merge it once the teacher agrees.
3. **Update `release`:** open a pull request from `main` into `release`, titled `Release vX.Y.Z`. Merge it with a merge commit once the teacher agrees.
4. **Tag and publish** from the merged `release` branch:

   ```
   git fetch origin
   git tag -a vX.Y.Z origin/release -m "Front Desk vX.Y.Z"
   git push origin vX.Y.Z
   gh release create vX.Y.Z --verify-tag --title "Front Desk vX.Y.Z" --notes-file notes.md
   ```

   Write `notes.md` from the changelog entry, in the scratchpad rather than the repo, and include the upgrade steps.
5. **Deploy:** on the server, follow the README's "Updating" section. The server's checkout follows the `release` branch.

## Fixing something urgent in production

If `main` has moved on with unreleased work, branch from `release` (`hotfix-X.Y.Z`), fix it, bump the PATCH version and changelog, and open a pull request into `release`. Then tag and publish as above, and merge `release` back into `main` so the fix isn't lost.
