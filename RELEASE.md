FerryLane Direct supports up to **4 GiB per file** between iPhone and Android browsers. Open the [transfer page](https://itspsr.github.io/ferrylane/direct.html), pair with a room code, approve the incoming file and tap Save.

Large transfers use browser-managed disk storage, batched reads and receiver acknowledgements. Both tabs must stay active. Files over 128 MiB require compatible writable storage and sufficient space. Transfer speed varies by network and hardware.

This release includes refreshed preview artwork, an animated walkthrough, the setup guide and search metadata. The optional computer-hosted mode retains its 2 GiB per-file limit. Its Python wheel and source distribution are attached below. The container is available as `ghcr.io/itspsr/ferrylane:1.1.1`.

Version 1.1.1 adds a disk-backed IndexedDB option for WebKit browsers whose workers cannot access private files, clearer storage errors and the new FerryLane icon.
