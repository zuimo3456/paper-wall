#!/usr/bin/env python3
"""Install the approved credential-free archive; probe loopback, then stop.

No service enable, current symlink, firewall, DNS, real user or SES configuration.
The only session secret is ephemeral process environment, never printed or saved.
"""
import hashlib
from http import client as http_client
import json
import os
import pathlib
import pwd
import secrets
import shutil
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zipfile

EXPECTED_SHA="5cb441fc83790aac191d4bd9415a600e61ce81c5186590c176f1a01dd868f968"
SOURCE="39584cd40372f96a63c3610f4e427c297a6e744a"
TARGET=pathlib.Path('/opt/paper-wall/releases/39584cd40372')
ORIGIN='https://zhishangwall.cn'
DSN='postgresql://paper-wall@localhost/paper_wall?host=/var/run/postgresql'
if os.geteuid()!=0:
    raise SystemExit('Use the approved sudo-capable TAT session.')
if len(sys.argv)!=2:
    raise SystemExit('Supply the verified candidate archive path.')
archive=pathlib.Path(sys.argv[1]).resolve(strict=True)
if not archive.is_file() or hashlib.sha256(archive.read_bytes()).hexdigest()!=EXPECTED_SHA:
    raise SystemExit('Candidate archive hash mismatch; no installation performed.')
account=pwd.getpwnam('paper-wall')
if account.pw_uid==0 or account.pw_shell not in ('/usr/sbin/nologin','/sbin/nologin'):
    raise SystemExit('Unexpected service identity.')
if not pathlib.Path('/opt/paper-wall/.controlled-runtime-v1').is_file():
    raise SystemExit('The approved controlled runtime is not present.')
def port_open():
    try:
        with socket.create_connection(('127.0.0.1',5180),timeout=.5): return True
    except OSError: return False
if port_open():
    raise SystemExit('Loopback 5180 is already occupied; no existing process will be stopped.')
node=shutil.which('node')
npm=shutil.which('npm')
if not node or not npm or not subprocess.check_output([node,'--version'],text=True).strip().startswith('v24.'):
    raise SystemExit('The reviewed Node 24 runtime is not available.')
work=pathlib.Path(tempfile.mkdtemp(prefix='paper-wall-controlled-install-'))
os.chmod(work,0o700)
env={key:value for key,value in os.environ.items() if not key.startswith('PG') and not key.startswith('SES_') and not key.startswith('TENCENTCLOUD_')}
env['PGPASSFILE']='/dev/null'
def psql(sql):
    result=subprocess.run(['runuser','-u','postgres','--','psql','-X','--no-password','-d','paper_wall','-t','-A','-v','ON_ERROR_STOP=1','-c',sql],env=env,check=True,capture_output=True,text=True)
    return result.stdout.strip()
preexisting_user_table=psql("SELECT to_regclass('public.\"user\"') IS NOT NULL;")=='t'
if preexisting_user_table and psql('SELECT count(*) FROM "user";')!='0':
    raise SystemExit('The database already has users; stop and review migration/backup first.')
with zipfile.ZipFile(archive) as package:
    names=package.namelist()
    manifest=json.loads(package.read('manifest.json'))
    if manifest.get('sourceCommit')!=SOURCE or manifest.get('mode')!='controlled' or manifest.get('privateCredentialsIncluded') is not False:
        raise SystemExit('Unexpected candidate manifest.')
    expected={item['path']:item for item in manifest['files']}
    if len(names)!=23 or len(set(names))!=len(names) or set(names)!=set(expected)|{'manifest.json'}:
        raise SystemExit('Unexpected archive inventory.')
    for item in package.infolist():
        rel=pathlib.PurePosixPath(item.filename)
        if rel.is_absolute() or '..' in rel.parts or '\\' in item.filename or stat.S_ISLNK(item.external_attr>>16):
            raise SystemExit('Unsafe archive entry.')
        body=package.read(item.filename)
        if item.filename in expected and hashlib.sha256(body).hexdigest()!=expected[item.filename]['sha256']:
            raise SystemExit('File hash mismatch.')
    parent=TARGET.parent
    if parent.is_symlink() or TARGET.is_symlink(): raise SystemExit('Unexpected release symlink.')
    parent.mkdir(mode=0o755,exist_ok=True)
    if TARGET.exists():
        previous=TARGET/'manifest.json'
        if not previous.is_file() or previous.read_bytes()!=package.read('manifest.json'):
            raise SystemExit('Existing release does not match this candidate; not overwritten.')
    TARGET.mkdir(mode=0o755,exist_ok=True)
    for item in package.infolist():
        dest=TARGET/item.filename
        dest.parent.mkdir(parents=True,exist_ok=True,mode=0o755)
        if dest.is_symlink(): raise SystemExit('Existing release file is a symlink.')
        dest.write_bytes(package.read(item.filename))
        os.chmod(dest,0o644)
    for directory,_,_ in os.walk(TARGET): os.chmod(directory,0o755)

install_env={**env,'HOME':'/root','npm_config_registry':'https://registry.npmjs.org','npm_config_fetch_retries':'1','npm_config_fetch_timeout':'60000'}
with (work/'npm-install.log').open('wb') as output:
    subprocess.run([node,str(pathlib.Path(npm).resolve()),'ci','--omit=dev','--ignore-scripts','--no-audit','--no-fund'],cwd=TARGET,env=install_env,stdout=output,stderr=output,check=True,timeout=240,umask=0o022)
print('PAPER_DEPENDENCIES_INSTALLED',flush=True)
# Installing dependencies must not rewrite the reviewed package source/lock.
for name,item in expected.items():
    if hashlib.sha256((TARGET/name).read_bytes()).hexdigest()!=item['sha256']:
        raise SystemExit('A reviewed candidate file changed during installation.')

def http(path,method='GET',body=None,headers=None):
    connection=http_client.HTTPConnection('127.0.0.1',5180,timeout=5)
    try:
        connection.request(method,path,body=body,headers=headers or {})
        response=connection.getresponse()
        return response.status,dict(response.getheaders()),response.read()
    finally: connection.close()
def nginx_digest():
    with urllib.request.urlopen('http://127.0.0.1/',timeout=5) as response:
        return response.status,hashlib.sha256(response.read()).hexdigest()
nginx_before=nginx_digest()
app_env={**env,'NODE_ENV':'production','ACCOUNTS_DEPLOYMENT_MODE':'controlled',
    'ACCOUNTS_URL':ORIGIN,'DATABASE_URL':DSN,'ACCOUNTS_MAIL_MODE':'disabled',
    'SES_DELIVERY_ENABLED':'0','ACCOUNTS_PUBLIC_DIR':str(TARGET/'public'),
    'BETTER_AUTH_SECRET':secrets.token_urlsafe(48)}
child=None
checks=[]
report=None
try:
    with (work/'candidate.log').open('wb') as log:
        child=subprocess.Popen(['runuser','-u','paper-wall','--',node,'accounts-server/server.ts'],cwd=TARGET,env=app_env,stdout=log,stderr=log,start_new_session=True)
        deadline=time.monotonic()+45
        while True:
            if child.poll() is not None: raise RuntimeError('Candidate exited; inspect the private candidate log without printing environment values.')
            try:
                status,_,body=http('/healthz')
                if status==200:
                    health=json.loads(body)
                    if health.get('mode')!='controlled-candidate' or health.get('emailMode')!='disabled': raise RuntimeError('Unexpected health mode.')
                    break
            except (OSError,http_client.HTTPException): pass
            if time.monotonic()>deadline: raise RuntimeError('Controlled startup timed out.')
            time.sleep(.25)
        checks.append('entry-startup-and-peer-database')
        listeners=subprocess.check_output(['ss','-H','-ltn','sport = :5180'],text=True)
        if '127.0.0.1:5180' not in listeners or '0.0.0.0:5180' in listeners or '*:5180' in listeners or '[::]:5180' in listeners: raise RuntimeError('Unexpected listener binding.')
        checks.append('loopback-only-listener')
        status,headers,body=http('/')
        if status!=200 or hashlib.sha256(body).hexdigest()!=expected['public/index.html']['sha256']: raise RuntimeError('Static entry mismatch.')
        if headers.get('X-Frame-Options')!='DENY' or headers.get('Referrer-Policy')!='no-referrer': raise RuntimeError('Missing security headers.')
        checks.append('reviewed-static-entry-and-security-headers')
        status,_,body=http('/api/runtime')
        if status!=200 or json.loads(body)!={'stage':'controlled','emailMode':'disabled','accountOperationsEnabled':False}: raise RuntimeError('Unexpected runtime metadata.')
        checks.append('controlled-mode-metadata')
        if http('/api/auth/get-session')[2]!=b'null': raise RuntimeError('Unexpected session response.')
        checks.append('empty-controlled-session')
        for path in ['/api/items','/api/export','/api/auth/verify-email?token=synthetic','/api/auth/reset-password/synthetic?callbackURL=/account/reset']:
            if http(path)[0]!=503: raise RuntimeError('Controlled GET not blocked.')
        checks.append('read-and-auth-callback-blocks')
        for path in ['/api/auth/sign-up/email','/api/auth/sign-in/email','/api/auth/request-password-reset','/api/auth/reset-password','/api/auth/delete-user']:
            if http(path,'POST','{}',{'Origin':ORIGIN,'Content-Type':'application/json'})[0]!=503: raise RuntimeError('Controlled mutation not blocked.')
        if http('/api/items','PUT','{}',{'Origin':ORIGIN})[0]!=503: raise RuntimeError('Controlled item mutation not blocked.')
        checks.append('account-and-wall-write-blocks')
        if http('/api/runtime',headers={'Host':'untrusted.example'})[0]!=403: raise RuntimeError('Unexpected host accepted.')
        if http('/api/auth/sign-up/email','POST','{}',{'Origin':'https://untrusted.example'})[0]!=403: raise RuntimeError('Unexpected origin accepted.')
        checks.append('host-and-origin-rejection')
        if http('/__local-mail/not-a-capability')[0]!=404: raise RuntimeError('Unexpected local mailbox exposure.')
        checks.append('mailbox-unavailable')
        if psql('SELECT count(*) FROM "user";')!='0' or psql('SELECT count(*) FROM private_wall_items;')!='0': raise RuntimeError('Unexpected business records created.')
        checks.append('zero-user-and-wall-records')
        report={'archiveSha256':EXPECTED_SHA,'sourceCommit':SOURCE,'release':str(TARGET),'checks':checks,
            'schemaInitialized':True,'realUsersCreated':0,'listenerDuringProbe':'127.0.0.1:5180',
            'emailMode':'disabled','credentialsTransferred':False,'realEmailSent':False,
            'currentSymlinkChanged':False,'systemdEnabled':False,'dnsChanged':False,'firewallChanged':False,'publicAppEnabled':False}
finally:
    if child is not None:
        if child.poll() is None:
            os.killpg(child.pid,signal.SIGTERM)
            try: child.wait(timeout=20)
            except subprocess.TimeoutExpired:
                os.killpg(child.pid,signal.SIGKILL);child.wait(timeout=5)
    app_env.pop('BETTER_AUTH_SECRET',None)
    deadline=time.monotonic()+5
    while port_open() and time.monotonic()<deadline: time.sleep(.1)
    if port_open(): raise RuntimeError('Probe port remains open; inspect only the recorded probe process group.')
if report is None: raise SystemExit('Controlled checks did not complete.')
if nginx_digest()!=nginx_before: raise SystemExit('The existing nginx response changed; inspect before proceeding.')
report['probeProcessStopped']=True
report['loopbackPortClosedAfterProbe']=True
report['existingNginxUnchanged']=True
report_path=pathlib.Path('/var/backups/paper-wall/controlled-install-report.json')
report_path.write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
os.chmod(report_path,0o600)
print('PAPER_CONTROLLED_INSTALL_PASSED '+json.dumps(report),flush=True)
