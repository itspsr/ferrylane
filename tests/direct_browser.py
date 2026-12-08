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
    browser = playwright.chromium.launch(channel=None if os.environ.get("BUNDLED_CHROMIUM") else "chrome", args=["--disable-features=WebRtcHideLocalIpsWithMdns"])
    mixed = os.environ.get("MIXED_BROWSERS") == "1"
    webkit = playwright.webkit.launch() if mixed else browser
    for host, guest in ((webkit, browser), (browser, webkit)) if mixed else ((browser, browser),):
        first = host.new_context(is_mobile=True, has_touch=True, viewport={"width":390,"height":844}).new_page()
        second = guest.new_context(is_mobile=True, has_touch=True, viewport={"width":412,"height":840}).new_page()
        first.goto(f"http://127.0.0.1:{server.server_port}/direct.html")
        second.goto(first.url)
        first.locator("#create").click()
        first.locator("#roomCode").wait_for()
        second.locator("#code").fill("abc")
        second.locator("#join button").click()
        assert second.locator("#codeHint").inner_text() == "3 of 8 characters entered."
        second.locator("#code").fill("IO01ABCD")
        assert second.locator("#code").get_attribute("aria-invalid") == "true"
        code = first.locator("#display").inner_text().lower()
        if mixed and host is browser:
            second.goto(first.locator("#shortInvite").get_attribute("href"))
        else:
            second.locator("#code").fill(" " + code[:4] + "-" + code[4:] + " ")
        for page in (first, second):
            page.locator("#room").wait_for()
        transfer(first, second, 8 * 1024 * 1024)
        transfer(second, first, 2 * 1024 * 1024)
        transfer(first, second, 0)
        first.context.close()
        second.context.close()
    browser.close()
