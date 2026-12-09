# Install CataWatch on your iPhone (free)

You need: this PC, your iPhone, a USB cable, and your normal Apple ID. No paid developer account.

## One-time setup on the PC

1. Install **iTunes** and **iCloud** from apple.com: the *"Windows (64-bit)" download versions*, not the Microsoft Store versions. Sideloadly needs these to talk to the iPhone.
2. Install **Sideloadly** from **sideloadly.io**.

## Install the app

1. Plug the iPhone into the PC, unlock it, and tap **Trust** if it asks.
2. Open Sideloadly. Your iPhone appears at the top.
3. Drag **`CataWatch.ipa`** (in the `catawatch` folder) onto Sideloadly.
4. Type your Apple ID email. Under **Advanced options**, tick **"Automatic refresh"** (keeps the app working; see below).
5. Click **Start**. Sideloadly asks for your Apple ID password and possibly a 2-factor code; it only uses them to sign the app with Apple.

## First launch on the iPhone

1. **Developer Mode** (iOS 16 and newer): Settings → Privacy & Security → **Developer Mode** → on, then restart the phone and confirm.
2. **Trust yourself as a developer**: Settings → General → **VPN & Device Management** → tap your Apple ID → **Trust**.
3. Open **CataWatch** and tap **Allow** for notifications.
4. Settings → General → **Background App Refresh** → make sure it's on (and on for CataWatch).

## The 7-day thing

Apps installed with a free Apple ID stop opening after 7 days. Two ways to keep it going:

- **Automatic**: with "Automatic refresh" ticked, Sideloadly re-signs the app over Wi-Fi while the PC is on, Sideloadly is running, and the phone is on the same Wi-Fi. (In iTunes, enable *"Sync with this iPhone over Wi-Fi"* once for this to work.)
- **Manual**: once a week, plug in and repeat "Install the app". Installing over the existing app keeps your watchlist and settings.

## What works how

- **Watched lots**: ending-soon alerts (15 and 3 min by default) are scheduled on the phone itself, so they arrive even when the app is closed.
- **New-deal alerts**: arrive instantly while the app is open. When it's closed, iOS wakes it in the background now and then (iOS decides how often, typically a few times an hour at best) to scan for deals.
- **Bidding**: "Bid on Catawiki" opens Catawiki inside the app. Log in there once and you stay logged in. The safari button at the top opens the lot in the Catawiki app or Safari instead.
- The app talks to Catawiki and the price sites directly from your phone; the PC doesn't need to be on (except for the automatic weekly refresh).

## Updating

When the app changes, GitHub builds a new `CataWatch.ipa` automatically (repository *kalithe1st/catawatch* → Actions → latest run → *CataWatch-ipa*). Install it the same way; your data stays.
