# Saving and restore points

A failed save keeps your edits in the editor. Edits made while a save is running cancel that save. Projects are limited to 2 GB of uncompressed input (512 MB per JSON entry, 10,000 entries); inputs above these limits fail explicitly and leave the current project intact. If a save or open takes a long time, a "Still working" question offers Keep waiting or Stop. It closes itself when the step finishes, so a valid project never fails on time alone. Automatic backups stop at that point instead of asking.

## Restore points

Zoidium stores restore points automatically every five minutes by default. To change the interval or turn automatic backups off, use **Backup interval** in the **Restore** panel. Manual points are kept until you delete them. Open, New, Restore, and plugin disable store a restore point of the current project first. When that backup fails, for example because browser storage is full, you choose between keeping the current project and continuing without a backup.

Restore checks the selected point first, then backs up the current project before loading it. A failure keeps the current project. If storage is full, Zoidium removes the oldest extra automatic points and keeps the newest one for each project.

## Save reminder

A dot on the Save button shows whether the project is saved to disk: no dot when it is saved, a muted dot when it has never been saved to a file or has unsaved changes, and an accent dot once unsaved changes are older than the configured threshold (10 minutes by default). The Save button tooltip names the state ("Not saved to disk" or "Unsaved · N min").

Automatic restore points stay in the browser; they do not count as a disk save. To turn the reminder off or choose the threshold (5, 10, 20, or 30 minutes), use **Save reminder** in the **Restore** panel.

Restore points live in browser storage, local to the application. Clearing site data can remove them. Download important projects separately.

## Missing assets

A file that is already missing in the editor does not stop the save. Its reference is recorded, the reopened project shows it as missing again, and a notice after the save lists it.

Zoidium copies files up to 256 MB when you import or locate them. After the copy finishes, those bytes remain available when the original file changes on disk. Files larger than 256 MB stay linked to the original file.

If an attached asset cannot be read during a save, Zoidium names it and offers **Locate**, **Save without it**, and **Cancel**. **Save without it** writes the project without those bytes and keeps the asset listed as missing. Locate remains available in Assets. Automatic restore points do not ask. They save without unreadable files and name those files in the notice.

## Open a damaged project

A readable archive with unavailable assets offers **Open readable parts**. It lists the bad assets and keeps their references so they can be attached again.

A project with damaged parts also opens. This applies to the main timeline and to every composition:

- An effect, material, layer, or object that cannot load becomes an inactive placeholder. Its name starts with **Unavailable:**, and saving keeps its data.
- Zoidium replaces a missing list or an unreadable setting with an empty list or the default.
- The notice **Some parts could not be read** names the unavailable parts and counts the repaired entries.

Save the project under a new name to keep the original file. If the archive or the project document inside it cannot be read at all, the open fails and the current project stays. Error notifications also offer restore-point recovery.

## Open a project from a newer version

If a project comes from a newer version of a plugin, the notice **Project from a newer version** names the plugin. Some settings can be missing in the editor. Saving keeps them in the file.

Implementation details for contributors: [Saving and restore point internals](project-saving-internals.md).
