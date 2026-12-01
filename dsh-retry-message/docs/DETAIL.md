# Rerun a message

Adds two buttons to every message you sent: **Rerun this message** and **Edit and rerun**.

## What each button does

**Rerun this message** — creates a branch that stops just before that message, opens it, and sends the same content again: the same text and the same images. You get a fresh answer to the same question.

**Edit and rerun** — creates the same branch, loads the message text into that branch's composer, re-stages its images as attachments on that composer, and opens it. Edit the text there, then send it yourself.

## Both buttons share one rule

The original conversation is never modified. Each action creates a new branch containing the history up to the end of the turn before your message; that message and its old answer stay behind in the original conversation, so you keep both versions.

## What carries over

- Text: always.
- Images: carried, by re-reading the stored bytes through the session that owns them.
- File attachments, references, and quotes: not carried. Re-add them yourself in the branch.

## Limitations

- Available on your own messages only, not on assistant answers.
- The branch point is the end of the turn before your message, so a message in the first turn starts a new session in the same workspace instead of a branch.
- An image whose stored bytes are no longer available is skipped; the rest of the content still goes through.
- Re-staged images attach after the branch opens, so they can appear a moment after the composer.