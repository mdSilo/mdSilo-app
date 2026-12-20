# P2P sharing: manual tests

What the automated tests cannot cover: real networks, two machines, the UI. See the design in `docs/p2p-sharing.md`. Run on desktop builds of the same version; note the OS, the networks and the result of each.

## Setup

- Two machines, A (sends) and B (receives), each with a workspace holding a few books: an EPUB with annotations (`Foo.epub.md`), a big PDF (over 20 MB), a book that both already have.
- A DRM-protected EPUB or AZW3, if at hand.

## Sharing

1. On A, select one book, *Share*: the dialog lists it, offers no annotations checkbox if it has none, defaults to 1 day. *Share*: a code and a QR code appear; *Copy the code* copies it.
2. Select the EPUB with annotations: the checkbox appears, unticked. Share with it ticked.
3. Select the DRM-protected book: sharing fails with "protected by DRM".
4. *Shared books* lists both shares with their expiry; *Show the code* shows the same code; *Stop sharing* removes one.
5. Share for 1 hour, close mdSilo, open it again: the share is still in *Shared books*, and B can still receive it.
5a. Share with *Got by* 1 device: B previews and receives it; *Shared books* shows "Got by 1 of 1 devices: used up". C's preview of the same code fails ("stopped or expired"); B can preview and receive it again. Close and reopen mdSilo on A: still the same.

## Receiving

6. On the same LAN: on B, *Receive books*, paste the code: the books, the sender's name and short id, "In the local network". *Receive*: progress, then "added to the library"; the books open.
7. The book B already has: marked "In your library" and unticked; with nothing else ticked, *Receive* is disabled. Tick it: receiving it adds no copy.
7a. The EPUB with annotations, which B already has: unticked, "Its annotations only"; *Receive* gets only the annotations (a small transfer), put beside B's copy as in 8.
8. The EPUB with annotations: when B has no notes for it, they become `Foo.epub.md` and show in the reader; when B has some, they arrive as `Foo.epub.from-<name>.md` and B's own are unchanged.
9. A code pasted with words around it, or broken over two lines: still read. Random text: "This is not a share code of mdSilo."
10. A code of a stopped share: the preview fails ("stopped or expired").
11. Close the dialog during a transfer: it stops; nothing is left in the library; *Receive books* again works.

## Across networks and relays

12. A on home broadband, B on a phone hotspot: the preview says "Directly" or "Through a relay server".
13. Through a relay, the big PDF: the warning shows the size and *Receive anyway*; small books are received without asking.
14. Start a big transfer directly, then make the direct path fail (e.g. switch B's network): the transfer stops and asks before going on through the relay.
15. A offline (mdSilo closed or no network): the preview fails with "The sender cannot be reached".

## Lifecycle

16. With *Receive books sent by other devices* off, in no circle, no share and nothing received for a minute, the node stops (no UDP sockets of mdSilo left, e.g. `ss -ulpn`).
17. After the expiry of a share, its code gets nothing, and it is gone from *Shared books*.

## Settings > Sharing

18. Turn sharing off: the library's *Sharing* menu (*Receive books*, *Shared books*, *Circles*) and *Share* in the selection toolbar disappear; the node stops (`ss -ulpn`). On again: they come back, and a share still valid is served again.
19. Set a display name, share: B's preview shows it as the sender.
20. Local network only, save: a new share's code (decode it, or compare its length) holds no public IP and no relay; B on the same LAN receives it; B on another network cannot.
21. *My own relays* with a relay you run (§8.1 of p2p-sharing.md): A and B on different networks, the direct path blocked, the transfer goes "Through a relay server", seen in the relay's logs.
22. *No relay*, across networks behind NATs: the preview fails or connects directly, never via a relay.
23. Mainline DHT on, n0 DNS off on both sides: a code still works after A's network changes (A's new address found through the DHT; may take a minute).
24. Change the relay while B is receiving a big book: the page says the settings wait; the transfer finishes; then the codes in *Shared books* change.
25. Relay limit 0: even a small book over a relay asks first. Default expiry 7 days: the share dialog preselects it.
26. *New node id*, confirmed: the node id changes, *Shared books* is empty, old codes get nothing.

## Sent to a device (M4)

27. On B, turn on *Receive books sent by other devices*. On A, *Share* → *Send to a device*: B shows under *Nearby devices* with its display name within a few seconds; a device with receiving off shows "Not receiving" and cannot be picked.
28. Send to B: B asks "<A> wants to send you 1 book"; *Accept*: the books are received and appear in B's library (open on the library view or not); A says "accepted", and *Shared books* lists "Sent to B" for an hour.
29. *Decline* on B, or no answer for 2 minutes: A says declined / did not answer; the share is gone from A's *Shared books*; B's prompt closes by itself after 2 minutes.
29a. While A waits for B's answer, *Cancel* the share dialog on A: the share is gone from A's *Shared books* at once; *Accept* on B afterwards gets nothing.
30. Tick *This is my device* when accepting: B's Settings > Sharing lists A in *My devices*; the next books from A are received without asking.
31. With A among B's devices and B among A's, A and B on different networks (n0 DNS on): A sends to B under *My devices*; B receives without asking.
32. Receiving off on B: sending from A says B "does not receive books sent".
33. B with no workspace open: the offer is declined.

## Circles, step C1 (M5)

34. On A, *Circles* → *New circle* "Club": the member invite shows (text and QR); *Read only* shows another.
35. On B, *Join a circle* with the member invite: the notice shows; B is in "Club", 1 member (A) after the sync, then 2 on A after B's next sync.
36. On A, select two books, *Offer in a circle* → Club: B finds them (after *Sync now*, or within 5 minutes), with "Held by <A's name>"; a search for a word of a title or author finds them, also in Chinese.
37. On B, *Get*: progress, then "Added"; the book is in B's library. The book B already has shows "In your library".
38. On C, join with the read-only invite: C finds and gets the books; *Offer in a circle* says there is no circle to offer in.
39. On A, *Withdraw* a book: after a sync, B no longer finds it; *Get* from an old result fails.
40. B goes offline, A offers another book, B comes back: after the sync B finds it.
41. B *Leave*: confirmed, the circle is gone on B; after a sync A shows 1 member less and B's books are gone (B's last catalog, marked as left, tells the others even when B is offline from then on).
42. With A and B both holding a book and A offline: *Get* on C still works, from B.

## Circles, step C2 (M5)

43. Open *Circles* on C with A and B online: their books show "Online" (or "Online, nearby" on the same LAN); quit mdSilo on A, *Sync now*: A's books show "Offline".
44. A and B both hold a big book (B used *Also offer it*); C gets it: it comes from both (both upload, in a network monitor); quit A midway: the download still finishes.
45. A offers a book with a cover: C sees the cover; a book with no cover shows a blank one.
46. On B, *Get* a book, then *Also offer it*: "Added and offered"; C now sees B among its holders. In a read-only circle the button is not shown.
47. A device not in the circle that knows the hash (from a log) cannot get the book from A.
48. On A (creator), *Members*: B and C listed, with their books; *Remove* C: after a sync, B no longer shows C's books, and C's *Get* from A fails; *Let back*: works again. Non-creators see no *Remove*.
49. On A, *Rebuild the circle*: warned, then a new "Club" with A's books and its invite; the old one is gone on A; after a sync B and C no longer find A's books in the old circle. B joins the new one with the new invite.
50. In a circle whose books are EPUB and PDF, in English and Chinese: the *Format* and *Language* filters appear beside the search box (languages by name); choosing PDF shows only PDFs; *Any format* shows all again. A circle with one format and one language shows no filters. A circle of more than 500 members shows the notice in its panel.
51. On B, open and close *Circles*; A offers a new book, *Sync now* on B (or wait): the book is marked *Newly added*, the circle shows "(1 new)", *New books only* shows it alone. Close *Circles* and open it again: no longer new. Books there when B joined are not new.

## Results

Before each run, the automated tests: `cargo test --lib p2p -- --include-ignored` in `src-tauri` (two of them go over real networks), and `pnpm vitest run src/share`.

- 2026-12-19, before the first manual run: Rust `p2p` 38 passed (with the ignored `over_the_internet` and `finds_nodes_nearby`), frontend `src/share` passed.

Run: date, version, A (OS, network), B (OS, network), C if any.

| # | Result | Notes |
|---|---|---|
| 1 | | |
| 2 | | |
| 3 | | |
| 4 | | |
| 5 | | |
| 5a | | |
| 6 | | |
| 7 | | |
| 7a | | |
| 8 | | |
| 9 | | |
| 10 | | |
| 11 | | |
| 12 | | |
| 13 | | |
| 14 | | |
| 15 | | |
| 16 | | |
| 17 | | |
| 18 | | |
| 19 | | |
| 20 | | |
| 21 | | |
| 22 | | |
| 23 | | |
| 24 | | |
| 25 | | |
| 26 | | |
| 27 | | |
| 28 | | |
| 29 | | |
| 30 | | |
| 31 | | |
| 32 | | |
| 33 | | |
| 34 | | |
| 35 | | |
| 36 | | |
| 37 | | |
| 38 | | |
| 39 | | |
| 40 | | |
| 41 | | |
| 42 | | |
| 43 | | |
| 44 | | |
| 45 | | |
| 46 | | |
| 47 | | |
| 48 | | |
| 49 | | |
| 50 | | |
