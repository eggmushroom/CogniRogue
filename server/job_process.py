"""Own worker processes, including platform-specific startup and safe orphan cleanup."""
from __future__ import annotations

import os
import re
import signal
import subprocess
import time
from collections.abc import Callable, Iterator
from threading import Thread
from contextlib import contextmanager
from pathlib import Path
from typing import Any

DEVELOPMENT = os.environ.get("COG_DEV") == "1"


@contextmanager
def open_worker(command: list[str], cwd: Path, env: dict[str, str],
                on_error: Callable[[str], None]) -> Iterator[subprocess.Popen[str]]:
    flags = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    process = subprocess.Popen(command, cwd=cwd, env=env, creationflags=flags,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                               encoding="utf-8", errors="replace",
                               start_new_session=os.name != "nt" and not DEVELOPMENT)
    # A diagnostic on a shared pipe can split a large JSON event on stdout.
    # Drain both pipes concurrently so a full stderr buffer cannot stall the worker.
    def drain_errors() -> None:
        assert process.stderr is not None
        with process.stderr:
            for line in process.stderr:
                on_error(line.strip())

    errors = Thread(target=drain_errors, daemon=True)
    try:
        errors.start()
        yield process
    finally:
        try:
            if process.poll() is None:
                terminate_job_process(process)
        finally:
            if process.stdout is not None:
                process.stdout.close()
            if errors.ident is not None:
                errors.join()
            elif process.stderr is not None:
                process.stderr.close()


def stop_process_tree(pid: int) -> None:
    if os.name == "nt":
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True, timeout=10)
    else:
        try:
            os.killpg(pid, signal.SIGTERM)
        except ProcessLookupError:
            return
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            try:
                os.killpg(pid, 0)
            except ProcessLookupError:
                return
            time.sleep(0.05)
        try:
            os.killpg(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


def terminate_job_process(process: subprocess.Popen[str]) -> None:
    if process.poll() is not None:
        return
    if DEVELOPMENT and os.name != "nt":
        process.terminate()
    else:
        stop_process_tree(process.pid)
    try:
        process.wait(timeout=3)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=3)


def process_command_line(pid: int) -> str | None:
    if os.name == "nt":
        result = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
             "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; "
             f"$p = Get-CimInstance Win32_Process -Filter 'ProcessId = {pid}'; if ($p) {{ [Console]::Write($p.CommandLine) }}"],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10,
        )
        return result.stdout if result.returncode == 0 and result.stdout else None
    result = subprocess.run(
        ["ps", "-p", str(pid), "-o", "command="],
        capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10,
    )
    return result.stdout.strip() if result.returncode == 0 and result.stdout.strip() else None


def process_matches_job(job: dict[str, Any]) -> bool:
    try:
        pid = int(job["pid"])
        if pid <= 0:
            return False
        # A reused PID cannot identify a worker; its unique receipt argument can.
        marker = re.escape(f'--complete={job["completeFile"]}')
        command = process_command_line(pid) or ""
        flags = re.IGNORECASE if os.name == "nt" else 0
        return bool(re.search(rf'(?:^|\s)(?:"{marker}"|{marker})(?:\s|$)', command, flags))
    except (KeyError, OSError, subprocess.TimeoutExpired, TypeError, ValueError):
        return False


def stop_orphan(job: dict[str, Any]) -> None:
    if not process_matches_job(job):
        return
    try:
        pid = int(job["pid"])
        if DEVELOPMENT and os.name != "nt":
            os.kill(pid, signal.SIGKILL)
        else:
            stop_process_tree(pid)
    except OSError:
        # The worker may already have exited after the identity check.
        pass
