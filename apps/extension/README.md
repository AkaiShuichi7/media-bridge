# MediaBridge browser extension

The first version captures a magnet link only after the user clicks a site's
copy action or a magnet link styled as a copy control. It also detects copy
icons placed beside a magnet link in the same download row. It also observes
actual browser copy events and Clipboard API calls, then captures only content
that validates as a magnet link. ClipboardJS/`execCommand` copies and
`data-clipboard-text` controls are supported as well. Other page clicks are ignored. It never
submits a task automatically: open the extension popup,
select a library, then confirm the submission.

Use **取消 (Cancel)** to discard a captured link. Cancelling clears the pending
capture and closes the popup. After a successful submission, the popup shows a
success message for two seconds before closing; a failed submission remains
open with its error message.

## Install for development

```bash
npm ci
npm run build
```

`npm run build` bundles both the popup and the MV3 content scripts (`page-hook.js`
and `capture.js` as self-contained IIFE classic scripts) into `apps/extension/dist`.
Open `chrome://extensions`, enable Developer mode, choose **Load unpacked**,
and select `apps/extension/dist`. The manifest includes a stable development
key, so builds extracted to different folders keep the same extension ID.

Before loading this version, remove every older MediaBridge unpacked extension
from `chrome://extensions`. Keep exactly one enabled copy; otherwise a content
script from one extension and a popup from another use separate storage.

## Configure

1. In the MediaBridge Web UI, create an access token in **系统设置 → 访问令牌**
   (System settings → Access tokens).
2. Open the extension popup and enter the public MediaBridge URL plus that
   `mb_…` token. The browser asks for permission only for that server origin.
3. On a resource site, click its magnet-link copy button. The popup badge
   becomes `1`; on Chrome 127 or later the popup opens automatically. Choose a
   media library and send the task. Older Chrome versions keep the badge as a
   fallback and require opening the popup manually.

If a site uses an unusual copy implementation and no badge appears, open the
popup and choose **读取剪贴板中的磁力链接** (Read magnet link from clipboard).
This reads the clipboard only for that explicit popup click and is the reliable
manual fallback.

After installing or reloading the extension, refresh any resource tab that was
already open so the capture script can be injected.

The extension runs two bundled content scripts on pages (`page-hook.js` in MAIN
world and `capture.js` in the isolated world) to observe clipboard API calls,
`execCommand('copy')`, browser `copy` events, and contextual magnet DOM clicks
(`data-clipboard-text` or adjacent `a[href^="magnet:"]`). When a browser `copy`
event fires, the isolated script asks the background service worker's offscreen
document to read the clipboard once (rate-limited to 500 ms). It only stores
values matching `magnet:?xt=urn:btih:…`; it does not continuously poll the
clipboard and never submits anything without a final user click.

## Packaging

The `extension-package.yml` workflow builds a loadable extension directory and
uploads a ZIP artifact when only `apps/extension` changes. The ZIP root is the
loadable extension itself, so extract it once and select that extracted folder
in `chrome://extensions`. The same build also updates the rolling
`browser-extension` prerelease on GitHub Releases, which is the recommended
download location. This workflow is intentionally independent of the main
Docker image workflow.
