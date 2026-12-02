"""
Private object storage with atomic promotion.

Outputs have deterministic keys per (asset, profile version). They are written to a
staging prefix, verified, then promoted. `manifest.json` marks a complete output:
on a filesystem the whole folder is renamed; on S3 the manifest is written last.
"""

import hashlib
import json
import os
import shutil
from pathlib import Path

from .errors import ProcessingError


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def build_manifest(directory: Path, info: dict) -> dict:
    files = {
        p.relative_to(directory).as_posix(): _digest(p.read_bytes())
        for p in sorted(directory.rglob("*"))
        if p.is_file() and p.name != "manifest.json"
    }
    manifest = {**info, "files": files}
    (directory / "manifest.json").write_text(json.dumps(manifest, indent=1, sort_keys=True), "utf-8")
    return manifest


class FsStorage:
    def __init__(self, root: Path):
        self.root = Path(root).resolve()

    def _path(self, key: str) -> Path:
        if not self.root.is_dir():
            raise ProcessingError("storage volume is not available")
        target = (self.root / key).resolve()
        if self.root not in target.parents:
            raise ProcessingError("unsafe storage key")
        return target

    def download(self, key: str, destination: Path) -> None:
        source = self._path(key)
        if not source.is_file():
            raise ProcessingError("source object is missing from storage")
        try:
            shutil.copyfile(source, destination)
        except OSError as exc:
            raise ProcessingError("storage read failed") from exc

    def read(self, key: str) -> bytes | None:
        target = self._path(key)
        return target.read_bytes() if target.is_file() else None

    def delete_prefix(self, prefix: str) -> None:
        shutil.rmtree(self._path(prefix), ignore_errors=True)

    def _copy_tree(self, directory: Path, prefix: str) -> None:
        try:
            shutil.copytree(directory, self._path(prefix))
        except OSError as exc:
            raise ProcessingError("storage write failed") from exc

    def publish(self, directory: Path, prefix: str, staging: str) -> None:
        self.delete_prefix(staging)
        try:
            self._copy_tree(directory, staging)
            self._verify_prefix(staging)
            final = self._path(prefix)
            if existing := self.complete_manifest(prefix):
                if existing["sourceSha256"] == json.loads((directory / "manifest.json").read_text("utf-8"))["sourceSha256"]:
                    return  # another delivery already promoted an equivalent output
            self.delete_prefix(prefix)
            final.parent.mkdir(parents=True, exist_ok=True)
            try:
                os.replace(self._path(staging), final)
            except OSError as exc:
                if not self.complete_manifest(prefix):
                    raise ProcessingError("could not promote processed output") from exc
        finally:
            self.delete_prefix(staging)

    def _verify_prefix(self, prefix: str) -> None:
        if self.complete_manifest(prefix) is None:
            raise ProcessingError("written output failed verification")

    def complete_manifest(self, prefix: str) -> dict | None:
        """The manifest, only if every listed file is present with the right content."""
        raw = self.read(f"{prefix}/manifest.json")
        if raw is None:
            return None
        try:
            manifest = json.loads(raw)
            for name, digest in manifest["files"].items():
                data = self.read(f"{prefix}/{name}")
                if data is None or _digest(data) != digest:
                    return None
        except (ValueError, KeyError):
            return None
        return manifest


class S3Storage(FsStorage):
    """Any S3-compatible bucket. Shares verification logic; only the object calls differ."""

    def __init__(self, client, bucket: str):  # noqa: D107 - deliberately no filesystem root
        self.client, self.bucket = client, bucket

    def _call(self, name: str, **kwargs):
        try:
            return getattr(self.client, name)(Bucket=self.bucket, **kwargs)
        except Exception as exc:
            if exc.__class__.__name__ == "NoSuchKey":
                raise
            raise ProcessingError("object storage request failed") from exc

    def download(self, key: str, destination: Path) -> None:
        data = self.read(key)
        if data is None:
            raise ProcessingError("source object is missing from storage")
        destination.write_bytes(data)

    def read(self, key: str) -> bytes | None:
        try:
            return self._call("get_object", Key=key)["Body"].read()
        except ProcessingError:
            raise
        except Exception:
            return None

    def delete_prefix(self, prefix: str) -> None:
        listed = self._call("list_objects_v2", Prefix=f"{prefix}/")
        for item in listed.get("Contents", []):
            self._call("delete_object", Key=item["Key"])

    def publish(self, directory: Path, prefix: str, staging: str) -> None:
        mine = json.loads((directory / "manifest.json").read_text("utf-8"))
        existing = self.complete_manifest(prefix)
        if existing and existing["sourceSha256"] == mine["sourceSha256"]:
            return
        self.delete_prefix(prefix)
        for name in mine["files"]:
            self._call("put_object", Key=f"{prefix}/{name}", Body=(directory / name).read_bytes())
        # Written last: readers treat a prefix without a verified manifest as incomplete.
        self._call("put_object", Key=f"{prefix}/manifest.json", Body=(directory / "manifest.json").read_bytes())
        self._verify_prefix(prefix)


def storage_from_env(repo_root: Path):
    if os.environ.get("STORAGE_DRIVER") == "s3":
        import boto3
        from botocore.config import Config

        client = boto3.client(
            "s3",
            endpoint_url=os.environ["S3_ENDPOINT"],
            aws_access_key_id=os.environ["S3_ACCESS_KEY"],
            aws_secret_access_key=os.environ["S3_SECRET_KEY"],
            region_name=os.environ.get("S3_REGION") or "us-east-1",
            config=Config(connect_timeout=2, read_timeout=20, retries={"max_attempts": 3}),
        )
        return S3Storage(client, os.environ["S3_BUCKET"])
    return FsStorage(repo_root / (os.environ.get("STORAGE_FS_ROOT") or ".local/storage"))
