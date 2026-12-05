cask "noteral" do
  version "0.1.3"
  sha256 "d6ff85f5e523266681e206a41fbb264c37783999d4a31830e616a0453860d879"

  url "https://github.com/neurh/Noteral/releases/download/v#{version}/noteral-macos-universal.zip",
      verified: "github.com/neurh/Noteral/"
  name "Noteral"
  desc "Quiet, local-first notes for the desktop"
  homepage "https://github.com/neurh/Noteral"

  depends_on macos: ">= :monterey"

  # Noteral updates itself (Settings › About), so `brew upgrade` leaves it to
  # the app unless run with --greedy.
  auto_updates true

  app "Noteral.app"

  # Release builds are ad-hoc signed, not notarized, so Homebrew's quarantine
  # flag would make Gatekeeper block the app. Clear it on install and drop this
  # block once releases are signed with a Developer ID and notarized.
  postflight do
    system_command "/usr/bin/xattr",
                   args: ["-dr", "com.apple.quarantine", "#{appdir}/Noteral.app"]
  end

  zap trash: [
    "~/Library/Application Support/Noteral",
    "~/Library/Caches/com.noteral.app",
    "~/Library/HTTPStorages/com.noteral.app",
    "~/Library/Preferences/com.noteral.app.plist",
    "~/Library/WebKit/com.noteral.app",
  ]
end