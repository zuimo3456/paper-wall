#!/usr/bin/env bash
# Run only after the user approves the named Linux/PG identities and directories.
# No credentials, service enable, firewall, DNS, or public app changes.
set -euo pipefail
python3 - <<'PAPER_RUNTIME_PY'
import json,os,pathlib,pwd,grp,subprocess
if os.geteuid()!=0:
    raise SystemExit('Run through the existing sudo-capable server session.')
role='paper-wall'
database='paper_wall'
marker=pathlib.Path('/opt/paper-wall/.controlled-runtime-v1')
paths=[pathlib.Path('/opt/paper-wall'),pathlib.Path('/etc/paper-wall'),pathlib.Path('/var/backups/paper-wall')]
for path in paths:
    if path.is_symlink() or (path.exists() and not path.is_dir()):
        raise SystemExit('Unexpected directory type: '+str(path))
    if path.exists() and any(path.iterdir()) and not marker.is_file():
        raise SystemExit('Existing unmanaged directory; inspect before changing: '+str(path))
try:
    account=pwd.getpwnam(role)
except KeyError:
    try:
        grp.getgrnam(role)
        raise SystemExit('Existing group without the expected service user; inspect first.')
    except KeyError:
        pass
    subprocess.run(['useradd','--system','--user-group','--no-create-home','--home-dir','/nonexistent','--shell','/usr/sbin/nologin',role],check=True)
    account=pwd.getpwnam(role)
if account.pw_uid==0 or account.pw_uid>=1000 or account.pw_dir!='/nonexistent' or account.pw_shell not in ('/usr/sbin/nologin','/sbin/nologin'):
    raise SystemExit('Unexpected service account properties; no existing account was modified.')
if grp.getgrgid(account.pw_gid).gr_name!=role or any(role in group.gr_mem and group.gr_gid!=account.pw_gid for group in grp.getgrall()):
    raise SystemExit('Unexpected group membership; inspect before continuing.')
locked=subprocess.run(['passwd','--status',role],check=True,capture_output=True,text=True).stdout.split()[1]=='L'
if not locked:
    raise SystemExit('The service account password is not locked; inspect before continuing.')
for path in paths:
    path.mkdir(parents=True,exist_ok=True)
    os.chown(path,0,account.pw_gid if str(path)=='/etc/paper-wall' else 0)
    os.chmod(path,0o750 if str(path)=='/etc/paper-wall' else (0o700 if str(path)=='/var/backups/paper-wall' else 0o755))
marker.write_text('controlled-runtime-v1\n',encoding='utf-8')
os.chmod(marker,0o644)
pg_env={key:value for key,value in os.environ.items() if not key.startswith('PG')}
pg_env['PGPASSFILE']='/dev/null'
def psql(sql,db='postgres',user='postgres',host='/var/run/postgresql'):
    result=subprocess.run(['runuser','-u',user,'--','psql','-X','--no-password','-h',host,'-U',user,'-d',db,'-t','-A','-v','ON_ERROR_STOP=1','-c',sql],check=True,capture_output=True,text=True,env=pg_env)
    return result.stdout.strip()
existing=psql("SELECT json_build_object('super',rolsuper,'createdb',rolcreatedb,'createrole',rolcreaterole,'replication',rolreplication,'bypassrls',rolbypassrls,'login',rolcanlogin,'connectionLimit',rolconnlimit)::text FROM pg_roles WHERE rolname='paper-wall';")
if existing:
    props=json.loads(existing)
    if any(props[name] for name in ['super','createdb','createrole','replication','bypassrls']) or not props['login'] or props['connectionLimit']!=8:
        raise SystemExit('Existing PG role has unexpected privileges; no automatic grant/credential changes.')
else:
    psql('CREATE ROLE "paper-wall" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 8;')
owner=psql("SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname='paper_wall';")
if owner and owner!=role:
    raise SystemExit('Existing database belongs to a different role; no ownership change was made.')
if not owner:
    psql('CREATE DATABASE paper_wall OWNER "paper-wall";')
psql('REVOKE ALL ON DATABASE paper_wall FROM PUBLIC;')
psql('REVOKE CREATE ON SCHEMA public FROM PUBLIC;',db=database)
identity=json.loads(psql("SELECT json_build_object('user',current_user,'database',current_database())::text;",db=database,user=role))
if identity!={'user':role,'database':database}:
    raise SystemExit('Local peer authentication did not match the expected identity.')
privileges=json.loads(psql("SELECT json_build_object('super',rolsuper,'createdb',rolcreatedb,'createrole',rolcreaterole,'replication',rolreplication,'bypassrls',rolbypassrls,'connectionLimit',rolconnlimit)::text FROM pg_roles WHERE rolname='paper-wall';"))
if any(privileges[name] for name in ['super','createdb','createrole','replication','bypassrls']):
    raise SystemExit('Unexpected PG privileges.')
if psql("SELECT has_database_privilege('paper-wall','postgres','CREATE');")!='f':
    raise SystemExit('Unexpected CREATE permission in postgres database; inspect before deploying.')
tcp=subprocess.run(['runuser','-u',role,'--','psql','-X','--no-password','-h','127.0.0.1','-U',role,'-d',database,'-c','SELECT 1;'],capture_output=True,text=True,env=pg_env)
if tcp.returncode==0:
    raise SystemExit('Unexpected passwordless TCP access; inspect host authentication before deploying.')
def as_service_test(flag,path):
    return subprocess.run(['runuser','-u',role,'--','test',flag,str(path)],env=pg_env).returncode==0
if as_service_test('-w',paths[0]) or as_service_test('-w',paths[1]) or as_service_test('-r',paths[2]):
    raise SystemExit('Service user has unexpected write or backup-read permissions.')
report={'systemUser':role,'shell':account.pw_shell,'passwordLocked':locked,'supplementaryGroups':[],
    'peerIdentity':identity,'databasePrivileges':privileges,'passwordlessTcpAllowed':False,
    'directoryModes':{str(path):oct(path.stat().st_mode&0o777) for path in paths},
    'serviceCanRewriteCode':False,'serviceCanReadBackups':False,'appDeployed':False,
    'serviceEnabled':False,'credentialsTransferred':False,'dnsChanged':False,'firewallChanged':False,'realEmailSent':False}
report_path=paths[2]/'runtime-setup-report.json'
report_path.write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
os.chmod(report_path,0o600)
print('PAPER_RUNTIME_READY '+json.dumps(report))
PAPER_RUNTIME_PY
