import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {root,nativeEnvironment,requireRust} from './native-tools.mjs';
const args=process.argv.slice(2);
if(!args.length)throw new Error('Supply a Cargo command.');
const env=nativeEnvironment('preview');requireRust(env);
const result=spawnSync('cargo',args,{cwd:resolve(root,'src-tauri'),env,stdio:'inherit',windowsHide:true});
if(result.error)throw result.error;
process.exitCode=result.status??1;
