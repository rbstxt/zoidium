# Plugin manager

Open the **Plugins** page in the sidebar to enable or disable Zoidium plugins.

## Enable a plugin

1. Open **Plugins** in the sidebar.
2. Find the plugin or group.
3. Enable the plugin.
4. Add its objects, effects, or materials from the matching picker.

## Disable a plugin

1. Remove project content that requires the plugin.
2. Disable the plugin in **Plugins**.

Disabling stores a restore point of the current project first. When that backup fails, the switch stays enabled unless you choose to continue without a backup. A plugin that the project still uses cannot be disabled until its content is removed. Saved plugin settings stay in the project and return when the plugin is enabled again. There is no in-session plugin upgrade; before updating plugin code outside the session, download the project or keep a verified restore point.

To load your own plugin files, see [Developer Mode and local plugins](developer-mode.md).

Implementation details for contributors: [Plugin manager internals](plugin-manager-internals.md).
