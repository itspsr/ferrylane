# FerryLane — transfer large files between iPhone and Android

![FerryLane large-file sharing](assets/preview.png)

[Open phone-to-phone transfer](https://itspsr.github.io/ferrylane/direct.html) · [Website](https://itspsr.github.io/ferrylane/) · [Releases](https://github.com/itspsr/ferrylane/releases/latest)

Send original videos, photos and documents up to **4 GiB per file** between mobile browsers. Open FerryLane on both phones, create a room and enter its eight-character code on the other phone. You can also copy a short room link. Choose a file, approve it on the receiver, then tap **Save**. Keep both tabs active through completion.

![Phone-to-phone sharing walkthrough](assets/walkthrough.gif)

### Queue, scan and resume

Open a code room on one phone and scan its QR with the other phone’s camera. Select up to 100 files (4 GiB each). The receiver sees names, total bytes and an available-storage estimate before approving once. Each completed file gets a Save link. Both phones show the active filename, bytes transferred, speed and estimated time remaining.

If a connection breaks, use **Retry pairing in the same browser tabs**, create a new room, and select the same unfinished files. The receiver keeps verified 1 MiB blocks in IndexedDB. Both phones verify the stored prefix against the selected file before continuing. Cancel on either phone to clear the active partial queue. Keep the receiving tab open to save completed downloads. Under **Connection diagnostics**, copy the pairing and transport stages without including room codes or filenames.

### Large files and speed

Current code-room peers store incoming blocks in IndexedDB and verify their SHA-256 digests. Free browser quota and space for the final download are required. Manual pairing and older peers use the single-file protocol.

The app displays measured MiB/s during transfer. Throughput depends on the route, both radios, browser and storage. Room-code pairing uses PeerJS Cloud; WebRTC can use a direct route or a TURN relay. Manual pairing is available from the transfer page.

## Optional computer-hosted room



Send photos, videos, PDFs and other files in either direction using two mobile browsers and one computer on the same Wi-Fi. The computer hosts a temporary shared room. Files travel over the local network and retain their original bytes and filenames.

## Start sharing in three steps

1. **Start the room on a computer.** Extract the whole ZIP. Install [Python 3.9 or newer](https://www.python.org/downloads/) if needed. On Windows, double-click **Start-Windows.cmd**. On macOS or Linux, open a terminal in the extracted folder and run `python3 ferry.py`. Leave the window open.
2. **Join on both phones.** Connect both phones and the computer to the same trusted Wi-Fi. Open the exact **http://** address printed in the terminal in Safari on iPhone and Chrome on Android. Enter the six-digit code on each phone. Allow local network access if prompted.
3. **Send and save.** Tap **Choose files to send** on either device. When the upload finishes, tap **Save** on the other device. Look in the browser’s Downloads or Files app. Reverse the roles to send back. Each receiver needs to save a copy before the host closes.



## Install the Python package

 Download the wheel below, install it with `python -m pip install ferrylane-1.2.0-py3-none-any.whl`, then run `ferrylane`. Python 3.9 or later is required.


## Container package

Run `docker run --rm -it -p 8765:8765 ghcr.io/itspsr/ferrylane:1.2.0`. On your phones, use the host computer's Wi-Fi IP address and port 8765. The terminal prints the room code.

## How the room works

The sender uploads once to the computer, then each receiver downloads from it. Both legs stream in chunks. Phones can queue several files in one selection. Keep the tabs active during transfer. The room accepts up to **2 GiB per file** and **4 GiB total** provided the host has enough free disk space. Speed depends on Wi-Fi, host storage and both phones. A wired connection from the host to the same router can help.

Use **Ctrl+C** in the terminal to close the room and remove its temporary copies. A new launch creates a new code. A forced shutdown may leave a temporary directory named ferrylane- in the operating system’s temp folder.

## If something goes wrong

| Symptom | What to do |
| --- | --- |
| Address does not open | Use the host computer’s Wi-Fi IPv4 address and the printed port. Guest Wi-Fi may block communication between devices. Allow Python through the firewall on the private network. |
| Port already in use | Run `python3 ferry.py --port 8766` (Windows: `py -3 ferry.py --port 8766`). Use the new address on both phones. |
| Upload interrupted | Keep the phone awake, reconnect and select the incomplete file again. Completed files stay available until the room closes. |
| Room full | Save the files you need, stop the room with Ctrl+C and restart. |

## Privacy and deployment

Everyone with the code and network access can upload and download all room files. The local HTTP connection is unencrypted. Use a trusted private network and keep the port off the public internet. No account, analytics, cloud storage or runtime dependencies. The host computer must stay on.

## Source and license

Python standard library server in `ferrylane/server.py`, mobile browser interface in `ferrylane/index.html`, original app icon and demo media in `assets/`. Apache License 2.0. The page includes a descriptive search title, description and social preview metadata. Public search indexing requires a publicly accessible project or documentation page.

## First test

Send a small photo first and open it on the receiving phone. Keep both browsers active during a larger transfer.

[Start sharing in three steps](#start-sharing-in-three-steps) · [Explore more projects by Pratik Kumar](https://itspsr.github.io/projects.html#start-here)

## Support FerryLane

If you love my work on FerryLane, you can support its development with a Bitcoin donation. Scan the QR code or copy this address into your Bitcoin wallet.

`bc1qgragphxhay3882rktetftvtkwejewskmaxtj64`

<img src="assets/btc-donation.png" alt="Bitcoin donation QR code for FerryLane" width="180">
