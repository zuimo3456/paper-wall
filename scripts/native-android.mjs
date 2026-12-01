import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {root,androidEnvironment} from './native-tools.mjs';

const arguments_=process.argv.slice(2);
if(!arguments_.length)throw new Error('Specify a Tauri Android command (init, build, dev).');
if(arguments_.includes('--preview')&&arguments_.includes('--personal'))throw new Error('Choose one Android channel.');
const environment=androidEnvironment(arguments_.includes('--preview')?'preview':arguments_.includes('--personal')?'personal':'production');
const filtered=arguments_.filter(value=>!['--preview','--personal'].includes(value));
if(arguments_.includes('--preview'))filtered.push('--config','src-tauri/tauri.android-preview.conf.json');
if(arguments_.includes('--personal'))filtered.push('--config','src-tauri/tauri.personal.conf.json');
const result=spawnSync(process.execPath,[resolve(root,'node_modules/@tauri-apps/cli/tauri.js'),'android',...filtered],{cwd:root,env:environment,stdio:'inherit',windowsHide:true});
if(result.error)throw result.error;
process.exit(result.status??1);
