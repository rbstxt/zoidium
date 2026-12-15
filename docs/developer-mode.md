# Developer Mode and local plugins

Developer Mode loads plugin files from your device into Zoidium. It is off by default.

> **Warning:** A loaded plugin runs with full access inside Zoidium and CM3. Zoidium does not sandbox it. A malicious or untrusted plugin can expose your project data and transmit personally identifiable information externally. Use Developer Mode at your own risk. Only load code that you wrote or trust.

## Turn on Developer Mode

1. Open **Plugins** in the sidebar.
2. Open the **Developer Mode** section at the end of the list.
3. Enable the switch.
4. Read the warning, and then click **Turn on**.

## Load a plugin

1. In **Developer Mode**, click **Load plugin file**.
2. Choose a plugin bundle (`.json`) or a script (`.js`).

Zoidium starts the plugin at once. It also keeps a copy in this browser and starts that copy each time you open the editor. The file can be up to 64 MiB.

If a plugin fails, its card shows the error. Other plugins and the editor keep working.

## Change or remove a loaded plugin

Each plugin has its own card. Open the card to see its buttons.

- To stop a plugin, disable its switch. Zoidium keeps the file.
- To load a new version, click **Replace file** and choose the file. The plugin stays enabled.
- To read the same file again, click **Reload from disk**. This button appears only in browsers that let Zoidium remember the file, such as Chrome and Edge.
- To delete the stored copy, click **Remove**. Your original file stays on your device.

You cannot disable or remove a plugin that the open project uses. Remove its content from the project first.

A script without a `deactivate()` function cannot undo its own changes. After you disable, replace, or remove such a script, reload Zoidium.

## Turn off Developer Mode

Disable the **Developer Mode** switch. Zoidium stops the local plugins and does not start them again. The files stay in the list, where you can remove them. When you turn Developer Mode on again, the plugins that were enabled start again.

If the open project uses a plugin, that plugin runs until you reload Zoidium.

## Recover from a broken plugin

Safe mode opens Zoidium without any local plugin.

- In a browser, add `?zoidium-safe-mode=1` to the editor address.
- In the desktop app, quit Zoidium and start it with the `--community-safe-mode` option. On macOS, run `open -a Zoidium --args --community-safe-mode`.

Then open **Plugins**, and disable or remove the broken plugin. To return to normal, open Zoidium without the option.

## Projects that use local plugins

A saved project contains the settings of the plugin's effects and objects. It also contains the plugin's ID, name, author, and version. It does not contain the plugin file. To open the project on another device, load the same plugin there first.

A shader effect from a bundle is the exception. CM3 saves a custom shader inside the project, so the shader code of that effect is part of the project file.

If the plugin is missing or stopped, Zoidium shows a notice and keeps the settings in the project. This applies to the content types that a bundle declares. An effect that a script adds directly to CM3 has no such protection.

**Preview cache** stays off after a local plugin starts, until you reload Zoidium without local plugins.

To write your own plugin, see [Write a local plugin](local-plugins.md).
