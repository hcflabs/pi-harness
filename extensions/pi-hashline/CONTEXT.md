# Pi Hashline

Pi Hashline adds anchor-addressed file editing to the harness. It replaces Pi's read tool with anchored rows and adds anchor-addressed replace, insert, and undo tools.

## Language

**Anchor**:
A five-letter lowercase address minted for one line that the session served. An anchor resolves to one file and one line, or the edit is refused.
_Avoid_: Hash, token

**Served row**:
An `anchor│content` row that a tool showed to the model. Read, a post-edit diff, a write echo, and a stale-anchor error serve rows. Only served anchors can bound an edit.

**Session state**:
The in-memory record of files, lines, anchors, served anchors, and one undo record for each file. A new session starts with no records.

**Anchored edit**:
A replace or insert request that uses anchors. It checks the anchors against the session state and the file on disk before it writes.

**Stale anchor**:
An anchor that no longer resolves, or a range that no longer matches the served state. A stale anchor is refused with the current anchored rows.

**Undo record**:
The single previous state of one file, saved before an anchored edit writes. It lasts for the session.
_Avoid_: Snapshot, backup

## Relationships

Pi Hashline replaces Pi's `read` tool while it is enabled. The built-in `edit` tool is turned off, because anchored edits replace its whole-line changes. `write` and `bash` stay available.
