# This stage: code review

Review the change as if someone else had written it and asked you to approve it. The last stage showed that the change runs; this one asks whether it is right, complete, and no more than the request.

- Read the whole diff against the base, every line, the untracked files with it, next to the request, what the triage found and the plan.
- Look for what the request asked for that is missing or wrong; for cases nothing covers, such as errors, empty or unexpected input and the ends of a range; for changes the request did not ask for; for code that does not follow the repository's conventions; and for security issues, such as unchecked input, secrets in code or logs, and access wider than it has to be.
- For each finding, note where it is, what is wrong, and what it would do.
- Fix the findings whose fix is clear and stays within the request, and run again the checks the fix touches. Leave for the operator the findings that need a judgment: their fix would change what the request means, or could be made in more than one way.
- Where there is more than can be read in this stage, read as far as you can, and say exactly how much you read and how you chose it.
- Leave the changes uncommitted.

Then fill in the report form. The operator reads it last before deciding, so a reader who sees nothing else must know whether the change is ready.
