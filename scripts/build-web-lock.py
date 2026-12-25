#!/usr/bin/env python3
"""Build into a private generation, flock the output, and atomically exchange it."""
from __future__ import annotations

import ctypes
import errno
import fcntl
import hashlib
import json
import os
import platform
import secrets
import shutil
import signal
import stat
import sys
import time
from pathlib import Path

STATIC_FILES = ("index.html", "app.js", "manifest.webmanifest", "service-worker.js")
STATIC_DIRECTORIES = ("assets", "components", "services", "styles", "utils")
LOCK_TIMEOUT_SECONDS = 30
LOCK_RECORD_SLOT_BYTES = 4096
LOCK_RECORD_SLOTS = 2


class PublicationCommittedError(RuntimeError):
    """The atomic swap committed; cleanup or a later step failed."""


class PublicationOutcomeUncertain(RuntimeError):
    """A racing writer prevented a safe rollback; retain all recovery material."""


def _absolute_output_path(value: str) -> Path:
    if not isinstance(value, str) or not value or "\0" in value:
        raise ValueError("build output path is invalid")
    if ".." in Path(value).parts:
        raise ValueError("build output path cannot contain parent traversal")
    output = Path(os.path.abspath(value))
    if output == Path(output.anchor) or output.name in ("", ".", ".."):
        raise ValueError("build output path must name a child entry")
    return output


def _open_safe_parent(parent: Path) -> int:
    """Open each directory component without following symlinks; create only missing parents."""
    current = Path(parent.anchor)
    flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(current, flags)
    try:
        for part in parent.parts[1:]:
            try:
                next_fd = os.open(part, flags, dir_fd=fd)
            except FileNotFoundError:
                try:
                    os.mkdir(part, mode=0o755, dir_fd=fd)
                except FileExistsError:
                    pass
                next_fd = os.open(part, flags, dir_fd=fd)
            except OSError as error:
                if error.errno in (errno.ELOOP, errno.ENOTDIR):
                    raise ValueError("build output parent contains a symlink or non-directory component") from error
                raise
            os.close(fd)
            fd = next_fd
            current = current / part
        return fd
    except BaseException:
        os.close(fd)
        raise


def _entry_identity(path: Path) -> dict | None:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    return {"device": info.st_dev, "inode": info.st_ino, "mode": info.st_mode}


def _entry_identity_at(parent_fd: int, name: str) -> dict | None:
    try:
        info = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
    except FileNotFoundError:
        return None
    return {"device": info.st_dev, "inode": info.st_ino, "mode": info.st_mode}


def _validate_output_entry(output: Path, parent_fd: int | None = None) -> dict | None:
    identity = _entry_identity(output) if parent_fd is None else _entry_identity_at(parent_fd, output.name)
    if identity is not None and stat.S_ISLNK(identity["mode"]):
        raise ValueError("build output cannot be a symbolic link")
    if identity is not None and not stat.S_ISDIR(identity["mode"]):
        raise ValueError("existing build output must be a real directory")
    return identity


def _process_start_identity(pid: int) -> str:
    try:
        # Linux /proc field 22 distinguishes a live process from a reused PID.
        stat = Path(f"/proc/{pid}/stat").read_text(encoding="ascii")
        return stat[stat.rfind(")") + 2 :].split()[19]
    except (OSError, IndexError):
        return "unavailable"


def _boot_identity() -> str:
    try:
        return Path("/proc/sys/kernel/random/boot_id").read_text(encoding="ascii").strip()
    except OSError:
        return platform.node()


def _decode_record(raw: bytes, slot: int) -> dict | None:
    try:
        value = json.loads(raw.split(b"\0", 1)[0].decode("utf-8"))
        generation = value["generation"]
        owner = value["owner"]
        checksum = value["sha256"]
        material = json.dumps({"generation": generation, "owner": owner}, sort_keys=True, separators=(",", ":")).encode("utf-8")
        if not isinstance(generation, int) or not isinstance(owner, dict) or checksum != hashlib.sha256(material).hexdigest():
            return None
        return {"generation": generation, "owner": owner, "slot": slot}
    except (KeyError, TypeError, ValueError, UnicodeDecodeError):
        return None


def _read_lock_record(lock_source) -> dict | None:
    try:
        if hasattr(lock_source, "fileno"):
            raw = os.pread(lock_source.fileno(), LOCK_RECORD_SLOT_BYTES * LOCK_RECORD_SLOTS, 0)
        else:
            raw = Path(lock_source).read_bytes()
    except OSError:
        return None
    records = []
    for slot in range(LOCK_RECORD_SLOTS):
        start = slot * LOCK_RECORD_SLOT_BYTES
        if start >= len(raw):
            continue
        record = _decode_record(raw[start : start + LOCK_RECORD_SLOT_BYTES], slot)
        if record:
            records.append(record)
    return max(records, key=lambda item: item["generation"], default=None)


def _write_owner(lock_file, owner: dict, previous_record: dict | None) -> dict:
    generation = (previous_record["generation"] + 1) if previous_record else 1
    slot = 1 - previous_record["slot"] if previous_record else 0
    material = json.dumps({"generation": generation, "owner": owner}, sort_keys=True, separators=(",", ":")).encode("utf-8")
    envelope = json.dumps({"generation": generation, "owner": owner, "sha256": hashlib.sha256(material).hexdigest()}, separators=(",", ":")).encode("utf-8")
    if len(envelope) >= LOCK_RECORD_SLOT_BYTES:
        raise ValueError("build lock owner record exceeds its fixed slot")
    record_bytes = envelope + b"\0" * (LOCK_RECORD_SLOT_BYTES - len(envelope))
    offset = slot * LOCK_RECORD_SLOT_BYTES
    written = 0
    while written < len(record_bytes):
        written += os.pwrite(lock_file.fileno(), record_bytes[written:], offset + written)
    os.fsync(lock_file.fileno())
    return {"generation": generation, "owner": owner, "slot": slot}


def _safe_cleanup_orphan(previous: dict | None, output: Path) -> bool:
    if not previous or previous.get("output") != str(output):
        return False
    token = previous.get("token")
    workspace_value = previous.get("workspace")
    if not isinstance(token, str) or len(token) != 48 or any(c not in "0123456789abcdef" for c in token):
        return False
    if not isinstance(workspace_value, str):
        return previous.get("workspace") is None
    workspace = Path(workspace_value)
    expected_name = f".{output.name}.bloudia-stage-{token}"
    if workspace.parent != output.parent or workspace.name != expected_name:
        return False
    marker = output.parent / f"{expected_name}.owner"
    try:
        marker_info = marker.lstat()
        if not stat.S_ISREG(marker_info.st_mode):
            return False
        marker_data = json.loads(marker.read_text(encoding="utf-8"))
        if marker_data != {"format": "bloudia-build-stage-v1", "token": token, "output": str(output)}:
            return False
        workspace_info = workspace.lstat()
        if not stat.S_ISDIR(workspace_info.st_mode):
            return False
    except FileNotFoundError:
        # A missing workspace means a prior cleanup completed before its marker unlink.
        try:
            marker.unlink(missing_ok=True)
            return True
        except OSError:
            return False
    except (OSError, ValueError):
        return False
    try:
        shutil.rmtree(workspace)
        marker.unlink(missing_ok=True)
        return True
    except OSError:
        return False


def _copy_tree(source: Path, destination: Path) -> None:
    destination.mkdir(parents=True, exist_ok=True)
    with os.scandir(source) as entries:
        for entry in entries:
            source_entry = Path(entry.path)
            target_entry = destination / entry.name
            if entry.is_dir(follow_symlinks=False):
                _copy_tree(source_entry, target_entry)
            elif entry.is_file(follow_symlinks=False):
                shutil.copy2(source_entry, target_entry, follow_symlinks=False)


def _fsync_tree(directory: Path) -> None:
    for root, directories, files in os.walk(directory, topdown=False, followlinks=False):
        root_path = Path(root)
        for name in files:
            file_path = root_path / name
            try:
                info = file_path.lstat()
                if stat.S_ISREG(info.st_mode):
                    descriptor = os.open(file_path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
                    try:
                        os.fsync(descriptor)
                    finally:
                        os.close(descriptor)
            except FileNotFoundError:
                raise OSError(errno.ESTALE, "staged file changed before publication", str(file_path))
        for name in directories:
            directory_path = root_path / name
            if directory_path.is_symlink():
                raise OSError(errno.ELOOP, "staged directory contains a symlink", str(directory_path))
        descriptor = os.open(root_path, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0))
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)
    workspace_descriptor = os.open(directory.parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0))
    try:
        os.fsync(workspace_descriptor)
    finally:
        os.close(workspace_descriptor)


def _rename_noreplace(source: Path, destination: Path, parent_fd: int | None = None) -> None:
    if sys.platform.startswith("linux"):
        libc = ctypes.CDLL(None, use_errno=True)
        renameat2 = getattr(libc, "renameat2", None)
        if renameat2 is None:
            raise OSError(errno.ENOSYS, "atomic renameat2 is unavailable")
        renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
        renameat2.restype = ctypes.c_int
        dir_fd = -100 if parent_fd is None else parent_fd
        source_name = os.fsencode(source if parent_fd is None else source.relative_to(destination.parent).as_posix())
        destination_name = os.fsencode(destination if parent_fd is None else destination.name)
        result = renameat2(dir_fd, source_name, dir_fd, destination_name, 1)  # RENAME_NOREPLACE
        if result != 0:
            error = ctypes.get_errno()
            raise OSError(error, os.strerror(error), str(destination))
        return
    if sys.platform == "darwin":
        libc = ctypes.CDLL(None, use_errno=True)
        renameatx_np = getattr(libc, "renameatx_np", None)
        if renameatx_np is None or parent_fd is None:
            raise OSError(errno.ENOSYS, "atomic descriptor-relative renameatx_np is unavailable")
        renameatx_np.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
        renameatx_np.restype = ctypes.c_int
        source_name = os.fsencode(source.relative_to(destination.parent).as_posix())
        result = renameatx_np(parent_fd, source_name, parent_fd, os.fsencode(destination.name), 0x00000004)  # RENAME_EXCL
        if result != 0:
            error = ctypes.get_errno()
            raise OSError(error, os.strerror(error), str(destination))
        return
    raise OSError(errno.ENOTSUP, "atomic no-replace directory publication is unsupported on this platform")


def _exchange_directories(source: Path, destination: Path, parent_fd: int | None = None) -> None:
    if sys.platform.startswith("linux"):
        libc = ctypes.CDLL(None, use_errno=True)
        renameat2 = getattr(libc, "renameat2", None)
        if renameat2 is None:
            raise OSError(errno.ENOSYS, "atomic directory exchange is unavailable")
        renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
        renameat2.restype = ctypes.c_int
        dir_fd = -100 if parent_fd is None else parent_fd
        source_name = os.fsencode(source if parent_fd is None else source.relative_to(destination.parent).as_posix())
        destination_name = os.fsencode(destination if parent_fd is None else destination.name)
        result = renameat2(dir_fd, source_name, dir_fd, destination_name, 2)  # RENAME_EXCHANGE
        if result != 0:
            error = ctypes.get_errno()
            raise OSError(error, os.strerror(error), str(destination))
        return
    if sys.platform == "darwin":
        libc = ctypes.CDLL(None, use_errno=True)
        renameatx_np = getattr(libc, "renameatx_np", None)
        if renameatx_np is None or parent_fd is None:
            raise OSError(errno.ENOSYS, "atomic descriptor-relative directory exchange is unavailable")
        renameatx_np.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
        renameatx_np.restype = ctypes.c_int
        source_name = os.fsencode(source.relative_to(destination.parent).as_posix())
        result = renameatx_np(parent_fd, source_name, parent_fd, os.fsencode(destination.name), 0x00000002)  # RENAME_SWAP
        if result != 0:
            error = ctypes.get_errno()
            raise OSError(error, os.strerror(error), str(destination))
        return
    raise OSError(errno.ENOTSUP, "atomic directory exchange is unsupported on this platform")


def _publish(
    payload: Path,
    output: Path,
    expected_previous: dict | None,
    failpoint: str = "",
    parent_fd: int | None = None,
) -> None:
    current = _entry_identity(output) if parent_fd is None else _entry_identity_at(parent_fd, output.name)
    if current != expected_previous:
        raise OSError(errno.EBUSY, "build output changed during validation", str(output))
    if current is None:
        if failpoint == "during-publish":
            raise OSError(errno.EIO, "injected atomic publication failure before commit")
        _rename_noreplace(payload, output, parent_fd)
        if parent_fd is not None:
            try:
                os.fsync(parent_fd)
            except OSError as error:
                raise PublicationCommittedError("initial publication is active but directory durability could not be confirmed") from error
        return
    if not stat.S_ISDIR(current["mode"]):
        raise ValueError("existing build output must be a real directory")
    new_identity = _entry_identity(payload)
    if new_identity is None or not stat.S_ISDIR(new_identity["mode"]):
        raise ValueError("staged build payload is not a real directory")
    if failpoint == "during-publish":
        raise OSError(errno.EIO, "injected atomic exchange failure before commit")
    if failpoint == "replace-output-during-validation":
        displaced = output.parent / f".{output.name}.bloudia-race-original"
        race_target = output.parent / f".{output.name}.bloudia-race-target"
        if displaced.exists() or not race_target.is_dir():
            raise ValueError("race test fixture is invalid")
        os.rename(output, displaced)
        os.symlink(race_target, output)
    _exchange_directories(payload, output, parent_fd)
    moved_entry = _entry_identity(payload) if parent_fd is None else _entry_identity_at(parent_fd, payload.relative_to(output.parent).as_posix())
    if moved_entry != expected_previous:
        active_entry = _entry_identity(output) if parent_fd is None else _entry_identity_at(parent_fd, output.name)
        if active_entry == new_identity:
            try:
                _exchange_directories(payload, output, parent_fd)
                if parent_fd is not None:
                    os.fsync(parent_fd)
            except OSError as rollback_error:
                raise PublicationOutcomeUncertain(
                    "output changed during publication and atomic recovery could not restore it"
                ) from rollback_error
            raise OSError(errno.EBUSY, "build output was replaced during validation; publication was rolled back", str(output))
        raise PublicationOutcomeUncertain(
            "output changed during publication; new generation state is uncertain and staging was retained"
        )
    if parent_fd is not None:
        try:
            os.fsync(parent_fd)
        except OSError as error:
            raise PublicationCommittedError("new generation is active but directory durability could not be confirmed") from error


def _parent_is_alive(parent_pid: int, parent_start: str) -> bool:
    if os.getppid() != parent_pid:
        return False
    try:
        os.kill(parent_pid, 0)
    except OSError:
        return False
    current_start = _process_start_identity(parent_pid)
    return parent_start == "unavailable" or current_start == parent_start


def build(root_value: str, output_value: str, failpoint: str = "", hold_ms: int = 0) -> Path:
    root = Path(root_value).resolve()
    output = _absolute_output_path(output_value)
    if output == root or root.is_relative_to(output):
        raise ValueError("build output cannot contain the source root")
    if not root.is_dir():
        raise ValueError("source root is not a directory")

    parent_fd = _open_safe_parent(output.parent)
    try:
        previous_output_identity = _validate_output_entry(output, parent_fd)
    finally:
        os.close(parent_fd)

    parent_pid = os.getppid()
    parent_start = _process_start_identity(parent_pid)
    lock_path = output.parent / f".{output.name}.bloudia-build.lock"
    lock_flags = os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0)
    try:
        lock_fd = os.open(lock_path, lock_flags, 0o600)
    except OSError as error:
        if error.errno in (errno.ELOOP, errno.EMLINK):
            raise ValueError("build lock path cannot be a symbolic link") from error
        raise
    lock_info = os.fstat(lock_fd)
    if not stat.S_ISREG(lock_info.st_mode):
        os.close(lock_fd)
        raise ValueError("build lock path must be a regular file")
    lock_file = os.fdopen(lock_fd, "r+b", buffering=0)
    deadline = time.monotonic() + LOCK_TIMEOUT_SECONDS
    while True:
        try:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            break
        except BlockingIOError:
            if time.monotonic() >= deadline:
                lock_file.close()
                raise TimeoutError("timed out waiting for the build output lock")
            time.sleep(0.025)

    try:
        lock_path_identity = _entry_identity(lock_path)
        held_lock_info = os.fstat(lock_file.fileno())
        if lock_path_identity is None or lock_path_identity["device"] != held_lock_info.st_dev or lock_path_identity["inode"] != held_lock_info.st_ino:
            raise RuntimeError("build lock path was replaced; refusing to publish")
    except BaseException:
        lock_file.close()
        raise
    fresh_parent_fd = _open_safe_parent(output.parent)
    try:
        # Snapshot the output only after obtaining the lock; queued builds must see the
        # generation committed by the preceding owner, not their pre-lock snapshot.
        previous_output_identity = _validate_output_entry(output, fresh_parent_fd)
    finally:
        os.close(fresh_parent_fd)
    previous_record = _read_lock_record(lock_file)
    previous = previous_record["owner"] if previous_record else None
    if previous:
        prior_publication = previous.get("publication")
        if isinstance(prior_publication, dict):
            prior_state = prior_publication.get("state")
            old_identity = prior_publication.get("old_identity")
            new_identity = prior_publication.get("new_identity")
            if prior_state == "committing":
                recoverable = previous_output_identity == old_identity or (new_identity is not None and previous_output_identity == new_identity)
            elif prior_state == "committed":
                recoverable = new_identity is not None and previous_output_identity == new_identity
            elif prior_state in ("building", "aborted"):
                recoverable = previous_output_identity == old_identity
            else:
                recoverable = False
            if not recoverable:
                lock_file.close()
                raise RuntimeError("active output does not match the durable publication record; refusing recovery")
    inherited_cleanup = []
    if previous:
        pending = previous.get("cleanup_pending", [])
        if not isinstance(pending, list) or any(not isinstance(item, dict) or item.get("output") != str(output) for item in pending):
            lock_file.close()
            raise RuntimeError("build recovery metadata is invalid; refusing to clean or publish")
        inherited_cleanup.extend(pending)
        previous_workspace = previous.get("workspace")
        if previous_workspace is not None:
            if not isinstance(previous_workspace, str):
                lock_file.close()
                raise RuntimeError("build recovery workspace is invalid")
            inherited_cleanup.append({
                "output": previous.get("output"),
                "token": previous.get("token"),
                "workspace": previous_workspace,
            })
    deduplicated = {entry.get("token"): entry for entry in inherited_cleanup if isinstance(entry.get("token"), str)}
    owner = {
        "format": "bloudia-build-lock-v1",
        "token": secrets.token_hex(24),
        "pid": os.getpid(),
        "host": platform.node(),
        "boot": _boot_identity(),
        "process_start": _process_start_identity(os.getpid()),
        "output": str(output),
        "workspace": None,
        "cleanup_pending": list(deduplicated.values()),
        "publication": {"state": "building", "old_identity": previous_output_identity},
    }
    owner_record = _write_owner(lock_file, owner, previous_record)
    workspace: Path | None = None
    marker: Path | None = None
    payload: Path | None = None
    published = False
    try:
        if not _parent_is_alive(parent_pid, parent_start):
            raise RuntimeError("build parent exited before acquiring the output lock")
        if hold_ms > 0:
            time.sleep(min(hold_ms, 30_000) / 1000)
        if not _parent_is_alive(parent_pid, parent_start):
            raise RuntimeError("build parent exited while waiting to publish")

        token = owner["token"]
        workspace = output.parent / f".{output.name}.bloudia-stage-{token}"
        marker = output.parent / f"{workspace.name}.owner"
        owner["workspace"] = str(workspace)
        owner_record = _write_owner(lock_file, owner, owner_record)
        marker_data = {"format": "bloudia-build-stage-v1", "token": token, "output": str(output)}
        marker_fd = os.open(marker, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
        with os.fdopen(marker_fd, "w", encoding="utf-8") as marker_file:
            marker_file.write(json.dumps(marker_data, separators=(",", ":")))
            marker_file.flush()
            os.fsync(marker_file.fileno())
        workspace.mkdir(mode=0o700)
        payload = workspace / "payload"
        payload.mkdir()
        for name in STATIC_FILES:
            source_file = root / name
            if source_file.is_symlink() or not source_file.is_file():
                raise ValueError(f"required static source file is missing or unsafe: {name}")
            shutil.copy2(source_file, payload / name, follow_symlinks=False)
        for name in STATIC_DIRECTORIES:
            source_directory = root / name
            if source_directory.is_symlink() or not source_directory.is_dir():
                raise ValueError(f"required static source directory is missing or unsafe: {name}")
            _copy_tree(source_directory, payload / name)
        if failpoint == "crash-after-stage":
            os.kill(os.getpid(), signal.SIGKILL)
        if not _parent_is_alive(parent_pid, parent_start):
            raise RuntimeError("build parent exited before publication")
        if failpoint == "publish-error":
            raise OSError(errno.EIO, "injected publication failure before commit")

        _fsync_tree(payload)
        fresh_parent_fd = _open_safe_parent(output.parent)
        try:
            path_lock_identity = _entry_identity(lock_path)
            held_lock_info = os.fstat(lock_file.fileno())
            if path_lock_identity is None or path_lock_identity["device"] != held_lock_info.st_dev or path_lock_identity["inode"] != held_lock_info.st_ino:
                raise RuntimeError("build lock path changed before publication")
            if _validate_output_entry(output, fresh_parent_fd) != previous_output_identity:
                raise OSError(errno.EBUSY, "build output changed during staging", str(output))
            os.fsync(fresh_parent_fd)
            owner["publication"] = {
                "state": "committing",
                "old_identity": previous_output_identity,
                "new_identity": _entry_identity(payload),
            }
            owner_record = _write_owner(lock_file, owner, owner_record)
            if failpoint == "crash-during-publish":
                os.kill(os.getpid(), signal.SIGKILL)
            try:
                _publish(payload, output, previous_output_identity, failpoint, fresh_parent_fd)
            except PublicationCommittedError:
                published = True
                raise
            published = True
            os.fsync(fresh_parent_fd)
        finally:
            os.close(fresh_parent_fd)

        owner["publication"] = {
            "state": "committed",
            "old_identity": previous_output_identity,
            "new_identity": _entry_identity(output),
        }
        owner_record = _write_owner(lock_file, owner, owner_record)
        if failpoint == "after-publish-error":
            raise PublicationCommittedError("injected failure after atomic commit")
        if failpoint == "crash-after-publish":
            os.kill(os.getpid(), signal.SIGKILL)

        # Older recovery generations are retired only after this new generation committed.
        while owner["cleanup_pending"]:
            retired = owner["cleanup_pending"][0]
            if not _safe_cleanup_orphan(retired, output):
                raise PublicationCommittedError("new generation is active; prior-generation cleanup remains pending")
            owner["cleanup_pending"].pop(0)
            owner_record = _write_owner(lock_file, owner, owner_record)
        if previous_output_identity is None and workspace is not None and marker is not None:
            if not _safe_cleanup_orphan(owner, output):
                raise PublicationCommittedError("new generation is active; empty staging cleanup remains pending")
            owner["workspace"] = None
            owner_record = _write_owner(lock_file, owner, owner_record)
        return output
    except BaseException as error:
        active_identity = _entry_identity(output)
        committed = published or isinstance(error, (PublicationCommittedError, PublicationOutcomeUncertain))
        if not committed and owner.get("publication", {}).get("new_identity") is not None:
            committed = active_identity == owner["publication"].get("new_identity")
        if committed:
            if isinstance(error, PublicationOutcomeUncertain):
                raise
            if not isinstance(error, PublicationCommittedError):
                raise PublicationCommittedError("new generation may already be active; recovery data was retained") from error
            raise
        if workspace is not None and marker is not None:
            if _safe_cleanup_orphan(owner, output):
                owner["workspace"] = None
                owner["publication"] = {"state": "aborted", "old_identity": previous_output_identity}
                try:
                    _write_owner(lock_file, owner, owner_record)
                except OSError:
                    pass
        raise
    finally:
        lock_file.close()  # the kernel releases flock on normal exit and abrupt process death


if __name__ == "__main__":
    try:
        result = build(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "", int(sys.argv[4]) if len(sys.argv) > 4 else 0)
        sys.stdout.write(json.dumps({"outputDirectory": str(result)}) + "\n")
    except PublicationCommittedError as error:
        sys.stderr.write(f"Publication committed: the new generation is active; prior-generation cleanup/recovery is pending ({type(error).__name__}).\n")
        sys.exit(1)
    except PublicationOutcomeUncertain as error:
        sys.stderr.write(f"Publication outcome is uncertain ({type(error).__name__}); staging and prior generations were retained. Do not assume the old generation is active.\n")
        sys.exit(1)
    except BaseException as error:
        reason = str(error).replace("\n", " ")[:240]
        sys.stderr.write(f"Build failed before commit ({type(error).__name__}); the previous output remains active. {reason}\n")
        sys.exit(1)
