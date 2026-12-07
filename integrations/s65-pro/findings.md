# S65 Pro integration findings

Updated December 6, 2026.

## App scope

The stand-alone app runs on the pen. It takes a scan, shows the recognized word, and lets the user edit, retry, cancel, or choose **Save to MyVocab**. That explicit confirmation triggers the API requests to the Pi. MyVocab is the server and data store. The pen does not need a browser or the MyVocab web interface. The reported LAN address can be used as a configurable API base URL once pen-to-Pi connectivity is verified.

## USB and firmware

| Check | Result |
| --- | --- |
| USB identity | Windows reported `USB\VID_1782&PID_4001` as a started Windows Portable Device using `wpdmtp.inf`. USB instance identifiers are omitted. |
| Debug transport | `adb devices -l` using Platform Tools 37.0.1 returned an empty device list. Windows showed the MTP device and associated interfaces without an identifiable ADB interface. |
| MTP storage | Windows Shell listed `MTP USB Device`. Child traversal stalled in this session. The root inventory and `ocr.pgm` content are based on the owner's observations. |
| Firmware | The owner reports JXW branding. The OEM catalog lists Android for this model. The Android version, exact chipset, and firmware build of this unit remain unverified. |
| Installation | No working installer path has been identified. Android's standard routes are authorized ADB or an accessible package installer. MTP is a file transfer interface. The presence of an APK file in shared storage alone does not launch installation. |

The reported MTP root contains `Android/`, `Download/`, `ocr/`, `iflytek/`, `AIUI/`, `aoe/`, `msc/`, `文本摘抄/`, `ocr.pgm`, `iflytekitrans10.io-tracer.log`, and `iport_log.txt`. The owner reports that `ocr/` is empty and that `ocr.pgm` contains an image captured by the scanner. The image is a candidate input to a separate OCR engine if it consistently updates, remains readable to a third-party app, and can be accessed in a usable scan workflow. Stock recognized text would avoid a second OCR pass. The logs and stock Android components remain uninspected.

## OCR and simultaneous transmission

The S65 Pro manual describes Scanning Simultaneous Transmission to another device. The supplied manufacturer URL could not be retrieved from the terminal or public research tool. Its client assets, connection type, message format, and supported integration options remain unverified. No private pairing parameters were used. A paired session using a harmless test word could establish whether the normal receiving page offers an export or exposes a reusable browser-side text event. A Windows or Raspberry Pi receiver alone would cover ingestion. The stand-alone pen app needs a way to receive or perform OCR locally to show the word and ask for confirmation before contacting MyVocab.

If the stock scanner exposes Android Share for text, the probe can verify a user-initiated handoff by displaying the shared text. If authorized ADB becomes available, inspect the firmware version, stock package metadata and advertised components before selecting an OCR integration. Compare `ocr.pgm` metadata immediately before and after a stock scan to establish whether it changes. Separately inspect whether `文本摘抄/` receives shareable text in the stock export workflow.

## MyVocab API

The local source mounts the routes below in Express, with no application-level authentication middleware on these routes. Check the deployed instance separately for authentication or proxy rules. Keep OpenAI credentials on the server.

| Request | Contract |
| --- | --- |
| `GET /api/health` | `{"status":"ok"}`. Suitable for read-only network tests. |
| `POST /api/words/suggest` | `{"word":"dovetail"}`. `word` must be 1–100 characters. Returns `{"suggestion":{...}}` with `english`, `arabicMeanings`, `exampleSentences`, and `englishMeaningOptions`. Calls the server's OpenAI integration and does not save the word. |
| `GET /api/data/words/exists?english=dovetail` | Returns `{"exists":true}` or `{"exists":false}`. Useful before suggestion or to reconcile a save after a lost response. |
| `POST /api/data/words` | Accepts `english`, `arabicMeanings`, `exampleSentences`, and optional `englishMeaning`, `tags`, `tag`, and `topic`. Returns `{id,isDuplicate}`. A duplicate returns `{"id":null,"isDuplicate":true}` with HTTP 200. The server normalizes the English word before lookup and insertion. |

The suggestion prompt and database support Arabic translations. Hebrew output and persistence will need changes to the suggestion prompt and contract and a separate persistence field if Hebrew translations should be saved. Keep existing clients' Arabic behavior when extending the contract. The pen can send the selected definition as `englishMeaning` and preserve the supplied example sentences. For a save timeout, reconcile via the existence route before retrying.

An HTTP smoke test ran the repository's real Express routers against a disposable SQLite database and a loopback substitute for the OpenAI API. It verified invalid suggestion input, the suggestion response shape, no write during suggestion, Arabic/definition/examples persistence, and duplicate detection for a case and whitespace variant. The Windows terminal could not resolve `yusefpi` or `yusefpi.local`, so deployment behavior and pen-to-Pi Wi-Fi remain untested. No production data was written, and no backend changes were deployed.

The owner supplied the Pi's LAN address in CIDR notation. The address is on the same IPv4 subnet as Windows. A read-only request to port 4000 failed before HTTP, and a direct TCP socket returned `EACCES` from this session. This confirms a connection blocker in the current terminal and leaves the service's reachability from the pen or a regular LAN browser unverified.

## Minimal Android probe

`probe/` contains a native Android diagnostic app. It targets a minimum API of 23 based on the reported Android 6.0 and reports the installed OS, API, model, build and ABI on-screen. It checks read access to `ocr.pgm` with runtime permission and previews stock text shared via Android's standard share sheet. It has no network or storage write permission.

Build this project using JDK 17, Gradle 8.11.1 and Android SDK Platform 35 with Build Tools 35.0.0. From `probe/`, run `gradle assembleDebug`. The debug APK is written to `build/outputs/apk/debug/`. The Java source and manifest passed syntax parsing. Windows has Java and Platform Tools, but this session has not found a usable Android build SDK or Gradle and could not resolve Google's SDK download host. APK build and installation are pending. Once a supported installer is available, verify launch, inspect the reported API and ABI, run two stock scans and compare the file modification data, then test stock Share if the menu offers it.

No firmware or system changes were made. MTP can provide a copy of visible user storage but does not establish a system recovery procedure. Before any later proposal for an irreversible change, obtain a verified vendor recovery method and the matching stock firmware for this unit.

## References

- [S65 Pro OEM catalog](https://www.china-smartelectronics.com/product/3-7-inch-smart-scanning-translator-pen-with-online-offline-photo-and-speech-translation-s65-pro/)
- [S65 Pro user manual](https://manuals.plus/ae/1005008114843213)
- [Android Debug Bridge](https://developer.android.com/tools/adb)
- [Android package installation requirements](https://developer.android.com/studio/publish#unknown-sources)
- [Android Gradle Plugin 8.9 compatibility](https://developer.android.com/build/releases/agp-8-9-0-release-notes)
