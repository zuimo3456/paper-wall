const previewPassword=process.env.PAPERWALL_PREVIEW_PASSWORD;
if(!previewPassword)throw Error("Set PAPERWALL_PREVIEW_PASSWORD for the isolated test account.");
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {jar,request} from './account-test-client.mjs';
const cookies=jar();
const login=await request('/api/auth/sign-in/email',{method:'POST',cookies,body:{email:'offline-preview@example.invalid',password:previewPassword}});
assert.equal(login.status,200);
try{
  const response=await request('/api/items',{cookies});assert.equal(response.status,200);
  const paper=response.data.items.find(item=>item.title==='Windows原生验收');
  const todo=response.data.items.find(item=>item.title==='Windows客户端核验 · 11月20日');
  assert.ok(paper&&todo,'Native UI-created paper and todo must be present in the real local database');
  mkdirSync('outputs',{recursive:true});
  if(process.argv.includes('--after')){
    const before=JSON.parse(readFileSync('outputs/native-acceptance-before.json','utf8'));
    assert.equal(paper.id,before.paper.id);
    for(const field of ['x','y','tilt'])assert.equal(paper[field],before.paper[field],`${field} must not move after editing`);
    assert.equal(paper.note,'断网后修改：重开仍保留，恢复后已同步。');
    assert.equal(paper.stages[0].done,true);
    assert.ok(todo.archivedAt,'Native UI archive must be reflected on the server');
    const exported=JSON.parse(readFileSync('outputs/native-export-offline-2026-11-20.json','utf8'));
    assert.equal(exported.format,'paper-wall-export-v1');assert.equal(exported.pendingSync,2);
    assert.equal(exported.items.find(item=>item.id===paper.id).note,paper.note);
    assert.ok(exported.items.find(item=>item.id===todo.id).archivedAt);
    const build=JSON.parse(readFileSync('outputs/clients/windows-preview/build-report.json','utf8'));
    const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
    assert.equal(sha(readFileSync(build.installer)),build.sha256);
    const built=readFileSync(join(process.env.LOCALAPPDATA,'PaperWall/development-tools/builds/preview/release/paper-wall-client.exe'));
    const installedPath=join(process.env.LOCALAPPDATA,'PaperWall/windows-preview/paper-wall-client.exe');
    const installed=readFileSync(installedPath),marker=Buffer.from('__TAURI_BUNDLE_TYPE_VAR_');
    const start=built.indexOf(marker);assert.ok(start>=0);assert.equal(built.indexOf(marker,start+1),-1);
    const offset=start+marker.length;assert.equal(built.subarray(offset,offset+3).toString(),'UNK');
    assert.equal(installed.subarray(offset,offset+3).toString(),'NSS');
    // Tauri deliberately changes just this vendor-defined marker while bundling.
    const normalized=Buffer.from(installed);normalized.write('UNK',offset,'ascii');assert.ok(built.equals(normalized));
    assert.ok(existsSync(join(process.env.LOCALAPPDATA,'PaperWall/windows-preview/uninstall.exe')));
    writeFileSync('outputs/native-acceptance-after.json',JSON.stringify({paper,todo,verifiedAt:new Date().toISOString()},null,2)+'\n');
    writeFileSync('outputs/native-acceptance-report.json',JSON.stringify({verifiedAt:new Date().toISOString(),scope:'Windows local synthetic acceptance',installer:build.installer,installerSha256:build.sha256,installedClient:installedPath,installedClientSha256:sha(installed),verified:{localEditsUploaded:true,stageCompletionUploaded:true,paperPositionPreserved:true,todoArchived:true,offlineExportSaved:true,exportIncludesPendingChanges:true,installerHashMatches:true,installedPayloadDiffersOnlyByTauriBundleMarker:true,uninstallerPresent:true},position:{x:paper.x,y:paper.y,tilt:paper.tilt},publicDeploymentChanged:false},null,2)+'\n');
    console.log('PASS native UI data reached PostgreSQL, paper position stayed fixed, offline JSON includes both queued changes, and installed payload/package integrity checks passed');
  }else{
    writeFileSync('outputs/native-acceptance-before.json',JSON.stringify({paper,todo,capturedAt:new Date().toISOString()},null,2)+'\n');
    console.log('PASS native-created paper and todo reached the real local database; position baseline saved');
  }
}finally{await request('/api/auth/sign-out',{method:'POST',body:{},cookies});}
