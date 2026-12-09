"""Exercise FerryLane's two-tab WebRTC flow with the Playwright Chromium browser."""
import hashlib
import tempfile
import time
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
        receiver.locator("#result a").last.click()
    assert download.value.suggested_filename == filename
    assert download.value.path().read_bytes() == data
    sender.get_by_text("Received on the other phone.").wait_for()


def large_transfer(sender, receiver, size):
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "Camera-original.bin"
        with path.open("wb") as file:
            file.truncate(size)
            for offset in (0, size // 2, size - 4096):
                file.seek(offset)
                file.write(os.urandom(4096))
        sender.locator("#file").set_input_files(str(path))
        sender.locator("#send").click()
        start = time.monotonic()
        receiver.locator("#accept").click()
        deadline = start + 300
        while not receiver.get_by_text("Received. Tap Save to keep the file.").is_visible():
            state = [p.locator("#state").inner_text() + " " + p.locator("#info").inner_text()
                     for p in (sender, receiver)]
            print("Transfer status:", state, flush=True)
            if time.monotonic() >= deadline or any("declined" in x or "Could not open file storage" in x or "Receiver needs available" in x or "Retry pairing" in x for x in state):
                raise AssertionError(state)
            time.sleep(2)
        elapsed = time.monotonic() - start
        with receiver.expect_download() as download:
            receiver.locator("#result a").last.click()
        with path.open("rb") as source, download.value.path().open("rb") as saved:
            assert hashlib.file_digest(source, "sha256").digest() == hashlib.file_digest(saved, "sha256").digest()
        print(f"Verified {size // 1048576} MiB in {elapsed:.1f}s ({size/1048576/elapsed:.1f} MiB/s), CI loopback", flush=True)


def queue_recovery(first, second):
    first.wait_for_function("enhanced")
    files = [{"name": name, "mimeType":"application/octet-stream", "buffer":os.urandom(size)}
             for name, size in (("resume.bin", 5 * 1024**2), ("notes.bin", 1024))]
    first.locator("#file").set_input_files(files)
    first.locator("#send").click()
    second.get_by_text("Remaining transfer:", exact=False).wait_for()
    second.evaluate("""() => {
        const original = channel.send.bind(channel);
        channel.send = value => {
            if (typeof value === 'string' && JSON.parse(value).type === 'ack') {
                channel.close();
                return;
            }
            original(value);
        };
    }""")
    second.locator("#accept").click()
    first.wait_for_function("stopped")
    first.goto(first.url.split("?")[0])
    second.goto(first.url)
    first.locator("#create").click()
    first.locator("#roomCode").wait_for()
    second.goto(first.locator("#shortInvite").get_attribute("href"))
    first.wait_for_function("enhanced")
    first.locator("#file").set_input_files(files)
    first.locator("#send").click()
    second.locator("#accept").wait_for()
    second.evaluate("""() => {
        const original = channel.send.bind(channel);
        channel.send = value => {
            if (typeof value === 'string' && JSON.parse(value).type === 'ready' &&
                JSON.parse(value).index === 0) window.testResumeOffset = JSON.parse(value).offset;
            original(value);
        };
    }""")
    second.locator("#accept").click()
    second.get_by_text("Received. Tap Save to keep the file.").wait_for()
    assert second.evaluate("window.testResumeOffset") == 1024**2
    for file in files:
        with second.expect_download() as dl:
            second.get_by_role("link", name="Save "+file["name"], exact=True).click()
        assert dl.value.path().read_bytes() == file["buffer"]
    # A fresh offer can be cancelled before it is accepted on either phone.
    first.locator("#send").click()
    second.locator("#request").wait_for()
    second.locator("#cancel").click()
    first.get_by_text("Transfer cancelled.", exact=True).wait_for()
    assert first.locator("#send").is_enabled()


with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as playwright:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = playwright.chromium.launch(channel=None if os.environ.get("BUNDLED_CHROMIUM") else "chrome", args=["--disable-features=WebRtcHideLocalIpsWithMdns"])
    mixed = os.environ.get("MIXED_BROWSERS") == "1"
    webkit = playwright.webkit.launch() if mixed else browser
    for host, guest in ((webkit, browser), (browser, webkit)) if mixed else ((browser, browser),):
        def device(engine, width):
            options = dict(is_mobile=True, has_touch=True, viewport={"width":width,"height":844})
            if mixed and engine is webkit:
                # Regular browsing grants persistent website storage for multi-GB downloads.
                return playwright.webkit.launch_persistent_context("", **options).new_page()
            if os.environ.get("LARGE_TRANSFER"):
                return playwright.chromium.launch_persistent_context("", channel="chrome", **options).new_page()
            return engine.new_context(**options).new_page()
        first, second = device(host, 390), device(guest, 412)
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
        if os.environ.get("LARGE_TRANSFER"):
            large_transfer(first, second, 1024 ** 3)
        elif mixed:
            large_transfer(first, second, 129 * 1024 ** 2)
        queue_recovery(first, second)
        first.context.close()
        second.context.close()
    browser.close()
