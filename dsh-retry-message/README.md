# Rerun a message

Adds two actions to your own messages in DSH: **Rerun this message** and **Edit and rerun**.

## Behavior

- **Rerun this message** creates a branch that stops just before that message, opens it, and sends the same text and images again.
- **Edit and rerun** creates the same branch, loads the message text into its composer, re-stages its images, and opens it so you can edit before sending.

The original conversation is never modified: each action branches at the end of the turn before your message, so the original message and its answer stay in place.

## What carries over

- Text: always.
- Images: re-read from the session that owns them.
- File attachments, references, and quotes: not carried; re-add them in the branch.

## Limitations

- Only your own messages, not assistant answers.
- A message in the first turn starts a new session in the same workspace instead of a branch.
- Images whose stored bytes are no longer available are skipped; the rest of the content still goes through.
- Re-staged images can appear a moment after the branch opens.

## Install

Private bundle. Install from **Plugins → Add plugin** with this directory, or:

```text
dsh plugin --profile <profile> add <absolute-path-to-this-directory>
```

## License

MIT