// Create a credential-free server syntax/readiness probe; never activate files.
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const paths=['deploy/nginx-paper-wall.conf','deploy/nginx-paper-wall-acme.conf','deploy/reload-nginx-after-renew.sh','deploy/paper-wall-backup.service','deploy/paper-wall-backup.timer','deploy/backup-plan.json'];
const files=Object.fromEntries(paths.map(path=>[path.split('/').pop(),readFileSync(path,'utf8')]));
const encoded=Buffer.from(JSON.stringify(files)).toString('base64');
const script=String.raw`#!/usr/bin/env python3
import base64,hashlib,json,os,pathlib,shutil,subprocess,tempfile,urllib.request
if os.geteuid()!=0: raise SystemExit('Run the readiness probe as root.')
files=json.loads(base64.b64decode('${encoded}'))
checks=[]
def command(args):
    result=subprocess.run(args,capture_output=True,text=True,timeout=30)
    if result.returncode: raise RuntimeError('Preparation check failed: '+args[0]+' '+result.stderr)
    return result.stdout.strip()
def nginx_digest():
    with urllib.request.urlopen('http://127.0.0.1/',timeout=5) as response:
        return [response.status,hashlib.sha256(response.read()).hexdigest()]
def nginx_config_digest():
    return hashlib.sha256(command(['nginx','-T']).encode()).hexdigest()
before=nginx_digest(); config_before=nginx_config_digest()
work=pathlib.Path(tempfile.mkdtemp(prefix='paper-wall-backup-https-preflight-'));os.chmod(work,0o700)
try:
    for name,body in files.items(): (work/name).write_text(body)
    for name in ['nginx-paper-wall.conf','nginx-paper-wall-acme.conf']:
        body=files[name].replace('/etc/letsencrypt/live/zhishangwall.cn/fullchain.pem','/etc/ssl/certs/ssl-cert-snakeoil.pem').replace('/etc/letsencrypt/live/zhishangwall.cn/privkey.pem','/etc/ssl/private/ssl-cert-snakeoil.key')
        candidate=work/('check-'+name)
        candidate.write_text('pid '+str(work/'nginx.pid')+';\nerror_log '+str(work/'nginx-error.log')+';\nevents {}\nhttp {\n'+body+'\n}\n')
        command(['nginx','-t','-p',str(work)+'/', '-c',str(candidate)]);checks.append(name+'-syntax')
    command(['bash','-n',str(work/'reload-nginx-after-renew.sh')]);checks.append('renewal-hook-syntax')
    command(['systemd-analyze','verify',str(work/'paper-wall-backup.service'),str(work/'paper-wall-backup.timer')]);checks.append('inactive-backup-unit-syntax')
    calendar=command(['systemd-analyze','calendar','--iterations=4','*-*-* 00,06,12,18:15:00 UTC']);checks.append('six-hour-calendar')
    package_candidates=command(['apt-cache','policy','age','certbot'])
    installed={tool:bool(shutil.which(tool)) for tool in ['age','certbot','pg_dump','pg_restore','nginx']}
    root_space=shutil.disk_usage('/var/backups/paper-wall')
    dns=subprocess.run(['getent','ahostsv4','zhishangwall.cn'],capture_output=True,text=True,timeout=15)
    root_domain_ipv4=sorted(set(line.split()[0] for line in dns.stdout.splitlines()))
    plan=json.loads(files['backup-plan.json'])
    if plan['stage']!='proposal-not-enabled' or plan['realRecoveryIdentityCreated'] or plan.get('scheduledBackupEnabled') or plan.get('offsiteUploadEnabled'): raise RuntimeError('Unexpected delivery activation in backup proposal.')
    checks.append('backup-plan-remains-inactive')
    if before!=nginx_digest() or config_before!=nginx_config_digest(): raise RuntimeError('Existing Nginx changed.')
    report={'stage':'backup-https-preparation-only','checks':checks,'installedTools':installed,'rootFreeGiB':round(root_space.free/1024**3,2),'rootDomainIPv4FromServer':root_domain_ipv4,'existingNginxResponseAndConfigUnchanged':True,'dnsChanged':False,'firewallChanged':False,'certificateRequested':False,'realKeysCreatedOrUploaded':False,'backupTimerEnabled':False,'cloudBucketCreatedPerPlan':plan['bucketCreated'],'cloudBucketCreatedByProbe':False,'publicAppEnabled':False,'calendar':calendar,'officialUbuntuPackageCandidates':package_candidates,'backupWorkerImplemented':False}
    output=pathlib.Path('/var/backups/paper-wall/backup-https-preflight-report.json');output.write_text(json.dumps(report,indent=2)+'\n');os.chmod(output,0o600)
    print('PAPER_BACKUP_HTTPS_PREP_PASSED '+json.dumps(report))
finally:
    # This exact root-private temporary directory was created by this process.
    shutil.rmtree(work)
`;
writeFileSync('outputs/backup-https-preflight.py',script);
const plan=JSON.parse(files['backup-plan.json']);
const retainedGB=plan.maxEncryptedBackupMiB/1024*(24/plan.intervalHours)*plan.offsiteRetentionDays;
const estimates={singleBackupLimitMiB:plan.maxEncryptedBackupMiB,steadyStateRetainedGB:retainedGB,monthlyStorageCNY:Number((retainedGB*plan.cloudStorageYuanPerGBMonthVerified).toFixed(4)),oneGBDownloadCNY:plan.cloudInternetDownloadYuanPerGBVerified,maxPlannedUploadAttemptsMonthly:plan.maxUploadAttemptsPerDay*30,monthlyRequestCostForThoseAttemptsCNY:plan.maxUploadAttemptsPerDay*30/10000*plan.cloudRequestYuanPer10000Verified,localSteadyStateGiB:plan.maxEncryptedBackupMiB/1024*(24/plan.intervalHours)*plan.localRetentionDays,excludesLifecycleLagAndUnexpectedTraffic:true,isHardBillingCap:false};
writeFileSync('outputs/backup-cost-estimate.json',JSON.stringify(estimates,null,2)+'\n');
console.log(JSON.stringify({script:'outputs/backup-https-preflight.py',sha256:createHash('sha256').update(script).digest('hex'),estimates}));
