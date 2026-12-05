<p align="center">
  <img src="docs/images/logo.png" width="96" height="96" alt="">
</p>

<h1 align="center">Noteral</h1>

<p align="center">
  A quiet, local-first notes app for the desktop.<br>
  Pages, databases, an AI assistant and plugins in one window, with every note kept on your own computer.
</p>

<p align="center">
  <a href="https://github.com/neurh/Noteral/releases/latest"><img src="https://img.shields.io/github/v/release/neurh/Noteral?label=release&color=b5523b" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-6b6157" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/platforms-macOS%20·%20Windows%20·%20Linux-6b6157" alt="macOS, Windows and Linux">
</p>

<p align="center">
  <a href="#install"><b>Install</b></a> ·
  <a href="#features">Features</a> ·
  <a href="#your-data">Your data</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="https://github.com/neurh/noteral-plugins">Plugins</a>
</p>

![A page in Noteral: a cover photo, a callout, to-dos and a link to a database, with the page tree on the left and the outline on the right](docs/images/editor.jpg)

## Features

- **Block editor.** Headings, to-dos, quotes, callouts, tables, code, images and links
  between pages, with backlinks. Type `/` for every block.
- **Pages your way.** A nested page tree, tabs, split panes, favorites and a daily note.
  `Ctrl/⌘ K` searches every page and runs every command.
- **Databases.** Table, board, gallery, list, calendar, chart and graph views over the
  same rows, with formulas, relations, rollups, filters, sorts and totals.
- **AI assistant.** Ask about a page, summarize, rewrite, translate, or have it build
  widgets, themes and plugins. Bring your own key (Anthropic, OpenAI, Gemini, OpenRouter
  and more) or run a model locally with Ollama or LM Studio.
- **Plugins.** A plugin store and a full SDK. Every plugin runs in a sandbox with only
  the permissions you approve.
- **Graph view.** See how your pages link to each other.
- **Built-in browser.** Read the web beside your notes and clip a page into a note.
- **Light and dark.** Follows your system, or pick one. Themes and fonts are yours to change.
- **Local-first.** No account, no cloud and no sync service. See [Your data](#your-data).

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/database.jpg" alt="A planting schedule database shown as a board grouped by status">
      <p align="center"><b>Boards</b> group rows by status, select or any other property.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/table.jpg" alt="The same database as a table with dates, numbers and an average and sum in the footer">
      <p align="center"><b>Tables</b> with typed columns and footer totals.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/assistant.jpg" alt="The assistant menu open over a page: summarize, rewrite, translate, build a widget, restyle the app">
      <p align="center"><b>The assistant</b> works on the open page, or on the app itself.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/plugins.jpg" alt="A garden layout drawn with the Excalidraw plugin, open as a page">
      <p align="center"><b>Plugins</b> add new kinds of pages, like this Excalidraw drawing.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/graph.jpg" alt="The graph view: pages as dots, links as lines, with the most linked pages listed">
      <p align="center"><b>The graph</b> shows which pages link where.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/editor-dark.jpg" alt="A weekly review page in the dark theme">
      <p align="center"><b>Dark theme</b>, with the same layout and fonts.</p>
    </td>
  </tr>
</table>

## Install

**macOS and Linux**

```sh
curl -fsSL https://github.com/neurh/Noteral/releases/latest/download/install.sh | sh
```

**Windows** (PowerShell)

```powershell
irm https://github.com/neurh/Noteral/releases/latest/download/install.ps1 | iex
```

**Homebrew** (macOS)

```sh
brew tap neurh/Noteral https://github.com/neurh/Noteral
brew install --cask noteral
```

The tap needs the URL because this repo is not named `homebrew-*`. The cask lives in
[`Casks/noteral.rb`](Casks/noteral.rb) and the release workflow keeps it current.

**npm** (any system with Node.js 18+)

```sh
npm install -g noteral-app
noteral
```

**Download a file.** [Releases](https://github.com/neurh/Noteral/releases) has a setup
`.exe` for Windows, a `.zip` for macOS, and an `.AppImage`, `.deb`, `.rpm` or `.tar.gz`
for Linux (amd64 and arm64). The install scripts pick the right one for your system and
check its checksum.

- **Linux** needs GTK 3 and WebKitGTK 4.1. The script installs them if they are missing;
  the AppImage brings its own.
- **macOS:** the app is not notarized yet. The script and the Homebrew cask clear the
  download quarantine. If you download the `.zip` yourself, right-click Noteral.app and
  choose Open the first time.
- **Uninstall:** run the same command with `--uninstall` (`| sh -s -- --uninstall`), or on
  Windows remove Noteral in Settings > Apps. Your notes are kept.

### Updates

Noteral checks for a new release shortly after launch and twice a day, and tells you when
one is ready. Install it from **Settings › About**: it downloads, checks the checksum, saves
every page and restarts into the new version. You can turn the check off there.

Some copies can't replace themselves: npm installs, `.deb` and `.rpm` packages, the
AppImage, and an app run from a disk image. For those the update card tells you what to do
instead, such as `npm install -g noteral-app@latest`.

## Your data

Everything lives in one folder on your computer:

| System  | Folder                                           |
| ------- | ------------------------------------------------ |
| macOS   | `~/Library/Application Support/Noteral`          |
| Windows | `%LOCALAPPDATA%\Noteral`                         |
| Linux   | `$XDG_DATA_HOME/noteral` or `~/.local/share/noteral` |

- Notes are stored in SQLite databases, one per workspace, with uploads beside them.
- A backup is made every day and the last seven days are kept. Every page also keeps its
  own history.
- Export any page, or a whole workspace, as Markdown.
- Run with `--data-dir <path>` (or set `NOTERAL_DATA_DIR`) to keep your notes somewhere else,
  such as a synced folder or a USB drive.

Noteral has no server. It goes online to check for updates, to load the plugin store, for
pages you open in its browser, and to reach the AI provider you connect, if any. Assistant
keys stay on this computer.

## Build from source

You need Go, Node.js and the [Wails 3](https://v3.wails.io) CLI.

```sh
cd frontend && npm install && cd ..
task dev       # development mode
task build     # desktop build in bin/
```

## Plugins

Plugins are built with the SDK. The SDK, its docs, examples and the community plugin
registry live in [neurh/noteral-plugins](https://github.com/neurh/noteral-plugins). To
publish one, see [Publishing](docs/plugins/publishing.md).

## Docs

- [Architecture](docs/ARCHITECTURE.md)
- [Databases](docs/databases.md)
- [Assistant](docs/assistant.md)
- [Plugin SDK](docs/PLUGIN_SDK.md)
- [Testing](docs/TESTING.md)

## License

[MIT](LICENSE)
