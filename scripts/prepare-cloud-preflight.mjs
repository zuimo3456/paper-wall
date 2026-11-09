// Generate a non-secret, inactive Ubuntu validation script for the existing
// Tencent TAT terminal. This does not copy any local credential file.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const nginx=readFileSync('deploy/nginx-paper-wall.conf','utf8');
const backup=readFileSync('deploy/backup-paper-wall.sh','utf8');
const service=readFileSync('deploy/paper-wall.service','utf8');
const files=Buffer.from(JSON.stringify({nginx,backup,service})).toString('base64');
const script=`set -eu
python3 - <<'PAPER_PREFLIGHT_PY'
import base64,json,pathlib,subprocess,tempfile,secrets,os
payload=json.loads(base64.b64decode('${files}'))
work=pathlib.Path(tempfile.mkdtemp(prefix='paper-wall-preflight-'))
os.chmod(work,0o700)
cert=pathlib.Path('/etc/ssl/certs/ssl-cert-snakeoil.pem')
key=pathlib.Path('/etc/ssl/private/ssl-cert-snakeoil.key')
if not cert.is_file() or not key.is_file():
    raise SystemExit('Existing test certificate not available; no new certificate was generated.')
candidate=payload['nginx'].replace('/etc/letsencrypt/live/zhishangwall.cn/fullchain.pem',str(cert)).replace('/etc/letsencrypt/live/zhishangwall.cn/privkey.pem',str(key)).replace('/var/log/nginx/paper-wall.access.log',str(work/'access.log')).replace('/var/log/nginx/paper-wall.error.log',str(work/'error.log'))
config=work/'nginx-test.conf'
nl=chr(10)
config.write_text('pid '+str(work/'nginx.pid')+';'+nl+'error_log stderr;'+nl+'events {}'+nl+'http {'+nl+candidate+nl+'}'+nl,encoding='utf-8')
# Keep this config isolated; nginx -t does not start or reload a listener.
subprocess.run(['nginx','-t','-p',str(work)+'/', '-c',str(config)],check=True)
(work/'backup-paper-wall.sh').write_text(payload['backup'],encoding='utf-8')
subprocess.run(['bash','-n',str(work/'backup-paper-wall.sh')],check=True)
(work/'paper-wall.service').write_text(payload['service'],encoding='utf-8')
subprocess.run(['systemd-analyze','verify',str(work/'paper-wall.service')],check=True)
suffix=secrets.token_hex(6)
source='paper_wall_qa_src_'+suffix
restored='paper_wall_qa_dst_'+suffix
def pg(*args,**kwargs):
    return subprocess.run(['runuser','-u','postgres','--',*args],check=True,**kwargs)
try:
    pg('createdb',source)
    pg('psql','-X','-v','ON_ERROR_STOP=1','-d',source,'-c',"CREATE TABLE qa_accounts(id text PRIMARY KEY, email text); CREATE TABLE qa_items(id text PRIMARY KEY, owner_id text REFERENCES qa_accounts(id), title text, revision int); INSERT INTO qa_accounts VALUES ('a','qa-a@example.invalid'),('b','qa-b@example.invalid'); INSERT INTO qa_items VALUES ('item-a','a','synthetic restore fixture',3),('item-b','b','synthetic owner B',1);")
    # Open the archive as root so the backup directory remains mode 0700.
    with (work/'restore-test.dump').open('wb') as archive:
        pg('pg_dump','--format=custom','--no-owner','--no-acl',source,stdout=archive)
    pg('createdb',restored)
    with (work/'restore-test.dump').open('rb') as archive:
        pg('pg_restore','--no-owner','--no-acl','--exit-on-error','-d',restored,stdin=archive)
    query="SELECT json_build_object('accounts',(SELECT count(*) FROM qa_accounts),'items',(SELECT count(*) FROM qa_items),'owner_a_revision',(SELECT revision FROM qa_items WHERE id='item-a'))::text;"
    result=pg('psql','-X','-t','-A','-d',restored,'-c',query,capture_output=True,text=True)
    counts=json.loads(result.stdout.strip())
    if counts!={'accounts':2,'items':2,'owner_a_revision':3}: raise SystemExit('Restore verification did not match fixtures')
    print('PAPER_PREFLIGHT_RESULT '+json.dumps({'nginxSyntax':'passed','systemdSyntax':'passed','backupShellSyntax':'passed','postgresRestore':counts,'publicConfigActivated':False,'realCredentialsTransferred':False,'cloudMailSent':False,'artifacts':str(work)}))
finally:
    for name in (restored,source):
        # Names were generated here with fixed disposable prefixes only.
        if not (name.startswith('paper_wall_qa_src_') or name.startswith('paper_wall_qa_dst_')): raise SystemExit('Unexpected cleanup target')
        subprocess.run(['runuser','-u','postgres','--','dropdb','--if-exists',name],check=True)
PAPER_PREFLIGHT_PY
`;
mkdirSync('outputs',{recursive:true});
writeFileSync('outputs/cloud-preflight.sh',script);
console.log('Prepared outputs/cloud-preflight.sh; no credentials included.');
