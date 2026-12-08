"""Launch the FerryLane Wi-Fi transfer room with Python 3.9+."""
import argparse
import hmac
import json
import secrets
import shutil
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import quote, unquote, urlsplit

ROOT = Path(__file__).resolve().parent
LIMIT = 2 * 1024**3
CAPACITY = 4 * 1024**3
lock = threading.Lock()
items = {}
attempts = {}
used = 0
pin = str(secrets.randbelow(900000) + 100000)
token = secrets.token_urlsafe(32)


class Room(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(120)

    def log_message(self, *args):
        pass

    def reply(self, status, data=b'', mime='application/json', **headers):
        if not isinstance(data, bytes):
            data = json.dumps(data).encode()
        self.send_response(status)
        for key, value in {'Content-Type': mime, 'Content-Length': str(len(data)),
                           'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
                           **headers}.items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(data)

    def member(self):
        return 'room=' + token in self.headers.get('Cookie', '').split('; ')

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in ('/', '/assets/logo.png'):
            file = ROOT / ('index.html' if path == '/' else 'assets/logo.png')
            return self.reply(200, file.read_bytes(), 'text/html; charset=utf-8' if path == '/' else 'image/png')
        if not self.member():
            return self.reply(401)
        if path == '/files':
            with lock:
                data = list(items.values())[::-1]
            return self.reply(200, data)
        key = path.removeprefix('/download/')
        with lock:
            entry = items.get(key)
        if not path.startswith('/download/') or not entry:
            return self.reply(404)
        with (folder / key).open('rb') as src:
            self.send_response(200)
            self.send_header('Content-Disposition', "attachment; filename*=UTF-8''" + quote(entry['name'], safe=''))
            self.send_header('Content-Type', 'application/octet-stream')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(entry['size']))
            self.end_headers()
            shutil.copyfileobj(src, self.wfile, 256 * 1024)

    def do_POST(self):
        global used
        if self.headers.get('X-Ferry') != '1':
            return self.reply(403)
        try:
            size = int(self.headers['Content-Length'])
        except (TypeError, ValueError):
            return self.reply(411)
        if self.path == '/join' and size == 6:
            guess = self.rfile.read(6)
            addr = self.client_address[0]
            with lock:
                recent = [t for t in attempts.get(addr, []) if time.monotonic() - t < 60]
                if len(recent) >= 8:
                    return self.reply(429)
                attempts[addr] = recent + [time.monotonic()]
            if hmac.compare_digest(guess, pin.encode()):
                return self.reply(200, {}, **{'Set-Cookie': 'room=' + token + '; Path=/; HttpOnly; SameSite=Strict'})
            return self.reply(403)
        if not self.member():
            return self.reply(401)
        if self.path != '/upload':
            return self.reply(404)
        if not 0 <= size <= LIMIT:
            return self.reply(413)
        key = secrets.token_hex(16)
        name = unquote(self.headers.get('X-Name', 'File'))[:255] or 'File'
        with lock:
            if used + size > CAPACITY:
                return self.reply(507)
            used += size
        try:
            with (folder / key).open('xb') as out:
                remaining = size
                while remaining:
                    block = self.rfile.read(min(remaining, 256 * 1024))
                    if not block:
                        raise ConnectionError()
                    out.write(block)
                    remaining -= len(block)
        except OSError:
            (folder / key).unlink(missing_ok=True)
            with lock:
                used -= size
            return self.reply(503)
        with lock:
            items[key] = dict(id=key, name=name, size=size)
        self.reply(201, {})


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8765)
    port = parser.parse_args().port
    with TemporaryDirectory(prefix='ferrylane-') as temp, ThreadingHTTPServer(('', port), Room) as server:
        folder = Path(temp)
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            try:
                probe.connect(('192.0.2.1', 9))
                ip = probe.getsockname()[0]
            except OSError:
                ip = '<computer-Wi-Fi-IP>'
        print(f'Open http://{ip}:{port} on both phones. Room code: {pin}', flush=True)
        print('Use trusted Wi-Fi. Press Ctrl+C to close and clear the room.', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
