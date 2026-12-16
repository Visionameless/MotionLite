import base64
import json
import mimetypes
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
WEB_DIR = APP_DIR / "web"
PROJECTS_DIR = Path.home() / "Documents" / "MotionLite Projects"
ELEMENTS_DIR = Path.home() / "Documents" / "MotionLite Elements"
MEDIA_DIR = PROJECTS_DIR / "_media"
EXPORTS_DIR = Path.home() / "Videos" / "MotionLite Exports"
EDGE_PROFILE_DIR = APP_DIR / "EdgeProfile"

PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
ELEMENTS_DIR.mkdir(parents=True, exist_ok=True)
MEDIA_DIR.mkdir(parents=True, exist_ok=True)
EXPORTS_DIR.mkdir(parents=True, exist_ok=True)

EXPORT_SESSIONS = {}
EXPORT_LOCK = threading.Lock()
SERVER_INSTANCE = None
LAST_ACTIVITY = time.time()


def touch_activity():
    global LAST_ACTIVITY
    LAST_ACTIVITY = time.time()


def find_ffmpeg() -> str | None:
    ff = shutil.which("ffmpeg")
    if ff:
        return ff
    winget_ff = Path.home() / "AppData" / "Local" / "Microsoft" / "WinGet" / "Links" / "ffmpeg.exe"
    if winget_ff.exists():
        return str(winget_ff)
    return None


def find_edge() -> str | None:
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]
    for c in candidates:
        if os.path.exists(c):
            return c
    return shutil.which("msedge")


class MotionLiteHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        pass

    def _send_json(self, data: dict, status: int = 200):
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        touch_activity()
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/health":
            self._send_json({
                "ok": True,
                "ffmpeg": bool(find_ffmpeg()),
                "projectsDir": str(PROJECTS_DIR),
                "exportsDir": str(EXPORTS_DIR),
            })
            return

        if path == "/api/projects":
            files = []
            for p in sorted(PROJECTS_DIR.glob("*.mlproj"), key=lambda x: x.stat().st_mtime, reverse=True):
                if p.name == "_autosave_recovery.mlproj":
                    continue
                meta = {"width": 1080, "height": 1920, "fps": 24, "duration": 5, "layers": 0}
                try:
                    data = json.loads(p.read_text(encoding="utf-8"))
                    meta = {
                        "width": data.get("width", 1080),
                        "height": data.get("height", 1920),
                        "fps": data.get("fps", 24),
                        "duration": data.get("duration", 5),
                        "layers": len(data.get("layers", [])),
                    }
                except Exception:
                    pass
                files.append({
                    "name": p.stem,
                    "filename": p.name,
                    "modified": int(p.stat().st_mtime),
                    **meta,
                })
            self._send_json({"projects": files})
            return

        if path == "/api/project/autosave-check":
            auto_file = PROJECTS_DIR / "_autosave_recovery.mlproj"
            if auto_file.exists():
                try:
                    data = json.loads(auto_file.read_text(encoding="utf-8"))
                    self._send_json({"exists": True, "project": data, "modified": int(auto_file.stat().st_mtime)})
                    return
                except Exception:
                    pass
            self._send_json({"exists": False})
            return

        if path == "/api/elements":
            elems = []
            for p in sorted(ELEMENTS_DIR.glob("*.mlelem"), key=lambda x: x.stat().st_mtime, reverse=True):
                try:
                    data = json.loads(p.read_text(encoding="utf-8"))
                    elems.append({"name": p.stem, "filename": p.name, "element": data})
                except Exception:
                    pass
            self._send_json({"elements": elems})
            return

        if path == "/api/project":
            qs = urllib.parse.parse_qs(parsed.query)
            name = qs.get("name", [""])[0]
            safe_name = Path(name).name
            if not safe_name.endswith(".mlproj"):
                safe_name += ".mlproj"
            target = PROJECTS_DIR / safe_name
            if not target.exists():
                self._send_json({"error": "Project not found"}, 404)
                return
            self._send_json({"project": json.loads(target.read_text(encoding="utf-8"))})
            return

        if path.startswith("/media/"):
            fname = Path(urllib.parse.unquote(path[len("/media/"):])).name
            target = (MEDIA_DIR / fname).resolve()
            if not str(target).startswith(str(MEDIA_DIR.resolve())) or not target.is_file():
                self.send_error(404, "Media not found")
                return
            size = target.stat().st_size
            mime, _ = mimetypes.guess_type(str(target))
            if not mime:
                mime = "application/octet-stream"
            range_hdr = self.headers.get("Range")
            if range_hdr and range_hdr.startswith("bytes="):
                parts = range_hdr[6:].split("-")
                start = int(parts[0]) if parts[0] else 0
                end = int(parts[1]) if len(parts) > 1 and parts[1] else size - 1
                end = min(end, size - 1)
                chunk_len = max(0, end - start + 1)
                self.send_response(206)
                self.send_header("Content-Type", mime)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                self.send_header("Content-Length", str(chunk_len))
                self.end_headers()
                with target.open("rb") as f:
                    f.seek(start)
                    rem = chunk_len
                    while rem > 0:
                        buf = f.read(min(65536, rem))
                        if not buf:
                            break
                        self.wfile.write(buf)
                        rem -= len(buf)
                return
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(size))
            self.end_headers()
            with target.open("rb") as f:
                while True:
                    buf = f.read(65536)
                    if not buf:
                        break
                    self.wfile.write(buf)
            return

        if path == "/" or path == "":
            path = "/index.html"

        rel = path.lstrip("/")
        file_path = (WEB_DIR / rel).resolve()
        if not str(file_path).startswith(str(WEB_DIR.resolve())) or not file_path.is_file():
            self.send_error(404, "Not Found")
            return

        mime, _ = mimetypes.guess_type(str(file_path))
        if file_path.suffix == ".js":
            mime = "application/javascript; charset=utf-8"
        elif file_path.suffix == ".css":
            mime = "text/css; charset=utf-8"
        elif file_path.suffix == ".html":
            mime = "text/html; charset=utf-8"
        elif not mime:
            mime = "application/octet-stream"

        data = file_path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/shutdown":
            self._send_json({"ok": True})
            threading.Thread(target=self._delayed_shutdown, daemon=True).start()
            return

        touch_activity()

        if path == "/api/project/save":
            try:
                payload = self._read_json()
                name = (payload.get("name") or "Untitled").strip()
                safe = "".join(c for c in name if c not in r'\/:*?"<>|').strip() or "Untitled"
                target = PROJECTS_DIR / f"{safe}.mlproj"
                target.write_text(json.dumps(payload.get("project", {}), indent=2), encoding="utf-8")
                self._send_json({"ok": True, "path": str(target), "name": safe})
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, 500)
            return

        if path == "/api/project/autosave":
            try:
                payload = self._read_json()
                auto_file = PROJECTS_DIR / "_autosave_recovery.mlproj"
                auto_file.write_text(json.dumps(payload.get("project", {})), encoding="utf-8")
                self._send_json({"ok": True})
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, 500)
            return

        if path == "/api/element/save":
            try:
                payload = self._read_json()
                name = (payload.get("name") or "Element").strip()
                safe = "".join(c for c in name if c not in r'\/:*?"<>|').strip() or "Element"
                target = ELEMENTS_DIR / f"{safe}.mlelem"
                target.write_text(json.dumps(payload.get("element", {}), indent=2), encoding="utf-8")
                self._send_json({"ok": True, "name": safe, "filename": target.name})
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, 500)
            return

        if path == "/api/element/delete":
            try:
                payload = self._read_json()
                safe_name = Path(payload.get("filename", "")).name
                target = ELEMENTS_DIR / safe_name
                if target.exists() and target.suffix == ".mlelem":
                    target.unlink()
                self._send_json({"ok": True})
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, 500)
            return

        if path == "/api/project/delete":
            try:
                payload = self._read_json()
                safe_name = Path(payload.get("filename", "")).name
                target = PROJECTS_DIR / safe_name
                if target.exists() and target.suffix == ".mlproj":
                    target.unlink()
                    self._send_json({"ok": True})
                else:
                    self._send_json({"ok": False, "error": "Project tidak ditemukan"}, 404)
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, 500)
            return

        if path == "/api/project/rename":
            try:
                payload = self._read_json()
                old_name = Path(payload.get("filename", "")).name
                new_raw = (payload.get("newName") or "").strip()
                safe_new = "".join(c for c in new_raw if c not in r'\/:*?"<>|').strip()
                if not safe_new:
                    self._send_json({"ok": False, "error": "Nama baru tidak valid"}, 400)
                    return
                src = PROJECTS_DIR / old_name
                dst = PROJECTS_DIR / f"{safe_new}.mlproj"
                if not src.exists():
                    self._send_json({"ok": False, "error": "Project tidak ditemukan"}, 404)
                    return
                data = json.loads(src.read_text(encoding="utf-8"))
                data["name"] = safe_new
                dst.write_text(json.dumps(data, indent=2), encoding="utf-8")
                if src != dst:
                    src.unlink()
                self._send_json({"ok": True, "name": safe_new, "filename": dst.name})
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, 500)
            return

        if path == "/api/open-exports":
            try:
                subprocess.Popen(["explorer", str(EXPORTS_DIR)])
                self._send_json({"ok": True})
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, 500)
            return

        if path == "/api/media/upload":
            try:
                qs = urllib.parse.parse_qs(parsed.query)
                orig_name = Path(qs.get("name", ["media.mp4"])[0]).name
                ext = Path(orig_name).suffix.lower() or ".mp4"
                make_proxy = qs.get("proxy", ["1"])[0] == "1"
                mid = uuid.uuid4().hex[:12]
                orig_fname = f"{mid}_orig{ext}"
                orig_path = MEDIA_DIR / orig_fname

                length = int(self.headers.get("Content-Length", "0"))
                with orig_path.open("wb") as f:
                    rem = length
                    while rem > 0:
                        chunk = self.rfile.read(min(262144, rem))
                        if not chunk:
                            break
                        f.write(chunk)
                        rem -= len(chunk)

                proxy_url = None
                ffmpeg_bin = find_ffmpeg()
                is_video = ext in {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}
                if ffmpeg_bin and is_video and make_proxy:
                    proxy_fname = f"{mid}_proxy.mp4"
                    proxy_path = MEDIA_DIR / proxy_fname
                    cmd = [
                        ffmpeg_bin, "-y", "-i", str(orig_path),
                        "-vf", "scale='min(640,iw)':-2",
                        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "26",
                        "-g", "1", "-pix_fmt", "yuv420p",
                        "-c:a", "aac", "-b:a", "128k",
                        str(proxy_path),
                    ]
                    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                    if proc.returncode == 0 and proxy_path.exists():
                        proxy_url = f"/media/{proxy_fname}"

                self._send_json({
                    "ok": True,
                    "mediaId": mid,
                    "origUrl": f"/media/{orig_fname}",
                    "proxyUrl": proxy_url or f"/media/{orig_fname}",
                    "origPath": str(orig_path),
                })
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, 500)
            return

        if path == "/api/proxy":
            try:
                ffmpeg_bin = find_ffmpeg()
                if not ffmpeg_bin:
                    self._send_json({"ok": False, "error": "FFmpeg tidak ditemukan"}, 400)
                    return
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length)
                tmp_dir = Path(tempfile.mkdtemp(prefix="ml_proxy_"))
                in_file = tmp_dir / "input.mp4"
                out_file = tmp_dir / "proxy.mp4"
                in_file.write_bytes(raw)
                cmd = [
                    ffmpeg_bin, "-y", "-i", str(in_file),
                    "-vf", "scale='min(640,iw)':-2",
                    "-c:v", "libx264", "-preset", "ultrafast", "-crf", "26",
                    "-g", "1", "-pix_fmt", "yuv420p", "-an",
                    str(out_file)
                ]
                proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                if proc.returncode != 0 or not out_file.exists():
                    shutil.rmtree(tmp_dir, ignore_errors=True)
                    self._send_json({"ok": False, "error": "Gagal membuat proxy"}, 500)
                    return
                b64 = base64.b64encode(out_file.read_bytes()).decode("ascii")
                shutil.rmtree(tmp_dir, ignore_errors=True)
                self._send_json({"ok": True, "dataUrl": f"data:video/mp4;base64,{b64}"})
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, 500)
            return

        if path == "/api/export/start":
            try:
                ffmpeg_bin = find_ffmpeg()
                if not ffmpeg_bin:
                    self._send_json({"ok": False, "error": "FFmpeg tidak ditemukan di sistem."}, 400)
                    return
                payload = self._read_json()
                session_id = uuid.uuid4().hex[:12]
                tmp_dir = Path(tempfile.mkdtemp(prefix=f"motionlite_{session_id}_"))
                with EXPORT_LOCK:
                    EXPORT_SESSIONS[session_id] = {
                        "tmp_dir": tmp_dir,
                        "fps": int(payload.get("fps", 24)),
                        "width": int(payload.get("width", 1080)),
                        "height": int(payload.get("height", 1920)),
                        "format": payload.get("format", "mp4"),
                        "name": payload.get("name", "MotionLite_Export"),
                        "crf": int(payload.get("crf", 17)),
                        "bitrate": payload.get("bitrate", ""),
                        "frame_count": 0,
                    }
                self._send_json({"ok": True, "sessionId": session_id})
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, 500)
            return

        if path == "/api/export/frame":
            try:
                qs = urllib.parse.parse_qs(parsed.query)
                session_id = qs.get("sessionId", [""])[0]
                index = int(qs.get("index", ["0"])[0])
                with EXPORT_LOCK:
                    sess = EXPORT_SESSIONS.get(session_id)
                if not sess:
                    self._send_json({"ok": False, "error": "Invalid export session"}, 404)
                    return

                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length)
                ctype = self.headers.get("Content-Type", "")
                if "application/json" in ctype:
                    obj = json.loads(raw.decode("utf-8"))
                    b64 = obj["data"].split(",", 1)[-1]
                    img_bytes = base64.b64decode(b64)
                else:
                    img_bytes = raw

                frame_path = sess["tmp_dir"] / f"frame_{index:06d}.png"
                frame_path.write_bytes(img_bytes)
                sess["frame_count"] += 1
                self._send_json({"ok": True, "index": index})
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, 500)
            return

        if path == "/api/export/finish":
            try:
                payload = self._read_json()
                session_id = payload.get("sessionId", "")
                with EXPORT_LOCK:
                    sess = EXPORT_SESSIONS.pop(session_id, None)
                if not sess:
                    self._send_json({"ok": False, "error": "Invalid export session"}, 404)
                    return

                ffmpeg_bin = find_ffmpeg()
                tmp_dir: Path = sess["tmp_dir"]
                fps = sess["fps"]
                fmt = sess["format"]
                safe_name = "".join(c for c in sess["name"] if c not in r'\/:*?"<>|').strip() or "Export"
                timestamp = time.strftime("%Y%m%d_%H%M%S")
                ext = "mp4" if fmt == "mp4" else ("webm" if fmt == "webm" else "gif")
                out_file = EXPORTS_DIR / f"{safe_name}_{timestamp}.{ext}"

                input_pattern = str(tmp_dir / "frame_%06d.png")
                audio_tracks = payload.get("audioTracks", [])
                valid_tracks = []
                for tr in audio_tracks:
                    p = tr.get("path", "")
                    if p and Path(p).is_file():
                        valid_tracks.append(tr)

                if fmt == "mp4":
                    cmd = [ffmpeg_bin, "-y", "-framerate", str(fps), "-i", input_pattern]
                    for tr in valid_tracks:
                        cmd += ["-i", tr["path"]]

                    if valid_tracks:
                        fc_parts = []
                        mix_inputs = []
                        for idx, tr in enumerate(valid_tracks):
                            in_idx = idx + 1
                            vol = max(0.0, min(2.0, float(tr.get("volume", 100)) / 100.0))
                            spd = max(0.5, min(2.0, float(tr.get("speed", 1.0))))
                            delay_ms = max(0, int(float(tr.get("start", 0)) * 1000))
                            dur_s = max(0.1, float(tr.get("end", 5)) - float(tr.get("start", 0)))
                            af = [f"atrim=0:{dur_s:.3f}", f"asetpts=PTS-STARTPTS", f"volume={vol:.2f}"]
                            if abs(spd - 1.0) > 0.02:
                                af.append(f"atempo={spd:.2f}")
                            if tr.get("noiseReduce"):
                                af.append("highpass=f=120,lowpass=f=8500")
                            if tr.get("voiceEnhance"):
                                af.append("equalizer=f=3000:t=q:w=1.5:g=4")
                            vf = tr.get("voiceFilter", "none")
                            if vf == "podcast":
                                af.append("equalizer=f=180:t=q:w=1:g=4,equalizer=f=3500:t=q:w=1.5:g=3")
                            elif vf == "radio":
                                af.append("highpass=f=450,lowpass=f=3200")
                            elif vf == "telephone":
                                af.append("highpass=f=600,lowpass=f=2400")
                            elif vf == "deep":
                                af.append("equalizer=f=110:t=q:w=1:g=6")
                            elif vf == "crisp":
                                af.append("equalizer=f=6000:t=q:w=1.5:g=5")
                            af.append(f"adelay={delay_ms}|{delay_ms}")
                            lbl = f"a{idx}"
                            fc_parts.append(f"[{in_idx}:a]{','.join(af)}[{lbl}]")
                            mix_inputs.append(f"[{lbl}]")

                        if len(mix_inputs) == 1:
                            filter_complex = fc_parts[0].replace("[a0]", "[aout]")
                        else:
                            filter_complex = ";".join(fc_parts) + f";{''.join(mix_inputs)}amix=inputs={len(mix_inputs)}:duration=longest:dropout_transition=0[aout]"
                        cmd += ["-filter_complex", filter_complex, "-map", "0:v", "-map", "[aout]", "-c:a", "aac", "-b:a", "192k", "-shortest"]

                    cmd += ["-c:v", "libx264", "-preset", "fast", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]
                    if sess.get("bitrate"):
                        cmd += ["-b:v", str(sess["bitrate"])]
                    else:
                        cmd += ["-crf", str(sess["crf"])]
                    cmd.append(str(out_file))
                elif fmt == "webm":
                    cmd = [
                        ffmpeg_bin, "-y",
                        "-framerate", str(fps),
                        "-i", input_pattern,
                        "-c:v", "libvpx-vp9",
                        "-crf", "28",
                        "-b:v", "0",
                        "-pix_fmt", "yuva420p",
                        str(out_file),
                    ]
                else:
                    palette = str(tmp_dir / "palette.png")
                    subprocess.run(
                        [ffmpeg_bin, "-y", "-framerate", str(fps), "-i", input_pattern, "-vf", "palettegen", palette],
                        check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE
                    )
                    cmd = [
                        ffmpeg_bin, "-y",
                        "-framerate", str(fps),
                        "-i", input_pattern,
                        "-i", palette,
                        "-lavfi", "paletteuse",
                        str(out_file),
                    ]

                proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                shutil.rmtree(tmp_dir, ignore_errors=True)
                if proc.returncode != 0:
                    err = proc.stderr.decode("utf-8", errors="replace")[-600:]
                    self._send_json({"ok": False, "error": f"FFmpeg error: {err}"}, 500)
                    return

                self._send_json({"ok": True, "path": str(out_file), "filename": out_file.name})
            except Exception as e:
                self._send_json({"ok": False, "error": str(e)}, 500)
            return

        self.send_error(404, "Unknown endpoint")

    def _delayed_shutdown(self):
        time.sleep(1.5)
        if SERVER_INSTANCE and (time.time() - LAST_ACTIVITY >= 1.2):
            SERVER_INSTANCE.shutdown()


def main():
    global SERVER_INSTANCE
    server = ThreadingHTTPServer(("127.0.0.1", 0), MotionLiteHandler)
    SERVER_INSTANCE = server
    port = server.server_address[1]
    url = f"http://127.0.0.1:{port}/"

    edge = find_edge()
    if edge and "--no-browser" not in sys.argv:
        subprocess.Popen([
            edge,
            f"--app={url}",
            "--new-window",
            "--window-size=1360,840",
        ])
    else:
        print(f"MotionLite running at {url}")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
