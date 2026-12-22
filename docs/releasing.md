# Releasing

Every merge to `main` with a `feat`, `fix`, `perf`, `refactor`, `chore` or `docs` commit starts a release. It bumps the version, creates the GitHub release, publishes the client to npm and builds the installers.

## Before the first release of the Rust app

The app only updates itself when each installer is signed, and one that was built without the key never will. So the release stops before it publishes anything until the key is there.

1. Create the key, with a password:

   ```bash
   pnpm --filter @table-tamer/desktop exec tauri signer generate -w ~/.tauri/table-tamer.key
   ```

2. In the GitHub repository settings, add:

   | Kind | Name | Value |
   |---|---|---|
   | Variable | `UPDATER_PUBKEY` | The content of `~/.tauri/table-tamer.key.pub` |
   | Secret | `TAURI_SIGNING_PRIVATE_KEY` | The content of `~/.tauri/table-tamer.key` |
   | Secret | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | The password |

3. Keep a copy of the key and the password outside GitHub. If they are lost, the installed apps refuse every new version and people have to install by hand.

The macOS certificate and the notarization use the secrets that the Electron app already used: `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`.

## How an installed app finds a new version

It reads `latest.json` from the newest release when it opens, downloads the installer, checks the signature and shows "Update to x.y.z" at the bottom of the window. A release only becomes the newest one after all the installers and that file are there. If one of them fails, run the failed jobs again: until then people keep getting the previous version.

## Data from the Electron versions

On the first start the app copies `Local Storage` from `@table-tamer/app`, in the configuration folder of the system, and brings what was never saved in the new app. The original does not change.
