# Saving and restore point internals

Zoidium is an independent external extension layer around CM3. Project files
remain gzip-compressed TAR archives with CM3's `meta`, `project`, and asset
entries. The optional `zoidium.json` entry adds the project name and a size and
full SHA-256 digest for each entry. Existing CM3 asset IDs stay unchanged.
Older Zoidium builds ignore this additional integrity metadata.

Save first waits for bounded object/plugin initialization so it cannot serialize
uninitialized default properties. It then copies attached asset bytes into page
memory, checks local asset references and content IDs, builds the archive, then
decodes and validates the finished Blob through the same validator used by Open.
Font and texture preview decoding is not needed to save their attached bytes.
Saving therefore does not wait for a video export, preview decoder, or another
tab's export-workspace lease. Import and Locate detach files up to 256 MB by
copying their bytes. The asset stays usable while the copy runs, and the copy
replaces the picker file when it finishes. Larger files keep the picker file.
If an attached asset cannot be read during a save, the saver names every
unreadable file in one dialog with **Locate**, **Save without it**, and
**Cancel**. **Save without it** detaches those files and retries the save.
Automatic restore points detach unreadable files without asking and name them
in the notice. The previous file and restore points remain available. A file
that is already missing in the editor (opened without its bytes, shown as
Missing in Assets) does not stop the save, as missing footage does not in After
Effects: its key is recorded in `zoidium.json` `missingAssets`, the reopened
project shows it as missing again, and a notice after the save lists it. A
reference to an asset that is no longer in the project at all (for example an
editor-only selection that outlived its image) is kept as CM3 keeps it and
reported once in the console; it does not block saving or opening, because no
bytes exist to keep. Zoidium does not silently remove missing assets to make a
save succeed.

Browser Save writes only a validated Blob. File System Access uses a writable
stream and aborts a failed write or commit. Download fallback also validates
before starting the download. A failed save leaves the project dirty. Edits or
project replacement during archive construction cancel delivery; an old save
cannot attach its destination handle to a newly opened project.

Each asynchronous archive read, hash, compression, write, and restore-point
transaction has a budget of ten seconds plus one second per 4 MB it handles.
When a step of a save or open that the user started outlives its budget (a
large video on a slow, network or cloud drive), a "Still working" question
offers Keep waiting or Stop; it closes itself when the step finishes
meanwhile, so a valid project never fails on time alone. Automatic backups and
restore points stop at the budget instead of asking. Opening waits for
objects to finish loading as CM3 does. Saving waits for loading objects too;
after ten seconds the user chooses between keeping waiting and saving now, and
automatic backups skip that round instead. The picker waits for the user's
choice. JavaScript timers cannot run while the browser's main thread is blocked
by synchronous work. Archive processing limits uncompressed input to 2 GB, JSON
entries to 512 MB, and entry count to 10,000. Project nesting depth is not
limited.
Inputs above these limits fail explicitly and leave the current project intact.

Open, New, Restore, and plugin disable first store a restore point of the
current project. When that backup fails, for example because browser storage
is full, the user chooses between keeping the current project and continuing
without a backup.

Restore points default to five-minute intervals. Each new point stores one
complete validated archive and its metadata in one IndexedDB transaction. The
writer reads it back, checks its size and full SHA-256 digest, and validates its
archive before rotation. Snapshot IDs are inserted, never overwritten. Older
split records remain readable; their shared asset cleanup scans references and
deletes assets in one transaction spanning both stores.
Backup writes, verification, quota cleanup, and rotation use an origin-wide
writer lock. Browsers without Web Locks use a renewable IndexedDB lease.
Lease ownership is checked inside each mutating transaction; an expired or
replaced lease cannot commit a point or delete retention candidates.

Automatic retention keeps recent points while preserving the newest verified
point for each project and tab owner. Manual points are retained until deleted.
If storage is full, Zoidium removes the oldest extra automatic points and
retries. It preserves the last verified point and reports when space remains
insufficient. Browser storage is local to the application origin and can be
removed by clearing site data. Download important projects separately.

Open and New take a verified restore point before replacing an existing project.
Restore validates its selected point first, then backs up the current project
before loading it. A failure keeps the current project. A structurally readable
archive with unavailable assets offers **Open readable parts**, lists the bad
assets, and keeps their references so they can be attached again. An unreadable
container or project document that is not valid JSON cannot be opened. Error
notifications also offer restore-point recovery.

Two Core files open a damaged project document with the rest intact:

- `project-repair.js` restores the structure of the document after CM3 converts
  its format: the lists, tracks, clips, clip links, and sequence settings of the
  main timeline and of each composition. It stores the removed entries in the
  project field `zoidiumUnreadable`.
- `project-load-guard.js` guards the objects that CM3 creates from the document.
  An object that cannot load becomes an inactive placeholder that saves the data
  it was given. A setting with a value of the wrong type takes its default.

Saving keeps project fields that this build does not know. If the project lists
a newer version of an installed plugin, saving also keeps the unknown settings of
its effects, materials, and 3D objects. The project field `zoidiumNewerPlugins`
records those versions.

Individual and group plugin switches take a verified backup before disabling
plugins. When that backup fails, the switch stays enabled unless the user
chooses to continue without a backup. Plugins used by the
project also refuse disable operations through the plugin manager's usage
locks. Serialized plugin data stays present when its implementation is
unavailable. Zoidium has no in-session plugin upgrade action. An external code
update should be preceded by a downloaded project or verified restore point.

The desktop loader uses this same Open path. Its trusted loopback route checks
regular-file type and size again after opening a file. Renderer reads and
loading have bounded waits and always release the desktop import queue.
