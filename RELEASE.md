Share files in either direction between iPhone and Android through one computer on trusted Wi-Fi. This release includes the Python command-line package, a container image, mobile browser interface, original logo and animated setup guide.

**Quick setup:** Download the source ZIP, extract it, and run Start-Windows.cmd or `python3 ferry.py`. Open the printed address on both phones and enter the six-digit code.

**Python package:** Download the wheel below, install it with `python -m pip install ferrylane-1.0.0-py3-none-any.whl`, then run `ferrylane`. Python 3.9 or later is required.

**Container:** Run `docker run --rm -it -p 8765:8765 ghcr.io/itspsr/ferrylane:1.0.0`. On your phones, use the host computer's Wi-Fi IP address and port 8765. The terminal prints the room code.
