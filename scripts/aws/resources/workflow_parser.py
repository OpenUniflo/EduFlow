"""Local socket only. Install as a restricted systemd service with private networking."""
import base64
import json
import os
import socketserver
import subprocess
import tempfile
import zipfile
from http.server import BaseHTTPRequestHandler
from pathlib import Path

import magic
from PIL import Image

Image.MAX_IMAGE_PIXELS = 24000000
MAX = 20 * 1024**2


class Invalid(Exception):
    pass


def run(args, seconds=20):
    return subprocess.check_output(args, stderr=subprocess.DEVNULL, timeout=seconds).decode("utf8")


def inspect_file(path, ext):
    scan = subprocess.run(["clamscan", "--no-summary", "--alert-exceeds-max=yes", "--alert-encrypted=yes", path],
                          capture_output=True, timeout=85)
    if scan.returncode:
        raise Invalid("文件未通过安全检查或已加密。" if scan.returncode == 1 else "安全扫描暂不可用，请稍后重试。")
    mime = magic.from_file(str(path), mime=True)
    if ext in "exe bat com scr cmd js mjs ps1 sh apk msi html htm svg dll jar vbs docm xlsm".split() or any(
        term in mime for term in ("executable", "dosexec", "javascript", "x-shellscript", "x-sharedlib", "html", "svg")):
        raise Invalid("不允许上传可执行文件、宏或活动网页。")
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as z:
            if len(z.filelist) > 3000 or sum(f.file_size for f in z.filelist) > 80 * 1024**2:
                raise Invalid("压缩内容超出安全上限。")
            if any(f.flag_bits & 1 or f.filename.lower().endswith(("vbaproject.bin", ".exe", ".dll", ".js")) for f in z.filelist):
                raise Invalid("不支持加密压缩包、程序或宏。")
            if ext in ("docx", "xlsx") and ("word/document.xml" if ext == "docx" else "xl/workbook.xml") not in z.namelist():
                raise Invalid("文档实际格式与扩展名不符。")
    elif ext in ("docx", "xlsx"):
        raise Invalid("文档损坏或已加密。")
    if ext in ("png", "jpg", "jpeg", "webp"):
        with Image.open(path) as image:
            if image.format.lower() != ("jpeg" if ext == "jpg" else ext):
                raise Invalid("图片实际格式与扩展名不符。")
            image.verify()
    if ext == "pdf":
        if mime != "application/pdf":
            raise Invalid("PDF 实际格式不符。")
        run(["pdfinfo", path])
    if ext in ("csv", "txt", "md", "json"):
        if b"\x00" in path.read_bytes():
            raise Invalid("请选择 UTF-8 文本。")
        path.read_text(encoding="utf-8-sig")
    return {"mime": mime}


class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def do_POST(self):
        try:
            if self.path != "/scan":
                self.send_error(404)
                return
            size=int(self.headers["Content-Length"])
            if not 0<size<=MAX: raise Invalid("文件超过 20 MB。")
            params=json.loads(base64.b64decode(self.headers["X-Options"]))
            ext=Path(params["name"]).suffix.lower()[1:]
            with tempfile.TemporaryDirectory() as folder:
                path=Path(folder)/"input"
                path.write_bytes(self.rfile.read(size))
                os.chdir(folder)
                try:
                    value=inspect_file(path,ext)
                    data=json.dumps(value,ensure_ascii=False,allow_nan=False,default=str).encode()
                finally:
                    os.chdir("/")
        except Exception as exc:
            data=json.dumps({"error":str(exc) if isinstance(exc,Invalid) else "文件检查失败，请检查格式、编码和加密状态。"}).encode()
        self.send_response(200)
        self.send_header("Content-Length",str(len(data)))
        self.end_headers()
        self.wfile.write(data)


class Server(socketserver.ForkingMixIn, socketserver.UnixStreamServer):
    max_children=1


if __name__=="__main__":
    import resource
    resource.setrlimit(resource.RLIMIT_CPU,(105,110))
    socket=os.environ.get("WORKFLOW_FILE_SOCKET", "/run/eduflow-parser/files.sock")
    Path(socket).unlink(missing_ok=True)
    with Server(socket,Handler) as server:
        os.chmod(socket,0o660)
        server.serve_forever()
