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
bundle = "paperwall-home-023-static.zip"
retirement = "paperwall-retire-personal.pyz"
unit = "paper-wall.service"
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

def updated(text, retire=False):
    # Refuse unexpected or shared virtual hosts instead of patching the first match.
    pattern = r"(?ms)^server\s*\{.*?^}"
    blocks = [b for b in re.findall(pattern, text)
              if re.search(r"(?m)^\s*server_name\s+zhishangwall\.cn\s*;", b)
              and re.search(r"(?m)^\s*listen\s+443\s+ssl\b", b)]
    require(len(blocks) == 1, "Expected exactly one personal HTTPS host")
    block = blocks[0]
    require("beta.zhishangwall.cn" not in block, "Unexpected shared host")
    require(block.count(include)==1, "Expected the deployed official site")
    if not retire:
        require("proxy_pass" not in block, "Retire the personal service first")
        return text
    # Leave the original location blocks and their log privacy directives intact.
    replacement, count = re.subn(r"proxy_pass\s+http://127\.0\.0\.1:5180\s*;", "return 410;", block)
    require(count > 0 and "proxy_pass" not in replacement, "Unexpected proxy configuration")
    return text.replace(block, replacement, 1)

def package(retire=False):
    site = Path("outputs/official-site")
    clients = Path("outputs/clients/paperwall-0.2.3-beta")
    for name, expected in hashes.items():
        require(digest(clients/name) == expected, name)
    fixture = Path("deploy/nginx-paper-wall.conf").read_text(encoding="utf-8")
    fixture = fixture.replace("    location / { proxy_pass",include+"\n    location / { proxy_pass")
    retired = updated(fixture, True)
    require(updated(retired)==retired and retired.count("return 410;")==3, "Nginx patch")
    archive = Path("outputs")/(retirement if retire else bundle)
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED if retire else zipfile.ZIP_STORED) as z:
        if retire:
            z.write(__file__, "__main__.py")
        z.write("deploy/official-site.locations", "official-site.locations")
        z.write(site/"index.html", "site/index.html")
        for asset in sorted((site/"assets").iterdir()):
            require(asset.name in ("OFL-Manrope.txt", "OFL-NotoSerifSC.txt") or
                    re.fullmatch(r"[\w-]+\.(css|js|jpg|svg|woff2)", asset.name), asset.name)
            z.write(asset, "site/assets/" + asset.name)
        if not retire:
            for name in [windows, android, "SHA256SUMS.txt"]:
                z.write(clients/name, "downloads/" + name)
    print(digest(archive), archive)
    print(digest(Path(__file__)), "official-site.py")

def curl(route, host=domain, *args):
    return subprocess.check_output(["curl", "-fsS", "--max-time", "15",
        "--resolve", host + ":443:127.0.0.1", *args, "https://" + host + route])

def verify_apps(before=False):
    beta = json.loads(curl("/api/runtime", "beta."+domain))
    require(beta["stage"]=="beta-community" and beta["beta"]["limit"]==50, "Beta runtime")
    if before:
        require(json.loads(curl("/api/runtime"))["stage"] == "owner-only", "Personal runtime")
        require(b"/assets/index-" in curl("/personal"), "Unexpected personal app")
        return
    for path,status in [("/personal","302"),("/personal/","302"),("/index.html","302"),("/api/runtime","410")]:
        result=subprocess.check_output(["curl","-sS","--max-time","10","-o","/dev/null","-w","%{http_code}",
            "--resolve",domain+":443:127.0.0.1","https://"+domain+path]).decode()
        require(result==status,path)

def backup_db(path):
    with path.open("xb") as f:
        subprocess.run(["runuser","-u","postgres","--","pg_dump","--format=custom","paper_wall"],
                       cwd="/",stdout=f,check=True)
    subprocess.run(["pg_restore","--file=/dev/null",str(path)],check=True)
    path.with_suffix(".sha256").write_text(digest(path)+"  "+path.name+"\n")
    print("Verified database archive",path.name,flush=True)

def publish(conf, expected, retire=False):
    require(os.geteuid() == 0 and conf.resolve().is_relative_to("/etc/nginx"), "Need active Nginx file")
    conf = conf.resolve()
    old = conf.read_text()
    new = updated(old, retire)
    verify_apps(retire)
    archive = Path(sys.argv[0]) if retire else Path(bundle)
    require(digest(archive) == expected, "Upload hash mismatch")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    os.umask(0o022)
    current = base/"current"
    previous = current.resolve() if current.is_symlink() else None
    require(previous and previous.parent==base/"releases", "Unexpected current path")
    if retire:
        require(previous.name=="20261228T022904Z","Live version changed")
        require(subprocess.check_output(["systemctl","show","-p","User","--value",unit]).strip()==b"paper-wall","Unexpected unit")
        subprocess.run(["systemctl","is-active","--quiet",unit],check=True)
        enabled=subprocess.run(["systemctl","is-enabled",unit],capture_output=True,text=True).stdout.strip()
        require(enabled in ("enabled","disabled"),"Unknown unit state")
        for name,value in hashes.items():
            require(digest(previous/"downloads"/name)==value,"Live installer changed")
    release = base/"releases"/stamp
    release.mkdir(parents=True)
    with zipfile.ZipFile(archive) as z:
        for name in z.namelist():
            if retire and name=="__main__.py":
                continue
            require(name in ["official-site.locations", "site/index.html", "site/assets/OFL-Manrope.txt",
                             "site/assets/OFL-NotoSerifSC.txt", "downloads/SHA256SUMS.txt",
                             "downloads/"+windows, "downloads/"+android] or
                    re.fullmatch(r"site/assets/[\w-]+\.(css|js|jpg|svg|woff2)", name), name)
            z.extract(name,release)
    if retire:
        # Reuse verified packages. No new binaries, API changes or Beta service restart.
        (release/"downloads").mkdir()
        for name in [windows,android,"SHA256SUMS.txt"]:
            os.link(previous/"downloads"/name, release/"downloads"/name)
        require(b"/personal" not in (release/"site/index.html").read_bytes(),"Footer still links to personal")
    for name, value in hashes.items():
        require(digest(release/"downloads"/name) == value, name)
    backup = Path("/var/backups/paper-wall-site")/stamp
    backup.mkdir(mode=0o700, parents=True)
    shutil.copy2(conf, backup/"nginx.original")
    (backup/"origin.txt").write_text(str(conf)+"\n"+str(previous or "")+"\n")
    print("Backup:", backup, flush=True)
    if retire:
        (backup/"unit-state.txt").write_text(enabled+"\n")
        backup_db(backup/"before.dump")
    def link(target):
        tmp = base/("link-" + stamp)
        tmp.symlink_to(target)
        tmp.replace(current)
    def reload_nginx():
        subprocess.run(["nginx", "-t"], check=True)
        subprocess.run(["systemctl", "reload", "nginx"], check=True)
        time.sleep(1)
    stopping=False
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
        if retire:
            stopping=True
            subprocess.run(["systemctl","stop",unit],check=True)
            if enabled=="enabled":
                subprocess.run(["systemctl","disable",unit],check=True)
            require(subprocess.check_output(["systemctl","show","-p","ActiveState","--value",unit]).strip()==b"inactive","Stop failed")
            require(subprocess.run(["systemctl","is-enabled",unit],capture_output=True).stdout.strip()==b"disabled","Disable failed")
            backup_db(backup/"final.dump")
            verify_apps()
    except BaseException:
        if stopping:
            if enabled=="enabled":
                subprocess.run(["systemctl","enable",unit],check=True)
            subprocess.run(["systemctl","start",unit],check=True)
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
    elif sys.argv[1:] == ["package-retirement"]:
        package(True)
    elif len(sys.argv)==4 and sys.argv[1]=="retire-personal":
        publish(Path(sys.argv[2]), sys.argv[3], True)
    elif len(sys.argv) == 4 and sys.argv[1] == "publish":
        publish(Path(sys.argv[2]), sys.argv[3])
    else:
        sys.exit("Use package or publish <active nginx config> <archive SHA256>")
