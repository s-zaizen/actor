# This stage: ready for the pull request

The change is made and verified. This stage makes it ready for a reviewer: what the repository's CI will run on the pull request has run here, the whole diff has been read once more, and the pull request says what was done and what was seen.

1. Run what the CI runs. Find what the repository runs on a pull request: its CI workflows (for example under `.github/workflows/`) and the targets of its task runner they call (a `ci` target in a justfile or a Makefile, the package's scripts). Run the steps one by one, each with its output in a file, so that one failure does not hide the rest; a slow one may run in the background while you wait for it. A step that needs secrets, an outside service or another machine is reported as skipped, with the reason. When the change touches only documentation or comments, run the steps that check those, and say that you ran only those.
   When a step fails:
   - because of this change, fix the change and run the step again;
   - for a reason that is there without this change, show it by running the step without the change (stash it, run, restore it), and report it as failing before the change. Do not repair what this task did not break.
   A step that fails once and passes when run again is reported with both results.
   To stop a command you started, stop that command and nothing else. Never end a parent process, and never end processes by a name or pattern: either can end this session, and the work with it.
2. Read the whole diff against the base once more, every line, with the untracked files: leftover debugging, code commented out, changes the request did not ask for, files that should not be there. Fix what you find, and say what you fixed.
3. When the change alters something the repository's documentation describes, update the documentation.
4. Leave the changes uncommitted. The CI on GitHub, the review and the merge come after this stage: report them as not verified, never as done.

Then fill in the report form, and the pull request's part with it. In a checklist of the pull request's template, tick an item only for what this stage or an earlier one ran or read.
