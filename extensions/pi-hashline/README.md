# `@hcflabs/pi-hashline`

Edit files by anchor instead of line number. Read, grep, and outline return one 5-letter anchor for each served line. Replace, insert, copy, and move land on exact lines or refuse a stale anchor and return current rows.

![Flow from read rows to an anchored edit, with a stale-anchor refusal path](./docs/hashline-flow.svg)

## Install

```bash
pi install npm:@hcflabs/pi-hashline
```

The extension replaces the built-in `read` and `grep` tools. It turns off the built-in `edit` tool and adds anchored edit and outline tools. Run `read` on any file. Each row must look like `abdef│line text`, where `abdef` is the line anchor.

To return to the built-in tools, run `/hashline off`, or set `enabled` to `false` in the config file.

## Works with

| Package | Relationship | Purpose |
| --- | --- | --- |
| [`@hcflabs/pi-config-store`](https://github.com/hcflabs/pi-harness/tree/main/packages/pi-config-store) | Required | Safe loading and reporting of the package config file. |

## Use

Read a file, then replace one line by its anchor:

```json
{ "remove_from": "abdef", "remove_to": "abdef", "text": "  console.log('hi');" }
```

The result is a post-edit diff. Rows that start with `+` or a space carry live anchors, so the next edit needs no read.

| Surface | Type | Purpose |
| --- | --- | --- |
| `read` | tool | Serve a text file as `anchor│content` rows. Replaces the built-in read tool. |
| `grep` | tool | Search file contents and add anchors to match and context rows. Replaces the built-in grep tool. |
| `outline` | tool | Show declarations and Markdown headings as anchored rows. |
| `replace` | tool | Remove a range of lines and write replacement text. |
| `insert` | tool | Add lines after or before an anchor line. |
| `copy` | tool | Copy an anchored range after or before a destination anchor. |
| `move` | tool | Move an anchored range after or before a destination anchor. |
| `undo_last_change` | tool | Revert the most recent anchored edit on one file. |
| `/hashline` | command | Show or change the enabled state and the diff context. |

Commands are for humans. Tools are for the agent.

### Paths

File paths follow Pi's file tools. A leading `@` and Unicode spaces in a name are literal. Leading and trailing spaces are not trimmed. `read`, `grep`, `outline`, `replace`, `insert`, and `undo_last_change` also try the macOS spellings when the path names no entry. These spellings are a plain space for a Unicode space, decomposed accents, a curly apostrophe, and U+202F before AM or PM. `write` paths are used as written.

A direct call to the disabled `edit` tool returns an error that names `read`, `replace`, and `insert`.

### Replace

`replace` takes `remove_from` and `remove_to` anchors, and one `text` string. Use the same anchor twice for one line. An empty `text` deletes the range. A trailing line break in `text` sets the last written line ending; it does not add a blank line.

The anchors must come from a served row. A `path` argument is optional. When you pass it, it must own the anchors.

### Insert

`insert` takes `anchor`, `direction` (`after` or `before`), and one `text` string. An empty `text` inserts one blank line. The anchor line stays in place. To seed an empty file, read it and use `replace` on the empty-line row.

### Grep

`grep` replaces Pi's grep tool and uses ripgrep. Each match and context row gets an anchor in the form `path:line: anchor│content` or `path-line- anchor│content`. Use that anchor in `replace`, `insert`, `copy`, or `move` without a separate `read`.

### Outline

`outline` returns anchors for declarations and Markdown headings. Use it to find symbols in a large file, then read the body with `read` and an anchor or line offset. The extractor is heuristic for some languages. If no symbol matches, it shows the first 40 lines with anchors.

### Copy and Move

`copy` takes `from`, `to`, `anchor`, and `direction`. It inserts the source range after or before the destination line. The source stays unchanged.

`move` does the same and removes the source range. Source and destination anchors can belong to different files. New lines get new anchors. A cross-file move records one undo record for each file.

### Undo

`undo_last_change` takes `path` and reverts the last anchored replace, insert, copy, or move on that file. The record is single-level and lasts for the session. A successful `write` does not clear the record, but undo refuses when the file changed after the edit.

### Stale anchors

An edit is refused when an anchor is unknown, was never shown, or no longer matches the file on disk. The error carries current anchored rows when the extension can locate them. Use those rows for the retry, or call `read` again.

### Hints

Edits can return `[H_LITERAL_ESCAPE]`, `[H_UNICODE_LOST]`, or `[H_UNICODE_SWAPPED]` hints. They warn when replacement text holds literal `\uXXXX` escapes or drops or changes an invisible or lookalike character. Hints never block the edit. The file keeps the text you sent.

## Flow

Read mints one anchor for each line and serves the rows. The session state keeps the anchors, the served set, and the file content that the model saw.

Replace, insert, copy, and move check anchors against that state. They read the file again inside the file mutation queue. When disk content differs, the extension aligns lines with the served state. Unchanged lines and lines that differ only in leading or trailing spaces keep anchors across external edits and formatter indentation changes. Changed lines get new anchors. A live edit writes the file and returns a post-edit diff.

Read, grep, outline, and a `write` result serve anchored rows. The next edit can use those anchors.

## Config

Package-owned: `~/.pi/agent/config/pi-hashline/config.json`

| Name | Description | Values | Default |
| --- | --- | --- | --- |
| `enabled` | Offer anchored read, grep, outline, edit, copy, move, and undo tools. When false, the built-in read, grep, and edit tools stay active. | boolean | `true` |
| `diffContextLines` | Context lines around a post-edit diff. | integer, 0 to 10 | `1` |

The `/hashline` command writes the file: `/hashline on`, `/hashline off`, and `/hashline diff <0-10>`. An invalid value falls back to its default and the config reporter shows one warning. Fix the file, or run `/hashline` again to replace it.

## State and storage

Anchors, served rows, and undo records live in memory for one session. A new session, a resume, or a reload starts with no records, so earlier anchors are stale. Read the file again after a restart.

The extension writes no generated files. Its only file is the config file.

## Limits and recovery

| Limit | Value |
| --- | --- |
| Read, grep, and outline output | 2000 lines or 50KB, whichever comes first |
| Outline rows | 400 default; `limit` up to 2000 |
| Grep matches | 100 default; `limit` can increase it |
| Single row | 50KB; larger lines show an anchor-keeping marker |
| File size | 100MB and 200,000 lines |
| Undo | One record for each file, session only |

| Code | Meaning | Recovery |
| --- | --- | --- |
| `E_STALE_ANCHOR` | The anchor is unknown, or its line changed on disk. | Use the rows in the error, or read the file. |
| `E_RANGE_STALE` | A boundary anchor was never shown, or the range changed. | Use the rows in the error, or read the file. |
| `E_UNDO_STALE` | The file changed after the edit. | Read the file, then edit again. |
| `E_UNDO_NONE` | The session has no undo record for the file. | Nothing to revert; edit the file again. |
| `E_BAD_SHAPE` | An anchor is malformed, a range spans files, the move destination is inside the source range, or the text has a NUL byte. | Send 5-letter lowercase anchors and text without NUL bytes. |
| `E_FILE_TOO_LARGE` | The file is over 100MB or 200,000 lines. | Use `write` for a full rewrite. |
| `E_BINARY`, `E_UTF16` | The file has NUL bytes or a UTF-16 or UTF-32 byte order mark. | Edit it as UTF-8 first. |
| `E_NOT_FOUND`, `E_IS_DIRECTORY` | The path is missing or is a directory. | Check the path. |
| `E_PATH_MISMATCH` | The `path` argument does not own the anchors. | Remove `path` or pass the owner file. |

A file with mixed line endings is rewritten with its most common ending. A byte order mark is kept.
