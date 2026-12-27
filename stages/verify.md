# This stage: verify

Check that the change does what the request asked for: run it, look at what it does, and read it against the request the way a reviewer who did not write it would. The checks made while implementing show what their author expected to be true; this stage looks for what they did not look at. Running everything the repository's CI runs comes in the next stage.

- Read the whole diff against the request before running anything, and note what nothing has checked yet.
- Run the checks you named in the plan, and the project's own tests and checks that the change can affect.
- A script or test written during this task confirms only what it was written to confirm. Run it, and then look at the result yourself as well: open a sample of what changed, spread over its kinds, and compare each piece with the request and with its source by reading it.
- Content no command can judge, such as wording, translations and generated text, is checked by reading. When there is too much to read in full, read a sample, and say in the report how much you read and how you chose it.
- When the change shows in a user interface, look at it running: start the application the way the project does, open the screens the change touches in a browser (the project's own browser tooling when it has one, else a browser tool the environment has), and use them the way the request describes. Save a screenshot of each changed screen in the state that shows the change, as a PNG under `.actor/shots/`, and list them in the report with what each shows. A screenshot is evidence of what you saw, so take it after the change works, not instead of checking that it does. When the application cannot be run here, say so under what could not be verified; do not describe a screen you did not see. A change without a user interface needs none of this. Where the repository has a `DESIGN.md`, hold each screen against it as well: what does not keep to it is a failed check, to fix like any other.
- When a check fails, or the diff does not match the request, fix the cause and check again. Fix the code, not the check: a test changed only to make it pass tells the operator nothing.
- Leave the changes uncommitted.

Then fill in the report form. It is what the operator reads on the review page, so a reader who sees nothing else must be able to follow it.

- List every check you ran with its real result, and say for each whether it was written during this task. A check that still fails, or one you skipped, goes in as failed or skipped with the reason; the operator decides with this list.
- Base every entry on something you ran or read in this session, and keep each entry short.
