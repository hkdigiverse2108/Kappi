"""
Starts the Kapee backend (FastAPI) and frontend (Vite) together in this terminal.

    Windows:  python start.py
    Linux:    python3 start.py

First run also creates backend/venv and installs packages. Press Ctrl+C to stop both.
"""
import os
import shutil
import signal
import subprocess
import sys
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BACKEND_DIR = ROOT / "backend"
FRONTEND_DIR = ROOT / "frontend"
VENV_DIR = BACKEND_DIR / "venv"
IS_WINDOWS = os.name == "nt"


def get_venv_python() -> Path | None:
    candidates = (
        ("Scripts/python.exe", "Scripts/python3.exe")
        if IS_WINDOWS
        else ("bin/python", "bin/python3")
    )
    for rel in candidates:
        path = VENV_DIR / rel
        if path.exists():
            return path
    return None


def setup_backend() -> Path:
    venv_python = get_venv_python()
    if venv_python is None:
        # Remove a broken or wrong-OS venv (e.g. Windows venv copied to Linux)
        if VENV_DIR.exists():
            print("Removing incompatible backend/venv...")
            shutil.rmtree(VENV_DIR)
        print("Creating backend venv...")
        try:
            subprocess.run([sys.executable, "-m", "venv", str(VENV_DIR)], check=True)
        except subprocess.CalledProcessError:
            if not IS_WINDOWS:
                print("\nHint: On Ubuntu/Debian, install venv support first:\n  sudo apt update && sudo apt install -y python3-venv\n")
            raise
        venv_python = get_venv_python()
        if venv_python is None:
            raise RuntimeError(f"Could not find python inside {VENV_DIR}")
        subprocess.run(
            [str(venv_python), "-m", "pip", "install", "-r", str(BACKEND_DIR / "requirements.txt")],
            check=True,
        )
    else:
        # Ensure newly added packages (like httpx) are installed in an existing venv
        check = subprocess.run(
            [str(venv_python), "-c", "import fastapi, uvicorn, motor, httpx"],
            capture_output=True,
        )
        if check.returncode != 0:
            print("Updating backend packages...")
            subprocess.run(
                [str(venv_python), "-m", "pip", "install", "-r", str(BACKEND_DIR / "requirements.txt")],
                check=True,
            )
    return venv_python


def setup_frontend():
    if (FRONTEND_DIR / "node_modules").exists():
        return
    print("Installing frontend packages...")
    subprocess.run("npm install", cwd=FRONTEND_DIR, shell=True, check=True)


def start(name, cmd, cwd, shell=False):
    # The backend uses the venv's python directly, so the venv is active without activating it
    popen_kwargs = {} if IS_WINDOWS else {"start_new_session": True}
    process = subprocess.Popen(
        cmd, cwd=cwd, shell=shell,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, encoding="utf-8", errors="replace", bufsize=1,
        env={**os.environ, "PYTHONUNBUFFERED": "1"},
        **popen_kwargs,
    )

    def stream():
        for line in process.stdout:
            print(f"[{name}] {line}", end="", flush=True)

    threading.Thread(target=stream, daemon=True).start()
    return process


def stop(process):
    if process.poll() is not None:
        return
    if IS_WINDOWS:
        # npm and uvicorn --reload start child processes, so kill the whole tree
        subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True)
    else:
        os.killpg(os.getpgid(process.pid), signal.SIGTERM)


def main():
    venv_python = setup_backend()
    setup_frontend()

    processes = [
        start("backend", [str(venv_python), "run.py"], BACKEND_DIR),
        start("frontend", "npm run dev", FRONTEND_DIR, shell=True),
    ]
    print("Backend and frontend starting... press Ctrl+C to stop both.")

    try:
        # If either one stops, stop the other too
        while all(p.poll() is None for p in processes):
            threading.Event().wait(0.5)
    except KeyboardInterrupt:
        pass
    finally:
        print("\nStopping backend and frontend...")
        for p in processes:
            stop(p)


if __name__ == "__main__":
    main()
