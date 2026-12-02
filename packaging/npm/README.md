# noteral-app

Install and open [Noteral](https://github.com/neurh/Noteral), a quiet, local-first notes app for the desktop, from npm.

![Noteral editor](https://raw.githubusercontent.com/neurh/Noteral/main/docs/images/editor.jpg)

## Quick start

```sh
npm install -g noteral-app
noteral
```

Or try it without installing:

```sh
npx noteral-app
```

The package installs the `noteral` command. The command itself is small. The desktop app is downloaded the first time you run it.

## What Noteral is

- **Block editor**: headings, to-dos, quotes, callouts, tables, code, images and links between pages.
- **Nested pages**: a page tree, tabs, split panes and favorites.
- **Databases**: tables, boards, calendars, charts and formulas.
- **AI assistant**: ask about a page, rewrite, summarize, or build widgets and themes.
- **Plugins**: a plugin store and a full SDK.
- **Local-first**: your notes stay on your computer. No account and no sync service.

## How it works

On the first run, `noteral`:

1. downloads the Noteral release that matches this package's version from
   [GitHub Releases](https://github.com/neurh/Noteral/releases),
2. checks it against the release's SHA-256 checksums and refuses to install it if they differ,
3. unpacks it into a cache folder and opens the app.

Later runs open the cached app straight away. The download happens only once per version.

## Commands

```
noteral                  open Noteral
noteral -- <args>        open Noteral and pass <args> to the app
noteral --path           print where the app is installed
noteral --version, -v    print the version
noteral --uninstall      remove the downloaded app (your notes are kept)
noteral --help, -h       show help
```

## Update

```sh
npm install -g noteral-app@latest
```

The next `noteral` downloads the new version and removes the old one from the cache.

## Uninstall

```sh
noteral --uninstall
npm uninstall -g noteral-app
```

This removes the app and the command. It does not delete your notes.

## Requirements

- Node.js 18 or newer
- Windows, macOS or Linux, on x64 or arm64. macOS uses a universal build.

**Linux** also needs GTK 3 and WebKitGTK 4.1. `noteral` tells you if they are missing.

```sh
sudo apt install libgtk-3-0 libwebkit2gtk-4.1-0   # Debian, Ubuntu
sudo dnf install gtk3 webkit2gtk4.1               # Fedora
sudo pacman -S gtk3 webkit2gtk-4.1                # Arch
```

**macOS**: the app is not notarized yet. `noteral` clears the download quarantine flag so it opens without a warning.

## Where the app is stored

| System  | Folder                                  |
| ------- | --------------------------------------- |
| Windows | `%LOCALAPPDATA%\Noteral\npm`            |
| macOS   | `~/Library/Caches/Noteral/npm`          |
| Linux   | `$XDG_CACHE_HOME/noteral/npm` (default `~/.cache/noteral/npm`) |

Set `NOTERAL_CACHE_DIR` to use a different folder.

## Other ways to install

Shell installers and downloadable `.exe`, `.zip`, `.deb`, `.rpm` and `.tar.gz` files are listed in the
[Noteral README](https://github.com/neurh/Noteral#install).

## Links

- [Source and docs](https://github.com/neurh/Noteral)
- [Report a bug](https://github.com/neurh/Noteral/issues)
- [Plugins and SDK](https://github.com/neurh/noteral-plugins)

## License

[MIT](https://github.com/neurh/Noteral/blob/main/LICENSE)
