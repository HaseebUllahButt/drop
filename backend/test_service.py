import os
os.environ.setdefault("DOWNLOADER_API_KEY", "test-only-key-" + "x" * 32)
import json
import socket
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
import app as service
from egress import public_addresses


class SecurityTests(unittest.TestCase):
    def test_private_and_mixed_dns_answers_rejected(self):
        for addresses in [["127.0.0.1"], ["169.254.169.254"], ["10.0.0.1"], ["93.184.216.34", "192.168.1.1"]]:
            answers = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 443)) for ip in addresses]
            with self.subTest(addresses=addresses), patch("socket.getaddrinfo", return_value=answers):
                with self.assertRaises(ValueError):
                    public_addresses("example.test", 443)

    def test_invalid_urls_rejected(self):
        for url in ["file:///etc/passwd", "ftp://example.com/video", "https://user:pass@example.com", "http://127.0.0.1/a.mp4", "https://example.com:22/video"]:
            with self.subTest(url=url), self.assertRaises(service.HTTPException):
                service.validate_url(url)


class APITests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(service.app)
        cls.auth = {"Authorization": f"Bearer {service.API_KEY}"}

    def tearDown(self):
        service.VIDEOS.clear()
        service.JOBS.clear()

    def test_auth_required_even_for_file(self):
        self.assertEqual(self.client.get("/health").status_code, 401)
        self.assertEqual(self.client.get("/files/" + "a" * 32).status_code, 401)
        self.assertEqual(self.client.get("/health", headers=self.auth).status_code, 200)

    def test_metadata_does_not_leak_source_media_urls(self):
        metadata = {"title": "Test clip", "duration": 10, "formats": [{"height": 720, "vcodec": "avc1", "protocol": "https", "url": "https://secret-signed-url.test"}]}
        with patch.object(service, "validate_url"), patch.object(service, "run", return_value=json.dumps(metadata)):
            response = self.client.post("/inspect", headers=self.auth, json={"url": "https://example.com/video"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["qualities"], [720])
        self.assertNotIn("secret-signed", response.text)
        self.assertEqual(len(response.json()["id"]), 32)

    def test_busy_and_expired_requests(self):
        with patch.object(service, "SLOTS") as slots:
            slots.acquire.return_value = False
            response = self.client.post("/inspect", headers=self.auth, json={"url": "https://example.com/video"})
            self.assertEqual(response.status_code, 429)
        response = self.client.post("/jobs", headers=self.auth, json={"video_id": "a" * 32, "quality": 720})
        self.assertEqual(response.status_code, 410)

    def test_unsupported_quality(self):
        service.VIDEOS["a" * 32] = {"created": time.time(), "qualities": [720]}
        response = self.client.post("/jobs", headers=self.auth, json={"video_id": "a" * 32, "quality": 2160})
        self.assertEqual(response.status_code, 400)

    def test_file_download_and_job_privacy(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "test.mp4"
            path.write_bytes(b"test video data")
            key = "b" * 32
            service.JOBS[key] = {"id": key, "status": "ready", "progress": 100, "updated": time.time(), "path": str(path), "filename": "Test video.mp4"}
            response = self.client.get(f"/jobs/{key}", headers=self.auth)
            self.assertNotIn("path", response.json())
            response = self.client.get(f"/files/{key}", headers=self.auth)
            self.assertEqual(response.content, b"test video data")
            self.assertIn("attachment", response.headers["content-disposition"])

    def test_expired_files_removed(self):
        key = "c" * 32
        directory = service.ROOT / key
        directory.mkdir(exist_ok=True)
        (directory / "video.mp4").write_bytes(b"data")
        service.JOBS[key] = {"status": "ready", "updated": time.time() - service.TTL - 1}
        service.cleanup()
        self.assertNotIn(key, service.JOBS)
        self.assertFalse(directory.exists())


if __name__ == "__main__":
    unittest.main()
