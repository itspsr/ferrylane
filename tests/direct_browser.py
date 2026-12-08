"""Exercise FerryLane's two-tab WebRTC flow with the Playwright Chromium browser."""
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

docs = Path(__file__).resolve().parents[1] / "docs"
handler = partial(SimpleHTTPRequestHandler, directory=str(docs))


def transfer(sender, receiver, size):
    data = os.urandom(size)
    filename = f"Trip {size}.bin"
    sender.locator("#file").set_input_files({
        "name": filename, "mimeType": "application/octet-stream", "buffer": data,
    })
    sender.locator("#send").click()
    receiver.locator("#accept").click()
    receiver.get_by_text("Received. Tap Save to keep the file.").wait_for()
    with receiver.expect_download() as download:
        receiver.locator("#result a").click()
    assert download.value.suggested_filename == filename
    assert download.value.path().read_bytes() == data
    sender.get_by_text("Received on the other phone.").wait_for()


with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as playwright:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = playwright.chromium.launch(channel="chrome", args=["--disable-features=WebRtcHideLocalIpsWithMdns"])
    first, second = [browser.new_context(viewport={"width": width, "height": 840}).new_page()
                     for width in (390, 412)]
    first.goto(f"http://127.0.0.1:{server.server_port}/direct.html")
    first.locator("#start").click()
    first.locator("#out").wait_for()
    second.goto(first.locator("#link").input_value())
    second.locator("#out").wait_for()
    first.locator("#answer").fill(second.locator("#link").input_value())
    first.locator("#reply button").click()
    for page in (first, second):
        page.locator("#room").wait_for()
    transfer(first, second, 8 * 1024 * 1024)
    transfer(second, first, 2 * 1024 * 1024)
    transfer(first, second, 0)
    browser.close()
