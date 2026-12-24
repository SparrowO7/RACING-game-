#!/usr/bin/env python3
"""Static dev server for NEON STREET RUN that refuses to be cached.

python -m http.server sends no cache headers, so browsers (Edge especially) hold on to
ES modules across reloads and a hard refresh doesn't always evict them. This serves the
same files but tells the browser never to store them, so every reload gets current code.

Usage: python tools/serve.py [port]   (default 8200, serves the project root)
"""

import os
import socket
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, fmt, *args):
        # keep the terminal readable: only log failures
        status = args[1] if len(args) > 1 else ""
        if str(status).startswith(("4", "5")):
            super().log_message(fmt, *args)


class GameServer(ThreadingHTTPServer):
    tls = None  # set to an SSLContext to serve HTTPS

    def process_request_thread(self, request, client_address):
        # Runs in the worker thread, so one stalled phone cannot block the rest.
        if self.tls:
            try:
                request.settimeout(30)
                if request.recv(1, socket.MSG_PEEK) != b"\x16":  # not a TLS hello: plain http
                    self.redirect_to_https(request)
                    self.shutdown_request(request)
                    return
                request = self.tls.wrap_socket(request, server_side=True)
                request.settimeout(None)
            except OSError:  # includes SSLError and timeouts
                self.shutdown_request(request)
                return
        super().process_request_thread(request, client_address)

    def redirect_to_https(self, request):
        """Phones open a typed address as http://, so send them to the https one."""
        head = request.recv(8192).decode("latin-1").split("\r\n")
        parts = head[0].split(" ")
        host = next((h[5:].strip() for h in head if h.lower().startswith("host:")), "")
        if len(parts) < 2 or not host or not parts[1].startswith("/"):
            return
        request.sendall((
            "HTTP/1.1 302 Found\r\nLocation: https://%s%s\r\n"
            "Cache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n" % (host, parts[1])
        ).encode("latin-1"))


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8200
    handler = partial(NoCacheHandler, directory=ROOT)
    server = GameServer(("", port), handler)
    scheme = "http"
    if len(sys.argv) > 3:  # serve.py PORT CERT KEY: phones only allow tilt over HTTPS
        import ssl
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(sys.argv[2], sys.argv[3])
        server.tls = context
        scheme = "https"
    print("NEON STREET RUN (no-cache) -> %s://localhost:%d" % (scheme, port))
    print("serving %s" % ROOT)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")


if __name__ == "__main__":
    main()
