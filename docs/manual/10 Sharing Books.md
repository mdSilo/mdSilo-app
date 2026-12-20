# Sharing Books

#manual#

mdSilo can send books straight from one device to another, yours or a friend's. There is no server in between, no account, and nothing is published. It works on the **desktop app** (Windows, macOS, Linux), not in the web version yet, nor on phones.

:::info
**Alpha.** Sharing is new and may still change; it is marked α in Settings. Tell us what goes wrong.
:::

There are three ways:

| Way | For | How |
|---|---|---|
| **Share code** | anyone, anywhere | you send a code, they paste it |
| **Send to a device** | devices nearby, and your own devices | you pick a device, it accepts |
| **Circles** | a group, such as a reading club | members list their books, and search and get each other's |

All of them need mdSilo open on both devices while books are on their way. In the **Library**, the **Sharing** menu (the share icon in the toolbar) holds *Receive books*, *Shared books* and *Circles*.

## Share with a code

1. In the **Library**, select books (the check icon), then **Share**.
2. Choose:
   - **Include the annotations**, shown when a book has notes (`Foo.epub.md`). Off by default: your notes may hold your own thoughts.
   - **Shared for**: 1 hour, 1 day (the default), 7 days, or until stopped.
   - **Got by**: anyone with the code (the default), or 1 to 10 devices. Once that many devices got the books, the share serves only them.
3. **Share**. You get a **share code**, as text (**Copy the code**) and as a QR code. Send it the way you like: a chat, an email, a photo of the QR code.

Books under DRM cannot be shared: mdSilo refuses them.

### Receive with a code

1. In the **Library**, open the **Sharing** menu, choose **Receive books**, and paste the code.
2. Before anything is downloaded, you see who sends it and what: titles, authors, formats, sizes, and how the two devices are connected.
3. Tick the books to get. Books already in your library are marked **In your library** and left unticked; if they come with annotations, you can take **Its annotations only**.
4. **Receive**. The books go into `reading/` and show up in the library.

Annotations go beside their book: as its notes if it has none, else as `Foo.epub.from-<sender>.md`. They never overwrite yours.

### Shared books

**Shared books** (in the Sharing menu of the Library) lists what this device is sharing, until when, and, for a share limited to a few devices, how many got it. **Show the code** to send it again, or **Stop sharing**: a stopped or expired share gets nothing any more.

## Send to a device

No code needed: the books go to a device you pick.

1. On the device that receives, turn on **Receive books sent by other devices** in Settings > Sharing, and keep mdSilo open.
2. On the device that sends, select books, **Share**, then the **Send to a device** tab. It lists:
   - **My devices**: yours, reached on the same network or across the internet;
   - **Nearby devices**: mdSilo devices on the same network, found by themselves. A device that is not receiving is shown, but cannot be picked.
3. Pick one and **Send**. The other device asks "<name> wants to send you N books": **Accept** or **Decline**. Not answered in 2 minutes, the offer is declined. Accepted, the books arrive in its library.

A send is a share that lasts an hour, listed in **Shared books** as *Sent to …*; declined, it stops at once.

### My devices

Add your other devices once, and books between them need no asking:

- in Settings > Sharing, under **My devices**: the **node id** of the device (shown under **This device** on it) and a name;
- or **Add to my devices** from the nearby list;
- or tick **This is my device: take its books without asking** when it sends you books.

Books from your devices are taken at once. You can send to them across networks too, not only on the same one.

## Circles

A circle is an invite-only group. Its members list the books they share in the circle's **catalog**; every member keeps a copy of the catalog, searches it, and gets books from the members who are online.

Open **Circles** from the Sharing menu of the Library.

### Make or join a circle

- **New circle**: a name and, if you like, what it is about. You are its creator.
- **Invite**: choose the kind of invite, then send it like a share code.
  - **Member**: can offer books, and invite others.
  - **Read only**: can search and get books.
- **Join a circle**: paste an invite.

### Offer books

Select books in the Library, then **Offer in a circle**, and choose the circle. They join the catalog, with their cover, title, authors, format and size. **Withdraw** takes one of yours out.

### Search and get

Type in **Search the books of your circles**: it searches titles, authors and file names. It is searched on this device: your words go to nobody. Narrow it down by format or language.

Books added since you last closed **Circles** are marked **Newly added**, and the circle list shows how many there are. Tick **New books only** to see just those. When you close **Circles**, they stop counting as new.

Each result shows how many members hold the book and whether they are online. **Get** downloads it from those online; with several online, from all of them at once. After you get a book, **Also offer it** lists your copy too, so later downloads have more sources.

While you are in a circle, mdSilo keeps it in sync with the members it can reach (when it starts, every 5 minutes, or with **Sync now**) and serves your books whenever it is open. Only members can get your books.

### Members

**Members** lists everyone, the creator, and who is online. The creator can:

- **Remove** a member: the others' apps hide their books and stop serving them. **Let back** undoes it. This only holds for someone who plays along: a removed member still has the invite, and with a new device identity can get books again.
- **Rebuild the circle**: whoever has an invite can still read the catalog, so to shut someone out for good, this makes a new circle with your books and leaves the old one. Then invite again the people you want in it.

**Leave** withdraws all your books and forgets the circle.

## How devices connect

Devices on the same network connect directly. Across networks they try to connect directly too, and else go through a **relay**, a public server that forwards the data. All data is encrypted end to end; a relay cannot read it.

A relay is slower and shared by many. Over a relay, a share bigger than 20 MB is received only after you confirm (**Receive anyway**, or **Get anyway** in a circle), and if a transfer falls back to a relay, it stops and asks.

## Settings > Sharing

Under **More** in Settings, for this device:

- **Sharing**: turn it off. The buttons are hidden and nothing is served; your shares are kept and served again once it is back on.
- **Display name**: the name others see on your shares and offers.
- **Network**: **Internet and local network**, or **Local network only**. Local network only uses no relay, and share codes then hold no public IP.
- **Relay**: n0's public relays (the default), relays of your own, or none. **Run a relay of your own** explains how to set one up.
- **Address lookup**: how devices find each other across networks: n0's DNS (the default) and the **Mainline DHT**, BitTorrent's network, with no server.
- **Ask before receiving through a relay over (MB)**: 0 means always ask.
- The default **Shared for** of new shares.
- **Receive books sent by other devices**, and **My devices** (see above).
- **This device**: its node id. **New node id** makes a new one: every share stops, and your devices must add it again.

## Privacy and safety

:::warning
**A share code works like a password.** Anyone who has it can download the books while the share lasts. It also holds the IP addresses of the device sharing, so whoever has the code can see them. Share only books you have the right to share.
:::

- What is received is checked: every file is verified against the hash in the share, and file names are cleaned.
- The members of a circle see your display name, your node id and the books you offer; when they download from you, they also see your IP address.
- Local network only keeps everything on the network you are on.

## When something does not work

- **No Sharing menu in the Library toolbar, or no Share button when books are selected**: sharing is off. Turn it on in Settings > Sharing.
- **A code that gets nothing**: the share was stopped, expired, or used by as many devices as it allowed. Ask for a new one.
- **The other device cannot be reached**: mdSilo must be open on it. Across networks, check that a relay is on (Settings > Sharing), or try both devices on the same network.
- **A device is not in the nearby list**: turn on *Receive books sent by other devices* on it. Some networks (guest Wi-Fi, some offices) keep devices from seeing each other: add it to **My devices** by its node id instead.
- **A circle book nobody serves**: its holders are offline. Try again later, or ask someone to **Also offer it**.

Next: [[Reference]].
