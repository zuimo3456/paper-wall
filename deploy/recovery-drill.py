#!/usr/bin/env python3
"""Disposable account dump/restore + process-configuration rollback drill.

Only synthetic fixture state travels over private subprocess pipes. No SES
credentials, public listener, persistent app config, service or current switch.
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
import subprocess
import sys
import tempfile
import time
import urllib.request

TARGET=pathlib.Path('/opt/paper-wall/releases/39584cd40372')
ORIGIN='https://zhishangwall.cn'
DSN='postgresql://paper-wall@localhost/paper_wall?host=/var/run/postgresql'
if os.geteuid()!=0 or len(sys.argv)!=2:
    raise SystemExit('Use sudo and supply the reviewed disposable fixture script.')
fixture_source=pathlib.Path(sys.argv[1]).resolve(strict=True)
account=pwd.getpwnam('paper-wall')
if account.pw_uid==0 or account.pw_shell not in ('/usr/sbin/nologin','/sbin/nologin'):
    raise SystemExit('Unexpected service identity.')
node=shutil.which('node')
if not node or not subprocess.check_output([node,'--version'],text=True).startswith('v24.'):
    raise SystemExit('Expected Node 24.')
env={key:value for key,value in os.environ.items() if not key.startswith(('PG','SES_','TENCENTCLOUD_','ACCOUNTS_','BETTER_AUTH_','PAPER_QA_'))}
env['PGPASSFILE']='/dev/null'

def run(args,**kwargs):
    return subprocess.run(args,env=env,check=True,capture_output=True,**kwargs)

def psql(sql,database='postgres'):
    return run(['runuser','-u','postgres','--','psql','-X','--no-password','-d',database,'-t','-A','-v','ON_ERROR_STOP=1','-c',sql],text=True).stdout.strip()

def formal_counts():
    return json.loads(psql('SELECT json_build_object(\'users\',(SELECT count(*) FROM "user"),\'items\',(SELECT count(*) FROM private_wall_items));','paper_wall'))

def port_open(port):
    try:
        with socket.create_connection(('127.0.0.1',port),timeout=.3): return True
    except OSError: return False

def nginx_digest():
    with urllib.request.urlopen('http://127.0.0.1/',timeout=5) as response:
        return [response.status,hashlib.sha256(response.read()).hexdigest()]

def http(path,method='GET',body=None,headers=None):
    connection=http_client.HTTPConnection('127.0.0.1',5180,timeout=3)
    try:
        connection.request(method,path,body=body,headers=headers or {})
        response=connection.getresponse()
        return response.status,response.read()
    finally: connection.close()

def stop(child):
    if child is not None and child.poll() is None:
        os.killpg(child.pid,signal.SIGTERM)
        try: child.wait(timeout=10)
        except subprocess.TimeoutExpired:
            os.killpg(child.pid,signal.SIGKILL);child.wait(timeout=5)

if any(port_open(port) for port in [5180,5183]):
    raise SystemExit('A probe port is occupied; no existing process will be stopped.')
before=formal_counts()
if before!={'users':0,'items':0}: raise SystemExit('Formal database is not empty; review before proceeding.')
manifest=json.loads((TARGET/'manifest.json').read_text())

def reviewed_files_unchanged():
    return all(hashlib.sha256((TARGET/item['path']).read_bytes()).hexdigest()==item['sha256'] for item in manifest['files'])

if not reviewed_files_unchanged(): raise SystemExit('Candidate reviewed files changed.')
nginx_before=nginx_digest()
nonce=secrets.token_hex(8)
source='paper_wall_recovery_src_'+nonce
destination='paper_wall_recovery_dst_'+nonce
work=pathlib.Path(tempfile.mkdtemp(prefix='paper-wall-recovery-'))
os.chown(work,0,account.pw_gid);os.chmod(work,0o750)
fixture=work/'fixture.mjs'
fixture.write_bytes(fixture_source.read_bytes());os.chown(fixture,0,account.pw_gid);os.chmod(fixture,0o640)
backup=pathlib.Path('/var/backups/paper-wall')/('synthetic-recovery-'+nonce+'.dump')
created=[]
phases=[]
child=None
completed=False

def invoke_fixture(phase,database,state=None):
    process=subprocess.Popen(['runuser','-u','paper-wall','--',node,str(fixture),phase,database,str(TARGET)],env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,start_new_session=True)
    try:
        output,error=process.communicate(json.dumps(state) if state else '',timeout=90)
    except subprocess.TimeoutExpired:
        stop(process)
        raise RuntimeError('Disposable fixture timed out; its own process group stopped.')
    if process.returncode!=0:
        # Fixture failures are fixed static assertions; never print state stdout.
        log=work/(phase+'-error.log');log.write_text(error);os.chmod(log,0o600)
        raise RuntimeError('Fixture failed in '+phase+'; private stderr log: '+str(log))
    marker='PAPER_RECOVERY_FIXTURE '
    lines=[line for line in output.splitlines() if line.startswith(marker)]
    if len(lines)!=1: raise RuntimeError('Expected one private fixture result.')
    result=json.loads(lines[0][len(marker):])
    phases.append(result['results'])
    return result.get('state')

try:
    for database in [source,destination]:
        psql('CREATE DATABASE "'+database+'" OWNER "paper-wall";');created.append(database)
        psql('REVOKE ALL ON DATABASE "'+database+'" FROM PUBLIC;')
        psql('REVOKE CREATE ON SCHEMA public FROM PUBLIC;',database)
    state=invoke_fixture('seed',source)
    with backup.open('xb') as output:
        os.chmod(backup,0o600)
        subprocess.run(['runuser','-u','postgres','--','pg_dump','--no-password','-Fc','--no-owner','--no-acl',source],env=env,stdout=output,stderr=subprocess.PIPE,check=True,timeout=60)
    archive_sha=hashlib.sha256(backup.read_bytes()).hexdigest()
    archive_bytes=backup.stat().st_size
    with backup.open('rb') as stream:
        listing=subprocess.run(['pg_restore','--list'],env=env,stdin=stream,capture_output=True,check=True,timeout=30).stdout
    if b'private_wall_items' not in listing or b'verification' not in listing:
        raise RuntimeError('Backup inventory is missing required tables.')
    with backup.open('rb') as stream:
        subprocess.run(['runuser','-u','paper-wall','--','pg_restore','--no-password','--no-owner','--no-acl','--exit-on-error','-d',destination],env=env,stdin=stream,capture_output=True,check=True,timeout=60)
    state=invoke_fixture('verify',destination,state)
    invoke_fixture('different-signing-config',destination,state)
    state=None
    app_env={**env,'NODE_ENV':'production','ACCOUNTS_DEPLOYMENT_MODE':'controlled','ACCOUNTS_URL':ORIGIN,'DATABASE_URL':DSN,'ACCOUNTS_MAIL_MODE':'disabled','SES_DELIVERY_ENABLED':'0','ACCOUNTS_PUBLIC_DIR':str(TARGET/'public'),'BETTER_AUTH_SECRET':secrets.token_urlsafe(48)}
    bad_env={**app_env,'ACCOUNTS_DEPLOYMENT_MODE':'public'}
    rejected=subprocess.run(['runuser','-u','paper-wall','--',node,'accounts-server/server.ts'],cwd=TARGET,env=bad_env,capture_output=True,timeout=20)
    if rejected.returncode==0 or port_open(5180) or b'not yet approved for public production deployment' not in rejected.stderr:
        raise RuntimeError('Unsafe startup configuration was not rejected as expected.')
    with (work/'controlled-startup.log').open('wb') as log:
        os.chmod(work/'controlled-startup.log',0o600)
        child=subprocess.Popen(['runuser','-u','paper-wall','--',node,'accounts-server/server.ts'],cwd=TARGET,env=app_env,stdout=log,stderr=log,start_new_session=True)
        deadline=time.monotonic()+40
        while True:
            if child.poll() is not None: raise RuntimeError('Controlled rollback startup exited.')
            try:
                status,body=http('/healthz')
                if status==200:
                    health=json.loads(body)
                    if health.get('mode')!='controlled-candidate' or health.get('emailMode')!='disabled': raise RuntimeError('Unexpected rollback runtime.')
                    break
            except (OSError,http_client.HTTPException): pass
            if time.monotonic()>deadline: raise RuntimeError('Rollback startup timed out.')
            time.sleep(.2)
        status,body=http('/api/runtime')
        if status!=200 or json.loads(body).get('accountOperationsEnabled') is not False: raise RuntimeError('Rollback did not retain controlled guard.')
        if http('/api/auth/sign-up/email','POST','{}',{'Origin':ORIGIN,'Content-Type':'application/json'})[0]!=503: raise RuntimeError('Rollback enabled mutations.')
        listeners=run(['ss','-H','-ltn','sport = :5180'],text=True).stdout
        if '127.0.0.1:5180' not in listeners or '0.0.0.0:5180' in listeners or '[::]:5180' in listeners: raise RuntimeError('Rollback listener is not loopback only.')
    stop(child);child=None
    if formal_counts()!=before or nginx_digest()!=nginx_before or not reviewed_files_unchanged():
        raise RuntimeError('A protected baseline changed.')
    completed=True
finally:
    stop(child)
    for database in reversed(created):
        # Exact names generated by this invocation, never production names.
        if database not in [source,destination]: raise RuntimeError('Unexpected cleanup scope.')
        psql('DROP DATABASE "'+database+'";')
    if backup.exists(): backup.unlink()
    fixture.unlink()

if not completed: raise SystemExit('Drill incomplete.')
remaining=psql("SELECT count(*) FROM pg_database WHERE datname IN ('"+source+"','"+destination+"');")
if remaining!='0' or any(port_open(port) for port in [5180,5183]):
    raise SystemExit('Disposable database or probe listener cleanup failed.')
report={'stage':'formal-server-isolated-recovery-drill','postgresVersion':psql('SHOW server_version;'),'release':str(TARGET),'backupFormat':'pg_dump custom','backupBytes':archive_bytes,'backupSha256':archive_sha,'phases':phases,'totalFixtureChecks':sum(len(phase['checks']) for phase in phases),'allTableFingerprintsMatched':True,'configurationRollback':{'badPublicConfigRejected':True,'restoredControlledConfigStarted':True,'loopbackOnly':True,'accountMutationsStillBlocked':True,'processStopped':True,'scope':'process environment only; no schema/version downgrade'},'temporaryDatabasesRemoved':True,'syntheticBackupRemoved':True,'ports5180And5183Closed':True,'formalDatabaseCounts':formal_counts(),'reviewedCandidateUnchanged':True,'existingNginxUnchanged':True,'productionConfigChanged':False,'currentSymlinkChanged':False,'systemdEnabled':False,'publicAppEnabled':False,'credentialsTransferred':False,'realEmailSent':False}
report_path=pathlib.Path('/var/backups/paper-wall/recovery-drill-report.json')
report_path.write_text(json.dumps(report,indent=2)+'\n');os.chmod(report_path,0o600)
print('PAPER_RECOVERY_DRILL_PASSED '+json.dumps(report),flush=True)
