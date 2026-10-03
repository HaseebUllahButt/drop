"""Local-only forward proxy: resolve once, reject non-public IPs, then connect by IP.

All yt-dlp HTTP(S) traffic uses this proxy, including redirects and media URLs.
It prevents user-supplied links from reaching private networks or cloud metadata.
"""
import ipaddress
import select
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit


def public_addresses(host, port):
    addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not addresses:
        raise ValueError("Host did not resolve")
    for family, kind, proto, _, address in addresses:
        ip = ipaddress.ip_address(address[0])
        if not ip.is_global or (ip.version == 6 and (ip.ipv4_mapped or ip.sixtofour or ip.teredo)):
            raise ValueError("Private or special network addresses are not allowed")
    return addresses


def connect_public(host, port):
    if port not in (80, 443):
        raise ValueError("Only HTTP and HTTPS ports are allowed")
    for family, kind, proto, _, address in public_addresses(host, port):
        connection = socket.socket(family, kind, proto)
        connection.settimeout(20)
        try:
            connection.connect(address)
            return connection
        except OSError:
            connection.close()
    raise OSError("Cannot connect to host")


class Proxy(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def relay(self, remote):
        while True:
            readable, _, _ = select.select([self.connection, remote], [], [], 30)
            if not readable:
                return
            for source in readable:
                data = source.recv(65536)
                if not data:
                    return
                (remote if source is self.connection else self.connection).sendall(data)

    def do_CONNECT(self):
        try:
            target = urlsplit("//" + self.path)
            remote = connect_public(target.hostname, target.port or 443)
        except (OSError, ValueError):
            self.send_error(403, "Destination unavailable or blocked")
            return
        self.send_response(200, "Connection established")
        self.end_headers()
        try:
            with remote:
                self.relay(remote)
        except OSError:
            pass
        self.close_connection = True

    def forward(self):
        try:
            target = urlsplit(self.path)
            if target.scheme != "http" or target.username or target.password:
                raise ValueError("Invalid target")
            # Only fixed-length, bounded request bodies are forwarded.
            length = int(self.headers.get("Content-Length", "0"))
            if self.headers.get("Transfer-Encoding") or not 0 <= length <= 2_000_000:
                raise ValueError("Invalid body")
            body = self.rfile.read(length) if length else b""
            with connect_public(target.hostname, target.port or 80) as remote:
                path = (target.path or "/") + ("?" + target.query if target.query else "")
                head = f"{self.command} {path} HTTP/1.1\r\nHost: {target.netloc}\r\nConnection: close\r\n"
                for name, value in self.headers.items():
                    if name.lower() not in ("host", "connection", "proxy-connection", "proxy-authorization"):
                        head += f"{name}: {value}\r\n"
                remote.sendall((head + "\r\n").encode("latin1") + body)
                while data := remote.recv(65536):
                    self.connection.sendall(data)
        except (OSError, ValueError):
            self.send_error(403, "Destination unavailable or blocked")
        self.close_connection = True

    do_GET = forward
    do_POST = forward
    do_HEAD = forward


def start_proxy():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Proxy)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_port}"
