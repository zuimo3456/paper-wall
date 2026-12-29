"""Package locally, then publish the verified static files on the existing host."""
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path
import json
import os
import re
import shutil
import subprocess
import sys
import time
import zipfile

base = Path("/opt/paper-wall-site")
domain = "zhishangwall.cn"
bundle = "paperwall-home-023.zip"
include = "    include /opt/paper-wall-site/current/official-site.locations;"
windows = "paperwall-0.2.3-beta-windows-x64-setup.exe"
android = "paperwall-0.2.3-beta-android-arm64.apk"
hashes = {
    windows: "c0e1881cf4c03d3e6a9e22331b7d429270edc0497305a8b7499a580c7c959a29",
    android: "5b2a02a7a0ed31b61947399ce22aca97527cb8bf1de8830d7b11e6fe4b6e33d1",
}

def require(ok, message):
    if not ok:
        raise RuntimeError(message)

def digest(path):
    h = sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()

def updated(text):
    # Refuse unexpected or shared virtual hosts instead of patching the first match.
    pattern = r"(?ms)^server\s*\{.*?^}"
    blocks = [b for b in re.findall(pattern, text)
              if re.search(r"(?m)^\s*server_name\s+zhishangwall\.cn\s*;", b)
              and re.search(r"(?m)^\s*listen\s+443\s+ssl\b", b)]
    require(len(blocks) == 1, "Expected exactly one personal HTTPS host")
    block = blocks[0]
    require("beta.zhishangwall.cn" not in block, "Unexpected shared host")
    if include in block:
        return text
    require(not re.search(r"location\s+(?:=\s*/\s*\{|[^\n{]*/(?:downloads|site)/)", block),
            "Root or static routes already reserved")
    target = re.findall(r"(?m)^[ \t]*location\s+/\s*\{\s*proxy_pass\s+http://127\.0\.0\.1:5180;", block)
    require(len(target) == 1, "Unexpected personal proxy")
    return text.replace(block, block.replace(target[0], include + "\n" + target[0]))

def package():
    site = Path("outputs/official-site")
    clients = Path("outputs/clients/paperwall-0.2.3-beta")
    for name, expected in hashes.items():
        require(digest(clients/name) == expected, name)
    fixture = Path("deploy/nginx-paper-wall.conf").read_text(encoding="utf-8")
    require(updated(updated(fixture)).count(include) == 1, "Nginx patch")
    archive = Path("outputs")/bundle
    with zipfile.ZipFile(archive, "w") as z:
        z.write("deploy/official-site.locations", "official-site.locations")
        z.write(site/"index.html", "site/index.html")
        for asset in sorted((site/"assets").iterdir()):
            require(asset.name in ("OFL-Manrope.txt", "OFL-NotoSerifSC.txt") or
                    re.fullmatch(r"[\w-]+\.(css|js|jpg|svg|woff2)", asset.name), asset.name)
            z.write(asset, "site/assets/" + asset.name)
        for name in [windows, android, "SHA256SUMS.txt"]:
            z.write(clients/name, "downloads/" + name)
    print(digest(archive), archive)
    print(digest(Path(__file__)), "official-site.py")

def curl(route, host=domain, *args):
    return subprocess.check_output(["curl", "-fsS", "--max-time", "15",
        "--resolve", host + ":443:127.0.0.1", *args, "https://" + host + route])

def verify_apps():
    require(json.loads(curl("/api/runtime"))["stage"] == "owner-only", "Personal runtime")
    require(json.loads(curl("/api/runtime", "beta."+domain))["stage"] == "beta-community", "Beta runtime")
    require(b"/assets/index-" in curl("/personal"), "Personal app missing")

def publish(conf, expected):
    require(os.geteuid() == 0 and conf.resolve().is_relative_to("/etc/nginx"), "Need active Nginx file")
    conf = conf.resolve()
    old = conf.read_text()
    new = updated(old)
    verify_apps()
    archive = Path(bundle)
    require(digest(archive) == expected, "Upload hash mismatch")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    os.umask(0o022)
    current = base/"current"
    previous = current.resolve() if current.is_symlink() else None
    require(previous or not current.exists(), "Unexpected current path")
    release = base/"releases"/stamp
    release.mkdir(parents=True)
    with zipfile.ZipFile(archive) as z:
        for name in z.namelist():
            require(name in ["official-site.locations", "site/index.html", "site/assets/OFL-Manrope.txt",
                             "site/assets/OFL-NotoSerifSC.txt", "downloads/SHA256SUMS.txt",
                             "downloads/"+windows, "downloads/"+android] or
                    re.fullmatch(r"site/assets/[\w-]+\.(css|js|jpg|svg|woff2)", name), name)
        z.extractall(release)
    for name, value in hashes.items():
        require(digest(release/"downloads"/name) == value, name)
    backup = Path("/var/backups/paper-wall-site")/stamp
    backup.mkdir(mode=0o700, parents=True)
    shutil.copy2(conf, backup/"nginx.original")
    (backup/"origin.txt").write_text(str(conf)+"\n"+str(previous or "")+"\n")
    print("Backup:", backup, flush=True)
    def link(target):
        tmp = base/("link-" + stamp)
        tmp.symlink_to(target)
        tmp.replace(current)
    def reload_nginx():
        subprocess.run(["nginx", "-t"], check=True)
        subprocess.run(["systemctl", "reload", "nginx"], check=True)
        time.sleep(1)
    try:
        link(release)
        if old != new:
            conf.write_text(new)
        reload_nginx()
        require(curl("/") == (release/"site/index.html").read_bytes(), "Unexpected homepage")
        for f in (release/"site/assets").iterdir():
            require(curl("/site/assets/"+f.name) == f.read_bytes(), f.name)
        for f in (release/"downloads").iterdir():
            with f.open("rb") as stream:
                require(curl("/downloads/"+f.name, domain, "--range", "0-31") == stream.read(32), f.name)
        verify_apps()
    except BaseException:
        if old != new:
            shutil.copy2(backup/"nginx.original", conf)
        if previous:
            link(previous)
        else:
            current.unlink(missing_ok=True)
        reload_nginx()
        raise
    print("Verified", release)

if __name__ == "__main__":
    if sys.argv[1:] == ["package"]:
        package()
    elif len(sys.argv) == 4 and sys.argv[1] == "publish":
        publish(Path(sys.argv[2]), sys.argv[3])
    else:
        sys.exit("Use package or publish <active nginx config> <archive SHA256>")
