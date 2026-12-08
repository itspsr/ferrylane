# FerryLane — iPhone ↔ Android Wi-Fi file transfer

[Website](https://itspsr.github.io/ferrylane/) · [Download the latest release](https://github.com/itspsr/ferrylane/releases/latest)

## Direct phone-to-phone sharing
Open [FerryLane Direct](https://itspsr.github.io/ferrylane/direct.html) on both phones. Tap **Create room** on the first, enter its eight-character code on the second, and tap **Join room**. Either phone can send. The recipient approves each file and taps **Save**.

Use the same Wi-Fi with client isolation off. Keep both tabs open and share the links privately. WebRTC carries the file directly between browsers. Code pairing uses PeerJS Cloud over the internet. WebRTC negotiates a direct route or can use a configured TURN relay. Manual pairing remains available for local use if the signaling service is unreachable. The receiver holds one file in memory, with a 128 MiB limit. Actual throughput depends on the network and devices.

## Optional computer-hosted room

![FerryLane transfer room](assets/preview.png)

Send photos, videos, PDFs and other files in either direction using two mobile browsers and one computer on the same Wi-Fi. The computer hosts a temporary shared room. Files travel over the local network and retain their original bytes and filenames.

## Start sharing in three steps

1. **Start the room on a computer.** Extract the whole ZIP. Install [Python 3.9 or newer](https://www.python.org/downloads/) if needed. On Windows, double-click **Start-Windows.cmd**. On macOS or Linux, open a terminal in the extracted folder and run `python3 ferry.py`. Leave the window open.
2. **Join on both phones.** Connect both phones and the computer to the same trusted Wi-Fi. Open the exact **http://** address printed in the terminal in Safari on iPhone and Chrome on Android. Enter the six-digit code on each phone. Allow local network access if prompted.
3. **Send and save.** Tap **Choose files to send** on either device. When the upload finishes, tap **Save** on the other device. Look in the browser’s Downloads or Files app. Reverse the roles to send back. Each receiver needs to save a copy before the host closes.

![Animated walkthrough of joining, sending and saving](assets/walkthrough.gif)

## Install the Python package

 Download the wheel below, install it with `python -m pip install ferrylane-1.0.0-py3-none-any.whl`, then run `ferrylane`. Python 3.9 or later is required.


## Container package

Run `docker run --rm -it -p 8765:8765 ghcr.io/itspsr/ferrylane:1.0.0`. On your phones, use the host computer's Wi-Fi IP address and port 8765. The terminal prints the room code.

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
